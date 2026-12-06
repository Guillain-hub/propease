import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  DepositStatus,
  InspectionStatus,
  InspectionType,
  LeaseStatus,
  Prisma,
  TenancyStatus,
  UnitStatus,
} from '@prisma/client';
import type { Job } from 'bullmq';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { rentChargesQueue } from './rent-charges.constants.js';
import { applyUnallocatedPaymentCredits } from './rent-credits.js';
import { ensureLeaseInspection } from '../landlord/inspection-lifecycle.js';
import {
  notifyLeaseInspectionCreated,
  sendInspectionNotice,
} from '../landlord/inspection-notifications.js';

export function getRentChargePeriod(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getRentDueDate(date: Date, dueDay: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const finalDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(dueDay, finalDay)));
}

@Injectable()
@Processor(rentChargesQueue)
export class RentChargesProcessor extends WorkerHost {
  private readonly logger = new Logger(RentChargesProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'generate-monthly-rent-charges') {
      await this.generateMonthlyCharges(new Date());
      return;
    }
    if (job.name === 'daily-rent-follow-up') {
      const now = new Date();
      await this.activateAcceptedLeases(now);
      await this.ensureUpcomingMoveOutInspections(now);
      await this.notifyOverdueInspections(now);
      await this.activateUpcomingTenancies(now);
      // Catch-up: the monthly job only fires once at 00:00 on the 1st. Running it
      // daily (it is idempotent per tenancy + period) bills leases that became
      // active mid-month and months missed while the worker was down.
      await this.generateMonthlyCharges(now);
      await this.updateOverdueCharges();
      await this.enqueueUpcomingRentReminders(new Date());
      return;
    }
    throw new Error(`Unsupported rent charge job: ${job.name}`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    if (job) {
      this.logger.error(`Rent job ${job.name} (${job.id}) failed`, error.stack);
    }
  }

  private async generateMonthlyCharges(now: Date): Promise<void> {
    const period = getRentChargePeriod(now);
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const monthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
    );
    const leases = await this.prisma.lease.findMany({
      where: {
        status: 'ACTIVE',
        startDate: { lte: monthEnd },
        endDate: { gte: monthStart },
        tenancy: {
          is: {
            status: 'ACTIVE',
            moveInDate: { lte: monthEnd },
            OR: [{ moveOutDate: null }, { moveOutDate: { gte: monthStart } }],
          },
        },
      },
      select: {
        tenancyId: true,
        dueDay: true,
        rentAmount: true,
        tenancy: {
          select: {
            property: { select: { organisationId: true } },
          },
        },
      },
    });

