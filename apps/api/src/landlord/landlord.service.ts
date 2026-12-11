import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingCycle,
  DepositStatus,
  DepositTransactionType,
  DeliveryStatus,
  InvoiceStatus,
  InspectionStatus,
  InspectionType,
  LeaseStatus,
  MaintenanceMediaStage,
  MaintenanceStatus,
  MembershipRole,
  MembershipStatus,
  PaymentType,
  Prisma,
  PropertyStatus,
  PropertyType,
  RentChargeStatus,
  SubscriptionStatus,
  TenancyStatus,
  UnitStatus,
} from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  createTenantPaymentReportEmail,
  TenantPaymentReportEmailInput,
} from '../email/tenant-payment-report-email.js';
import {
  createTenantMaintenanceUpdateEmail,
  TenantMaintenanceUpdateEmailInput,
} from '../email/tenant-maintenance-update-email.js';
import { TenantMaintenanceService } from './tenant-maintenance.service.js';
import { applyUnallocatedPaymentCredits } from '../rent-charges/rent-credits.js';
import {
  AssignTenantInput,
  BatchUnitInput,
  ChargeInput,
  DepositTransactionInput,
  ExpenseInput,
  FileEvidenceInput,
  InspectionMediaInput,
  InspectionInput,
  InspectionItemInput,
  InspectionScheduleInput,
  InspectionReportInput,
  InspectionReviewInput,
  CreateInspectionMaintenanceInput,
  LeaseDocumentInput,
  LeaseInput,
  LeaseStatusInput,
  MaintenanceInput,
  MaintenanceUpdateInput,
  MoveOutInput,
  NoticeInput,
  OrganisationSettingsInput,
  PaymentInput,
  PaymentReconciliationInput,
  PropertyOwnerInput,
  PropertyOwnerUpdateInput,
  PropertyInput,
  PropertyUpdateInput,
  ReversalInput,
  TeamInviteInput,
  TeamRoleInput,
  TenancyInput,
  TenantInput,
  TenantUpdateInput,
  SubscriptionPaymentInput,
  UnitInput,
  UnitUpdateInput,
  UtilityInput,
} from './dto/landlord.dto.js';
import { TenantPaymentReportReviewInput } from './dto/tenant-portal.dto.js';
import { assertWholeFrancsIfRwf } from './financial-amount.js';
import { SUBSCRIPTION_ENFORCEMENT_ENABLED } from './subscription-enforcement.js';
import { ensureTrialSubscription } from './trial-subscription.js';
import { ensureLeaseInspection } from './inspection-lifecycle.js';
import {
  notifyLeaseInspectionCreated,
  sendInspectionNotice,
} from './inspection-notifications.js';

const managers = new Set<MembershipRole>([
  MembershipRole.OWNER,
  MembershipRole.ADMIN,
  MembershipRole.MANAGER,
  MembershipRole.ACCOUNTANT,
  MembershipRole.MAINTENANCE_STAFF,
]);

const ownershipManagers = new Set<MembershipRole>([
  MembershipRole.OWNER,
  MembershipRole.ADMIN,
]);

const restrictedAdminGrants = new Set<MembershipRole>([
  MembershipRole.ADMIN,
]);

function assertCanManage(role: MembershipRole | undefined): void {
  if (!role || !managers.has(role)) {
    throw new ForbiddenException('Your organisation role cannot make this change');
  }
}

function assertCanManageOwnership(role: MembershipRole | undefined): void {
  if (!role || !ownershipManagers.has(role)) {
    throw new ForbiddenException('Only organisation owners and administrators can manage property owners');
  }
}

function propertyScopeWhere(
  organisationId: string,
  role?: MembershipRole,
  userId?: string,
): Prisma.PropertyWhereInput {
  return {
    organisationId,
    ...(role === MembershipRole.MANAGER && userId
      ? { assignments: { some: { userId } } }
      : {}),
  };
}

function tenancyPropertyScope(
  organisationId: string,
  role?: MembershipRole,
  userId?: string,
): Prisma.TenancyWhereInput {
  return { property: propertyScopeWhere(organisationId, role, userId) };
}

async function setPropertyAssignments(
  transaction: Prisma.TransactionClient,
  organisationId: string,
  userId: string,
  role: MembershipRole,
  propertyIds: string[],
): Promise<void> {
  const ids = [...new Set(propertyIds)];
  if (role === MembershipRole.MANAGER && ids.length === 0) {
    throw new BadRequestException('Assign at least one property to a property manager');
  }
  if (role !== MembershipRole.MANAGER && ids.length > 0) {
    throw new BadRequestException('Only property managers can receive property assignments');
  }
  if (ids.length > 0) {
    const properties = await transaction.property.findMany({
      where: { organisationId, id: { in: ids } },
      select: { id: true },
    });
    if (properties.length !== ids.length) {
      throw new NotFoundException('One or more assigned properties were not found in this organisation');
    }
  }
  await transaction.propertyAssignment.deleteMany({
    where: { userId, property: { organisationId } },
  });
  if (ids.length > 0) {
    await transaction.propertyAssignment.createMany({
      data: ids.map((propertyId) => ({ propertyId, userId })),
    });
  }
}

function dateOnly(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function rentPeriodBounds(period: string): { start: Date; end: Date } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new BadRequestException('Select a valid rent month');
  }
  const [year, month] = period.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 0)),
  };
}

function rentDueDate(period: string, dueDay: number): Date {
  const [year, month] = period.split('-').map(Number);
  const finalDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(dueDay, finalDay)));
}

function amount(value: string, label = 'Amount', allowZero = false): Prisma.Decimal {
  const parsed = new Prisma.Decimal(value);
  if (!parsed.isFinite() || (allowZero ? parsed.lt(0) : parsed.lte(0))) {
    throw new BadRequestException(`${label} must be ${allowZero ? 'zero or greater' : 'greater than zero'}`);
  }
  return parsed;
}