    for (const lease of leases) {
      try {
        await this.prisma.$transaction(async (transaction) => {
          const charge = await transaction.rentCharge.create({
            data: {
              tenancyId: lease.tenancyId,
              period,
              dueDate: getRentDueDate(now, lease.dueDay),
              amount: lease.rentAmount,
              balance: lease.rentAmount,
            },
            select: { id: true },
          });
          await transaction.auditLog.create({
            data: {
              organisationId: lease.tenancy.property.organisationId,
              action: 'rent_charge.generated',
              entityType: 'rent_charge',
              entityId: charge.id,
            },
          });
          await applyUnallocatedPaymentCredits(
            transaction,
            charge.id,
            lease.tenancy.property.organisationId,
          );
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  private async updateOverdueCharges(): Promise<void> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    await this.prisma.rentCharge.updateMany({
      where: {
        dueDate: { lt: today },
        balance: { gt: 0 },
        status: { in: ['PENDING', 'PARTIALLY_PAID'] },
      },
      data: { status: 'OVERDUE' },
    });
  }

  private async activateAcceptedLeases(now: Date): Promise<void> {
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const leases = await this.prisma.lease.findMany({
      where: {
        status: LeaseStatus.TENANT_ACCEPTED,
        startDate: { lte: today },
        endDate: { gte: today },
        tenancy: {
          is: {
            status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
            OR: [{ moveOutDate: null }, { moveOutDate: { gte: today } }],
          },
        },
      },
      select: {
        id: true,
        amendsLeaseId: true,
        tenancy: {
          select: {
            id: true,
            unitId: true,
            moveInDate: true,
            property: { select: { organisationId: true } },
          },
        },
        tenantLeaseOnboarding: {
          select: {
            snapshots: {
              orderBy: { version: 'desc' },
              take: 1,
              select: { agreement: true },
            },
          },
        },
      },
    });

    for (const lease of leases) {
      const lifecycleInspection = await this.prisma.$transaction(async (transaction) => {
        const amendedLease = lease.amendsLeaseId
          ? await transaction.lease.findFirst({
              where: {
                id: lease.amendsLeaseId,
                tenancyId: lease.tenancy.id,
                status: {
                  in: [
                    LeaseStatus.ACTIVE,
                    LeaseStatus.TENANT_ACCEPTED,
                    LeaseStatus.EXPIRED,
                  ],
                },
              },
              select: { id: true },
            })
          : null;
        if (lease.amendsLeaseId && !amendedLease) {
          await transaction.lease.updateMany({
            where: {
              id: lease.id,
              status: LeaseStatus.TENANT_ACCEPTED,
            },
            data: {
              status: LeaseStatus.TERMINATED,
              terminatedAt: now,
              terminationReason: 'The lease this amendment refers to is no longer current',
            },
          });
          return null;
        }
        const activated = await transaction.lease.updateMany({
          where: {
            id: lease.id,
            status: LeaseStatus.TENANT_ACCEPTED,
            startDate: { lte: today },
            endDate: { gte: today },
          },
          data: { status: LeaseStatus.ACTIVE },
        });
        if (activated.count !== 1) return null;

        if (amendedLease) {
          const superseded = await transaction.lease.updateMany({
            where: {
              id: amendedLease.id,
              status: {
                in: [
                  LeaseStatus.ACTIVE,
                  LeaseStatus.TENANT_ACCEPTED,
                  LeaseStatus.EXPIRED,
                ],
              },
            },
            data: {
              status: LeaseStatus.TERMINATED,
              terminatedAt: now,
              terminationReason: `Superseded by approved lease amendment ${lease.id}`,
            },
          });
          if (superseded.count !== 1) {
            throw new Error('The lease being amended changed during activation');
          }

          const agreement =
            lease.tenantLeaseOnboarding?.snapshots[0]?.agreement;
          if (
            !agreement ||
            typeof agreement !== 'object' ||
            Array.isArray(agreement)
          ) {
            throw new Error('The approved lease amendment has no valid agreement');
          }
          const leaseTerms = agreement.lease;
          if (
            !leaseTerms ||
            typeof leaseTerms !== 'object' ||
            Array.isArray(leaseTerms)
          ) {
            throw new Error('The approved lease amendment has no valid lease terms');
          }
          const depositAmount = leaseTerms.depositAmount;
          if (
            typeof depositAmount !== 'string' &&
            typeof depositAmount !== 'number'
          ) {
            throw new Error('The approved lease amendment has no valid deposit amount');
          }
          const deposit = await transaction.deposit.findUnique({
            where: { tenancyId: lease.tenancy.id },
            select: { id: true },
          });
          if (deposit) {
            await transaction.deposit.update({
              where: { tenancyId: lease.tenancy.id },
              data: { requiredAmount: new Prisma.Decimal(String(depositAmount)) },
            });
          } else {
            await transaction.deposit.create({
              data: {
                tenancyId: lease.tenancy.id,
                requiredAmount: new Prisma.Decimal(String(depositAmount)),
                receivedAmount: new Prisma.Decimal(0),
                heldBalance: new Prisma.Decimal(0),
                status: DepositStatus.NOT_RECEIVED,
              },
            });
          }
        }

        if (lease.tenancy.moveInDate <= today) {
          const tenancy = await transaction.tenancy.updateMany({
            where: {
              id: lease.tenancy.id,
              status: TenancyStatus.UPCOMING,
              moveInDate: { lte: today },
            },
            data: { status: TenancyStatus.ACTIVE },
          });
          if (tenancy.count === 1 && lease.tenancy.unitId) {
            await transaction.unit.updateMany({
              where: {
                id: lease.tenancy.unitId,
                status: { not: UnitStatus.ARCHIVED },
              },
              data: { status: UnitStatus.OCCUPIED },
            });
          }
        }

        await transaction.auditLog.create({
          data: {
            organisationId: lease.tenancy.property.organisationId,
            action: 'lease.activated',
            entityType: 'lease',
            entityId: lease.id,
          },
        });
        return amendedLease
          ? null
          : ensureLeaseInspection(
              transaction,
              lease.id,
              InspectionType.MOVE_IN,
            );
      });
      if (lifecycleInspection) {
        await notifyLeaseInspectionCreated(
          this.notifications,
          lifecycleInspection,
        );
      }
    }
  }

  private async ensureUpcomingMoveOutInspections(now: Date): Promise<void> {
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const cutoff = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);
    const recentTermination = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
    const leases = await this.prisma.lease.findMany({
      where: {
        status: { in: [LeaseStatus.ACTIVE, LeaseStatus.TERMINATED, LeaseStatus.EXPIRED] },
        tenancy: { unitId: { not: null } },
        AND: [
          {
            OR: [
              { terminationReason: null },
              {
                terminationReason: {
                  not: {
                    startsWith: 'Superseded by approved lease amendment',
                  },
                },
              },
            ],
          },
          {
            OR: [
              { status: LeaseStatus.ACTIVE, endDate: { lte: cutoff } },
              {
                status: { in: [LeaseStatus.TERMINATED, LeaseStatus.EXPIRED] },
                terminatedAt: { gte: recentTermination },
              },
            ],
          },
        ],
      },
      select: { id: true },
    });

    for (const lease of leases) {
      const lifecycleInspection = await this.prisma.$transaction((transaction) =>
        ensureLeaseInspection(
          transaction,
          lease.id,
          InspectionType.MOVE_OUT,
        ),
      );
      if (lifecycleInspection) {
        await notifyLeaseInspectionCreated(
          this.notifications,
          lifecycleInspection,
        );
      }
    }
  }

  private async notifyOverdueInspections(now: Date): Promise<void> {
    const inspections = await this.prisma.inspection.findMany({
      where: {
        status: { in: [InspectionStatus.SCHEDULED, InspectionStatus.IN_PROGRESS] },
        scheduledAt: { lt: now },
      },
      select: {
        id: true,
        type: true,
        scheduledAt: true,
        inspectorId: true,
        unit: {
          select: {
            unitNumber: true,
            property: {
              select: {
                name: true,
                organisationId: true,
                organisation: { select: { ownerUserId: true } },
                assignments: {
                  orderBy: { assignedAt: 'desc' },
                  take: 1,
                  select: { userId: true },
                },
              },
            },
          },
        },
        tenancy: {
          select: { tenant: { select: { legalName: true } } },
        },
      },
    });

    for (const inspection of inspections) {
      const managerUserId =
        inspection.inspectorId ??
        inspection.unit.property.assignments[0]?.userId ??
        inspection.unit.property.organisation.ownerUserId;
      if (!managerUserId) {
        throw new Error(`Overdue inspection ${inspection.id} has no assigned manager`);
      }
      await sendInspectionNotice(this.notifications, {
        organisationId: inspection.unit.property.organisationId,
        inspectionId: inspection.id,
        recipient: { userId: managerUserId, email: null },
        role: 'manager',
        template: 'inspection_overdue',
        title: 'Inspection overdue',
        message: `The ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection for ${inspection.tenancy?.tenant.legalName ?? 'the tenant'} at ${inspection.unit.property.name} / ${inspection.unit.unitNumber} is overdue.`,
        actionLabel: 'View inspection',
        actionUrl: `/dashboard?section=Inspections&inspection=${inspection.id}`,
        deduplicationKey: `inspection:${inspection.id}:overdue`,
      });
    }
  }

  private async activateUpcomingTenancies(now: Date): Promise<void> {
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const tenancies = await this.prisma.tenancy.findMany({
      where: {
        status: TenancyStatus.UPCOMING,
        moveInDate: { lte: today },
        OR: [{ moveOutDate: null }, { moveOutDate: { gte: today } }],
        leases: {
          some: {
            status: LeaseStatus.ACTIVE,
            startDate: { lte: today },
            endDate: { gte: today },
          },
        },
      },
      select: {
        id: true,
        unitId: true,
        property: { select: { organisationId: true } },
      },
    });

    for (const tenancy of tenancies) {
      await this.prisma.$transaction(async (transaction) => {
        const activated = await transaction.tenancy.updateMany({
          where: {
            id: tenancy.id,
            status: TenancyStatus.UPCOMING,
            moveInDate: { lte: today },
          },
          data: { status: TenancyStatus.ACTIVE },
        });
        if (activated.count !== 1) return;

        if (tenancy.unitId) {
          await transaction.unit.updateMany({
            where: {
              id: tenancy.unitId,
              status: { not: UnitStatus.ARCHIVED },
            },
            data: { status: UnitStatus.OCCUPIED },
          });
        }

        await transaction.auditLog.create({
          data: {
            organisationId: tenancy.property.organisationId,
            action: 'tenancy.activated',
            entityType: 'tenancy',
            entityId: tenancy.id,
          },
        });
      });
    }
  }

  private async enqueueUpcomingRentReminders(now: Date): Promise<void> {
    const reminderDate = new Date(now);
    reminderDate.setUTCHours(0, 0, 0, 0);
    reminderDate.setUTCDate(reminderDate.getUTCDate() + 3);
    const charges = await this.prisma.rentCharge.findMany({
      where: {
        dueDate: { gte: reminderDate, lte: reminderDate },
        balance: { gt: 0 },
        status: { in: ['PENDING', 'PARTIALLY_PAID'] },
        tenancy: {
          is: {
            tenant: { is: { userId: { not: null } } },
          },
        },
      },
      select: {
        id: true,
        period: true,
        balance: true,
        dueDate: true,
        tenancy: {
          select: {
            tenant: {
              select: { userId: true, legalName: true },
            },
            property: {
              select: { name: true, organisationId: true },
            },
            unit: {
              select: { unitNumber: true },
            },
            rentalSpaceLabel: true,
          },
        },
      },
    });

    const reminderDateKey = reminderDate.toISOString().slice(0, 10);
    for (const charge of charges) {
      const userId = charge.tenancy.tenant.userId;
      if (!userId) {
        continue;
      }
      const property = charge.tenancy.property;
      const rentalSpace =
        charge.tenancy.unit?.unitNumber ??
        charge.tenancy.rentalSpaceLabel ??
        'rental space';
      await this.notifications.enqueueEmail({
        userId,
        organisationId: property.organisationId,
        template: 'rent_reminder',
        subject: `Rent due soon for ${property.name}`,
        text: [
          `Hello ${charge.tenancy.tenant.legalName},`,
          '',
          `Your rent balance of RWF ${charge.balance.toFixed(2)} for ${property.name}, ${rentalSpace}, is due on ${charge.dueDate.toISOString().slice(0, 10)}.`,
          `Rent period: ${charge.period}.`,
          '',
          'Please contact your property manager if you have already made this payment.',
        ].join('\n'),
        deduplicationKey: `rent-reminder:${charge.id}:${reminderDateKey}`,
      });
    }
  }
}