function addAudit(
  transaction: Prisma.TransactionClient,
  organisationId: string,
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Prisma.InputJsonValue,
) {
  return transaction.auditLog.create({
    data: {
      organisationId,
      userId,
      action,
      entityType,
      entityId,
      metadata,
    },
  });
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function assertHouseUnitDetails(propertyType: PropertyType, unit: UnitInput): void {
  if (
    propertyType === PropertyType.HOUSE &&
    (unit.bedrooms === undefined ||
      unit.bathrooms === undefined ||
      unit.sizeSqm === undefined ||
      !/^\d{1,8}(\.\d{1,2})?$/.test(unit.sizeSqm) ||
      Number(unit.sizeSqm) <= 0)
  ) {
    throw new BadRequestException(
      'House rental spaces require bedrooms, bathrooms and a positive size in square metres',
    );
  }
}

@Injectable()
export class LandlordService {
  private readonly logger = new Logger(LandlordService.name);
  private readonly tenancyStatusSyncs = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    @Optional() private readonly tenantMaintenance?: TenantMaintenanceService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private inspectionNotifications(): NotificationsService {
    if (!this.notifications) {
      throw new ServiceUnavailableException(
        'Inspection notifications are unavailable',
      );
    }
    return this.notifications;
  }

  private async inspectionNotificationContext(
    organisationId: string,
    inspectionId: string,
  ) {
    const inspection = await this.prisma.inspection.findFirst({
      where: { id: inspectionId, unit: { property: { organisationId } } },
      include: {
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
          select: {
            tenant: {
              select: { id: true, userId: true, email: true, legalName: true },
            },
          },
        },
      },
    });
    if (!inspection) throw new NotFoundException('Inspection was not found in this organisation');
    return {
      ...inspection,
      managerUserId:
        inspection.inspectorId ??
        inspection.unit.property.assignments[0]?.userId ??
        inspection.unit.property.organisation.ownerUserId,
    };
  }

  private async notifyTenantOfInspection(
    organisationId: string,
    inspectionId: string,
    event: 'scheduled' | 'report-submitted' | 'reviewed',
  ): Promise<void> {
    const inspection = await this.inspectionNotificationContext(
      organisationId,
      inspectionId,
    );
    const tenant = inspection.tenancy?.tenant;
    if (!tenant) return;
    const scheduledAt = inspection.scheduledAt?.toISOString();
    const isScheduled = event === 'scheduled';
    const isReviewed = event === 'reviewed';
    const message = (isScheduled
      ? `Your ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection for ${inspection.unit.property.name} / ${inspection.unit.unitNumber} is scheduled for ${scheduledAt ?? 'a date to be confirmed'}.`
      : isReviewed
        ? `Your property manager reviewed the ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection report for ${inspection.unit.property.name} / ${inspection.unit.unitNumber}.`
        : `Your property manager submitted the ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection report for ${inspection.unit.property.name} / ${inspection.unit.unitNumber}. Review the findings in your tenant portal.`) +
      (event !== 'reviewed' && inspection.tenantNote?.trim()
        ? `\n\nNote from your property manager: ${inspection.tenantNote.trim()}`
        : '');
    await sendInspectionNotice(
      this.inspectionNotifications(),
      {
        organisationId,
        inspectionId,
        recipient: { userId: tenant.userId, email: tenant.email },
        role: 'tenant',
        template: isScheduled
          ? 'inspection_scheduled'
          : isReviewed
            ? 'inspection_report_reviewed'
            : 'inspection_report_submitted',
        title: isScheduled
          ? 'Inspection scheduled'
          : isReviewed
            ? 'Inspection report reviewed'
            : 'Inspection report submitted',
        message,
        actionLabel: isScheduled ? 'View inspection' : 'Review report',
        actionUrl: `/tenant-portal?inspection=${inspectionId}`,
        deduplicationKey: isScheduled
          ? `inspection:${inspectionId}:scheduled:${scheduledAt ?? 'unknown'}`
          : `inspection:${inspectionId}:${event}`,
      },
    );
  }

  private async notifyManagerOfInspection(
    organisationId: string,
    inspectionId: string,
  ): Promise<void> {
    const inspection = await this.inspectionNotificationContext(
      organisationId,
      inspectionId,
    );
    const tenantName = inspection.tenancy?.tenant.legalName ?? 'the tenant';
    await sendInspectionNotice(this.inspectionNotifications(), {
      organisationId,
      inspectionId,
      recipient: { userId: inspection.managerUserId, email: null },
      role: 'manager',
      template: 'inspection_assigned',
      title: 'New inspection assigned',
      message: `A ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection for ${tenantName} at ${inspection.unit.property.name} / ${inspection.unit.unitNumber} is assigned to you.`,
      actionLabel: 'View inspection',
      actionUrl: `/dashboard?section=Inspections&inspection=${inspectionId}`,
      deduplicationKey: `inspection:${inspectionId}:created`,
    });
  }

  private async notifyTenantPaymentReport(
    reportId: string,
    tenantEmail: string | null | undefined,
    input: Omit<TenantPaymentReportEmailInput, 'tenantPortalUrl'>,
  ): Promise<boolean> {
    const recipient = tenantEmail?.trim();
    if (!recipient) {
      this.logger.warn(
        `Payment report ${reportId} was updated, but its tenant has no email address`,
      );
      return false;
    }

    try {
      const base =
        this.config.get<string>('WEB_APP_URL')?.trim() ||
        this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
      const tenantPortalUrl = new URL('/tenant-portal', base).toString();
      const message = createTenantPaymentReportEmail({
        ...input,
        tenantPortalUrl,
      });
      await this.email.send(
        recipient,
        message.subject,
        message.text,
        message.html,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Payment report ${reportId} was updated, but its tenant email could not be sent: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  private async notifyTenantMaintenanceUpdate(
    requestId: string,
    tenantEmail: string | null | undefined,
    input: Omit<TenantMaintenanceUpdateEmailInput, 'tenantPortalUrl'>,
  ): Promise<boolean> {
    const recipient = tenantEmail?.trim();
    if (!recipient) {
      this.logger.warn(
        `Maintenance request ${requestId} was updated, but its tenant has no email address`,
      );
      return false;
    }

    try {
      const base =
        this.config.get<string>('WEB_APP_URL')?.trim() ||
        this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
      const tenantPortalUrl = new URL('/tenant-portal', base).toString();
      const message = createTenantMaintenanceUpdateEmail({
        ...input,
        tenantPortalUrl,
      });
      await this.email.send(
        recipient,
        message.subject,
        message.text,
        message.html,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Maintenance request ${requestId} was updated, but its tenant email could not be sent: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  private syncTenancyStatuses(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ): Promise<void> {
    const syncKey = `${organisationId}:${role ?? ''}:${userId ?? ''}`;
    const existingSync = this.tenancyStatusSyncs.get(syncKey);
    if (existingSync) return existingSync;

    const today = dateOnly(new Date().toISOString());
    const tenancyScope = tenancyPropertyScope(organisationId, role, userId);
    const sync = this.prisma.$transaction(async (transaction) => {
      const endedTenancies = await transaction.tenancy.findMany({
        where: {
          ...tenancyScope,
          status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
          moveOutDate: { lte: today },
        },
        select: { id: true, unitId: true },
      });
      const activeTenancies = await transaction.tenancy.findMany({
        where: {
          ...tenancyScope,
          status: TenancyStatus.UPCOMING,
          moveInDate: { lte: today },
          OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }],
        },
        select: { id: true, unitId: true },
      });

      const endedIds = endedTenancies.map(({ id }) => id);
      if (endedIds.length > 0) {
        await transaction.tenancy.updateMany({
          where: { id: { in: endedIds } },
          data: { status: TenancyStatus.ENDED },
        });
        await transaction.lease.updateMany({
          where: { tenancyId: { in: endedIds }, status: LeaseStatus.ACTIVE },
          data: {
            status: LeaseStatus.TERMINATED,
            terminatedAt: new Date(),
            terminationReason: 'Tenancy move-out date reached',
          },
        });
      }

      const activeIds = activeTenancies.map(({ id }) => id);
      if (activeIds.length > 0) {
        await transaction.tenancy.updateMany({
          where: { id: { in: activeIds }, status: TenancyStatus.UPCOMING },
          data: { status: TenancyStatus.ACTIVE },
        });
      }

      const affectedUnitIds = new Set([
        ...endedTenancies.map(({ unitId }) => unitId),
        ...activeTenancies.map(({ unitId }) => unitId),
      ].filter((unitId): unitId is string => unitId !== null));
      if (affectedUnitIds.size > 0) {
        const currentTenancies = await transaction.tenancy.findMany({
          where: {
            unitId: { in: [...affectedUnitIds] },
            status: TenancyStatus.ACTIVE,
            moveInDate: { lte: today },
            OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }],
          },
          select: { unitId: true },
        });
        const occupiedUnitIds = new Set(
          currentTenancies
            .map(({ unitId }) => unitId)
            .filter((unitId): unitId is string => unitId !== null),
        );
        const availableUnitIds = [...affectedUnitIds].filter((id) => !occupiedUnitIds.has(id));
        if (occupiedUnitIds.size > 0) {
          await transaction.unit.updateMany({
            where: {
              id: { in: [...occupiedUnitIds] },
              status: { not: UnitStatus.ARCHIVED },
            },
            data: { status: UnitStatus.OCCUPIED },
          });
        }
        if (availableUnitIds.length > 0) {
          await transaction.unit.updateMany({
            where: {
              id: { in: availableUnitIds },
              status: UnitStatus.OCCUPIED,
            },
            data: { status: UnitStatus.AVAILABLE },
          });
        }
      }
    }, { maxWait: 10_000, timeout: 20_000 });

    this.tenancyStatusSyncs.set(syncKey, sync);
    void sync.then(
      () => {
        if (this.tenancyStatusSyncs.get(syncKey) === sync) {
          this.tenancyStatusSyncs.delete(syncKey);
        }
      },
      () => {
        if (this.tenancyStatusSyncs.get(syncKey) === sync) {
          this.tenancyStatusSyncs.delete(syncKey);
        }
      },
    );
    return sync;
  }

  async dashboardActivity(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    const assignedPropertyIds =
      role === MembershipRole.MANAGER && userId
        ? (
            await this.prisma.propertyAssignment.findMany({
              where: { userId, property: { organisationId } },
              select: { propertyId: true },
            })
          ).map(({ propertyId }) => propertyId)
        : undefined;

    return {
      recentActivity: await this.prisma.auditLog.findMany({
        where:
          role === MembershipRole.MANAGER
            ? {
                organisationId,
                entityType: 'property',
                entityId: { in: assignedPropertyIds ?? [] },
              }
            : { organisationId },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    };
  }

  async dashboard(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    await this.prisma.$transaction((transaction) =>
      ensureTrialSubscription(transaction, organisationId),
    );
    await this.syncTenancyStatuses(organisationId, role, userId);
    const recentActivityRequest = this.dashboardActivity(
      organisationId,
      role,
      userId,
    );
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [
      properties,
      unitCounts,
      tenantCount,
      activeTenancies,
      outstanding,
      rentThisMonth,
      paymentThisMonth,
      expensesThisMonth,
      upcomingLeases,
      openMaintenance,
      recentAudit,
      monthlyCollections,
    ] = await Promise.all([
      this.prisma.property.count({
        where: { ...propertyScopeWhere(organisationId, role, userId), status: 'ACTIVE' },
      }),
      this.prisma.unit.groupBy({
        by: ['status'],
        where: { property: propertyScopeWhere(organisationId, role, userId) },
        _count: { _all: true },
      }),
      this.prisma.tenant.count({
        where: {
          organisationId,
          archivedAt: null,
          ...(role === MembershipRole.MANAGER
            ? {
                tenancies: {
                  some: {
                    unit: {
                      property: propertyScopeWhere(organisationId, role, userId),
                    },
                  },
                },
              }
            : {}),
        },
      }),
      this.prisma.tenancy.count({
        where: {
          ...tenancyPropertyScope(organisationId, role, userId),
          status: TenancyStatus.ACTIVE,
        },
      }),
      this.prisma.rentCharge.aggregate({
        where: {
          tenancy: tenancyPropertyScope(organisationId, role, userId),
          status: { in: [RentChargeStatus.PENDING, RentChargeStatus.PARTIALLY_PAID, RentChargeStatus.OVERDUE] },
        },
        _sum: { balance: true },
      }),
      this.prisma.rentCharge.aggregate({
        where: {
          tenancy: tenancyPropertyScope(organisationId, role, userId),
          dueDate: { gte: monthStart },
          status: { not: RentChargeStatus.VOID },
        },
        _sum: { amount: true },
      }),
      this.prisma.payment.aggregate({
        where: {
          organisationId,
          reversedAt: null,
          receivedAt: { gte: monthStart },
          ...(role === MembershipRole.MANAGER
            ? {
                allocations: {
                  some: {
                    rentCharge: {
                      tenancy: tenancyPropertyScope(organisationId, role, userId),
                    },
                  },
                },
              }
            : {}),
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          property: propertyScopeWhere(organisationId, role, userId),
          reversedAt: null,
          date: { gte: monthStart },
        },
        _sum: { amount: true },
      }),
      this.prisma.lease.findMany({
        where: {
          tenancy: tenancyPropertyScope(organisationId, role, userId),
          status: LeaseStatus.ACTIVE,
          endDate: { gte: now, lte: new Date(now.getTime() + 60 * 86400000) },
        },
        select: {
          id: true,
          endDate: true,
          tenancy: { select: { tenant: { select: { legalName: true } }, unit: { select: { unitNumber: true, property: { select: { name: true } } } } } },
        },
        orderBy: { endDate: 'asc' },
        take: 8,
      }),
      this.prisma.maintenanceRequest.count({
        where: {
          unit: { property: propertyScopeWhere(organisationId, role, userId) },
          status: { notIn: [MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED] },
        },
      }),
      recentActivityRequest.then(({ recentActivity }) => recentActivity),
      role === MembershipRole.MANAGER
        ? Promise.resolve([])
        : this.prisma.$queryRaw<Array<{ month: Date; collected: Prisma.Decimal }>>(
        Prisma.sql`
          SELECT date_trunc('month', "received_at") AS month, SUM(amount) AS collected
          FROM payments
          WHERE organisation_id = ${organisationId}::uuid
            AND reversed_at IS NULL
            AND received_at >= ${new Date(Date.UTC(now.getUTCFullYear(), 0, 1))}
            AND received_at < ${new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1))}
          GROUP BY 1
          ORDER BY 1
        `,
      ),
    ]);

    const byStatus = Object.fromEntries(
      unitCounts.map((entry) => [entry.status, entry._count._all]),
    ) as Record<string, number>;
    return {
      summary: {
        properties,
        units: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
        occupiedUnits: byStatus.OCCUPIED ?? 0,
        availableUnits: byStatus.AVAILABLE ?? 0,
        tenants: tenantCount,
        activeTenancies,
        outstandingRent: outstanding._sum.balance?.toString() ?? '0',
        rentDueThisMonth: rentThisMonth._sum.amount?.toString() ?? '0',
        paymentsThisMonth: paymentThisMonth._sum.amount?.toString() ?? '0',
        expensesThisMonth: expensesThisMonth._sum.amount?.toString() ?? '0',
        openMaintenance,
      },
      upcomingLeases,
      recentActivity: recentAudit,
      monthlyCollections: monthlyCollections.map(({ month, collected }) => ({
        month: month.toISOString().slice(0, 7),
        collected: collected.toString(),
      })),
    };
  }

  async listProperties(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    return {
      properties: await this.prisma.property.findMany({
        where: propertyScopeWhere(organisationId, role, userId),
        select: {
          id: true,
          name: true,
          type: true,
          address: true,
          description: true,
          photoFileId: true,
          status: true,
          createdAt: true,
          propertyOwner:
            role === MembershipRole.ACCOUNTANT
              ? false
              : { select: { id: true, name: true, email: true, phone: true } },
          _count: { select: { units: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    };
  }

  async listPropertyOwners(organisationId: string) {
    return {
      owners: await this.prisma.propertyOwner.findMany({
        where: { organisationId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          _count: { select: { properties: true } },
        },
        orderBy: { name: 'asc' },
      }),
    };
  }

  async createPropertyOwner(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: PropertyOwnerInput,
  ) {
    assertCanManageOwnership(role);
    try {
      const owner = await this.prisma.$transaction(async (transaction) => {
        const created = await transaction.propertyOwner.create({
          data: {
            organisationId,
            name: input.name.trim(),
            email: input.email?.trim().toLowerCase() || null,
            phone: input.phone?.trim() || null,
          },
        });
        await addAudit(transaction, organisationId, userId, 'property_owner.created', 'property_owner', created.id);
        return created;
      });
      return { owner };
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('A property owner with this email already exists in the organisation');
      }
      throw error;
    }
  }

  async updatePropertyOwner(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    ownerId: string,
    input: PropertyOwnerUpdateInput,
  ) {
    assertCanManageOwnership(role);
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('Provide at least one property owner field to update');
    }
    try {
      const owner = await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.propertyOwner.findFirst({
          where: { id: ownerId, organisationId },
          select: { id: true },
        });
        if (!existing) throw new NotFoundException('Property owner was not found in this organisation');
        const updated = await transaction.propertyOwner.update({
          where: { id: ownerId },
          data: {
            name: input.name?.trim(),
            email: input.email === undefined ? undefined : input.email?.trim().toLowerCase() || null,
            phone: input.phone === undefined ? undefined : input.phone?.trim() || null,
          },
        });
        await addAudit(transaction, organisationId, userId, 'property_owner.updated', 'property_owner', ownerId, {
          changedFields: Object.keys(input),
        });
        return updated;
      });
      return { owner };
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('A property owner with this email already exists in the organisation');
      }
      throw error;
    }
  }

  async createProperty(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: PropertyInput,
  ) {
    assertCanManage(role);
    if (role === MembershipRole.MANAGER && input.propertyOwnerId) {
      throw new ForbiddenException('Only owners and administrators can assign property ownership');
    }
    if (input.type === PropertyType.HOUSE && (input.units?.length ?? 0) > 1) {
      throw new BadRequestException('A house can only have one Main Residence rental space');
    }
    input.units?.forEach((unit) => assertHouseUnitDetails(input.type, unit));
    if (input.propertyOwnerId) {
      const owner = await this.prisma.propertyOwner.findFirst({
        where: { id: input.propertyOwnerId, organisationId },
        select: { id: true },
      });
      if (!owner) throw new NotFoundException('Property owner was not found in this organisation');
    }
    const result = await this.prisma.$transaction(async (transaction) => {
      if (input.units?.length) {
        await assertWholeFrancsIfRwf(
          transaction,
          organisationId,
          input.units.flatMap((unit) => [unit.rentAmount, unit.depositAmount]),
        );
      }
      if (input.photoFileId) {
        const photo = await transaction.storedFile.findFirst({
          where: {
            id: input.photoFileId,
            organisationId,
            uploadStatus: 'UPLOADED',
            mimeType: { startsWith: 'image/' },
          },
          select: { id: true },
        });
        if (!photo) throw new BadRequestException('Select a successfully uploaded image for the property photo');
      }
      const created = await transaction.property.create({
        data: {
          organisationId,
          propertyOwnerId: input.propertyOwnerId,
          photoFileId: input.photoFileId,
          name: input.name.trim(),
          type: input.type,
          address: input.address.trim(),
          description: input.description?.trim() || null,
          status: input.status ?? PropertyStatus.ACTIVE,
        },
      });
      if (role === MembershipRole.MANAGER) {
        await transaction.propertyAssignment.create({
          data: { propertyId: created.id, userId },
        });
      }
      await addAudit(transaction, organisationId, userId, 'property.created', 'property', created.id);
      const units: Prisma.UnitGetPayload<object>[] = [];
      if (input.units?.length) {
        if (SUBSCRIPTION_ENFORCEMENT_ENABLED) {
          await ensureTrialSubscription(transaction, organisationId);
          const subscription = await transaction.subscription.findUniqueOrThrow({
            where: { organisationId },
            include: { plan: { select: { unitLimit: true } } },
          });
          const activeUnitCount = await transaction.unit.count({
            where: {
              property: { organisationId },
              status: { not: UnitStatus.ARCHIVED },
            },
          });
          const requestedUnitCount = input.units.length;
          if (subscription.status === SubscriptionStatus.EXPIRED) {
            throw new ForbiddenException('Your trial has expired. Select a plan to add more units.');
          }
          if (
            subscription.plan.unitLimit !== null &&
            activeUnitCount + requestedUnitCount > subscription.plan.unitLimit
          ) {
            throw new ForbiddenException(
              `Your current plan allows up to ${subscription.plan.unitLimit} active units`,
            );
          }
        }

        for (const unitInput of input.units) {
          const unit = await transaction.unit.create({
            data: {
              propertyId: created.id,
              unitNumber: unitInput.unitNumber.trim(),
              floor: unitInput.floor?.trim() || null,
              bedrooms: unitInput.bedrooms,
              bathrooms: unitInput.bathrooms,
              sizeSqm: unitInput.sizeSqm === undefined ? null : new Prisma.Decimal(unitInput.sizeSqm),
              utilityArrangement: unitInput.utilityArrangement?.trim() || null,
              rentAmount: amount(unitInput.rentAmount, 'Rent'),
              depositAmount: new Prisma.Decimal(unitInput.depositAmount),
              status: UnitStatus.AVAILABLE,
            },
          });
          units.push(unit);
          await addAudit(transaction, organisationId, userId, 'unit.created', 'unit', unit.id);
        }
      }
      return { property: created, units };
    }, input.units?.length
      ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      : undefined);
    return result;
  }

  async updateProperty(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    propertyId: string,
    input: PropertyUpdateInput,
  ) {
    assertCanManage(role);
    if (Object.keys(input).length === 0) throw new BadRequestException('Provide at least one property field to update');
    if (
      role === MembershipRole.MANAGER &&
      input.propertyOwnerId !== undefined
    ) {
      throw new ForbiddenException('Only owners and administrators can change property ownership');
    }
    if (input.propertyOwnerId) {
      const owner = await this.prisma.propertyOwner.findFirst({
        where: { id: input.propertyOwnerId, organisationId },
        select: { id: true },
      });
      if (!owner) throw new NotFoundException('Property owner was not found in this organisation');
    }
    const property = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.property.findFirst({
        where: {
          id: propertyId,
          ...propertyScopeWhere(organisationId, role, userId),
        },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException('Property was not found in this organisation');
      if (input.photoFileId) {
        const photo = await transaction.storedFile.findFirst({
          where: {
            id: input.photoFileId,
            organisationId,
            uploadStatus: 'UPLOADED',
            mimeType: { startsWith: 'image/' },
          },
          select: { id: true },
        });
        if (!photo) throw new BadRequestException('Select a successfully uploaded image for the property photo');
      }
      if (input.status === 'ARCHIVED') {
        const activeTenancy = await transaction.tenancy.findFirst({
          where: {
            unit: { propertyId },
            status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
          },
          select: { id: true },
        });
        if (activeTenancy) throw new ConflictException('Move out active tenants before archiving this property');
      }
      const updated = await transaction.property.update({
        where: { id: propertyId },
        data: {
          name: input.name?.trim(),
          type: input.type,
          address: input.address?.trim(),
          description: input.description === undefined ? undefined : input.description.trim() || null,
          propertyOwnerId: input.propertyOwnerId === undefined ? undefined : input.propertyOwnerId,
          photoFileId: input.photoFileId,
          status: input.status,
        },
      });
      await addAudit(transaction, organisationId, userId, 'property.updated', 'property', propertyId, {
        changedFields: Object.keys(input),
      });
      return updated;
    });
    return { property };
  }

  async listUnits(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    await this.syncTenancyStatuses(organisationId, role, userId);
    const today = dateOnly(new Date().toISOString());
    return {
      units: await this.prisma.unit.findMany({
        where: { property: propertyScopeWhere(organisationId, role, userId) },
        include: {
          property: { select: { id: true, name: true } },
          tenancies: {
            where: {
              status: TenancyStatus.ACTIVE,
              moveInDate: { lte: today },
              OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }],
            },
            select: { id: true, tenant: { select: { id: true, legalName: true } } },
            take: 1,
          },
        },
        orderBy: [{ property: { name: 'asc' } }, { unitNumber: 'asc' }],
      }),
    };
  }

  async createUnit(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    propertyId: string,
    input: UnitInput,
  ) {
    assertCanManage(role);
    const property = await this.prisma.property.findFirst({
      where: {
        id: propertyId,
        ...propertyScopeWhere(organisationId, role, userId),
      },
      select: { id: true, type: true },
    });
    if (!property) throw new NotFoundException('Property was not found in this organisation');
    assertHouseUnitDetails(property.type, input);

    try {
      const unit = await this.prisma.$transaction(async (transaction) => {
        if (property.type === PropertyType.HOUSE) {
          const existingUnit = await transaction.unit.findFirst({
            where: { propertyId, status: { not: UnitStatus.ARCHIVED } },
            select: { id: true },
          });
          if (existingUnit) {
            throw new ConflictException(
              'A house can only have one active Main Residence unit',
            );
          }
        }
        await assertWholeFrancsIfRwf(
          transaction,
          organisationId,
          [input.rentAmount, input.depositAmount],
        );
        if (SUBSCRIPTION_ENFORCEMENT_ENABLED) {
          await ensureTrialSubscription(transaction, organisationId);
          const subscription = await transaction.subscription.findUniqueOrThrow({
            where: { organisationId },
            include: { plan: { select: { unitLimit: true } } },
          });
          const activeUnitCount = await transaction.unit.count({
            where: {
              property: { organisationId },
              status: { not: UnitStatus.ARCHIVED },
            },
          });
          if (subscription.status === SubscriptionStatus.EXPIRED) {
            throw new ForbiddenException('Your trial has expired. Select a plan to add more units.');
          }
          if (
            subscription.plan.unitLimit !== null &&
            activeUnitCount >= subscription.plan.unitLimit
          ) {
            throw new ForbiddenException(
              `Your current plan allows up to ${subscription.plan.unitLimit} active units`,
            );
          }
        }

        const created = await transaction.unit.create({
          data: {
            propertyId,
            unitNumber: input.unitNumber.trim(),
            floor: input.floor?.trim() || null,
            bedrooms: input.bedrooms,
            bathrooms: input.bathrooms,
            sizeSqm: input.sizeSqm === undefined ? null : new Prisma.Decimal(input.sizeSqm),
            utilityArrangement: input.utilityArrangement?.trim() || null,
            rentAmount: amount(input.rentAmount, 'Rent'),
            depositAmount: new Prisma.Decimal(input.depositAmount),
            status: input.status,
          },
        });
        await addAudit(transaction, organisationId, userId, 'unit.created', 'unit', created.id);
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { unit };
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('That unit number already exists at this property');
      throw error;
    }
  }

  async createUnits(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    propertyId: string,
    input: BatchUnitInput,
  ) {
    assertCanManage(role);
    if (!input.units.length) throw new BadRequestException('Add at least one unit');
    const unitNumbers = input.units.map((unit) => unit.unitNumber.trim().toLowerCase());
    if (new Set(unitNumbers).size !== unitNumbers.length) {
      throw new BadRequestException('Each unit in the batch must have a unique unit number');
    }
    const property = await this.prisma.property.findFirst({
      where: {
        id: propertyId,
        ...propertyScopeWhere(organisationId, role, userId),
      },
      select: { id: true, type: true },
    });
    if (!property) throw new NotFoundException('Property was not found in this organisation');
    if (property.type === PropertyType.HOUSE && input.units.length > 1) {
      throw new BadRequestException('A house can only have one Main Residence rental space');
    }
    input.units.forEach((unit) => assertHouseUnitDetails(property.type, unit));

    try {
      const units = await this.prisma.$transaction(async (transaction) => {
        if (property.type === PropertyType.HOUSE) {
          const existingUnit = await transaction.unit.findFirst({
            where: { propertyId, status: { not: UnitStatus.ARCHIVED } },
            select: { id: true },
          });
          if (existingUnit) {
            throw new ConflictException(
              'A house can only have one active Main Residence unit',
            );
          }
        }
        await assertWholeFrancsIfRwf(
          transaction,
          organisationId,
          input.units.flatMap((unit) => [unit.rentAmount, unit.depositAmount]),
        );
        if (SUBSCRIPTION_ENFORCEMENT_ENABLED) {
          await ensureTrialSubscription(transaction, organisationId);
          const subscription = await transaction.subscription.findUniqueOrThrow({
            where: { organisationId },
            include: { plan: { select: { unitLimit: true } } },
          });
          const activeUnitCount = await transaction.unit.count({
            where: {
              property: { organisationId },
              status: { not: UnitStatus.ARCHIVED },
            },
          });
          if (subscription.status === SubscriptionStatus.EXPIRED) {
            throw new ForbiddenException('Your trial has expired. Select a plan to add more units.');
          }
          if (
            subscription.plan.unitLimit !== null &&
            activeUnitCount + input.units.length > subscription.plan.unitLimit
          ) {
            throw new ForbiddenException(
              `Your current plan allows up to ${subscription.plan.unitLimit} active units`,
            );
          }
        }

        const createdUnits = [];
        for (const unit of input.units) {
          const created = await transaction.unit.create({
            data: {
              propertyId,
              unitNumber: unit.unitNumber.trim(),
              floor: unit.floor?.trim() || null,
              bedrooms: unit.bedrooms,
              bathrooms: unit.bathrooms,
              sizeSqm: unit.sizeSqm === undefined ? null : new Prisma.Decimal(unit.sizeSqm),
              utilityArrangement: unit.utilityArrangement?.trim() || null,
              rentAmount: amount(unit.rentAmount, 'Rent'),
              depositAmount: new Prisma.Decimal(unit.depositAmount),
              status: unit.status ?? UnitStatus.AVAILABLE,
            },
          });
          await addAudit(transaction, organisationId, userId, 'unit.created', 'unit', created.id);
          createdUnits.push(created);
        }
        return createdUnits;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { units };
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('A unit number already exists at this property');
      }
      throw error;
    }
  }

  async assignTenantToUnit(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    unitId: string,
    input: AssignTenantInput,
  ) {
    assertCanManage(role);
    if (input.rentReceived && !input.paymentMethod) {
      throw new BadRequestException('Select a payment channel for rent received');
    }
    const moveInDate = dateOnly(input.moveInDate);
    const leaseExpiryDate = dateOnly(input.leaseExpiryDate);
    if (leaseExpiryDate < moveInDate) {
      throw new BadRequestException('Lease expiry cannot be before move-in');
    }
    if (input.dueDay > 28) throw new BadRequestException('Rent due day must be between 1 and 28');

    const result = await this.prisma.$transaction(async (transaction) => {
      await assertWholeFrancsIfRwf(transaction, organisationId, [
        input.rentAmount,
        input.depositAmount,
      ]);
      const unit = await transaction.unit.findFirst({
        where: {
          id: unitId,
          property: propertyScopeWhere(organisationId, role, userId),
        },
        select: {
          id: true,
          propertyId: true,
          status: true,
        },
      });
      if (!unit) throw new NotFoundException('Unit was not found in this organisation');
      if (unit.status === UnitStatus.ARCHIVED || unit.status === UnitStatus.UNAVAILABLE) {
        throw new ConflictException('This unit is not available for a tenancy');
      }

      const conflictingTenancy = await transaction.tenancy.findFirst({
        where: {
          unitId,
          status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
          moveInDate: { lte: leaseExpiryDate },
          OR: [{ moveOutDate: null }, { moveOutDate: { gte: moveInDate } }],
        },
        select: { id: true },
      });
      if (conflictingTenancy) {
        throw new ConflictException('This unit already has a tenancy during those dates');
      }

      const rentAmount = amount(input.rentAmount, 'Rent');
      const depositAmount = new Prisma.Decimal(input.depositAmount);
      if (!depositAmount.isFinite() || depositAmount.lt(0)) {
        throw new BadRequestException('Deposit must be zero or greater');
      }
      const today = dateOnly(new Date().toISOString());
      const tenancyStatus = moveInDate > today
        ? TenancyStatus.UPCOMING
        : TenancyStatus.ACTIVE;
      const tenant = await transaction.tenant.create({
        data: {
          organisationId,
          legalName: input.legalName.trim(),
          phone: input.phone.trim(),
        },
      });
      const tenancy = await transaction.tenancy.create({
        data: {
          tenantId: tenant.id,
          propertyId: unit.propertyId,
          unitId: unit.id,
          moveInDate,
          moveOutDate: leaseExpiryDate,
          status: tenancyStatus,
          deposit: {
            create: {
              requiredAmount: depositAmount,
              receivedAmount: input.depositReceived ? depositAmount : new Prisma.Decimal(0),
              heldBalance: input.depositReceived ? depositAmount : new Prisma.Decimal(0),
              status: input.depositReceived && !depositAmount.isZero()
                ? DepositStatus.HELD
                : DepositStatus.NOT_RECEIVED,
            },
          },
        },
        include: { deposit: true },
      });
      const signedAt = new Date();
      const lease = await transaction.lease.create({
        data: {
          tenancyId: tenancy.id,
          startDate: moveInDate,
          endDate: leaseExpiryDate,
          rentAmount,
          dueDay: moveInDate.getUTCDate(),
          status: LeaseStatus.ACTIVE,
          signedAt,
        },
      });
      const period = input.moveInDate.slice(0, 7);
      const dueDate = dateOnly(input.moveInDate);
      const charge = await transaction.rentCharge.create({
        data: {
          tenancyId: tenancy.id,
          period,
          dueDate,
          amount: rentAmount,
          balance: input.rentReceived ? new Prisma.Decimal(0) : rentAmount,
          status: input.rentReceived
            ? RentChargeStatus.PAID
            : dueDate < today
              ? RentChargeStatus.OVERDUE
              : RentChargeStatus.PENDING,
        },
      });

      let payment: { id: string } | null = null;
      if (input.rentReceived) {
        payment = await transaction.payment.create({
          data: {
            organisationId,
            tenantId: tenant.id,
            tenancyId: tenancy.id,
            amount: rentAmount,
            method: input.paymentMethod!,
            reference: input.reference?.trim() || null,
            receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
            recordedBy: userId,
            allocations: {
              create: {
                rentChargeId: charge.id,
                allocatedAmount: rentAmount,
              },
            },
          },
        });
        await addAudit(
          transaction,
          organisationId,
          userId,
          'payment.recorded',
          'payment',
          payment.id,
          { amount: rentAmount.toString(), allocationCount: 1, manualRecord: true },
        );
      }
      if (input.depositReceived && !depositAmount.isZero()) {
        await transaction.depositTransaction.create({
          data: {
            depositId: tenancy.deposit!.id,
            type: DepositTransactionType.RECEIPT,
            amount: depositAmount,
            date: input.receivedAt ? dateOnly(input.receivedAt) : today,
            reason: 'Security deposit received during tenant assignment',
            recordedBy: userId,
          },
        });
        await addAudit(
          transaction,
          organisationId,
          userId,
          'deposit.transaction_recorded',
          'deposit',
          tenancy.deposit!.id,
          { transactionType: DepositTransactionType.RECEIPT, amount: depositAmount.toString() },
        );
      }
      if (tenancyStatus === TenancyStatus.ACTIVE) {
        await transaction.unit.update({
          where: { id: unit.id },
          data: { status: UnitStatus.OCCUPIED },
        });
      }

      await addAudit(transaction, organisationId, userId, 'tenant.created', 'tenant', tenant.id);
      await addAudit(transaction, organisationId, userId, 'tenancy.created', 'tenancy', tenancy.id);
      await addAudit(transaction, organisationId, userId, 'lease.created', 'lease', lease.id);
      await addAudit(transaction, organisationId, userId, 'rent_charge.created', 'rent_charge', charge.id);
      return { tenant, tenancy, lease, charge, payment };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return result;
  }

  async updateUnit(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    unitId: string,
    input: UnitUpdateInput,
  ) {
    assertCanManage(role);
    if (Object.keys(input).length === 0) throw new BadRequestException('Provide at least one unit field to update');
    if (input.status === UnitStatus.OCCUPIED) {
      throw new BadRequestException('Unit occupancy is managed by its active tenancy');
    }
    try {
      const unit = await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.unit.findFirst({
          where: {
            id: unitId,
            property: propertyScopeWhere(organisationId, role, userId),
          },
          select: { id: true, status: true },
        });
        if (!existing) throw new NotFoundException('Unit was not found in this organisation');
        if (
          SUBSCRIPTION_ENFORCEMENT_ENABLED &&
          existing.status === UnitStatus.ARCHIVED &&
          input.status &&
          input.status !== UnitStatus.ARCHIVED
        ) {
          await ensureTrialSubscription(transaction, organisationId);
          const subscription = await transaction.subscription.findUniqueOrThrow({
            where: { organisationId },
            include: { plan: { select: { unitLimit: true } } },
          });
          const activeUnitCount = await transaction.unit.count({
            where: {
              property: { organisationId },
              status: { not: UnitStatus.ARCHIVED },
            },
          });
          if (
            subscription.plan.unitLimit !== null &&
            activeUnitCount >= subscription.plan.unitLimit
          ) {
            throw new ForbiddenException(
              `Your current plan allows up to ${subscription.plan.unitLimit} active units`,
            );
          }
        }
        if (input.status) {
          const currentTenancy = await transaction.tenancy.findFirst({
            where: {
              unitId,
              status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
            },
            select: { id: true },
          });
          if (currentTenancy && input.status !== existing.status) {
            throw new ConflictException('A unit with a current tenancy cannot change availability status');
          }
        }
        await assertWholeFrancsIfRwf(
          transaction,
          organisationId,
          [input.rentAmount, input.depositAmount],
        );
        const updated = await transaction.unit.update({
          where: { id: unitId },
          data: {
            unitNumber: input.unitNumber?.trim(),
            floor: input.floor === undefined ? undefined : input.floor.trim() || null,
            rentAmount: input.rentAmount ? amount(input.rentAmount, 'Rent') : undefined,
            depositAmount: input.depositAmount ? new Prisma.Decimal(input.depositAmount) : undefined,
            bedrooms: input.bedrooms,
            bathrooms: input.bathrooms,
            sizeSqm: input.sizeSqm === undefined ? undefined : new Prisma.Decimal(input.sizeSqm),
            utilityArrangement: input.utilityArrangement?.trim(),
            status: input.status,
          },
        });
        await addAudit(transaction, organisationId, userId, 'unit.updated', 'unit', unitId, {
          changedFields: Object.keys(input),
        });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { unit };
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('That unit number already exists at this property');
      throw error;
    }
  }

  async archiveUnit(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    unitId: string,
  ) {
    if (role !== MembershipRole.ADMIN) {
      throw new ForbiddenException('Only administrators can archive units');
    }
    await this.syncTenancyStatuses(organisationId, role, userId);
    const today = dateOnly(new Date().toISOString());
    return this.prisma.$transaction(async (transaction) => {
      const unit = await transaction.unit.findFirst({
        where: { id: unitId, property: { organisationId } },
        select: { id: true, status: true },
      });
      if (!unit) throw new NotFoundException('Unit was not found in this organisation');
      if (unit.status === UnitStatus.ARCHIVED) {
        throw new ConflictException('This unit is already archived');
      }
      const tenancy = await transaction.tenancy.findFirst({
        where: {
          unitId,
          OR: [
            {
              status: TenancyStatus.UPCOMING,
              moveInDate: { gt: today },
            },
            {
              status: TenancyStatus.ACTIVE,
              moveInDate: { lte: today },
              AND: [{ OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }] }],
            },
          ],
        },
        select: { id: true },
      });
      if (tenancy) {
        throw new ConflictException('Move out current and scheduled tenants before archiving this unit');
      }
      const archived = await transaction.unit.update({
        where: { id: unitId },
        data: { status: UnitStatus.ARCHIVED },
      });
      await addAudit(transaction, organisationId, userId, 'unit.archived', 'unit', unitId);
      return { unit: archived };
    });
  }

  async listTenants(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    await this.syncTenancyStatuses(organisationId, role, userId);
    const today = dateOnly(new Date().toISOString());
    return {
      tenants: await this.prisma.tenant.findMany({
        where: {
          organisationId,
          ...(role === MembershipRole.MANAGER
            ? {
                tenancies: {
                  some: {
                    unit: {
                      property: propertyScopeWhere(organisationId, role, userId),
                    },
                  },
                },
              }
            : {}),
        },
        select: {
          id: true,
          organisationId: role !== MembershipRole.ACCOUNTANT,
          userId: role !== MembershipRole.ACCOUNTANT,
          legalName: true,
          profilePhotoFileId: role !== MembershipRole.ACCOUNTANT,
          phone: role !== MembershipRole.ACCOUNTANT,
          email: role !== MembershipRole.ACCOUNTANT,
          emergencyContactName: role !== MembershipRole.ACCOUNTANT,
          emergencyContactPhone: role !== MembershipRole.ACCOUNTANT,
          createdAt: role !== MembershipRole.ACCOUNTANT,
          updatedAt: role !== MembershipRole.ACCOUNTANT,
          tenancies: {
            where: {
              status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
              OR: [
                { status: TenancyStatus.UPCOMING, moveInDate: { gt: today } },
                {
                  status: TenancyStatus.ACTIVE,
                  moveInDate: { lte: today },
                  AND: [{ OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }] }],
                },
              ],
              ...(role === MembershipRole.MANAGER
                ? { unit: { property: propertyScopeWhere(organisationId, role, userId) } }
                : {}),
            },
            select: {
              id: true,
              status: true,
              moveInDate: true,
              moveOutDate: true,
              unit: {
                select: {
                  id: true,
                  unitNumber: true,
                  property: { select: { id: true, name: true } },
                },
              },
            },
            orderBy: { moveInDate: 'asc' },
            take: 1,
          },
        },
        orderBy: { legalName: 'asc' },
      }),
    };
  }

  async createTenant(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: TenantInput,
  ) {
    assertCanManage(role);
    const tenant = await this.prisma.$transaction(async (transaction) => {
      const created = await transaction.tenant.create({
        data: {
          organisationId,
          legalName: input.legalName.trim(),
          phone: input.phone?.trim() || null,
          email: input.email?.trim().toLowerCase() || null,
          emergencyContactName: input.emergencyContactName?.trim() || null,
          emergencyContactPhone: input.emergencyContactPhone?.trim() || null,
        },
      });
      await addAudit(transaction, organisationId, userId, 'tenant.created', 'tenant', created.id);
      return created;
    });
    return { tenant };
  }

  async archiveTenant(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    tenantId: string,
  ) {
    if (role !== MembershipRole.ADMIN) {
      throw new ForbiddenException('Only administrators can archive tenants');
    }
    await this.syncTenancyStatuses(organisationId, role, userId);
    const today = dateOnly(new Date().toISOString());
    return this.prisma.$transaction(async (transaction) => {
      const tenant = await transaction.tenant.findFirst({
        where: { id: tenantId, organisationId, archivedAt: null },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Tenant was not found in this organisation');
      const currentTenancy = await transaction.tenancy.findFirst({
        where: {
          tenantId,
          OR: [
            {
              status: TenancyStatus.UPCOMING,
              moveInDate: { gt: today },
            },
            {
              status: TenancyStatus.ACTIVE,
              moveInDate: { lte: today },
              AND: [{ OR: [{ moveOutDate: null }, { moveOutDate: { gt: today } }] }],
            },
          ],
        },
        select: { id: true },
      });
      if (currentTenancy) {
        throw new ConflictException('Record move-out before archiving this tenant');
      }
      const archived = await transaction.tenant.update({
        where: { id: tenantId },
        data: { archivedAt: new Date() },
      });
      await addAudit(transaction, organisationId, userId, 'tenant.archived', 'tenant', tenantId);
      return { tenant: archived };
    });
  }

  async updateTenant(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    tenantId: string,
    input: TenantUpdateInput,
  ) {
    assertCanManage(role);
    if (Object.keys(input).length === 0) throw new BadRequestException('Provide at least one tenant field to update');
    const tenant = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.tenant.findFirst({
        where: {
          id: tenantId,
          organisationId,
          ...(role === MembershipRole.MANAGER
            ? {
                tenancies: {
                  some: {
                    unit: {
                      property: propertyScopeWhere(organisationId, role, userId),
                    },
                  },
                },
              }
            : {}),
        },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException('Tenant was not found in this organisation');
      const updated = await transaction.tenant.update({
        where: { id: tenantId },
        data: {
          legalName: input.legalName?.trim(),
          phone: input.phone === undefined ? undefined : input.phone.trim() || null,
          email: input.email === undefined ? undefined : input.email.trim().toLowerCase() || null,
          emergencyContactName: input.emergencyContactName === undefined
            ? undefined
            : input.emergencyContactName.trim() || null,
          emergencyContactPhone: input.emergencyContactPhone === undefined
            ? undefined
            : input.emergencyContactPhone.trim() || null,
        },
      });
      await addAudit(transaction, organisationId, userId, 'tenant.updated', 'tenant', tenantId, {
        changedFields: Object.keys(input),
      });
      return updated;
    });
    return { tenant };
  }

  async listTenancies(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    await this.syncTenancyStatuses(organisationId, role, userId);
    return {
      tenancies: await this.prisma.tenancy.findMany({
        where: tenancyPropertyScope(organisationId, role, userId),
        include: {
          tenant: {
            select: {
              id: true,
              legalName: true,
              profilePhotoFileId: true,
              email: role !== MembershipRole.ACCOUNTANT,
              phone: role !== MembershipRole.ACCOUNTANT,
            },
          },
          unit: { select: { id: true, unitNumber: true, property: { select: { id: true, name: true } } } },
          property: { select: { id: true, name: true } },
          leases: { orderBy: { endDate: 'desc' }, take: 1 },
          deposit: { select: { id: true, requiredAmount: true, heldBalance: true, status: true } },
        },
        orderBy: { moveInDate: 'desc' },
      }),
    };
  }

  async createTenancy(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: TenancyInput,
  ) {
    assertCanManage(role);
    const moveInDate = dateOnly(input.moveInDate);
    const moveOutDate = input.moveOutDate ? dateOnly(input.moveOutDate) : null;
    if (moveOutDate && moveOutDate < moveInDate) {
      throw new BadRequestException('Move-out date cannot be before move-in date');
    }
    const tenancy = await this.prisma.$transaction(async (transaction) => {
      const [tenant, unit] = await Promise.all([
        transaction.tenant.findFirst({
          where: { id: input.tenantId, organisationId, archivedAt: null },
        }),
        transaction.unit.findFirst({
          where: {
            id: input.unitId,
            property: propertyScopeWhere(organisationId, role, userId),
          },
        }),
      ]);
      if (!tenant || !unit) throw new NotFoundException('Tenant or unit was not found in this organisation');
      if (unit.status === UnitStatus.ARCHIVED || unit.status === UnitStatus.UNAVAILABLE) {
        throw new ConflictException('This unit is not available for a tenancy');
      }

      const conflicting = await transaction.tenancy.findFirst({
        where: {
          unitId: unit.id,
          propertyId: unit.propertyId,
          status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
          moveInDate: { lte: moveOutDate ?? new Date('9999-12-31T00:00:00.000Z') },
          OR: [{ moveOutDate: null }, { moveOutDate: { gte: moveInDate } }],
        },
        select: { id: true },
      });
      if (conflicting) throw new ConflictException('This unit already has a tenancy during those dates');

      const currentDate = dateOnly(new Date().toISOString());
      const status = moveOutDate && moveOutDate < currentDate
        ? TenancyStatus.ENDED
        : moveInDate > currentDate
          ? TenancyStatus.UPCOMING
          : TenancyStatus.ACTIVE;
      const created = await transaction.tenancy.create({
        data: {
          tenantId: tenant.id,
          propertyId: unit.propertyId,
          unitId: unit.id,
          moveInDate,
          moveOutDate,
          status,
          deposit: {
            create: {
              requiredAmount: unit.depositAmount,
              receivedAmount: new Prisma.Decimal(0),
              heldBalance: new Prisma.Decimal(0),
              status: DepositStatus.NOT_RECEIVED,
            },
          },
        },
        include: { deposit: true },
      });
      if (status === TenancyStatus.ACTIVE) {
        await transaction.unit.update({
          where: { id: unit.id },
          data: { status: UnitStatus.OCCUPIED },
        });
      }
      await addAudit(transaction, organisationId, userId, 'tenancy.created', 'tenancy', created.id);
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { tenancy };
  }

  async moveOut(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    tenancyId: string,
    input: MoveOutInput,
  ) {
    assertCanManage(role);
    const moveOutDate = dateOnly(input.moveOutDate);
    const tenancy = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.tenancy.findFirst({
        where: {
          id: tenancyId,
          ...tenancyPropertyScope(organisationId, role, userId),
        },
      });
      if (!existing) throw new NotFoundException('Tenancy was not found in this organisation');
      if (
        existing.status === TenancyStatus.ENDED ||
        existing.status === TenancyStatus.TERMINATED
      ) {
        throw new ConflictException('This tenancy has already ended');
      }
      if (moveOutDate < existing.moveInDate) {
        throw new BadRequestException('Move-out date cannot be before move-in date');
      }
      const hasMovedOut = moveOutDate <= dateOnly(new Date().toISOString());
      const status = hasMovedOut ? TenancyStatus.ENDED : existing.status;
      const updated = await transaction.tenancy.update({
        where: { id: existing.id },
        data: { moveOutDate, status },
      });
      if (hasMovedOut) {
        await transaction.lease.updateMany({
          where: { tenancyId, status: LeaseStatus.ACTIVE },
          data: {
            status: LeaseStatus.TERMINATED,
            terminatedAt: new Date(),
            terminationReason: 'Tenancy moved out',
          },
        });
      }
      const otherCurrentTenancy = existing.unitId
        ? await transaction.tenancy.findFirst({
        where: {
          unitId: existing.unitId,
          id: { not: tenancyId },
          status: TenancyStatus.ACTIVE,
          moveInDate: { lte: dateOnly(new Date().toISOString()) },
          OR: [
            { moveOutDate: null },
            { moveOutDate: { gt: dateOnly(new Date().toISOString()) } },
          ],
        },
          })
        : null;
      if (hasMovedOut && existing.unitId && !otherCurrentTenancy) {
        await transaction.unit.update({
          where: { id: existing.unitId },
          data: { status: UnitStatus.AVAILABLE },
        });
      }
      await addAudit(transaction, organisationId, userId, 'tenancy.moved_out', 'tenancy', tenancyId, {
        moveOutDate: input.moveOutDate,
      });
      return updated;
    });
    return { tenancy };
  }

  async sendTenantMaintenanceAccess(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    tenancyId: string,
  ) {
    assertCanManage(role);
    if (!this.tenantMaintenance) {
      throw new ServiceUnavailableException('Tenant maintenance access is unavailable');
    }
    const tenancy = await this.prisma.tenancy.findFirst({
      where: {
        id: tenancyId,
        property: propertyScopeWhere(organisationId, role, userId),
      },
      select: { id: true },
    });
    if (!tenancy) throw new NotFoundException('Tenancy was not found in this organisation');
    const sent = await this.tenantMaintenance.issueAccessForTenancy(tenancy.id);
    return { sent };
  }

  async listLeases(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    return {
      leases: await this.prisma.lease.findMany({
        where: { tenancy: tenancyPropertyScope(organisationId, role, userId) },
        include: {
          documents: {
            select: { id: true, version: true, documentStatus: true, fileId: true, createdAt: true },
            orderBy: { version: 'desc' },
          },
          tenancy: {
            select: {
              id: true,
              deposit: { select: { requiredAmount: true } },
              tenant: {
                select: {
                  id: true,
                  legalName: true,
                  email: true,
                  phone: true,
                  emergencyContactName: true,
                  emergencyContactPhone: true,
                },
              },
              property: { select: { id: true, name: true } },
              moveInDate: true,
              moveOutDate: true,
              unit: { select: { id: true, unitNumber: true } },
            },
          },
          tenantLeaseOnboarding: {
            select: {
              id: true,
              expiresAt: true,
              generation: true,
              responseAt: true,
              responseAction: true,
              responseNote: true,
              snapshots: {
                select: { id: true, version: true, agreement: true, createdAt: true },
                orderBy: { version: 'desc' },
              },
            },
          },
          terminationRequests: {
            select: {
              id: true,
              terminationDate: true,
              reason: true,
              expiresAt: true,
              respondedAt: true,
              accepted: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { endDate: 'asc' },
      }),
    };
  }

  async createLease(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: LeaseInput,
  ) {
    assertCanManage(role);
    const startDate = dateOnly(input.startDate);
    const endDate = dateOnly(input.endDate);
    if (endDate < startDate) throw new BadRequestException('Lease end date must be on or after its start date');
    if (
      input.status === LeaseStatus.PENDING_TENANT_REVIEW ||
      input.status === LeaseStatus.CHANGES_REQUESTED ||
      input.status === LeaseStatus.TENANT_ACCEPTED ||
      input.status === LeaseStatus.TENANT_DECLINED
    ) {
      throw new BadRequestException(
        'Tenant review statuses can only be set through lease onboarding',
      );
    }
    if (input.status === LeaseStatus.ACTIVE && !input.signedAt) {
      throw new BadRequestException('A signed date is required before activating a lease');
    }
    const result = await this.prisma.$transaction(async (transaction) => {
      await assertWholeFrancsIfRwf(transaction, organisationId, [input.rentAmount]);
      const tenancy = await transaction.tenancy.findFirst({
        where: { id: input.tenancyId, property: { organisationId } },
        select: { id: true, status: true },
      });
      if (!tenancy) throw new NotFoundException('Tenancy was not found in this organisation');
      if (tenancy.status === TenancyStatus.ENDED || tenancy.status === TenancyStatus.TERMINATED) {
        throw new ConflictException('A lease cannot be added to an ended tenancy');
      }
      if (input.status === LeaseStatus.ACTIVE) {
        const overlapping = await transaction.lease.findFirst({
          where: {
            tenancyId: tenancy.id,
            status: LeaseStatus.ACTIVE,
            startDate: { lte: endDate },
            endDate: { gte: startDate },
          },
        });
        if (overlapping) throw new ConflictException('An active lease already overlaps these dates');
      }
      const created = await transaction.lease.create({
        data: {
          tenancyId: tenancy.id,
          startDate,
          endDate,
          rentAmount: amount(input.rentAmount, 'Rent'),
          dueDay: input.status === LeaseStatus.ACTIVE
            ? startDate.getUTCDate()
            : input.dueDay,
          status: input.status ?? LeaseStatus.DRAFT,
          signedAt: input.signedAt ? new Date(input.signedAt) : null,
          terms: input.terms as Prisma.InputJsonValue | undefined,
        },
      });
      await addAudit(transaction, organisationId, userId, 'lease.created', 'lease', created.id);
      const moveInInspection = created.status === LeaseStatus.ACTIVE
        ? await ensureLeaseInspection(
            transaction,
            created.id,
            InspectionType.MOVE_IN,
          )
        : null;
      return { lease: created, moveInInspection };
    });
    if (result.moveInInspection) {
      await notifyLeaseInspectionCreated(
        this.inspectionNotifications(),
        result.moveInInspection,
      );
    }
    return { lease: result.lease };
  }

  async updateLeaseStatus(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    leaseId: string,
    input: LeaseStatusInput,
  ) {
    assertCanManage(role);
    if (input.status === LeaseStatus.TERMINATED) {
      throw new ConflictException(
        'Leases must be terminated through the tenant confirmation workflow',
      );
    }
    const result = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.lease.findFirst({
        where: { id: leaseId, tenancy: { property: { organisationId } } },
      });
      if (!existing) throw new NotFoundException('Lease was not found in this organisation');
      const today = dateOnly(new Date().toISOString());
      const allowedStatusChanges: Record<LeaseStatus, LeaseStatus[]> = {
        DRAFT: [LeaseStatus.DRAFT, LeaseStatus.ACTIVE, LeaseStatus.TERMINATED],
        PENDING_TENANT_REVIEW: [
          LeaseStatus.PENDING_TENANT_REVIEW,
          LeaseStatus.TERMINATED,
        ],
        CHANGES_REQUESTED: [
          LeaseStatus.CHANGES_REQUESTED,
          LeaseStatus.TERMINATED,
        ],
        TENANT_ACCEPTED: [
          LeaseStatus.TENANT_ACCEPTED,
          LeaseStatus.TERMINATED,
        ],
        TENANT_DECLINED: [LeaseStatus.TENANT_DECLINED, LeaseStatus.TERMINATED],
        ACTIVE: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRED, LeaseStatus.TERMINATED],
        EXPIRED: [LeaseStatus.EXPIRED],
        TERMINATED: [LeaseStatus.TERMINATED],
      };
      if (!allowedStatusChanges[existing.status].includes(input.status)) {
        throw new ConflictException('This lease status transition is not allowed');
      }
      if (input.status === LeaseStatus.ACTIVE && existing.status !== LeaseStatus.DRAFT) {
        throw new ConflictException('Only a draft lease can be activated');
      }
      const signedAt = input.signedAt ? new Date(input.signedAt) : existing.signedAt;
      if (input.status === LeaseStatus.ACTIVE && !signedAt) {
        throw new BadRequestException('A signed date is required before activating this lease');
      }
      if (input.status === LeaseStatus.EXPIRED && existing.endDate >= today) {
        throw new ConflictException('A lease cannot be marked expired before its end date');
      }
      if (input.status === LeaseStatus.TERMINATED && !input.terminationReason?.trim()) {
        throw new BadRequestException('A reason is required to terminate a lease');
      }
      if (existing.status === LeaseStatus.EXPIRED || existing.status === LeaseStatus.TERMINATED) {
        throw new ConflictException('A historical lease cannot change status');
      }
      const updated = await transaction.lease.update({
        where: { id: leaseId },
        data: {
          status: input.status,
          signedAt,
          dueDay: input.status === LeaseStatus.ACTIVE
            ? existing.startDate.getUTCDate()
            : undefined,
          terminatedAt: input.status === LeaseStatus.TERMINATED ? new Date() : undefined,
          terminationReason: input.terminationReason?.trim(),
        },
      });
      await addAudit(transaction, organisationId, userId, 'lease.status_changed', 'lease', leaseId, {
        status: input.status,
      });
      const lifecycleInspection =
        input.status === LeaseStatus.ACTIVE
          ? await ensureLeaseInspection(
              transaction,
              leaseId,
              InspectionType.MOVE_IN,
            )
          : input.status === LeaseStatus.TERMINATED ||
              input.status === LeaseStatus.EXPIRED
            ? await ensureLeaseInspection(
                transaction,
                leaseId,
                InspectionType.MOVE_OUT,
              )
            : null;
      return { lease: updated, lifecycleInspection };
    });
    if (result.lifecycleInspection) {
      await notifyLeaseInspectionCreated(
        this.inspectionNotifications(),
        result.lifecycleInspection,
      );
    }
    return { lease: result.lease };
  }

  async attachLeaseDocument(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    leaseId: string,
    input: LeaseDocumentInput,
  ) {
    assertCanManage(role);
    const document = await this.prisma.$transaction(async (transaction) => {
      const lease = await transaction.lease.findFirst({
        where: { id: leaseId, tenancy: { property: { organisationId } } },
        select: { id: true },
      });
      if (!lease) throw new NotFoundException('Lease was not found in this organisation');
      const file = await transaction.storedFile.findFirst({
        where: {
          id: input.fileId,
          organisationId,
          uploadStatus: 'UPLOADED',
        },
        select: { id: true },
      });
      if (!file) throw new NotFoundException('Uploaded document was not found in this organisation');
      const latest = await transaction.leaseDocument.findFirst({
        where: { leaseId },
        select: { version: true },
        orderBy: { version: 'desc' },
      });
      const created = await transaction.leaseDocument.create({
        data: {
          leaseId,
          fileId: file.id,
          version: (latest?.version ?? 0) + 1,
          documentStatus: input.documentStatus,
        },
      });
      await addAudit(transaction, organisationId, userId, 'lease.document_attached', 'lease_document', created.id, {
        version: created.version,
        documentStatus: created.documentStatus,
      });
      return created;
    });
    return { document };
  }

  async listInspections(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    const [inspections, notifications] = await Promise.all([
      this.prisma.inspection.findMany({
        where: { unit: { property: propertyScopeWhere(organisationId, role, userId) } },
        include: {
          unit: {
            select: {
              id: true,
              unitNumber: true,
              property: { select: { id: true, name: true, address: true } },
            },
          },
          tenancy: {
            select: {
              id: true,
              tenant: { select: { legalName: true } },
            },
          },
          lease: {
            select: { id: true, startDate: true, endDate: true, status: true },
          },
          items: { include: { maintenanceRequest: { select: { id: true, status: true } } } },
          media: {
            include: { file: { select: { id: true, fileName: true, mimeType: true } } },
            orderBy: { createdAt: 'asc' },
          },
          tenantComments: {
            include: {
              tenant: { select: { id: true, legalName: true } },
              inspectionItem: { select: { id: true, area: true } },
              resolvedBy: { select: { id: true, name: true } },
              media: {
                include: { file: { select: { id: true, fileName: true, mimeType: true } } },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
          inspector: { select: { id: true, name: true, email: true, phone: true } },
          reviewedBy: { select: { id: true, name: true } },
        },
        orderBy: [
          { scheduledAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
      }),
      userId
        ? this.prisma.notification.findMany({
            where: {
              userId,
              organisationId,
              channel: 'IN_APP',
              template: { startsWith: 'inspection_' },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: {
              id: true,
              template: true,
              payload: true,
              createdAt: true,
              status: true,
            },
          })
        : Promise.resolve([]),
    ]);
    return {
      inspections,
      notifications,
    };
  }

  async createInspection(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: InspectionInput,
  ) {
    assertCanManage(role);
    const scheduledAtValue = input.scheduledAt ?? input.inspectedAt;
    if (!scheduledAtValue) {
      throw new BadRequestException('A scheduled inspection date and time is required');
    }
    const scheduledAt = new Date(scheduledAtValue);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('The scheduled inspection date and time is invalid');
    }
    const result = await this.prisma.$transaction(async (transaction) => {
      const unit = await transaction.unit.findFirst({
        where: { id: input.unitId, property: { organisationId } },
        select: { id: true },
      });
      if (!unit) throw new NotFoundException('Unit was not found in this organisation');
      if (input.tenancyId) {
        const tenancy = await transaction.tenancy.findFirst({
          where: {
            id: input.tenancyId,
            unitId: unit.id,
            unit: { property: { organisationId } },
          },
          select: { id: true },
        });
        if (!tenancy) throw new NotFoundException('Tenancy does not belong to this unit');
      }
      if (input.inspectorId) {
        const member = await transaction.organisationMember.findUnique({
          where: { organisationId_userId: { organisationId, userId: input.inspectorId } },
          select: { status: true },
        });
        if (member?.status !== MembershipStatus.ACTIVE) {
          throw new BadRequestException('Inspector must be an active organisation member');
        }
      }
      const lease = input.tenancyId
        ? await transaction.lease.findFirst({
            where: {
              tenancyId: input.tenancyId,
              status: LeaseStatus.ACTIVE,
              startDate: { lte: scheduledAt },
              endDate: { gte: scheduledAt },
            },
            orderBy: { startDate: 'desc' },
            select: { id: true },
          })
        : null;
      if (input.type === InspectionType.MOVE_IN && lease) {
        const alreadyCreated = await transaction.inspection.findFirst({
          where: {
            leaseId: lease.id,
            type: InspectionType.MOVE_IN,
            status: { not: InspectionStatus.CANCELLED },
          },
          select: { id: true },
        });
        if (alreadyCreated) {
          throw new ConflictException(
            'A move-in inspection already exists for this lease; schedule that inspection instead',
          );
        }
      }
      const created = await transaction.inspection.create({
        data: {
          unitId: unit.id,
          tenancyId: input.tenancyId,
          leaseId: lease?.id,
          type: input.type,
          inspectorId: input.inspectorName?.trim() || input.inspectorPhone?.trim()
            ? null
            : input.inspectorId ?? userId,
          inspectorName: input.inspectorName?.trim() || null,
          inspectorPhone: input.inspectorPhone?.trim() || null,
          scheduledAt,
          tenantNote: input.tenantNote?.trim() || null,
          status: InspectionStatus.SCHEDULED,
          items: {
            create: (input.items ?? []).map((item) => ({
              area: item.area.trim(),
              condition: item.condition.trim(),
              notes: item.notes?.trim() || null,
            })),
          },
        },
        include: { items: true },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.scheduled', 'inspection', created.id);
      return created;
    });
    await this.notifyManagerOfInspection(organisationId, result.id);
    await this.notifyTenantOfInspection(organisationId, result.id, 'scheduled');
    return { inspection: result };
  }

  async scheduleInspection(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
    input: InspectionScheduleInput,
  ) {
    assertCanManage(role);
    const scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('The scheduled inspection date and time is invalid');
    }
    const inspection = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.inspection.findFirst({
        where: {
          id: inspectionId,
          unit: { property: { organisationId } },
          status: { in: [InspectionStatus.PENDING, InspectionStatus.SCHEDULED] },
        },
        select: { id: true },
      });
      if (!existing) {
        throw new ConflictException('Only a pending or scheduled inspection can be scheduled');
      }
      if (input.inspectorId) {
        const member = await transaction.organisationMember.findUnique({
          where: {
            organisationId_userId: { organisationId, userId: input.inspectorId },
          },
          select: { status: true },
        });
        if (member?.status !== MembershipStatus.ACTIVE) {
          throw new BadRequestException('Inspector must be an active organisation member');
        }
      }
      const updated = await transaction.inspection.update({
        where: { id: existing.id },
        data: {
          scheduledAt,
          status: InspectionStatus.SCHEDULED,
          inspectorId: input.inspectorName?.trim() || input.inspectorPhone?.trim()
            ? null
            : input.inspectorId,
          inspectorName: input.inspectorName?.trim() || null,
          inspectorPhone: input.inspectorPhone?.trim() || null,
          ...(input.tenantNote !== undefined
            ? { tenantNote: input.tenantNote.trim() || null }
            : {}),
        },
      });
      await addAudit(
        transaction,
        organisationId,
        userId,
        'inspection.scheduled',
        'inspection',
        existing.id,
        { scheduledAt: scheduledAt.toISOString() },
      );
      return updated;
    });
    await this.notifyTenantOfInspection(organisationId, inspectionId, 'scheduled');
    return { inspection };
  }

  async submitInspectionReport(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
    input: InspectionReportInput,
  ) {
    assertCanManage(role);
    const itemPhotoIds = (input.itemPhotos ?? []).flatMap((item) => item.photoFileIds);
    const fileIds = [...new Set([...(input.photoFileIds ?? []), ...itemPhotoIds])];
    const itemAreas = new Set(input.items.map((item) => item.area.trim().toLocaleLowerCase()));
    if ((input.itemPhotos ?? []).some((item) => !itemAreas.has(item.area.trim().toLocaleLowerCase()))) {
      throw new BadRequestException('Inspection photos must belong to a submitted checklist area');
    }
    if (input.items.some((item) => item.condition === 'NOT_INSPECTED')) {
      throw new BadRequestException('Mark every checklist area before submitting the inspection');
    }
    if (!input.items.length && !input.reportNotes?.trim()) {
      throw new BadRequestException('Add inspection findings or report notes before submitting');
    }
    const inspection = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.inspection.findFirst({
        where: { id: inspectionId, unit: { property: { organisationId } } },
        select: { id: true, status: true },
      });
      if (!existing) throw new NotFoundException('Inspection was not found in this organisation');
      if (
        existing.status !== InspectionStatus.IN_PROGRESS &&
        existing.status !== InspectionStatus.DISPUTED
      ) {
        throw new ConflictException('Start the inspection or resolve its flagged findings before submitting the report');
      }
      const openDisputes = existing.status === InspectionStatus.DISPUTED
        ? await transaction.inspectionTenantComment.findMany({
            where: { inspectionId: existing.id, isDispute: true, resolvedAt: null },
            include: { inspectionItem: { select: { area: true } } },
          })
        : [];
      const acceptedCommentIds = new Set(input.resolvedTenantCommentIds ?? []);
      if (
        openDisputes.length &&
        (acceptedCommentIds.size !== openDisputes.length ||
          openDisputes.some((comment) => !acceptedCommentIds.has(comment.id)))
      ) {
        throw new ConflictException('Resolve every flagged finding before submitting the updated baseline');
      }
      if (!openDisputes.length && acceptedCommentIds.size) {
        throw new BadRequestException('A resolved tenant comment does not belong to an open finding');
      }
      const files = fileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: fileIds },
              organisationId,
              uploadStatus: 'UPLOADED',
              mimeType: { in: ['image/jpeg', 'image/png', 'image/webp'] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException('One or more inspection photos are not available');
      }
      await this.saveInspectionItems(transaction, existing.id, input.items);
      const savedItems = await transaction.inspectionItem.findMany({
        where: { inspectionId: existing.id },
        select: { id: true, area: true, notes: true },
      });
      const resolvedAt = new Date();
      for (const comment of openDisputes) {
        const baseline = savedItems.find((item) =>
          item.area.toLocaleLowerCase() === comment.inspectionItem?.area.toLocaleLowerCase(),
        );
        await transaction.inspectionTenantComment.update({
          where: { id: comment.id },
          data: {
            resolvedAt,
            resolvedByUserId: userId,
            resolutionNote: baseline?.notes || 'Accepted into the updated inspection baseline.',
          },
        });
      }
      const updated = await transaction.inspection.update({
        where: { id: existing.id },
        data: {
          status: InspectionStatus.AWAITING_TENANT_REVIEW,
          inspectedAt: new Date(),
          reviewedByUserId: userId,
          reviewedAt: new Date(),
          reportNotes: input.reportNotes?.trim() || null,
          ...(input.tenantNote !== undefined
            ? { tenantNote: input.tenantNote.trim() || null }
            : {}),
          media: {
            deleteMany: { tenantCommentId: null, uploadedByTenantId: null },
            create: [
              ...(input.photoFileIds ?? []).map((fileId) => ({ fileId })),
              ...(input.itemPhotos ?? []).flatMap((item) =>
                item.photoFileIds.map((fileId) => ({
                  fileId,
                  caption: item.area.trim(),
                })),
              ),
            ],
          },
        },
        include: {
          items: { include: { maintenanceRequest: { select: { id: true, status: true } } } },
          media: { select: { id: true, fileId: true, caption: true, uploadedByTenantId: true } },
        },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.report_submitted', 'inspection', existing.id);
      return updated;
    }, { maxWait: 10_000, timeout: 20_000 });
    await this.notifyTenantOfInspection(
      organisationId,
      inspectionId,
      'report-submitted',
    );
    return { inspection };
  }

  async saveInspectionDraft(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
    input: InspectionReportInput,
  ) {
    assertCanManage(role);
    const itemPhotoIds = (input.itemPhotos ?? []).flatMap((item) => item.photoFileIds);
    const fileIds = [...new Set([...(input.photoFileIds ?? []), ...itemPhotoIds])];
    const itemAreas = new Set(input.items.map((item) => item.area.trim().toLocaleLowerCase()));
    if ((input.itemPhotos ?? []).some((item) => !itemAreas.has(item.area.trim().toLocaleLowerCase()))) {
      throw new BadRequestException('Inspection photos must belong to a submitted checklist area');
    }
    const inspection = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.inspection.findFirst({
        where: { id: inspectionId, unit: { property: { organisationId } } },
        select: { id: true, status: true },
      });
      if (!existing) throw new NotFoundException('Inspection was not found in this organisation');
      if (existing.status !== InspectionStatus.IN_PROGRESS) {
        throw new ConflictException('Start the inspection before saving a draft');
      }
      const files = fileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: fileIds },
              organisationId,
              uploadStatus: 'UPLOADED',
              mimeType: { in: ['image/jpeg', 'image/png', 'image/webp'] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException('One or more inspection photos are not available');
      }
      await this.saveInspectionItems(transaction, existing.id, input.items);
      const updated = await transaction.inspection.update({
        where: { id: existing.id },
        data: {
          reportNotes: input.reportNotes?.trim() || null,
          ...(input.tenantNote !== undefined
            ? { tenantNote: input.tenantNote.trim() || null }
            : {}),
          media: {
            deleteMany: { tenantCommentId: null, uploadedByTenantId: null },
            create: [
              ...(input.photoFileIds ?? []).map((fileId) => ({ fileId })),
              ...(input.itemPhotos ?? []).flatMap((item) =>
                item.photoFileIds.map((fileId) => ({
                  fileId,
                  caption: item.area.trim(),
                })),
              ),
            ],
          },
        },
        include: {
          items: { include: { maintenanceRequest: { select: { id: true, status: true } } } },
          media: { select: { id: true, fileId: true, caption: true, uploadedByTenantId: true } },
        },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.draft_saved', 'inspection', existing.id);
      return updated;
    }, { maxWait: 10_000, timeout: 20_000 });
    return { inspection };
  }

  private async saveInspectionItems(
    transaction: Prisma.TransactionClient,
    inspectionId: string,
    items: InspectionItemInput[],
  ): Promise<void> {
    const existing = await transaction.inspectionItem.findMany({
      where: { inspectionId },
      include: { maintenanceRequest: { select: { id: true } } },
    });
    const existingById = new Map(existing.map((item) => [item.id, item]));
    const retainedIds = new Set<string>();

    for (const item of items) {
      const data = {
        area: item.area.trim(),
        condition: item.condition.trim(),
        notes: item.notes?.trim() || null,
      };
      if (item.id) {
        if (!existingById.has(item.id)) {
          throw new BadRequestException('An inspection checklist item does not belong to this inspection');
        }
        if (retainedIds.has(item.id)) {
          throw new BadRequestException('An inspection checklist item was submitted more than once');
        }
        await transaction.inspectionItem.update({ where: { id: item.id }, data });
        retainedIds.add(item.id);
      } else {
        const created = await transaction.inspectionItem.create({
          data: { inspectionId, ...data },
        });
        retainedIds.add(created.id);
      }
    }

    for (const item of existing) {
      if (item.maintenanceRequest || retainedIds.has(item.id)) {
        retainedIds.add(item.id);
      }
    }
    await transaction.inspectionItem.deleteMany({
      where: {
        inspectionId,
        ...(retainedIds.size ? { id: { notIn: [...retainedIds] } } : {}),
      },
    });
  }

  async startInspection(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
  ) {
    assertCanManage(role);
    const inspection = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.inspection.findFirst({
        where: { id: inspectionId, unit: { property: { organisationId } } },
        select: { id: true, status: true },
      });
      if (!existing) throw new NotFoundException('Inspection was not found in this organisation');
      if (existing.status !== InspectionStatus.SCHEDULED) {
        throw new ConflictException('Only a scheduled inspection can be started');
      }
      const started = await transaction.inspection.update({
        where: { id: existing.id },
        data: { status: InspectionStatus.IN_PROGRESS },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.started', 'inspection', existing.id);
      return started;
    });
    return { inspection };
  }

  async reviewInspection(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
    input: InspectionReviewInput,
  ) {
    assertCanManage(role);
    const inspection = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.inspection.findFirst({
        where: { id: inspectionId, unit: { property: { organisationId } } },
        select: { id: true, status: true },
      });
      if (!existing) throw new NotFoundException('Inspection was not found in this organisation');
      if (
        existing.status !== InspectionStatus.REPORT_SUBMITTED &&
        existing.status !== InspectionStatus.AWAITING_TENANT_REVIEW &&
        existing.status !== InspectionStatus.DISPUTED
      ) {
        throw new ConflictException('Only a submitted inspection report can be reviewed');
      }
      if (existing.status === InspectionStatus.DISPUTED && !input.reviewNotes?.trim()) {
        throw new BadRequestException('Add a resolution note before closing a disputed inspection');
      }
      const reviewedAt = new Date();
      if (existing.status === InspectionStatus.DISPUTED) {
        await transaction.inspectionTenantComment.updateMany({
          where: {
            inspectionId: existing.id,
            isDispute: true,
            resolvedAt: null,
          },
          data: {
            resolvedAt: reviewedAt,
            resolvedByUserId: userId,
            resolutionNote: input.reviewNotes?.trim() || null,
          },
        });
      }
      const reviewed = await transaction.inspection.update({
        where: { id: existing.id },
        data: {
          status: InspectionStatus.COMPLETED,
          reviewedByUserId: userId,
          reviewedAt,
          reviewNotes: input.reviewNotes?.trim() || null,
        },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.report_reviewed', 'inspection', existing.id);
      return reviewed;
    });
    await this.notifyTenantOfInspection(
      organisationId,
      inspectionId,
      'reviewed',
    );
    return { inspection };
  }

  async createMaintenanceFromInspectionItem(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    itemId: string,
    input: CreateInspectionMaintenanceInput,
  ) {
    assertCanManage(role);
    const request = await this.prisma.$transaction(async (transaction) => {
      const item = await transaction.inspectionItem.findFirst({
        where: {
          id: itemId,
          inspection: { unit: { property: { organisationId } } },
        },
        include: {
          inspection: {
            select: {
              id: true,
              unitId: true,
              tenancy: { select: { tenantId: true } },
            },
          },
          maintenanceRequest: { select: { id: true } },
        },
      });
      if (!item) throw new NotFoundException('Inspection finding was not found in this organisation');
      if (item.maintenanceRequest) {
        throw new ConflictException('A maintenance request already exists for this inspection finding');
      }
      const description = input.description?.trim() ||
        item.notes?.trim() ||
        `${item.area}: ${item.condition}`;
      const created = await transaction.maintenanceRequest.create({
        data: {
          unitId: item.inspection.unitId,
          tenantId: item.inspection.tenancy?.tenantId,
          category: item.area,
          description,
          priority: input.priority,
          sourceInspectionId: item.inspection.id,
          sourceInspectionItemId: item.id,
          activities: {
            create: {
              actorUserId: userId,
              actorLabel: 'Property manager',
              action: 'CREATED_FROM_INSPECTION',
              toStatus: MaintenanceStatus.SUBMITTED,
              details: `Created from inspection finding: ${item.area}`,
            },
          },
        },
      });
      await addAudit(
        transaction,
        organisationId,
        userId,
        'maintenance.created_from_inspection',
        'maintenance_request',
        created.id,
        { inspectionId: item.inspection.id, inspectionItemId: item.id },
      );
      return created;
    });
    return { request };
  }

  async attachInspectionMedia(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    inspectionId: string,
    input: InspectionMediaInput,
  ) {
    assertCanManage(role);
    const media = await this.prisma.$transaction(async (transaction) => {
      const inspection = await transaction.inspection.findFirst({
        where: { id: inspectionId, unit: { property: { organisationId } } },
        select: { id: true },
      });
      if (!inspection) throw new NotFoundException('Inspection was not found in this organisation');
      const file = await transaction.storedFile.findFirst({
        where: {
          id: input.fileId,
          organisationId,
          uploadStatus: 'UPLOADED',
        },
        select: { id: true },
      });
      if (!file) throw new NotFoundException('Uploaded photo was not found in this organisation');
      const created = await transaction.inspectionMedia.create({
        data: {
          inspectionId,
          fileId: file.id,
          caption: input.caption?.trim() || null,
        },
      });
      await addAudit(transaction, organisationId, userId, 'inspection.media_attached', 'inspection_media', created.id);
      return created;
    });
    return { media };
  }

  async listCharges(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      charges: await this.prisma.rentCharge.findMany({
        where: { tenancy: tenancyPropertyScope(organisationId, role, userId) },
        include: {
          allocations: {
            where: { payment: { reversedAt: null } },
            select: { allocatedAmount: true, payment: { select: { id: true, receivedAt: true, method: true } } },
          },
          tenancy: {
            select: {
              id: true,
              tenant: { select: { id: true, legalName: true } },
              unit: {
                select: {
                  id: true,
                  unitNumber: true,
                  propertyId: true,
                  property: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }],
      }),
    };
  }

  async createCharge(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: ChargeInput,
  ) {
    assertCanManage(role);
    const periodBounds = rentPeriodBounds(input.period);
    try {
      const charge = await this.prisma.$transaction(async (transaction) => {
        const tenancy = await transaction.tenancy.findFirst({
          where: { id: input.tenancyId, unit: { property: { organisationId } } },
          select: { id: true, status: true },
        });
        if (!tenancy || tenancy.status !== TenancyStatus.ACTIVE) {
          throw new NotFoundException('Active tenancy was not found in this organisation');
        }
        const lease = await transaction.lease.findFirst({
          where: {
            tenancyId: tenancy.id,
            status: LeaseStatus.ACTIVE,
            startDate: { lte: periodBounds.end },
            endDate: { gte: periodBounds.start },
          },
          select: { id: true },
        });
        if (!lease) {
          throw new ConflictException('An active lease covering the selected rent month is required to create a rent charge');
        }
        await assertWholeFrancsIfRwf(transaction, organisationId, [input.amount]);
        const value = amount(input.amount, 'Charge');
        const created = await transaction.rentCharge.create({
          data: {
            tenancyId: tenancy.id,
            period: input.period,
            dueDate: dateOnly(input.dueDate),
            amount: value,
            balance: value,
            status: dateOnly(input.dueDate) < dateOnly(new Date().toISOString())
              ? RentChargeStatus.OVERDUE
              : RentChargeStatus.PENDING,
          },
        });
        await addAudit(transaction, organisationId, userId, 'rent_charge.created', 'rent_charge', created.id);
        const appliedCredit = await applyUnallocatedPaymentCredits(
          transaction,
          created.id,
          organisationId,
          userId,
        );
        return appliedCredit.gt(0)
          ? transaction.rentCharge.findUniqueOrThrow({ where: { id: created.id } })
          : created;
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      });
      return { charge };
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('A rent charge already exists for this tenancy and period');
      }
      throw error;
    }
  }

  async voidCharge(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    chargeId: string,
    input: ReversalInput,
  ) {
    assertCanManage(role);
    const charge = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.rentCharge.findFirst({
        where: { id: chargeId, tenancy: { property: { organisationId } } },
        include: { allocations: { where: { payment: { reversedAt: null } } } },
      });
      if (!existing) throw new NotFoundException('Rent charge was not found in this organisation');
      if (existing.status === RentChargeStatus.VOID) {
        throw new ConflictException('This rent charge has already been voided');
      }
      if (existing.allocations.length) {
        throw new ConflictException('Reverse allocated payments before voiding this charge');
      }
      const updated = await transaction.rentCharge.update({
        where: { id: chargeId },
        data: { status: RentChargeStatus.VOID },
      });
      await addAudit(transaction, organisationId, userId, 'rent_charge.voided', 'rent_charge', chargeId, {
        reason: input.reason.trim(),
      });
      return updated;
    });
    return { charge };
  }

  async listPayments(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      payments: await this.prisma.payment.findMany({
        where: {
          organisationId,
          ...(role === MembershipRole.MANAGER
            ? {
                OR: [
                  {
                    allocations: {
                      some: {
                        rentCharge: {
                          tenancy: tenancyPropertyScope(organisationId, role, userId),
                        },
                      },
                    },
                  },
                  { tenancy: { is: tenancyPropertyScope(organisationId, role, userId) } },
                ],
              }
            : {}),
        },
        include: {
          tenant: { select: { id: true, legalName: true } },
          recorder: {
            select: {
              name: true,
              memberships: {
                where: { organisationId },
                select: { role: true },
                take: 1,
              },
            },
          },
          tenancy: {
            select: {
              id: true,
              unit: {
                select: {
                  unitNumber: true,
                  propertyId: true,
                  property: { select: { name: true } },
                },
              },
            },
          },
          proofFile: { select: { id: true, fileName: true, mimeType: true } },
          allocations: {
            where:
              role === MembershipRole.MANAGER
                ? {
                    rentCharge: {
                      tenancy: tenancyPropertyScope(organisationId, role, userId),
                    },
                  }
                : undefined,
            include: {
              rentCharge: {
                select: {
                  id: true,
                  period: true,
                  amount: true,
                  tenancy: {
                    select: {
                      id: true,
                      unit: { select: { propertyId: true } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { receivedAt: 'desc' },
      }),
    };
  }

  async listTenantPaymentReports(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    return {
      reports: await this.prisma.tenantPaymentReport.findMany({
        where: {
          tenancy: {
            ...tenancyPropertyScope(organisationId, role, userId),
          },
        },
        include: {
          tenant: { select: { id: true, legalName: true } },
          tenancy: {
            select: {
              id: true,
              unit: {
                select: {
                  unitNumber: true,
                  property: { select: { name: true, id: true } },
                },
              },
            },
          },
          proofFile: { select: { id: true, fileName: true, mimeType: true } },
          submittedBy: { select: { name: true } },
          reviewedBy: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    };
  }

  async reviewTenantPaymentReport(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    reportId: string,
    input: TenantPaymentReportReviewInput,
  ) {
    assertCanManage(role);
    const rejectionReason = input.status === 'REJECTED'
      ? input.managerNote?.trim()
      : undefined;
    if (input.status === 'REJECTED' && !rejectionReason) {
      throw new BadRequestException('Provide a reason when rejecting a tenant payment report');
    }
    const review = await this.prisma.$transaction(async (transaction) => {
      const report = await transaction.tenantPaymentReport.findFirst({
        where: {
          id: reportId,
          tenancy: {
            ...tenancyPropertyScope(organisationId, role, userId),
          },
        },
        select: { id: true, status: true },
      });
      if (!report) throw new NotFoundException('Tenant payment report was not found');
      if (report.status !== 'PENDING') {
        throw new ConflictException('This tenant payment report has already been reviewed');
      }
      const updated = await transaction.tenantPaymentReport.update({
        where: { id: report.id },
        data: {
          status: input.status,
          managerNote: input.managerNote?.trim() || null,
          reviewedByUserId: userId,
          reviewedAt: new Date(),
        },
        include: {
          tenant: { select: { id: true, legalName: true, email: true } },
          tenancy: {
            select: {
              id: true,
              rentalSpaceLabel: true,
              property: {
                select: {
                  name: true,
                  organisation: { select: { currency: true } },
                },
              },
              unit: {
                select: { unitNumber: true },
              },
            },
          },
          proofFile: { select: { id: true, fileName: true, mimeType: true } },
        },
      });
      await addAudit(
        transaction,
        organisationId,
        userId,
        'tenant_payment_report.reviewed',
        'tenant_payment_report',
        report.id,
        { status: input.status },
      );
      return updated;
    });
    const tenantNotified = await this.notifyTenantPaymentReport(
      review.id,
      review.tenant.email,
      {
        status: input.status,
        tenantName: review.tenant.legalName,
        propertyName: review.tenancy.property.name,
        unitLabel:
          review.tenancy.unit?.unitNumber ??
          review.tenancy.rentalSpaceLabel ??
          'Rental space',
        amount: review.amount.toString(),
        currency: review.tenancy.property.organisation.currency,
        rentPeriod: review.rentPeriod,
        receivedAt: review.receivedAt,
        paymentMethod: review.method,
        reference: review.reference,
        rejectionReason,
      },
    );
    return {
      report: {
        ...review,
        tenant: { id: review.tenant.id, legalName: review.tenant.legalName },
      },
      tenantNotified,
    };
  }

  async createPayment(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: PaymentInput,
  ) {
    assertCanManage(role);
    const paymentType = input.paymentType ?? PaymentType.RENT;
    if (paymentType === PaymentType.SECURITY_DEPOSIT) {
      if (!input.tenancyId) {
        throw new BadRequestException('A tenancy is required for a security deposit payment');
      }
      if (input.allocationStrategy || input.rentPeriod || input.allocations.length) {
        throw new BadRequestException('Security deposit payments cannot be allocated to rent');
      }
      if (input.tenantPaymentReportId) {
        throw new BadRequestException('Tenant payment reports can only be allocated to rent');
      }
    }
    const periodBased = input.allocationStrategy === 'PERIOD';
    if (periodBased && (!input.tenancyId || !input.rentPeriod)) {
      throw new BadRequestException('A tenancy and rent month are required for period-based allocation');
    }
    if (periodBased && input.allocations.length) {
      throw new BadRequestException('Period-based payments are allocated automatically to the selected rent month');
    }
    if (paymentType === PaymentType.RENT && !periodBased && input.allocations.length === 0) {
      throw new BadRequestException('Select a rent charge or record the payment for a selected rent month');
    }
    const periodBounds = input.rentPeriod ? rentPeriodBounds(input.rentPeriod) : null;
    const paymentAmount = amount(input.amount, 'Payment');
    const allocationTotal = input.allocations.reduce(
      (total, allocation) => total.plus(amount(allocation.amount, 'Allocation')),
      new Prisma.Decimal(0),
    );
    if (allocationTotal.gt(paymentAmount)) {
      throw new BadRequestException('Payment allocations cannot exceed the payment amount');
    }
    if (new Set(input.allocations.map(({ rentChargeId }) => rentChargeId)).size !== input.allocations.length) {
      throw new BadRequestException('Each rent charge can only be allocated once per payment');
    }

    const result = await this.prisma.$transaction(async (transaction) => {
      await assertWholeFrancsIfRwf(transaction, organisationId, [
        input.amount,
        ...input.allocations.map((allocation) => allocation.amount),
      ]);
      const tenant = await transaction.tenant.findFirst({
        where: { id: input.tenantId, organisationId },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Tenant was not found in this organisation');
      const tenancy = input.tenancyId
        ? await transaction.tenancy.findFirst({
            where: {
              id: input.tenancyId,
              tenantId: tenant.id,
              status: TenancyStatus.ACTIVE,
              property: { organisationId },
            },
            select: { id: true },
          })
        : null;
      if (input.tenancyId && !tenancy) {
        throw new NotFoundException('Active tenancy was not found for this tenant');
      }
      const deposit = paymentType === PaymentType.SECURITY_DEPOSIT
        ? await transaction.deposit.findFirst({
            where: {
              tenancyId: tenancy?.id,
              tenancy: { tenantId: tenant.id, property: { organisationId } },
            },
          })
        : null;
      if (paymentType === PaymentType.SECURITY_DEPOSIT && !deposit) {
        throw new NotFoundException('A security deposit was not found for this tenancy');
      }
      if (deposit && paymentAmount.gt(deposit.requiredAmount.minus(deposit.receivedAmount))) {
        throw new ConflictException('Security deposit payment exceeds the remaining required amount');
      }
      const tenantPaymentReport = input.tenantPaymentReportId
        ? await transaction.tenantPaymentReport.findFirst({
            where: {
              id: input.tenantPaymentReportId,
              tenantId: tenant.id,
              tenancyId: tenancy?.id,
              status: 'PENDING',
            },
            select: {
              id: true,
              amount: true,
              receivedAt: true,
              rentPeriod: true,
              method: true,
              reference: true,
              proofFileId: true,
              tenant: { select: { legalName: true, email: true } },
              tenancy: {
                select: {
                  rentalSpaceLabel: true,
                  property: {
                    select: {
                      name: true,
                      organisation: { select: { currency: true } },
                    },
                  },
                  unit: { select: { unitNumber: true } },
                },
              },
            },
          })
        : null;
      if (input.tenantPaymentReportId && !tenantPaymentReport) {
        throw new ConflictException('This tenant payment report is no longer pending or does not match the selected tenancy');
      }
      if (tenantPaymentReport) {
        const receivedDate = new Date(input.receivedAt).toISOString().slice(0, 10);
        if (
          !periodBased ||
          input.rentPeriod !== tenantPaymentReport.rentPeriod ||
          !paymentAmount.equals(tenantPaymentReport.amount) ||
          input.method !== tenantPaymentReport.method ||
          receivedDate !== tenantPaymentReport.receivedAt.toISOString().slice(0, 10) ||
          (input.reference?.trim() || null) !== tenantPaymentReport.reference
        ) {
          throw new BadRequestException('Payment details must match the selected tenant report; only its rent allocation can be completed here');
        }
      }
      if (input.proofFileId) {
        const proofFile = await transaction.storedFile.findFirst({
          where: {
            id: input.proofFileId,
            organisationId,
            uploadStatus: 'UPLOADED',
            mimeType: { in: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] },
          },
          select: { id: true },
        });
        if (!proofFile) {
          throw new BadRequestException('Select a successfully uploaded payment receipt or screenshot');
        }
      }
      let charges: Array<{
        id: string;
        tenancyId: string;
        period: string;
        balance: Prisma.Decimal;
        dueDate: Date;
        status: RentChargeStatus;
      }>;
      let allocationsToApply: Array<{ rentChargeId: string; amount: Prisma.Decimal }>;
      if (periodBased && tenancy && periodBounds && input.rentPeriod) {
        let charge = await transaction.rentCharge.findUnique({
          where: { tenancyId_period: { tenancyId: tenancy.id, period: input.rentPeriod } },
          select: { id: true, tenancyId: true, period: true, balance: true, dueDate: true, status: true },
        });
        if (!charge) {
          const lease = await transaction.lease.findFirst({
            where: {
              tenancyId: tenancy.id,
              status: LeaseStatus.ACTIVE,
              startDate: { lte: periodBounds.end },
              endDate: { gte: periodBounds.start },
            },
            orderBy: { startDate: 'desc' },
            select: { rentAmount: true, dueDay: true },
          });
          if (!lease) {
            throw new ConflictException(
              'No rent charge exists for this month, and an active lease covering the month is required to create one',
            );
          }
          const dueDate = rentDueDate(input.rentPeriod, lease.dueDay);
          charge = await transaction.rentCharge.create({
            data: {
              tenancyId: tenancy.id,
              period: input.rentPeriod,
              dueDate,
              amount: lease.rentAmount,
              balance: lease.rentAmount,
              status: dueDate < dateOnly(new Date().toISOString())
                ? RentChargeStatus.OVERDUE
                : RentChargeStatus.PENDING,
            },
            select: { id: true, tenancyId: true, period: true, balance: true, dueDate: true, status: true },
          });
          await addAudit(
            transaction,
            organisationId,
            userId,
            'rent_charge.generated',
            'rent_charge',
            charge.id,
            { period: input.rentPeriod, manualPaymentEntry: true },
          );
          await applyUnallocatedPaymentCredits(transaction, charge.id, organisationId);
          charge = await transaction.rentCharge.findUniqueOrThrow({
            where: { id: charge.id },
            select: { id: true, tenancyId: true, period: true, balance: true, dueDate: true, status: true },
          });
        }
        if (charge.status === RentChargeStatus.VOID) {
          throw new ConflictException('The rent charge for this month has been voided');
        }
        charges = [charge];
        allocationsToApply = charge.balance.gt(0)
          ? [{
              rentChargeId: charge.id,
              amount: charge.balance.lt(paymentAmount) ? charge.balance : paymentAmount,
            }]
          : [];
      } else if (paymentType === PaymentType.SECURITY_DEPOSIT) {
        charges = [];
        allocationsToApply = [];
      } else {
        charges = await transaction.rentCharge.findMany({
          where: {
            id: { in: input.allocations.map(({ rentChargeId }) => rentChargeId) },
            tenancy: {
              tenantId: tenant.id,
              unit: { property: { organisationId } },
            },
            status: { not: RentChargeStatus.VOID },
          },
          select: { id: true, tenancyId: true, period: true, balance: true, dueDate: true, status: true },
        });
        if (charges.length !== input.allocations.length) {
          throw new NotFoundException('One or more rent charges do not belong to this tenant');
        }
        const byId = new Map(charges.map((charge) => [charge.id, charge]));
        for (const allocation of input.allocations) {
          const charge = byId.get(allocation.rentChargeId);
          if (!charge || amount(allocation.amount, 'Allocation').gt(charge.balance)) {
            throw new ConflictException('An allocation cannot exceed its rent charge balance');
          }
        }
        if (new Set(charges.map((charge) => charge.period)).size > 1) {
          throw new BadRequestException('A rent payment can only be allocated to one rent month');
        }
        allocationsToApply = input.allocations.map((allocation) => ({
          rentChargeId: allocation.rentChargeId,
          amount: amount(allocation.amount, 'Allocation'),
        }));
      }

      const byId = new Map(charges.map((charge) => [charge.id, charge]));
      const allocationTenancyIds = new Set(charges.map((charge) => charge.tenancyId));
      const paymentTenancyId = tenancy?.id ??
        (allocationTenancyIds.size === 1 ? [...allocationTenancyIds][0] : undefined);
      const created = await transaction.payment.create({
        data: {
          organisationId,
          tenantId: tenant.id,
          tenancyId: paymentTenancyId,
          depositId: deposit?.id,
          proofFileId: tenantPaymentReport?.proofFileId ?? input.proofFileId,
          amount: paymentAmount,
          method: input.method,
          paymentType,
          reference: input.reference?.trim() || null,
          note: input.note?.trim() || null,
          receivedAt: new Date(input.receivedAt),
          recordedBy: userId,
        },
      });
      if (deposit) {
        const receivedAmount = deposit.receivedAmount.plus(paymentAmount);
        const heldBalance = deposit.heldBalance.plus(paymentAmount);
        await transaction.deposit.update({
          where: { id: deposit.id },
          data: {
            receivedAmount,
            heldBalance,
            status: receivedAmount.gte(deposit.requiredAmount)
              ? DepositStatus.HELD
              : DepositStatus.PARTIALLY_RECEIVED,
          },
        });
        await transaction.depositTransaction.create({
          data: {
            depositId: deposit.id,
            type: DepositTransactionType.RECEIPT,
            amount: paymentAmount,
            date: new Date(input.receivedAt),
            reason: input.note?.trim() || 'Security deposit received',
            recordedBy: userId,
          },
        });
      }
      let appliedAllocationTotal = new Prisma.Decimal(0);
      for (const allocation of allocationsToApply) {
        const allocatedAmount = allocation.amount;
        appliedAllocationTotal = appliedAllocationTotal.plus(allocatedAmount);
        const charge = byId.get(allocation.rentChargeId)!;
        const balance = charge.balance.minus(allocatedAmount);
        await transaction.paymentAllocation.create({
          data: {
            paymentId: created.id,
            rentChargeId: charge.id,
            allocatedAmount,
          },
        });
        await transaction.rentCharge.update({
          where: { id: charge.id },
          data: {
            balance,
            status: balance.isZero()
              ? RentChargeStatus.PAID
              : charge.dueDate < dateOnly(new Date().toISOString())
                ? RentChargeStatus.OVERDUE
                : RentChargeStatus.PARTIALLY_PAID,
          },
        });
        if (balance.isZero()) {
          await transaction.notification.updateMany({
            where: {
              deduplicationKey: { startsWith: `rent-reminder:${charge.id}:` },
              status: 'QUEUED',
            },
            data: { status: 'CANCELLED' },
          });
        }
      }
      await addAudit(transaction, organisationId, userId, 'payment.recorded', 'payment', created.id, {
        amount: paymentAmount.toString(),
        paymentType,
        allocationCount: allocationsToApply.length,
        unappliedAdvanceCredit: paymentAmount.minus(appliedAllocationTotal).toString(),
        manualRecord: true,
      });
      if (tenantPaymentReport) {
        const reviewed = await transaction.tenantPaymentReport.updateMany({
          where: { id: tenantPaymentReport.id, status: 'PENDING' },
          data: {
            status: 'CONFIRMED',
            reviewedByUserId: userId,
            reviewedAt: new Date(),
            managerNote: `Recorded as payment ${created.id}`,
          },
        });
        if (reviewed.count !== 1) {
          throw new ConflictException('This tenant payment report was already processed');
        }
        await addAudit(
          transaction,
          organisationId,
          userId,
          'tenant_payment_report.confirmed',
          'tenant_payment_report',
          tenantPaymentReport.id,
          { paymentId: created.id },
        );
      }
      return { payment: created, confirmedReport: tenantPaymentReport };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 20_000,
    });
    const tenantNotified = result.confirmedReport
      ? await this.notifyTenantPaymentReport(
          result.confirmedReport.id,
          result.confirmedReport.tenant.email,
          {
            status: 'CONFIRMED',
            tenantName: result.confirmedReport.tenant.legalName,
            propertyName: result.confirmedReport.tenancy.property.name,
            unitLabel:
              result.confirmedReport.tenancy.unit?.unitNumber ??
              result.confirmedReport.tenancy.rentalSpaceLabel ??
              'Rental space',
            amount: result.confirmedReport.amount.toString(),
            currency:
              result.confirmedReport.tenancy.property.organisation.currency,
            rentPeriod: result.confirmedReport.rentPeriod,
            receivedAt: result.confirmedReport.receivedAt,
            paymentMethod: result.confirmedReport.method,
            reference: result.confirmedReport.reference,
          },
        )
      : undefined;
    return {
      payment: result.payment,
      ...(result.confirmedReport ? { tenantNotified } : {}),
    };
  }

  async reversePayment(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    paymentId: string,
    input: ReversalInput,
  ) {
    assertCanManage(role);
    const payment = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.payment.findFirst({
        where: { id: paymentId, organisationId },
        include: { allocations: { include: { rentCharge: true } }, deposit: true },
      });
      if (!existing) throw new NotFoundException('Payment was not found in this organisation');
      if (existing.reversedAt) throw new ConflictException('This payment has already been reversed');
      for (const allocation of existing.allocations) {
        const balance = allocation.rentCharge.balance.plus(allocation.allocatedAmount);
        await transaction.rentCharge.update({
          where: { id: allocation.rentChargeId },
          data: {
            balance,
            status: allocation.rentCharge.status === RentChargeStatus.VOID
              ? RentChargeStatus.VOID
              : balance.isZero()
                ? RentChargeStatus.PAID
                : balance.lt(allocation.rentCharge.amount)
                  ? RentChargeStatus.PARTIALLY_PAID
                  : allocation.rentCharge.dueDate < dateOnly(new Date().toISOString())
                    ? RentChargeStatus.OVERDUE
                    : RentChargeStatus.PENDING,
          },
        });
      }
      if (existing.paymentType === PaymentType.SECURITY_DEPOSIT && existing.deposit) {
        const receivedAmount = existing.deposit.receivedAmount.minus(existing.amount);
        const heldBalance = existing.deposit.heldBalance.minus(existing.amount);
        if (receivedAmount.lt(0) || heldBalance.lt(0)) {
          throw new ConflictException('The security deposit balance cannot be reversed');
        }
        await transaction.deposit.update({
          where: { id: existing.deposit.id },
          data: {
            receivedAmount,
            heldBalance,
            status: heldBalance.isZero()
              ? receivedAmount.isZero()
                ? DepositStatus.NOT_RECEIVED
                : DepositStatus.REFUNDED
              : receivedAmount.lt(existing.deposit.requiredAmount)
                ? DepositStatus.PARTIALLY_RECEIVED
                : DepositStatus.HELD,
          },
        });
        await transaction.depositTransaction.create({
          data: {
            depositId: existing.deposit.id,
            type: DepositTransactionType.ADJUSTMENT,
            amount: existing.amount,
            date: new Date(),
            reason: `Payment reversal: ${input.reason.trim()}`,
            recordedBy: userId,
          },
        });
      }
      const updated = await transaction.payment.update({
        where: { id: paymentId },
        data: {
          reversedAt: new Date(),
          reversedBy: userId,
          reversalReason: input.reason.trim(),
        },
      });
      await addAudit(transaction, organisationId, userId, 'payment.reversed', 'payment', paymentId, {
        reason: input.reason.trim(),
      });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { payment };
  }

  async reconcilePayment(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    paymentId: string,
    input: PaymentReconciliationInput,
  ) {
    assertCanManage(role);
    const periodBounds = rentPeriodBounds(input.rentPeriod);
    const result = await this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({
        where: { id: paymentId, organisationId },
        include: {
          allocations: {
            select: {
              allocatedAmount: true,
              rentCharge: { select: { tenancyId: true, period: true } },
            },
          },
        },
      });
      if (!payment) throw new NotFoundException('Payment was not found in this organisation');
      if (payment.reversedAt) throw new ConflictException('A reversed payment cannot be reconciled');
      if (!payment.tenantId) {
        throw new ConflictException('This payment has no tenant and cannot be assigned to a rent month');
      }

      const tenancy = await transaction.tenancy.findFirst({
        where: {
          id: input.tenancyId,
          tenantId: payment.tenantId,
          ...tenancyPropertyScope(organisationId, role, userId),
        },
        select: { id: true, status: true },
      });
      if (!tenancy) {
        throw new NotFoundException('Select a tenancy belonging to this payment and organisation');
      }
      if (payment.tenancyId && payment.tenancyId !== tenancy.id) {
        throw new ConflictException('This payment is already linked to a different tenancy');
      }

      const allocatedTenancyIds = new Set(
        payment.allocations.map((allocation) => allocation.rentCharge.tenancyId),
      );
      const allocatedPeriods = new Set(
        payment.allocations.map((allocation) => allocation.rentCharge.period),
      );
      if (
        (allocatedTenancyIds.size > 0 && (allocatedTenancyIds.size !== 1 || !allocatedTenancyIds.has(tenancy.id))) ||
        (allocatedPeriods.size > 0 && (allocatedPeriods.size !== 1 || !allocatedPeriods.has(input.rentPeriod)))
      ) {
        throw new ConflictException('A payment cannot be reconciled across different tenancies or rent months');
      }

      const alreadyAllocated = payment.allocations.reduce(
        (total, allocation) => total.plus(allocation.allocatedAmount),
        new Prisma.Decimal(0),
      );
      const availableCredit = payment.amount.minus(alreadyAllocated);
      if (availableCredit.lte(0)) {
        throw new ConflictException('This payment has no unallocated balance to reconcile');
      }
      await assertWholeFrancsIfRwf(transaction, organisationId, [availableCredit.toString()]);

      let charge = await transaction.rentCharge.findUnique({
        where: {
          tenancyId_period: { tenancyId: tenancy.id, period: input.rentPeriod },
        },
        select: { id: true, balance: true, dueDate: true, status: true },
      });
      if (!charge) {
        if (tenancy.status !== TenancyStatus.ACTIVE) {
          throw new ConflictException('An active tenancy and lease are required to create this rent charge');
        }
        const lease = await transaction.lease.findFirst({
          where: {
            tenancyId: tenancy.id,
            status: LeaseStatus.ACTIVE,
            startDate: { lte: periodBounds.end },
            endDate: { gte: periodBounds.start },
          },
          orderBy: { startDate: 'desc' },
          select: { rentAmount: true, dueDay: true },
        });
        if (!lease) {
          throw new ConflictException(
            'No rent charge exists for this month, and an active lease covering the month is required to create one',
          );
        }
        const dueDate = rentDueDate(input.rentPeriod, lease.dueDay);
        charge = await transaction.rentCharge.create({
          data: {
            tenancyId: tenancy.id,
            period: input.rentPeriod,
            dueDate,
            amount: lease.rentAmount,
            balance: lease.rentAmount,
            status: dueDate < dateOnly(new Date().toISOString())
              ? RentChargeStatus.OVERDUE
              : RentChargeStatus.PENDING,
          },
          select: { id: true, balance: true, dueDate: true, status: true },
        });
        await addAudit(
          transaction,
          organisationId,
          userId,
          'rent_charge.generated',
          'rent_charge',
          charge.id,
          { period: input.rentPeriod, paymentReconciliation: true },
        );
      }
      if (charge.status === RentChargeStatus.VOID) {
        throw new ConflictException('The rent charge for this month has been voided');
      }
      if (charge.balance.lte(0)) {
        throw new ConflictException('The selected rent month is already fully paid');
      }

      const allocatedAmount = charge.balance.lt(availableCredit)
        ? charge.balance
        : availableCredit;
      const balance = charge.balance.minus(allocatedAmount);
      const allocation = await transaction.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          rentChargeId: charge.id,
          allocatedAmount,
        },
      });
      await transaction.rentCharge.update({
        where: { id: charge.id },
        data: {
          balance,
          status: balance.isZero()
            ? RentChargeStatus.PAID
            : charge.dueDate < dateOnly(new Date().toISOString())
              ? RentChargeStatus.OVERDUE
              : RentChargeStatus.PARTIALLY_PAID,
        },
      });
      if (balance.isZero()) {
        await transaction.notification.updateMany({
          where: {
            deduplicationKey: { startsWith: `rent-reminder:${charge.id}:` },
            status: 'QUEUED',
          },
          data: { status: 'CANCELLED' },
        });
      }
      await addAudit(
        transaction,
        organisationId,
        userId,
        'payment.reconciled',
        'payment',
        payment.id,
        {
          rentChargeId: charge.id,
          period: input.rentPeriod,
          amount: allocatedAmount.toString(),
        },
      );
      return { allocation, rentChargeId: charge.id, period: input.rentPeriod };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 20_000,
    });
    return result;
  }

  async paymentReceipt(organisationId: string, userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, organisationId },
      include: {
        tenant: { select: { legalName: true } },
        organisation: { select: { name: true, currency: true } },
        allocations: {
          include: {
            rentCharge: {
              select: {
                period: true,
                tenancy: {
                  select: {
                    unit: {
                      select: { unitNumber: true, property: { select: { name: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!payment) throw new NotFoundException('Payment was not found in this organisation');
    await this.prisma.auditLog.create({
      data: {
        organisationId,
        userId,
        action: 'payment.receipt_downloaded',
        entityType: 'payment',
        entityId: paymentId,
      },
    });
    return payment;
  }

  async listDeposits(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      deposits: await this.prisma.deposit.findMany({
        where: { tenancy: tenancyPropertyScope(organisationId, role, userId) },
        include: {
          transactions: { orderBy: { date: 'desc' } },
          tenancy: {
            select: {
              id: true,
              tenant: { select: { legalName: true } },
              unit: { select: { unitNumber: true, property: { select: { name: true } } } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
    };
  }

  async addDepositTransaction(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    depositId: string,
    input: DepositTransactionInput,
  ) {
    assertCanManage(role);
    const transactionResult = await this.prisma.$transaction(async (transaction) => {
      const deposit = await transaction.deposit.findFirst({
        where: { id: depositId, tenancy: { property: { organisationId } } },
      });
      if (!deposit) throw new NotFoundException('Deposit was not found in this organisation');
      await assertWholeFrancsIfRwf(transaction, organisationId, [input.amount]);
      const value = amount(input.amount, 'Deposit transaction');
      let receivedAmount = deposit.receivedAmount;
      let heldBalance = deposit.heldBalance;
      if (input.type === DepositTransactionType.RECEIPT) {
        if (receivedAmount.plus(value).gt(deposit.requiredAmount)) {
          throw new ConflictException('Deposit receipt exceeds the required deposit amount');
        }
        receivedAmount = receivedAmount.plus(value);
        heldBalance = heldBalance.plus(value);
      } else if (
        input.type === DepositTransactionType.REFUND ||
        input.type === DepositTransactionType.DEDUCTION
      ) {
        if (value.gt(heldBalance)) throw new ConflictException('Transaction exceeds the deposit held balance');
        heldBalance = heldBalance.minus(value);
      } else {
        receivedAmount = receivedAmount.plus(value);
        heldBalance = heldBalance.plus(value);
      }
      const status = heldBalance.isZero()
        ? receivedAmount.isZero()
          ? DepositStatus.NOT_RECEIVED
          : DepositStatus.REFUNDED
        : heldBalance.lt(receivedAmount)
          ? DepositStatus.PARTIALLY_REFUNDED
          : receivedAmount.lt(deposit.requiredAmount)
            ? DepositStatus.PARTIALLY_RECEIVED
            : DepositStatus.HELD;
      const updated = await transaction.deposit.update({
        where: { id: deposit.id },
        data: { receivedAmount, heldBalance, status },
      });
      const created = await transaction.depositTransaction.create({
        data: {
          depositId: deposit.id,
          type: input.type,
          amount: value,
          date: dateOnly(input.date),
          reason: input.reason.trim(),
          recordedBy: userId,
        },
      });
      await addAudit(transaction, organisationId, userId, 'deposit.transaction_recorded', 'deposit', deposit.id, {
        transactionType: input.type,
        amount: value.toString(),
      });
      return { deposit: updated, transaction: created };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return transactionResult;
  }

  async listExpenses(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      expenses: await this.prisma.expense.findMany({
        where: { property: propertyScopeWhere(organisationId, role, userId) },
        include: { property: { select: { id: true, name: true } } },
        orderBy: { date: 'desc' },
      }),
    };
  }

  async createExpense(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: ExpenseInput,
  ) {
    assertCanManage(role);
    const expense = await this.prisma.$transaction(async (transaction) => {
      const property = await transaction.property.findFirst({
        where: { id: input.propertyId, organisationId },
        select: { id: true },
      });
      if (!property) throw new NotFoundException('Property was not found in this organisation');
      await assertWholeFrancsIfRwf(transaction, organisationId, [input.amount]);
      if (input.evidenceFileId) {
        const file = await transaction.storedFile.findFirst({
          where: {
            id: input.evidenceFileId,
            organisationId,
            uploadStatus: 'UPLOADED',
          },
          select: { id: true },
        });
        if (!file) throw new NotFoundException('Uploaded expense evidence was not found in this organisation');
      }
      const created = await transaction.expense.create({
        data: {
          propertyId: property.id,
          category: input.category.trim(),
          amount: amount(input.amount, 'Expense'),
          date: dateOnly(input.date),
          supplier: input.supplier?.trim() || null,
          evidenceFileId: input.evidenceFileId,
        },
      });
      await addAudit(transaction, organisationId, userId, 'expense.created', 'expense', created.id);
      return created;
    });
    return { expense };
  }

  async attachExpenseEvidence(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    expenseId: string,
    input: FileEvidenceInput,
  ) {
    assertCanManage(role);
    const expense = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.expense.findFirst({
        where: { id: expenseId, property: { organisationId } },
        select: { id: true, evidenceFileId: true },
      });
      if (!existing) throw new NotFoundException('Expense was not found in this organisation');
      if (existing.evidenceFileId) throw new ConflictException('Evidence is already attached to this expense');
      const file = await transaction.storedFile.findFirst({
        where: { id: input.fileId, organisationId, uploadStatus: 'UPLOADED' },
        select: { id: true },
      });
      if (!file) throw new NotFoundException('Uploaded expense evidence was not found in this organisation');
      const updated = await transaction.expense.update({
        where: { id: expenseId },
        data: { evidenceFileId: file.id },
      });
      await addAudit(transaction, organisationId, userId, 'expense.evidence_attached', 'expense', expenseId);
      return updated;
    });
    return { expense };
  }

  async reverseExpense(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    expenseId: string,
    input: ReversalInput,
  ) {
    assertCanManage(role);
    const expense = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.expense.findFirst({
        where: { id: expenseId, property: { organisationId } },
        select: { id: true, reversedAt: true },
      });
      if (!existing) throw new NotFoundException('Expense was not found in this organisation');
      if (existing.reversedAt) throw new ConflictException('This expense has already been reversed');
      const updated = await transaction.expense.update({
        where: { id: expenseId },
        data: { reversedAt: new Date(), reversedBy: userId, reversalReason: input.reason.trim() },
      });
      await addAudit(transaction, organisationId, userId, 'expense.reversed', 'expense', expenseId, {
        reason: input.reason.trim(),
      });
      return updated;
    });
    return { expense };
  }

  async reverseUtilityBill(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    billId: string,
    input: ReversalInput,
  ) {
    assertCanManage(role);
    const utilityBill = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.utilityBill.findFirst({
        where: { id: billId, property: { organisationId } },
        select: { id: true, reversedAt: true },
      });
      if (!existing) throw new NotFoundException('Utility bill was not found in this organisation');
      if (existing.reversedAt) throw new ConflictException('This utility bill has already been reversed');
      const updated = await transaction.utilityBill.update({
        where: { id: billId },
        data: { reversedAt: new Date(), reversedBy: userId, reversalReason: input.reason.trim() },
      });
      await addAudit(transaction, organisationId, userId, 'utility_bill.reversed', 'utility_bill', billId, {
        reason: input.reason.trim(),
      });
      return updated;
    });
    return { utilityBill };
  }

  async listUtilities(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      utilityBills: await this.prisma.utilityBill.findMany({
        where: { property: propertyScopeWhere(organisationId, role, userId) },
        include: {
          property: { select: { id: true, name: true } },
          allocations: { include: { unit: { select: { id: true, unitNumber: true } } } },
        },
        orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
      }),
    };
  }

  async createUtilityBill(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: UtilityInput,
  ) {
    assertCanManage(role);
    const total = amount(input.totalAmount, 'Utility bill');
    const allocationTotal = input.allocations.reduce(
      (sum, allocation) => sum.plus(amount(allocation.amount, 'Utility allocation')),
      new Prisma.Decimal(0),
    );
    if (!allocationTotal.eq(total)) {
      throw new BadRequestException('Utility allocations must add up to the bill total');
    }
    if (new Set(input.allocations.map(({ unitId }) => unitId)).size !== input.allocations.length) {
      throw new BadRequestException('Each unit can only be allocated once per utility bill');
    }
    try {
      const utilityBill = await this.prisma.$transaction(async (transaction) => {
        const property = await transaction.property.findFirst({
          where: { id: input.propertyId, organisationId },
          select: { id: true },
        });
        if (!property) throw new NotFoundException('Property was not found in this organisation');
        await assertWholeFrancsIfRwf(transaction, organisationId, [
          input.totalAmount,
          ...input.allocations.map((allocation) => allocation.amount),
        ]);
        if (input.evidenceFileId) {
          const file = await transaction.storedFile.findFirst({
            where: {
              id: input.evidenceFileId,
              organisationId,
              uploadStatus: 'UPLOADED',
            },
            select: { id: true },
          });
          if (!file) throw new NotFoundException('Uploaded utility evidence was not found in this organisation');
        }
        const units = await transaction.unit.findMany({
          where: { id: { in: input.allocations.map(({ unitId }) => unitId) }, propertyId: property.id },
          select: { id: true },
        });
        if (units.length !== input.allocations.length) {
          throw new NotFoundException('One or more utility units do not belong to this property');
        }
        const created = await transaction.utilityBill.create({
          data: {
            propertyId: property.id,
            utilityType: input.utilityType.trim(),
            period: input.period,
            totalAmount: total,
            allocations: {
              create: input.allocations.map((allocation) => ({
                unitId: allocation.unitId,
                allocatedAmount: amount(allocation.amount, 'Utility allocation'),
                calculationMethod: allocation.calculationMethod.trim(),
              })),
            },
          },
          include: { allocations: true },
        });
        await addAudit(transaction, organisationId, userId, 'utility_bill.created', 'utility_bill', created.id);
        return created;
      });
      return { utilityBill };
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('A utility bill already exists for this type and period');
      throw error;
    }
  }

  async attachUtilityEvidence(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    billId: string,
    input: FileEvidenceInput,
  ) {
    assertCanManage(role);
    const utilityBill = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.utilityBill.findFirst({
        where: { id: billId, property: { organisationId } },
        select: { id: true, evidenceFileId: true },
      });
      if (!existing) throw new NotFoundException('Utility bill was not found in this organisation');
      if (existing.evidenceFileId) throw new ConflictException('Evidence is already attached to this utility bill');
      const file = await transaction.storedFile.findFirst({
        where: { id: input.fileId, organisationId, uploadStatus: 'UPLOADED' },
        select: { id: true },
      });
      if (!file) throw new NotFoundException('Uploaded utility evidence was not found in this organisation');
      const updated = await transaction.utilityBill.update({
        where: { id: billId },
        data: { evidenceFileId: file.id },
      });
      await addAudit(transaction, organisationId, userId, 'utility_bill.evidence_attached', 'utility_bill', billId);
      return updated;
    });
    return { utilityBill };
  }

  async listMaintenance(
    organisationId: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    return {
      requests: await this.prisma.maintenanceRequest.findMany({
        where: {
          unit: { property: propertyScopeWhere(organisationId, role, userId) },
          ...(role === MembershipRole.MAINTENANCE_STAFF
            ? { assignedToUserId: userId }
            : {}),
        },
        include: {
          tenant: { select: { id: true, legalName: true } },
          unit: { select: { id: true, unitNumber: true, property: { select: { id: true, name: true } } } },
          assignedTo: { select: { id: true, name: true, email: true, phone: true } },
          expenses: true,
          sourceInspection: { select: { id: true, type: true, inspectedAt: true } },
          media: {
            include: { file: { select: { id: true, fileName: true, mimeType: true } } },
            orderBy: { createdAt: 'asc' },
          },
          activities: { orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    };
  }

  async createMaintenance(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: MaintenanceInput,
  ) {
    assertCanManage(role);
    const request = await this.prisma.$transaction(async (transaction) => {
      const unit = await transaction.unit.findFirst({
        where: { id: input.unitId, property: { organisationId } },
        select: { id: true },
      });
      if (!unit) throw new NotFoundException('Unit was not found in this organisation');
      const photoFileIds = [...new Set(input.photoFileIds ?? [])];
      const files = photoFileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: photoFileIds },
              organisationId,
              uploadStatus: 'UPLOADED',
              mimeType: { in: ['image/jpeg', 'image/png', 'image/webp'] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== photoFileIds.length) {
        throw new BadRequestException('One or more maintenance photos are not available');
      }
      if (input.tenantId) {
        const tenancy = await transaction.tenancy.findFirst({
          where: {
            tenantId: input.tenantId,
            unitId: unit.id,
            status: TenancyStatus.ACTIVE,
          },
          select: { id: true },
        });
        if (!tenancy) throw new BadRequestException('Tenant is not currently assigned to this unit');
      }
      const created = await transaction.maintenanceRequest.create({
        data: {
          unitId: unit.id,
          tenantId: input.tenantId,
          category: input.category.trim(),
          description: input.description.trim(),
          priority: input.priority,
          priorityOverridden: true,
          assignedPersonName: input.assignedPersonName?.trim() || null,
          assignedPersonPhone: input.assignedPersonPhone?.trim() || null,
          shareTechnicianWithTenant: input.shareTechnicianWithTenant ?? true,
          media: {
            create: files.map((file) => ({
              fileId: file.id,
              stage: MaintenanceMediaStage.REQUEST,
              uploadedByUserId: userId,
            })),
          },
          activities: {
            create: {
              actorUserId: userId,
              actorLabel: 'Property manager',
              action: 'REQUEST_CREATED',
              toStatus: MaintenanceStatus.SUBMITTED,
              details: 'Manager created a maintenance request',
            },
          },
        },
      });
      await addAudit(transaction, organisationId, userId, 'maintenance.created', 'maintenance_request', created.id);
      return created;
    });
    return { request };
  }

  async updateMaintenance(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    requestId: string,
    input: MaintenanceUpdateInput,
  ) {
    assertCanManage(role);
    const request = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.maintenanceRequest.findFirst({
        where: { id: requestId, unit: { property: { organisationId } } },
        include: {
          tenant: { select: { legalName: true, email: true } },
          unit: {
            select: {
              unitNumber: true,
              property: { select: { name: true } },
            },
          },
        },
      });
      if (!existing) throw new NotFoundException('Maintenance request was not found in this organisation');
      const valueChanged = (
        next: string | undefined,
        previous: string | null | undefined,
      ) => {
        const normalizedNext = next?.trim();
        return Boolean(normalizedNext) && normalizedNext !== previous?.trim();
      };
      const shouldNotifyTenant =
        existing.status !== input.status ||
        (input.priority !== undefined && input.priority !== existing.priority) ||
        valueChanged(input.assignedPersonName, existing.assignedPersonName) ||
        valueChanged(input.assignedPersonPhone, existing.assignedPersonPhone) ||
        valueChanged(input.visitDateWindow, existing.visitDateWindow) ||
        (input.shareTechnicianWithTenant !== undefined &&
          input.shareTechnicianWithTenant !== existing.shareTechnicianWithTenant) ||
        valueChanged(input.managerNote, existing.managerNote) ||
        valueChanged(input.resolutionNotes, existing.resolutionNotes) ||
        (input.assignedToUserId !== undefined &&
          input.assignedToUserId !== existing.assignedToUserId);
      await assertWholeFrancsIfRwf(transaction, organisationId, [
        input.estimatedCost,
        input.actualCost,
      ]);
      const updatingVerifiedCompletion =
        existing.status === MaintenanceStatus.COMPLETED &&
        input.status === MaintenanceStatus.COMPLETED;
      if (
        input.status === MaintenanceStatus.COMPLETED &&
        existing.status !== MaintenanceStatus.COMPLETION_REPORTED &&
        !updatingVerifiedCompletion &&
        !(
          (
            existing.status === MaintenanceStatus.SUBMITTED ||
            existing.status === MaintenanceStatus.APPROVED ||
            existing.status === MaintenanceStatus.ASSIGNED ||
            existing.status === MaintenanceStatus.IN_PROGRESS
          ) &&
            input.actualCost !== undefined
        )
      ) {
        throw new ConflictException('A completion report must be submitted before manager verification');
      }
      const allowed: Record<MaintenanceStatus, MaintenanceStatus[]> = {
        SUBMITTED: [MaintenanceStatus.SUBMITTED, MaintenanceStatus.APPROVED, MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED],
        APPROVED: [MaintenanceStatus.APPROVED, MaintenanceStatus.ASSIGNED, MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED],
        ASSIGNED: [MaintenanceStatus.ASSIGNED, MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.COMPLETED],
        IN_PROGRESS: [MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.COMPLETION_REPORTED, MaintenanceStatus.COMPLETED],
        COMPLETION_REPORTED: [MaintenanceStatus.COMPLETION_REPORTED, MaintenanceStatus.COMPLETED, MaintenanceStatus.IN_PROGRESS],
        COMPLETED: [MaintenanceStatus.COMPLETED, MaintenanceStatus.IN_PROGRESS],
        REJECTED: [MaintenanceStatus.REJECTED],
      };
      if (!allowed[existing.status].includes(input.status)) {
        throw new ConflictException(`Cannot move a ${existing.status.toLowerCase()} request to ${input.status.toLowerCase()}`);
      }
      if (
        input.status === MaintenanceStatus.REJECTED &&
        !input.managerNote?.trim()
      ) {
        throw new BadRequestException('Add a reason before rejecting the maintenance request');
      }
      if (
        input.status === MaintenanceStatus.IN_PROGRESS &&
        (existing.status === MaintenanceStatus.COMPLETION_REPORTED ||
          existing.status === MaintenanceStatus.COMPLETED) &&
        !input.managerNote?.trim()
      ) {
        throw new BadRequestException('Add a reason before returning or reopening this maintenance request');
      }
      if (input.assignedToUserId) {
        const membership = await transaction.organisationMember.findUnique({
          where: {
            organisationId_userId: {
              organisationId,
              userId: input.assignedToUserId,
            },
          },
          select: { status: true, role: true },
        });
        if (
          membership?.status !== MembershipStatus.ACTIVE ||
          membership.role !== MembershipRole.MAINTENANCE_STAFF
        ) {
          throw new BadRequestException('Assignee must be an active maintenance staff member');
        }
      }
      if (
        input.status === MaintenanceStatus.ASSIGNED &&
        (input.assignedPersonName !== undefined && !input.assignedPersonName.trim() ||
          input.assignedPersonPhone !== undefined && !input.assignedPersonPhone.trim() ||
          input.managerNote !== undefined && !input.managerNote.trim())
      ) {
        throw new BadRequestException('Enter the worker name, phone number, and a note before assigning the request');
      }
      if (input.status === MaintenanceStatus.ASSIGNED) {
        const assigningExternalPerson = Boolean(
          input.assignedPersonName?.trim() || existing.assignedPersonName?.trim(),
        );
        const hasTeamMember = !input.assignedPersonName?.trim() &&
          Boolean(input.assignedToUserId || existing.assignedToUserId);
        const assignedPersonName = input.assignedPersonName?.trim() || existing.assignedPersonName?.trim();
        const assignedPersonPhone = input.assignedPersonPhone?.trim() || existing.assignedPersonPhone?.trim();
        const managerNote = input.managerNote?.trim() || existing.managerNote?.trim();
        if (assigningExternalPerson && (!assignedPersonName || !assignedPersonPhone || !managerNote)) {
          throw new BadRequestException('Enter the worker name, phone number, and a note before assigning the request');
        }
        if (!assigningExternalPerson && !hasTeamMember) {
          throw new BadRequestException('Enter the worker name, phone number, and a note before assigning the request');
        }
      }
      if (input.actualCost && input.status !== MaintenanceStatus.COMPLETED) {
        throw new BadRequestException('Actual cost can be recorded when completing the request');
      }
      if (input.actualCostPayer && input.status !== MaintenanceStatus.COMPLETED) {
        throw new BadRequestException('The repair cost payer can be recorded when completing the request');
      }
      if (
        input.status === MaintenanceStatus.COMPLETION_REPORTED &&
        !input.resolutionNotes?.trim()
      ) {
        throw new BadRequestException('Add completion notes before submitting a completion report');
      }
      if (input.invoiceFileId && !input.actualCost) {
        throw new BadRequestException('An invoice must be attached with an actual cost');
      }
      if (input.invoiceFileId) {
        const file = await transaction.storedFile.findFirst({
          where: {
            id: input.invoiceFileId,
            organisationId,
            uploadStatus: 'UPLOADED',
          },
          select: { id: true },
        });
        if (!file) throw new NotFoundException('Uploaded maintenance invoice was not found in this organisation');
      }
      const photoFileIds = [...new Set(input.completionPhotoFileIds ?? [])];
      if (photoFileIds.length && input.status !== MaintenanceStatus.COMPLETION_REPORTED) {
        throw new BadRequestException('Completion photos can only be attached to a completion report');
      }
      const files = photoFileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: photoFileIds },
              organisationId,
              uploadStatus: 'UPLOADED',
              mimeType: { in: ['image/jpeg', 'image/png', 'image/webp'] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== photoFileIds.length) {
        throw new BadRequestException('One or more completion photos are not available');
      }
      const updated = await transaction.maintenanceRequest.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          priority: input.priority,
          priorityOverridden: input.priority !== undefined &&
            input.priority !== existing.priority
            ? true
            : undefined,
          assignedToUserId: input.assignedPersonName?.trim()
            ? null
            : input.assignedToUserId,
          assignedPersonName: input.assignedToUserId
            ? null
            : input.assignedPersonName?.trim() || undefined,
          assignedPersonPhone: input.assignedToUserId
            ? null
            : input.assignedPersonPhone?.trim() || undefined,
          shareTechnicianWithTenant: input.shareTechnicianWithTenant,
          visitDateWindow: input.visitDateWindow !== undefined
            ? input.visitDateWindow.trim() || null
            : undefined,
          managerNote: input.managerNote !== undefined
            ? input.managerNote.trim() || null
            : input.assignedToUserId
              ? null
              : undefined,
          estimatedCost: input.estimatedCost ? amount(input.estimatedCost, 'Estimated cost') : undefined,
          actualCost: input.actualCost ? amount(input.actualCost, 'Actual cost', true) : undefined,
          actualCostPayer: input.actualCostPayer,
          resolutionNotes: input.resolutionNotes?.trim(),
          completionReportedAt: input.status === MaintenanceStatus.COMPLETION_REPORTED
            ? new Date()
            : undefined,
          completedAt: input.status === MaintenanceStatus.COMPLETED
            ? new Date()
            : input.status === MaintenanceStatus.IN_PROGRESS && existing.status === MaintenanceStatus.COMPLETED
              ? null
              : undefined,
          media: {
            create: files.map((file) => ({
              fileId: file.id,
              stage: MaintenanceMediaStage.COMPLETION,
              uploadedByUserId: userId,
            })),
          },
          activities: {
            create: {
              actorUserId: userId,
              actorLabel: 'Property manager',
              action: input.status === MaintenanceStatus.COMPLETION_REPORTED
                ? 'COMPLETION_REPORTED'
                : input.status === MaintenanceStatus.COMPLETED
                  ? existing.status === MaintenanceStatus.COMPLETED
                    ? 'RESOLUTION_COST_UPDATED'
                    : existing.status !== MaintenanceStatus.COMPLETION_REPORTED
                      ? 'REQUEST_RESOLVED'
                      : 'COMPLETION_VERIFIED'
                  : input.status === MaintenanceStatus.ASSIGNED
                    ? input.assignedPersonName
                      ? 'WORKER_ASSIGNED'
                      : 'TECHNICIAN_ASSIGNED'
                    : input.status === MaintenanceStatus.IN_PROGRESS &&
                      (existing.status === MaintenanceStatus.COMPLETED ||
                        existing.status === MaintenanceStatus.COMPLETION_REPORTED)
                      ? 'REQUEST_REOPENED'
                      : 'STATUS_UPDATED',
              fromStatus: existing.status,
              toStatus: input.status,
              details: input.managerNote?.trim()
                ? [
                    input.assignedPersonName?.trim()
                      ? `Assigned to ${input.assignedPersonName.trim()}${input.assignedPersonPhone?.trim() ? ` · ${input.assignedPersonPhone.trim()}` : ''}`
                      : null,
                    input.managerNote.trim(),
                  ].filter(Boolean).join(' — ')
                : input.resolutionNotes?.trim() ||
                (input.assignedToUserId && input.assignedToUserId !== existing.assignedToUserId
                  ? 'Maintenance technician assigned or changed'
                  : null),
            },
          },
        },
      });
      if (input.actualCost) {
        const existingExpense = await transaction.maintenanceExpense.findFirst({
          where: { requestId: existing.id },
          select: { id: true },
        });
        const expenseAmount = amount(input.actualCost, 'Actual cost', true);
        if (existingExpense) {
          await transaction.maintenanceExpense.update({
            where: { id: existingExpense.id },
            data: {
              amount: expenseAmount,
              invoiceFileId: input.invoiceFileId,
            },
          });
        } else {
          await transaction.maintenanceExpense.create({
            data: {
              requestId: existing.id,
              amount: expenseAmount,
              invoiceFileId: input.invoiceFileId,
            },
          });
        }
      }
      await addAudit(transaction, organisationId, userId, 'maintenance.updated', 'maintenance_request', requestId, {
        status: input.status,
      });
      return {
        request: updated,
        shouldNotifyTenant,
        tenant: existing.tenant,
        unit: existing.unit,
      };
    }, { maxWait: 10_000, timeout: 20_000 });
    if (request.shouldNotifyTenant && request.tenant) {
      await this.notifyTenantMaintenanceUpdate(requestId, request.tenant.email, {
        tenantName: request.tenant.legalName,
        propertyName: request.unit.property.name,
        unitLabel: request.unit.unitNumber,
        category: request.request.category,
        description: request.request.description,
        priority: request.request.priority,
        status: request.request.status,
        assignedPersonName: request.request.shareTechnicianWithTenant !== false
          ? request.request.assignedPersonName
          : null,
        assignedPersonPhone: request.request.shareTechnicianWithTenant !== false
          ? request.request.assignedPersonPhone
          : null,
        managerNote: request.request.managerNote,
        resolutionNotes: request.request.resolutionNotes,
      });
    }
    return { request: request.request };
  }

  async listNotices(organisationId: string, role?: MembershipRole, userId?: string) {
    return {
      notices: await this.prisma.notice.findMany({
        where: { tenancy: tenancyPropertyScope(organisationId, role, userId) },
        include: {
          tenancy: {
            select: {
              tenant: { select: { legalName: true } },
              unit: { select: { unitNumber: true, property: { select: { name: true } } } },
            },
          },
        },
        orderBy: { issueDate: 'desc' },
      }),
    };
  }

  async createNotice(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: NoticeInput,
  ) {
    assertCanManage(role);
    if (input.effectiveDate && dateOnly(input.effectiveDate) < dateOnly(input.issueDate)) {
      throw new BadRequestException('Effective date cannot be before issue date');
    }
    const notice = await this.prisma.$transaction(async (transaction) => {
      const tenancy = await transaction.tenancy.findFirst({
        where: { id: input.tenancyId, unit: { property: { organisationId } } },
        select: { id: true, tenant: { select: { email: true } } },
      });
      if (!tenancy) throw new NotFoundException('Tenancy was not found in this organisation');
      const created = await transaction.notice.create({
        data: {
          tenancyId: tenancy.id,
          type: input.type,
          issueDate: dateOnly(input.issueDate),
          effectiveDate: input.effectiveDate ? dateOnly(input.effectiveDate) : null,
          deliveryStatus: DeliveryStatus.DRAFT,
          issuerUserId: userId,
          recipient: input.recipient?.trim().toLowerCase() || tenancy.tenant.email,
          reason: input.reason.trim(),
          deliveryMethod: input.deliveryMethod?.trim() || null,
        },
      });
      await addAudit(transaction, organisationId, userId, 'notice.created', 'notice', created.id);
      return created;
    });
    return { notice };
  }

  async getFinancialReport(
    organisationId: string,
    from?: string,
    to?: string,
    ownerId?: string,
    role?: MembershipRole,
    userId?: string,
  ) {
    const fromDate = from ? dateOnly(from) : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const toDate = to ? dateOnly(to) : new Date(Date.UTC(new Date().getUTCFullYear(), 11, 31));
    if (toDate < fromDate) throw new BadRequestException('Report end date must not be before its start date');
    let propertyOwner: { id: string; name: string } | null = null;
    if (ownerId) {
      propertyOwner = await this.prisma.propertyOwner.findFirst({
        where: { id: ownerId, organisationId },
        select: { id: true, name: true },
      });
      if (!propertyOwner) throw new NotFoundException('Property owner was not found in this organisation');
    }
    const propertyScope: Prisma.PropertyWhereInput = {
      ...propertyScopeWhere(organisationId, role, userId),
      ...(ownerId ? { propertyOwnerId: ownerId } : {}),
    };
    const paymentPropertyFilters: Prisma.PaymentWhereInput[] = [];
    if (role === MembershipRole.MANAGER) {
      paymentPropertyFilters.push({
        OR: [
          {
            allocations: {
              some: {
                rentCharge: {
                  tenancy: tenancyPropertyScope(organisationId, role, userId),
                },
              },
            },
          },
          { tenancy: { is: tenancyPropertyScope(organisationId, role, userId) } },
        ],
      });
    }
    if (ownerId) {
      paymentPropertyFilters.push({
        allocations: {
          some: {
            rentCharge: {
              tenancy: { unit: { property: propertyScope } },
            },
          },
        },
      });
    }
    const paymentScope: Prisma.PaymentWhereInput = {
      organisationId,
      reversedAt: null,
      receivedAt: { gte: fromDate, lte: toDate },
      ...(paymentPropertyFilters.length ? { AND: paymentPropertyFilters } : {}),
    };
    const allocationPropertyScope =
      role === MembershipRole.MANAGER || ownerId
        ? {
            rentCharge: {
              tenancy: tenancyPropertyScope(organisationId, role, userId),
            },
          }
        : undefined;
    const [
      charges,
      payments,
      allocatedPayments,
      currentOutstanding,
      expenses,
      maintenanceExpenses,
      deposits,
      occupancy,
      paymentDetails,
      propertyExpenseDetails,
      maintenanceExpenseDetails,
    ] = await Promise.all([
      this.prisma.rentCharge.aggregate({
        where: {
          tenancy: { unit: { property: propertyScope } },
          dueDate: { gte: fromDate, lte: toDate },
          status: { not: RentChargeStatus.VOID },
        },
        _sum: { amount: true },
      }),
      this.prisma.payment.aggregate({
        where: paymentScope,
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.paymentAllocation.aggregate({
        where: {
          payment: paymentScope,
          ...(allocationPropertyScope ?? {}),
        },
        _sum: { allocatedAmount: true },
      }),
      this.prisma.rentCharge.aggregate({
        where: {
          tenancy: { unit: { property: propertyScope } },
          status: { in: [RentChargeStatus.PENDING, RentChargeStatus.PARTIALLY_PAID, RentChargeStatus.OVERDUE] },
        },
        _sum: { balance: true },
      }),
      this.prisma.expense.aggregate({
        where: { property: propertyScope, reversedAt: null, date: { gte: fromDate, lte: toDate } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.maintenanceExpense.aggregate({
        where: {
          request: { unit: { property: propertyScope } },
          createdAt: { gte: fromDate, lte: toDate },
        },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.deposit.aggregate({
        where: { tenancy: { unit: { property: propertyScope } } },
        _sum: { receivedAmount: true, heldBalance: true },
      }),
      this.prisma.unit.groupBy({
        by: ['status'],
        where: { property: propertyScope, status: { not: UnitStatus.ARCHIVED } },
        _count: { _all: true },
      }),
      this.prisma.payment.findMany({
        where: paymentScope,
        select: {
          id: true,
          amount: true,
          method: true,
          reference: true,
          receivedAt: true,
          tenant: { select: { legalName: true } },
          tenancy: {
            select: {
              property: { select: { name: true } },
              unit: {
                select: {
                  unitNumber: true,
                  property: { select: { name: true } },
                },
              },
            },
          },
          allocations: {
            where: allocationPropertyScope,
            select: {
              allocatedAmount: true,
              rentCharge: {
                select: {
                  period: true,
                  tenancy: {
                    select: {
                      property: { select: { name: true } },
                      unit: {
                        select: {
                          unitNumber: true,
                          property: { select: { name: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { receivedAt: 'desc' },
      }),
      this.prisma.expense.findMany({
        where: {
          property: propertyScope,
          reversedAt: null,
          date: { gte: fromDate, lte: toDate },
        },
        select: {
          id: true,
          amount: true,
          date: true,
          category: true,
          supplier: true,
          property: { select: { name: true } },
        },
        orderBy: { date: 'desc' },
      }),
      this.prisma.maintenanceExpense.findMany({
        where: {
          request: { unit: { property: propertyScope } },
          createdAt: { gte: fromDate, lte: toDate },
        },
        select: {
          id: true,
          amount: true,
          supplier: true,
          createdAt: true,
          request: {
            select: {
              category: true,
              tenant: { select: { legalName: true } },
              unit: {
                select: {
                  unitNumber: true,
                  property: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const occupancyCounts = Object.fromEntries(
      occupancy.map((row) => [row.status, row._count._all]),
    ) as Record<string, number>;
    const allocated = allocatedPayments._sum.allocatedAmount ?? new Prisma.Decimal(0);
    const collected = ownerId
      ? allocated
      : payments._sum.amount ?? new Prisma.Decimal(0);
    const ordinaryExpenseTotal = expenses._sum.amount ?? new Prisma.Decimal(0);
    const maintenanceExpenseTotal = maintenanceExpenses._sum.amount ?? new Prisma.Decimal(0);
    return {
      period: { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10) },
      ...(propertyOwner ? { propertyOwner } : {}),
      rent: {
        charged: charges._sum.amount?.toString() ?? '0',
        outstanding: currentOutstanding._sum.balance?.toString() ?? '0',
        collected: collected.toString(),
        appliedToCharges: allocated.toString(),
        unapplied: collected.minus(allocated).toString(),
        paymentCount: payments._count._all,
      },
      expenses: {
        total: ordinaryExpenseTotal.plus(maintenanceExpenseTotal).toString(),
        propertyExpenses: ordinaryExpenseTotal.toString(),
        maintenanceExpenses: maintenanceExpenseTotal.toString(),
        count: expenses._count._all + maintenanceExpenses._count._all,
      },
      sources: {
        income: paymentDetails.map((payment) => ({
          id: payment.id,
          receivedAt: payment.receivedAt,
          method: payment.method,
          reference: payment.reference,
          amount: ownerId
            ? payment.allocations
                .reduce(
                  (total, allocation) => total.plus(allocation.allocatedAmount),
                  new Prisma.Decimal(0),
                )
                .toString()
            : payment.amount.toString(),
          tenantName: payment.tenant?.legalName ?? null,
          propertyName: payment.tenancy?.unit?.property.name ?? payment.tenancy?.property.name ?? null,
          unitNumber: payment.tenancy?.unit?.unitNumber ?? null,
          allocations: payment.allocations.map((allocation) => ({
            amount: allocation.allocatedAmount.toString(),
            period: allocation.rentCharge.period,
            propertyName: allocation.rentCharge.tenancy.unit?.property.name ?? allocation.rentCharge.tenancy.property.name,
            unitNumber: allocation.rentCharge.tenancy.unit?.unitNumber ?? null,
          })),
        })),
        expenses: [
          ...propertyExpenseDetails.map((expense) => ({
            id: expense.id,
            sourceType: 'Property expense',
            date: expense.date,
            amount: expense.amount.toString(),
            category: expense.category,
            supplier: expense.supplier,
            propertyName: expense.property.name,
            unitNumber: null,
            tenantName: null,
          })),
          ...maintenanceExpenseDetails.map((expense) => ({
            id: expense.id,
            sourceType: 'Maintenance expense',
            date: expense.createdAt,
            amount: expense.amount.toString(),
            category: expense.request.category,
            supplier: expense.supplier,
            propertyName: expense.request.unit.property.name,
            unitNumber: expense.request.unit.unitNumber,
            tenantName: expense.request.tenant?.legalName ?? null,
          })),
        ].sort((left, right) => right.date.getTime() - left.date.getTime()),
      },
      deposits: {
        received: deposits._sum.receivedAmount?.toString() ?? '0',
        held: deposits._sum.heldBalance?.toString() ?? '0',
      },
      occupancy: {
        total: Object.values(occupancyCounts).reduce((sum, count) => sum + count, 0),
        occupied: occupancyCounts.OCCUPIED ?? 0,
        available: occupancyCounts.AVAILABLE ?? 0,
      },
    };
  }

  async getTeam(organisationId: string) {
    const now = new Date();
    const [members, invitations] = await Promise.all([
      this.prisma.organisationMember.findMany({
        where: { organisationId },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              propertyAssignments: {
                where: { property: { organisationId } },
                select: {
                  property: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: [{ role: 'asc' }, { invitedAt: 'asc' }],
      }),
      this.prisma.organisationInvitation.findMany({
        where: { organisationId, acceptedAt: null, expiresAt: { gt: now } },
        select: {
          id: true,
          email: true,
          role: true,
          createdAt: true,
          expiresAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      members: [
        ...members,
        ...invitations.map((invitation) => ({
          id: invitation.id,
          role: invitation.role,
          status: MembershipStatus.INVITED,
          invitedAt: invitation.createdAt,
          expiresAt: invitation.expiresAt,
          user: {
            id: invitation.id,
            name: invitation.email,
            email: invitation.email,
            propertyAssignments: [],
          },
        })),
      ],
    };
  }

  async inviteTeamMember(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: TeamInviteInput,
  ) {
    assertCanManage(role);
    if (input.role === MembershipRole.OWNER) {
      throw new BadRequestException('A team invitation cannot grant the owner role');
    }
    if (input.role === MembershipRole.STAFF) {
      throw new BadRequestException('Assign a specific team role instead of generic staff');
    }
    if (input.role === MembershipRole.MANAGER && !input.propertyIds?.length) {
      throw new BadRequestException('Assign at least one property to a property manager');
    }
    if (input.role !== MembershipRole.MANAGER && input.propertyIds?.length) {
      throw new BadRequestException('Property assignments are only valid for property managers');
    }
    if (
      role === MembershipRole.MANAGER ||
      (role === MembershipRole.ADMIN && restrictedAdminGrants.has(input.role))
    ) {
      throw new ForbiddenException('Your role cannot grant that team permission');
    }
    const email = input.email.trim().toLowerCase();
    const target = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    const sender = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true },
    });
    const organisation = await this.prisma.organisation.findUniqueOrThrow({
      where: { id: organisationId },
      select: { name: true },
    });
    const appUrl =
      this.config.get<string>('WEB_APP_URL')?.trim() ||
      this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();

    if (!target) {
      const propertyIds = input.propertyIds ?? [];
      if (propertyIds.length) {
        const properties = await this.prisma.property.findMany({
          where: { organisationId, id: { in: propertyIds } },
          select: { id: true },
        });
        if (properties.length !== propertyIds.length) {
          throw new NotFoundException(
            'One or more assigned properties were not found in this organisation',
          );
        }
      }
      const token = randomBytes(32).toString('hex');
      const invitation = await this.prisma.$transaction(async (transaction) => {
        const created = await transaction.organisationInvitation.upsert({
          where: { organisationId_email: { organisationId, email } },
          create: {
            organisationId,
            invitedByUserId: userId,
            email,
            role: input.role,
            propertyIds,
            tokenHash: this.hashInvitationToken(token),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
          update: {
            invitedByUserId: userId,
            role: input.role,
            propertyIds,
            tokenHash: this.hashInvitationToken(token),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            acceptedAt: null,
          },
          select: { id: true },
        });
        await transaction.auditLog.create({
          data: {
            organisationId,
            userId,
            action: 'team.member_invited',
            entityType: 'organisation_invitation',
            entityId: created.id,
          },
        });
        return created;
      });
      const invitationUrl = new URL('/register', appUrl);
      invitationUrl.searchParams.set('invitation', token);
      try {
        await this.email.send(
          email,
          `Invitation to join ${organisation.name} on PropEase`,
          [
            `${sender.name} invited you to join ${organisation.name} on PropEase as ${input.role}.`,
            '',
            `Create your account using this link within 7 days: ${invitationUrl.toString()}`,
            '',
            'This invitation is intended only for the recipient of this email.',
          ].join('\n'),
        );
      } catch (error) {
        this.logger.error(
          `Invitation email could not be sent for organisation ${organisationId}`,
          error instanceof Error ? error.stack : undefined,
        );
        throw new ServiceUnavailableException(
          'The invitation was saved, but its email could not be sent. Check SMTP settings and retry the invitation.',
        );
      }
      return { invitation: { id: invitation.id, email, role: input.role } };
    }

    if (target.id === userId) throw new BadRequestException('You cannot invite yourself');
    const member = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.organisationMember.findUnique({
        where: { organisationId_userId: { organisationId, userId: target.id } },
        select: { status: true },
      });
      if (existing?.status === MembershipStatus.ACTIVE) {
        throw new ConflictException('This user is already an active team member');
      }
      const created = await transaction.organisationMember.upsert({
        where: { organisationId_userId: { organisationId, userId: target.id } },
        create: {
          organisationId,
          userId: target.id,
          role: input.role,
          status: MembershipStatus.INVITED,
        },
        update: {
          role: input.role,
          status: MembershipStatus.INVITED,
          invitedAt: new Date(),
          joinedAt: null,
        },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      await setPropertyAssignments(
        transaction,
        organisationId,
        target.id,
        input.role,
        input.propertyIds ?? [],
      );
      await addAudit(transaction, organisationId, userId, 'team.member_invited', 'organisation_member', target.id, {
        role: input.role,
        propertyIds: input.propertyIds ?? [],
      });
      return created;
    });
    try {
      await this.email.send(
        email,
        `Invitation to join ${organisation.name} on PropEase`,
        [
          `${sender.name} invited you to join ${organisation.name} on PropEase as ${input.role}.`,
          '',
          `Sign in to PropEase to accept the invitation: ${new URL('/login', appUrl).toString()}`,
        ].join('\n'),
      );
    } catch (error) {
      this.logger.error(
        `Invitation email could not be sent for organisation ${organisationId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException(
        'The invitation was saved, but its email could not be sent. Check SMTP settings and retry the invitation.',
      );
    }
    return { member };
  }

  private hashInvitationToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async changeTeamRole(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    memberId: string,
    input: TeamRoleInput,
  ) {
    assertCanManage(role);
    if (memberId === userId) {
      throw new BadRequestException('You cannot change your own team role');
    }
    if (input.role === MembershipRole.OWNER) {
      throw new BadRequestException('Use organisation ownership transfer to change an owner');
    }
    if (input.role === MembershipRole.STAFF) {
      throw new BadRequestException('Assign a specific team role instead of generic staff');
    }
    if (
      role === MembershipRole.MANAGER ||
      (role === MembershipRole.ADMIN && restrictedAdminGrants.has(input.role))
    ) {
      throw new ForbiddenException('Your role cannot grant that team permission');
    }
    const member = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.organisationMember.findUnique({
        where: { organisationId_userId: { organisationId, userId: memberId } },
      });
      if (!existing) throw new NotFoundException('Team member was not found in this organisation');
      if (existing.role === MembershipRole.OWNER) {
        throw new ForbiddenException('The organisation owner role cannot be changed here');
      }
      if (role === MembershipRole.ADMIN && existing.role === MembershipRole.ADMIN) {
        throw new ForbiddenException('Administrators cannot change another administrator role');
      }
      if (input.role === MembershipRole.MANAGER && existing.role !== MembershipRole.MANAGER && !input.propertyIds?.length) {
        throw new BadRequestException('Assign at least one property to a property manager');
      }
      if (input.role !== MembershipRole.MANAGER && input.propertyIds?.length) {
        throw new BadRequestException('Property assignments are only valid for property managers');
      }
      const updated = await transaction.organisationMember.update({
        where: { organisationId_userId: { organisationId, userId: memberId } },
        data: { role: input.role },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      if (input.propertyIds !== undefined || existing.role !== input.role) {
        await setPropertyAssignments(
          transaction,
          organisationId,
          memberId,
          input.role,
          input.propertyIds ?? [],
        );
      }
      await addAudit(transaction, organisationId, userId, 'team.member_role_changed', 'organisation_member', memberId, {
        role: input.role,
        propertyIds: input.propertyIds ?? [],
      });
      return updated;
    });
    return { member };
  }

  async removeTeamMember(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    memberId: string,
  ) {
    assertCanManage(role);
    if (memberId === userId) {
      throw new BadRequestException('You cannot remove yourself from the organisation');
    }

    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.organisationMember.findUnique({
        where: { organisationId_userId: { organisationId, userId: memberId } },
      });

      if (existing) {
        if (
          existing.role === MembershipRole.OWNER ||
          (role === MembershipRole.ADMIN && existing.role === MembershipRole.ADMIN)
        ) {
          throw new ForbiddenException('Your role cannot remove this team member');
        }
        const member = await transaction.organisationMember.update({
          where: { organisationId_userId: { organisationId, userId: memberId } },
          data: { status: MembershipStatus.SUSPENDED },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        await transaction.propertyAssignment.deleteMany({
          where: { userId: memberId, property: { organisationId } },
        });
        await addAudit(
          transaction,
          organisationId,
          userId,
          'team.member_suspended',
          'organisation_member',
          memberId,
        );
        return { member };
      }

      const invitation = await transaction.organisationInvitation.findFirst({
        where: {
          id: memberId,
          organisationId,
          acceptedAt: null,
        },
        select: { id: true, role: true },
      });
      if (!invitation) {
        throw new NotFoundException('Team member was not found in this organisation');
      }
      if (
        invitation.role === MembershipRole.OWNER ||
        (role === MembershipRole.ADMIN && invitation.role === MembershipRole.ADMIN)
      ) {
        throw new ForbiddenException('Your role cannot remove this team member');
      }
      await transaction.organisationInvitation.delete({
        where: { id: invitation.id },
      });
      await addAudit(
        transaction,
        organisationId,
        userId,
        'team.invitation_revoked',
        'organisation_invitation',
        invitation.id,
      );
      return { invitation: { id: invitation.id, status: 'REVOKED' } };
    });
  }

  async acceptTeamInvitation(organisationId: string, userId: string) {
    const member = await this.prisma.$transaction(async (transaction) => {
      const result = await transaction.organisationMember.updateMany({
        where: {
          organisationId,
          userId,
          status: MembershipStatus.INVITED,
        },
        data: { status: MembershipStatus.ACTIVE, joinedAt: new Date() },
      });
      if (result.count !== 1) {
        throw new NotFoundException('No pending invitation was found for this account');
      }
      await addAudit(transaction, organisationId, userId, 'team.invitation_accepted', 'organisation_member', userId);
      return transaction.organisationMember.findUniqueOrThrow({
        where: { organisationId_userId: { organisationId, userId } },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
    });
    return { member };
  }

  async getSettings(
    organisationId: string,
    role?: MembershipRole,
  ) {
    const [organisation, auditLogs] = await Promise.all([
      this.prisma.organisation.findUnique({
        where: { id: organisationId },
        select: {
          id: true,
          name: true,
          type: true,
          country: true,
          currency: true,
          landlordLegalName: true,
          landlordId: true,
          landlordIdPlace: true,
          landlordTel: true,
          landlordApprovalEmail: true,
          landlordPaymentMethod: true,
          landlordBankName: true,
          landlordBankAccount: true,
          landlordBankAccountOwner: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.findMany({
        where: { organisationId },
        select: { id: true, action: true, entityType: true, entityId: true, createdAt: true, user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    if (!organisation) throw new NotFoundException('Organisation was not found');
    const canReadLandlordProfile =
      role === MembershipRole.OWNER || role === MembershipRole.ADMIN;
    const {
      landlordLegalName,
      landlordId,
      landlordIdPlace,
      landlordTel,
      landlordApprovalEmail,
      landlordPaymentMethod,
      landlordBankName,
      landlordBankAccount,
      landlordBankAccountOwner,
      ...organisationDetails
    } = organisation;
    return {
      organisation: {
        ...organisationDetails,
        ...(canReadLandlordProfile
          ? {
              landlordLegalName,
              landlordId,
              landlordIdPlace,
              landlordTel,
              landlordApprovalEmail,
              landlordPaymentMethod,
              landlordBankName,
              landlordBankAccount,
              landlordBankAccountOwner,
            }
          : {}),
      },
      auditLogs,
    };
  }

  async updateSettings(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: OrganisationSettingsInput,
  ) {
    if (role !== MembershipRole.OWNER && role !== MembershipRole.ADMIN) {
      throw new ForbiddenException('Only organisation owners and admins can update settings');
    }
    const updateData: Prisma.OrganisationUpdateInput = {};
    if (input.name !== undefined) updateData.name = input.name.trim();
    if (input.country !== undefined) updateData.country = input.country;
    if (input.currency !== undefined) updateData.currency = input.currency;
    if (input.landlordLegalName !== undefined) {
      updateData.landlordLegalName = input.landlordLegalName?.trim() || null;
    }
    if (input.landlordId !== undefined) {
      updateData.landlordId = input.landlordId?.trim() || null;
    }
    if (input.landlordIdPlace !== undefined) {
      updateData.landlordIdPlace = input.landlordIdPlace?.trim() || null;
    }
    if (input.landlordTel !== undefined) {
      updateData.landlordTel = input.landlordTel?.trim() || null;
    }
    if (input.landlordApprovalEmail !== undefined) {
      updateData.landlordApprovalEmail =
        input.landlordApprovalEmail?.trim() || null;
    }
    if (input.landlordPaymentMethod !== undefined) {
      updateData.landlordPaymentMethod = input.landlordPaymentMethod || null;
    }
    if (input.landlordBankName !== undefined) {
      updateData.landlordBankName = input.landlordBankName?.trim() || null;
    }
    if (input.landlordBankAccount !== undefined) {
      updateData.landlordBankAccount = input.landlordBankAccount?.trim() || null;
    }
    if (input.landlordBankAccountOwner !== undefined) {
      updateData.landlordBankAccountOwner =
        input.landlordBankAccountOwner?.trim() || null;
    }
    if (!Object.keys(updateData).length) {
      throw new BadRequestException('At least one setting must be provided');
    }
    const includesOrganisationDetails =
      input.name !== undefined ||
      input.country !== undefined ||
      input.currency !== undefined;
    const action = includesOrganisationDetails
      ? 'organisation.settings_updated'
      : 'organisation.landlord_profile_updated';
    const organisation = await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.organisation.update({
        where: { id: organisationId },
        data: updateData,
        select: {
          id: true,
          name: true,
          type: true,
          country: true,
          currency: true,
          landlordLegalName: true,
          landlordId: true,
          landlordIdPlace: true,
          landlordTel: true,
          landlordApprovalEmail: true,
          landlordPaymentMethod: true,
          landlordBankName: true,
          landlordBankAccount: true,
          landlordBankAccountOwner: true,
        },
      });
      await addAudit(
        transaction,
        organisationId,
        userId,
        action,
        'organisation',
        organisationId,
        { fields: Object.keys(updateData) },
      );
      return updated;
    });
    return { organisation };
  }

  async getSubscription(organisationId: string) {
    await this.prisma.$transaction((transaction) =>
      ensureTrialSubscription(transaction, organisationId),
    );
    let subscription = await this.prisma.subscription.findUnique({
      where: { organisationId },
      include: {
        plan: true,
        invoices: {
          include: { payments: true, plan: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!subscription) throw new NotFoundException('Subscription was not found');
    const graceEnd = subscription.nextBillingDate
      ? new Date(dateOnly(subscription.nextBillingDate.toISOString()).getTime() + 3 * 86400000)
      : null;
    if (
      SUBSCRIPTION_ENFORCEMENT_ENABLED &&
      subscription.status === SubscriptionStatus.TRIALING &&
      graceEnd &&
      dateOnly(new Date().toISOString()) > graceEnd
    ) {
      subscription = await this.prisma.subscription.update({
        where: { organisationId },
        data: { status: SubscriptionStatus.EXPIRED },
        include: {
          plan: true,
          invoices: {
            include: { payments: true, plan: true },
            orderBy: { createdAt: 'desc' },
          },
        },
      });
    }
    const [activeUnits, plans] = await Promise.all([
      this.prisma.unit.count({
        where: { property: { organisationId }, status: { not: UnitStatus.ARCHIVED } },
      }),
      this.prisma.plan.findMany({
        where: { isActive: true },
        select: { id: true, slug: true, name: true, monthlyPrice: true, annualPrice: true, unitLimit: true, features: true },
        orderBy: { monthlyPrice: 'asc' },
      }),
    ]);
    return { subscription, activeUnits, plans };
  }

  async selectPlan(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    input: { planSlug: string; billingCycle: BillingCycle },
  ) {
    if (role !== MembershipRole.OWNER) {
      throw new ForbiddenException('Only the organisation owner can change the subscription');
    }
    if (input.planSlug === 'enterprise') {
      throw new BadRequestException('Contact PropEase to request an Enterprise plan');
    }
    const result = await this.prisma.$transaction(async (transaction) => {
      await ensureTrialSubscription(transaction, organisationId);
      const [plan, subscription, activeUnits] = await Promise.all([
        transaction.plan.findFirst({ where: { slug: input.planSlug, isActive: true } }),
        transaction.subscription.findUniqueOrThrow({ where: { organisationId } }),
        transaction.unit.count({
          where: { property: { organisationId }, status: { not: UnitStatus.ARCHIVED } },
        }),
      ]);
      if (!plan) throw new NotFoundException('Subscription plan was not found');
      if (plan.slug === 'free-trial') throw new BadRequestException('The trial plan cannot be selected as a paid plan');
      if (plan.unitLimit !== null && activeUnits > plan.unitLimit) {
        throw new ConflictException(`Your portfolio has ${activeUnits} active units; this plan allows ${plan.unitLimit}`);
      }
      const price = input.billingCycle === BillingCycle.ANNUAL ? plan.annualPrice : plan.monthlyPrice;
      if (price.lte(0)) throw new BadRequestException('This plan requires a custom quote');
      const dueDate = new Date();
      dueDate.setUTCDate(dueDate.getUTCDate() + 7);
      const invoice = await transaction.subscriptionInvoice.create({
        data: {
          subscriptionId: subscription.id,
          planId: plan.id,
          billingCycle: input.billingCycle,
          invoiceNumber: `PE-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`,
          amount: price,
          dueDate: dateOnly(dueDate.toISOString()),
          status: InvoiceStatus.OPEN,
        },
      });
      await addAudit(transaction, organisationId, userId, 'subscription.plan_selected', 'subscription', subscription.id, {
        plan: plan.slug,
        billingCycle: input.billingCycle,
        invoiceId: invoice.id,
      });
      return { invoice, plan };
    });
    return result;
  }

  async submitSubscriptionPayment(
    organisationId: string,
    userId: string,
    role: MembershipRole | undefined,
    invoiceId: string,
    input: SubscriptionPaymentInput,
  ) {
    if (role !== MembershipRole.OWNER) {
      throw new ForbiddenException('Only the organisation owner can submit subscription payment details');
    }
    const subscriptionPayment = await this.prisma.$transaction(async (transaction) => {
      const invoice = await transaction.subscriptionInvoice.findFirst({
        where: {
          id: invoiceId,
          subscription: { organisationId },
          status: { in: [InvoiceStatus.OPEN, InvoiceStatus.OVERDUE] },
        },
        select: {
          id: true,
          amount: true,
          payments: {
            where: { verificationStatus: { in: ['PENDING', 'VERIFIED'] } },
            select: { amount: true },
          },
        },
      });
      if (!invoice) throw new NotFoundException('Open subscription invoice was not found in this organisation');
      const proofFile = await transaction.storedFile.findFirst({
        where: {
          id: input.proofFileId,
          organisationId,
          uploadStatus: 'UPLOADED',
        },
        select: { id: true },
      });
      if (!proofFile) throw new NotFoundException('Uploaded payment proof was not found in this organisation');
      const paymentAmount = amount(input.amount, 'Subscription payment');
      const alreadySubmitted = invoice.payments.reduce(
        (sum, payment) => sum.plus(payment.amount),
        new Prisma.Decimal(0),
      );
      if (alreadySubmitted.plus(paymentAmount).gt(invoice.amount)) {
        throw new ConflictException('Submitted subscription payments exceed the invoice total');
      }
      const created = await transaction.subscriptionPayment.create({
        data: {
          invoiceId: invoice.id,
          method: input.method,
          reference: input.reference.trim(),
          amount: paymentAmount,
          proofFileId: proofFile.id,
          verificationStatus: 'PENDING',
          receivedAt: new Date(),
        },
      });
      await addAudit(transaction, organisationId, userId, 'subscription.payment_submitted', 'subscription_payment', created.id, {
        invoiceId: invoice.id,
        amount: paymentAmount.toString(),
      });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { subscriptionPayment };
  }
}
