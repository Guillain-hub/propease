import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DepositStatus,
  DepositTransactionType,
  InspectionType,
  LeaseStatus,
  MembershipRole,
  Prisma,
  TenantLeaseReviewAction,
  TenancyStatus,
  UnitStatus,
} from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { createTenantLeaseOfferEmail } from '../email/tenant-lease-offer-email.js';
import { createTenantLeaseActivationEmail } from '../email/tenant-lease-activation-email.js';
import { PdfService } from '../documents/pdf.service.js';
import { leaseAgreementDocumentDataFromSnapshot } from '../documents/lease-agreement-document-data.js';
import type { LeaseAgreementDocumentData } from '../documents/lease-agreement-document-data.js';
import { TenantMaintenanceService } from './tenant-maintenance.service.js';
import { ensureLeaseInspection } from './inspection-lifecycle.js';
import { notifyLeaseInspectionCreated } from './inspection-notifications.js';
import { assertWholeFrancsIfRwf } from './financial-amount.js';
import { DocuSignService } from './docusign.service.js';
import {
  CreateTenantLeaseAmendmentInput,
  CreateTenantLeaseOnboardingInput,
  LeaseAgreementFieldsInput,
  ResendTenantLeaseOnboardingInput,
  TenantLeaseReviewInput,
} from './dto/tenant-lease-onboarding.dto.js';

const reviewManagers = new Set<MembershipRole>([
  MembershipRole.OWNER,
  MembershipRole.ADMIN,
  MembershipRole.MANAGER,
  MembershipRole.ACCOUNTANT,
]);
const tokenLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function assertCanManage(role?: MembershipRole): void {
  if (!role || !reviewManagers.has(role)) {
    throw new ForbiddenException(
      'Your organisation role cannot manage lease offers',
    );
  }
}

function asDate(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function createReviewToken(): string {
  return randomBytes(32).toString('base64url');
}

function agreementDepositWasPaid(
  fields: LeaseAgreementFieldsInput | undefined,
): boolean {
  return fields?.depositPaid === true ||
    (fields?.depositPaid === undefined && Boolean(fields?.depositPaidDate));
}

function validateAgreementFields(
  fields: LeaseAgreementFieldsInput | undefined,
  tenantPhone?: string,
): void {
  if (!fields) return;
  const required: Array<keyof LeaseAgreementFieldsInput> = [
    'landlordName',
    'tenantId',
    'tenantIdPlace',
    'currency',
    'renewalNoticeDays',
    'paymentMethod',
    'advancePaid',
    'depositReturnDays',
    'utilities',
    'inspectionNoticeHours',
    'subletAllowed',
    'tenantExitNoticeDays',
    'increaseNoticeDays',
    'renewalIncreasePercent',
    'earlyExitPenalty',
    'witnessRequired',
  ];
  const missing = required.filter((key) => fields[key] === undefined || fields[key] === '');
  const tenantPhoneMissing = !tenantPhone?.trim();
  if (fields.paymentMethod !== 'CASH' && !fields.paymentAccount?.trim()) {
    missing.push('paymentAccount');
  }
  if (fields.advancePaid && !fields.advanceAmount) {
    missing.push('advanceAmount');
  }
  if (fields.utilities) {
    for (const key of [
      'water',
      'electricity',
      'garbage',
      'security',
      'internet',
    ] as const) {
      if (!fields.utilities[key]) missing.push('utilities');
    }
  }
  if (missing.length || tenantPhoneMissing) {
    throw new BadRequestException(
      'Complete all required lease agreement fields before generating or sending the agreement',
    );
  }
}

function reviewUrl(config: ConfigService, token: string): string {
  const base =
    config.get<string>('WEB_APP_URL')?.trim() ||
    config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
  const url = new URL('/tenant-lease-review', base);
  url.searchParams.set('token', token);
  return url.toString();
}

function dashboardUrl(config: ConfigService, path = '/dashboard'): string {
  const base =
    config.get<string>('WEB_APP_URL')?.trim() ||
    config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
  return new URL(path, base).toString();
}

function tenantSignInUrl(config: ConfigService, email: string): string {
  const url = new URL(dashboardUrl(config, '/tenant-login'));
  url.searchParams.set('email', email);
  return url.toString();
}

function snapshotJson(value: Prisma.JsonValue): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    throw new ConflictException(
      'The saved lease agreement snapshot is invalid',
    );
  }
  return value as Record<string, unknown>;
}

function snapshotSignature(
  value: Prisma.JsonValue,
): {
  name: string;
  signedAt: Date;
  provider?: string;
  envelopeId?: string;
} | undefined {
  const execution = snapshotJson(value).execution;
  if (!execution || typeof execution !== 'object' || Array.isArray(execution)) {
    return undefined;
  }
  const record = execution as Record<string, unknown>;
  if (typeof record.tenantSignatureName !== 'string' || typeof record.tenantSignedAt !== 'string') {
    return undefined;
  }
  const signedAt = new Date(record.tenantSignedAt);
  return Number.isNaN(signedAt.getTime())
    ? undefined
    : {
        name: record.tenantSignatureName,
        signedAt,
        ...(typeof record.signatureProvider === 'string'
          ? { provider: record.signatureProvider }
          : {}),
        ...(typeof record.docusignEnvelopeId === 'string'
          ? { envelopeId: record.docusignEnvelopeId }
          : {}),
      };
}

@Injectable()
export class TenantLeaseOnboardingService {
  private readonly logger = new Logger(TenantLeaseOnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    private readonly pdf: PdfService,
    @Optional() private readonly tenantMaintenance?: TenantMaintenanceService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly docusign?: DocuSignService,
  ) {}

  async create(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    input: CreateTenantLeaseOnboardingInput,
  ) {
    assertCanManage(role);
    validateAgreementFields(input.lease.agreement, input.tenant.phone);
    const moveInDate = asDate(input.moveInDate);
    const moveOutDate = input.moveOutDate ? asDate(input.moveOutDate) : null;
    const startDate = asDate(input.lease.startDate);
    const endDate = asDate(input.lease.endDate);
    if (moveOutDate && moveOutDate < moveInDate) {
      throw new BadRequestException(
        'Move-out date cannot be before move-in date',
      );
    }
    if (endDate < startDate) {
      throw new BadRequestException(
        'Lease end date must be on or after its start date',
      );
    }

    const token = createReviewToken();
    const expiresAt = new Date(Date.now() + tokenLifetimeMs);
    const created = await this.prisma.$transaction(
      async (transaction) => {
        const property = await transaction.property.findFirst({
          where: {
            id: input.propertyId,
            organisationId,
            ...(role === MembershipRole.MANAGER
              ? { assignments: { some: { userId: managerUserId } } }
              : {}),
          },
          select: {
            id: true,
            name: true,
            address: true,
            organisation: { select: { currency: true } },
          },
        });
        if (!property) {
          throw new NotFoundException(
            'Property was not found in this organisation',
          );
        }
        await assertWholeFrancsIfRwf(transaction, organisationId, [
          input.lease.rentAmount,
          input.lease.depositAmount,
        ]);

        const unit = input.unitId
          ? await transaction.unit.findFirst({
              where: { id: input.unitId, propertyId: property.id },
              select: {
                id: true,
                unitNumber: true,
                rentAmount: true,
                depositAmount: true,
                status: true,
                utilityArrangement: true,
              },
            })
          : null;
        if (input.unitId && !unit) {
          throw new NotFoundException('Unit was not found in this property');
        }
        if (
          unit &&
          (unit.status === UnitStatus.ARCHIVED ||
            unit.status === UnitStatus.UNAVAILABLE)
        ) {
          throw new ConflictException(
            'This unit is not available for a tenancy',
          );
        }
        if (input.tenancyId) {
          const tenancy = await transaction.tenancy.findFirst({
            where: {
              id: input.tenancyId,
              propertyId: property.id,
              unitId: unit?.id ?? null,
              status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
            },
            include: { tenant: true, deposit: true },
          });
          if (!tenancy) {
            throw new NotFoundException(
              'The selected tenancy was not found or is no longer active',
            );
          }
          const overlappingLease = await transaction.lease.findFirst({
            where: {
              tenancyId: tenancy.id,
              status: {
                in: [
                  LeaseStatus.DRAFT,
                  LeaseStatus.ACTIVE,
                  LeaseStatus.PENDING_TENANT_REVIEW,
                  LeaseStatus.CHANGES_REQUESTED,
                  LeaseStatus.TENANT_ACCEPTED,
                ],
              },
              startDate: { lte: endDate },
              endDate: { gte: startDate },
            },
            select: { id: true },
          });
          if (overlappingLease) {
            throw new ConflictException(
              'This tenancy already has a lease covering those dates',
            );
          }
          const tenant = await transaction.tenant.update({
            where: { id: tenancy.tenantId },
            data: {
              legalName: input.tenant.legalName.trim(),
              email: input.tenant.email.trim().toLowerCase(),
              phone: input.tenant.phone?.trim() || null,
              emergencyContactName:
                input.tenant.emergencyContactName?.trim() || null,
              emergencyContactPhone:
                input.tenant.emergencyContactPhone?.trim() || null,
            },
          });
          if (tenancy.deposit) {
            await transaction.deposit.update({
              where: { tenancyId: tenancy.id },
              data: { requiredAmount: new Prisma.Decimal(input.lease.depositAmount) },
            });
          } else {
            await transaction.deposit.create({
              data: {
                tenancyId: tenancy.id,
                requiredAmount: new Prisma.Decimal(input.lease.depositAmount),
                receivedAmount: new Prisma.Decimal(0),
                heldBalance: new Prisma.Decimal(0),
                status: DepositStatus.NOT_RECEIVED,
              },
            });
          }
          if (agreementDepositWasPaid(input.lease.agreement)) {
            await this.recordPaidDeposit(
              transaction,
              tenancy.id,
              managerUserId,
              input.lease.depositAmount,
              input.lease.agreement?.depositPaidDate,
            );
          }
          const lease = await transaction.lease.create({
            data: {
              tenancyId: tenancy.id,
              startDate,
              endDate,
              rentAmount: new Prisma.Decimal(input.lease.rentAmount),
              dueDay: input.lease.dueDay,
              paymentFrequency: input.lease.paymentFrequency.trim(),
              terms: input.lease.terms as Prisma.InputJsonValue | undefined,
              status: LeaseStatus.PENDING_TENANT_REVIEW,
            },
          });
          const onboarding = await transaction.tenantLeaseOnboarding.create({
            data: {
              leaseId: lease.id,
              managerUserId,
              tokenHash: tokenHash(token),
              expiresAt,
            },
          });
          const agreement = this.buildAgreement({
            lease,
            tenant,
            property,
            unit,
            tenancy,
            depositAmount: input.lease.depositAmount,
            agreementFields: input.lease.agreement,
            version: 1,
          });
          await transaction.leaseAgreementSnapshot.create({
            data: {
              onboardingId: onboarding.id,
              leaseId: lease.id,
              version: 1,
              createdByUserId: managerUserId,
              agreement: agreement as Prisma.InputJsonObject,
            },
          });
          return {
            tenantId: tenant.id,
            tenancyId: tenancy.id,
            leaseId: lease.id,
            onboardingId: onboarding.id,
            status: lease.status,
            expiresAt,
            tenantEmail: tenant.email!,
            tenantName: tenant.legalName,
            propertyName: property.name,
            emailOffer: {
              agreement,
              currency: property.organisation.currency,
              utilitiesResponsibility: unit?.utilityArrangement ?? null,
            },
          };
        }
        const conflictingTenancy = await transaction.tenancy.findFirst({
          where: {
            ...(unit ? { unitId: unit.id } : { propertyId: property.id }),
            status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
            moveInDate: {
              lte: moveOutDate ?? new Date('9999-12-31T00:00:00.000Z'),
            },
            OR: [{ moveOutDate: null }, { moveOutDate: { gte: moveInDate } }],
          },
          select: { id: true },
        });
        if (conflictingTenancy) {
          throw new ConflictException(
            'This rental space already has a tenancy during those dates',
          );
        }

        const tenant = await transaction.tenant.create({
          data: {
            organisationId,
            legalName: input.tenant.legalName.trim(),
            email: input.tenant.email.trim().toLowerCase(),
            phone: input.tenant.phone?.trim() || null,
            emergencyContactName:
              input.tenant.emergencyContactName?.trim() || null,
            emergencyContactPhone:
              input.tenant.emergencyContactPhone?.trim() || null,
          },
        });
        const tenancy = await transaction.tenancy.create({
          data: {
            tenantId: tenant.id,
            propertyId: property.id,
            unitId: unit?.id ?? null,
            rentalSpaceLabel: unit ? unit.unitNumber : property.name,
            moveInDate,
            moveOutDate,
            status: TenancyStatus.UPCOMING,
            deposit: {
              create: {
                requiredAmount: input.lease.depositAmount,
                receivedAmount: new Prisma.Decimal(0),
                heldBalance: new Prisma.Decimal(0),
                status: DepositStatus.NOT_RECEIVED,
              },
            },
          },
        });
        if (agreementDepositWasPaid(input.lease.agreement)) {
          await this.recordPaidDeposit(
            transaction,
            tenancy.id,
            managerUserId,
            input.lease.depositAmount,
            input.lease.agreement?.depositPaidDate,
          );
        }
        const lease = await transaction.lease.create({
          data: {
            tenancyId: tenancy.id,
            startDate,
            endDate,
            rentAmount: new Prisma.Decimal(input.lease.rentAmount),
            dueDay: startDate.getUTCDate(),
            paymentFrequency: input.lease.paymentFrequency.trim(),
            terms: input.lease.terms as Prisma.InputJsonValue | undefined,
            status: LeaseStatus.PENDING_TENANT_REVIEW,
          },
        });
        const onboarding = await transaction.tenantLeaseOnboarding.create({
          data: {
            leaseId: lease.id,
            managerUserId,
            tokenHash: tokenHash(token),
            expiresAt,
          },
        });
        const agreement = this.buildAgreement({
          lease,
          tenant,
          property,
          unit,
          tenancy,
          depositAmount: input.lease.depositAmount,
          agreementFields: input.lease.agreement,
          version: 1,
        });
        await transaction.leaseAgreementSnapshot.create({
          data: {
            onboardingId: onboarding.id,
            leaseId: lease.id,
            version: 1,
            createdByUserId: managerUserId,
            agreement: agreement as Prisma.InputJsonObject,
          },
        });
        return {
          tenantId: tenant.id,
          tenancyId: tenancy.id,
          leaseId: lease.id,
          onboardingId: onboarding.id,
          status: lease.status,
          expiresAt,
          tenantEmail: tenant.email!,
          tenantName: tenant.legalName,
          propertyName: property.name,
          emailOffer: {
            agreement,
            currency: property.organisation.currency,
            utilitiesResponsibility: unit?.utilityArrangement ?? null,
          },
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );

    const emailSent = await this.sendReviewEmail(
      created.tenantEmail,
      created.tenantName,
      created.propertyName,
      token,
      expiresAt,
      created.emailOffer,
    );
    return {
      tenantId: created.tenantId,
      tenancyId: created.tenancyId,
      leaseId: created.leaseId,
      onboardingId: created.onboardingId,
      status: created.status,
      expiresAt: created.expiresAt,
      emailSent,
    };
  }

  async createAmendment(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    leaseId: string,
    input: CreateTenantLeaseAmendmentInput,
  ) {
    assertCanManage(role);
    const startDate = asDate(input.lease.startDate);
    const endDate = asDate(input.lease.endDate);
    const now = new Date();
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    if (startDate < today) {
      throw new BadRequestException(
        'A lease amendment cannot start in the past',
      );
    }
    if (endDate < startDate) {
      throw new BadRequestException(
        'Lease end date must be on or after its start date',
      );
    }

    const token = createReviewToken();
    const expiresAt = new Date(Date.now() + tokenLifetimeMs);
    const created = await this.prisma.$transaction(
      async (transaction) => {
        const lease = await transaction.lease.findFirst({
          where: {
            id: leaseId,
            tenancy: {
              property: {
                organisationId,
                ...(role === MembershipRole.MANAGER
                  ? { assignments: { some: { userId: managerUserId } } }
                  : {}),
              },
            },
          },
          include: {
            tenancy: {
              include: {
                tenant: true,
                property: {
                  select: {
                    id: true,
                    name: true,
                    address: true,
                    organisation: { select: { currency: true } },
                  },
                },
                unit: {
                  select: {
                    id: true,
                    unitNumber: true,
                    utilityArrangement: true,
                  },
                },
                deposit: true,
              },
            },
          },
        });
        if (!lease) {
          throw new NotFoundException(
            'Lease was not found in this organisation',
          );
        }
        if (
          lease.status !== LeaseStatus.ACTIVE &&
          lease.status !== LeaseStatus.TENANT_ACCEPTED
        ) {
          throw new ConflictException(
            'Only an active or tenant-accepted lease can be amended',
          );
        }
        if (
          lease.tenancy.status === TenancyStatus.ENDED ||
          lease.tenancy.status === TenancyStatus.TERMINATED
        ) {
          throw new ConflictException(
            'A lease for an ended tenancy cannot be amended',
          );
        }
        const openAmendment = await transaction.lease.findFirst({
          where: {
            amendsLeaseId: lease.id,
            status: {
              in: [
                LeaseStatus.PENDING_TENANT_REVIEW,
                LeaseStatus.CHANGES_REQUESTED,
                LeaseStatus.TENANT_ACCEPTED,
              ],
            },
          },
          select: { id: true },
        });
        if (openAmendment) {
          throw new ConflictException(
            'Resolve the existing lease amendment before proposing another',
          );
        }
        await assertWholeFrancsIfRwf(transaction, organisationId, [
          input.lease.rentAmount,
          input.lease.depositAmount,
        ]);

        const amendment = await transaction.lease.create({
          data: {
            tenancyId: lease.tenancyId,
            amendsLeaseId: lease.id,
            startDate,
            endDate,
            rentAmount: new Prisma.Decimal(input.lease.rentAmount),
            dueDay: startDate.getUTCDate(),
            paymentFrequency: input.lease.paymentFrequency.trim(),
            terms: input.lease.terms as Prisma.InputJsonValue | undefined,
            status: LeaseStatus.PENDING_TENANT_REVIEW,
          },
        });
        const onboarding =
          await transaction.tenantLeaseOnboarding.create({
            data: {
              leaseId: amendment.id,
              managerUserId,
              tokenHash: tokenHash(token),
              expiresAt,
            },
          });
        const agreement = this.buildAgreement({
          lease: amendment,
          tenant: lease.tenancy.tenant,
          property: lease.tenancy.property,
          unit: lease.tenancy.unit,
          tenancy: lease.tenancy,
          depositAmount: input.lease.depositAmount,
          version: 1,
        });
        await transaction.leaseAgreementSnapshot.create({
          data: {
            onboardingId: onboarding.id,
            leaseId: amendment.id,
            version: 1,
            createdByUserId: managerUserId,
            agreement: agreement as Prisma.InputJsonObject,
          },
        });
        return {
          leaseId: amendment.id,
          onboardingId: onboarding.id,
          status: amendment.status,
          tenantEmail: lease.tenancy.tenant.email ?? '',
          tenantName: lease.tenancy.tenant.legalName,
          propertyName: lease.tenancy.property.name,
          emailOffer: {
            agreement,
            currency: lease.tenancy.property.organisation.currency,
            utilitiesResponsibility:
              lease.tenancy.unit?.utilityArrangement ?? null,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    const emailSent = await this.sendReviewEmail(
      created.tenantEmail,
      created.tenantName,
      created.propertyName,
      token,
      expiresAt,
      created.emailOffer,
    );
    return {
      leaseId: created.leaseId,
      onboardingId: created.onboardingId,
      status: created.status,
      expiresAt,
      emailSent,
    };
  }

  async preview(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    input: CreateTenantLeaseOnboardingInput,
  ): Promise<LeaseAgreementDocumentData> {
    assertCanManage(role);
    validateAgreementFields(input.lease.agreement, input.tenant.phone);
    const property = await this.prisma.property.findFirst({
      where: {
        id: input.propertyId,
        organisationId,
        ...(role === MembershipRole.MANAGER
          ? { assignments: { some: { userId: managerUserId } } }
          : {}),
      },
      select: { id: true, name: true, address: true },
    });
    if (!property) {
      throw new NotFoundException('Property was not found in this organisation');
    }
    const unit = input.unitId
      ? await this.prisma.unit.findFirst({
          where: { id: input.unitId, propertyId: property.id },
          select: { id: true, unitNumber: true },
        })
      : null;
    if (input.unitId && !unit) {
      throw new NotFoundException('Unit was not found in this property');
    }
    const agreement = this.buildAgreement({
      lease: {
        id: 'preview',
        startDate: asDate(input.lease.startDate),
        endDate: asDate(input.lease.endDate),
        rentAmount: new Prisma.Decimal(input.lease.rentAmount),
        dueDay: input.lease.dueDay,
        paymentFrequency: input.lease.paymentFrequency,
        terms: JSON.parse(
          JSON.stringify(input.lease.terms ?? {}),
        ) as Prisma.JsonValue,
      },
      tenant: {
        id: 'preview',
        legalName: input.tenant.legalName,
        email: input.tenant.email,
        phone: input.tenant.phone ?? null,
        emergencyContactName: input.tenant.emergencyContactName ?? null,
        emergencyContactPhone: input.tenant.emergencyContactPhone ?? null,
      },
      property,
      unit,
      tenancy: {
        id: 'preview',
        moveInDate: asDate(input.moveInDate),
        moveOutDate: input.moveOutDate ? asDate(input.moveOutDate) : null,
        rentalSpaceLabel: unit?.unitNumber ?? property.name,
      },
      depositAmount: input.lease.depositAmount,
      agreementFields: input.lease.agreement,
      version: 1,
    });
    return leaseAgreementDocumentDataFromSnapshot(agreement);
  }

  async getPublicReview(token: string) {
    const { onboarding, snapshot } = await this.loadReview(token);
    const signature = snapshotSignature(snapshot.agreement);
    return {
      status: onboarding.lease.status,
      response: onboarding.responseAction,
      responseAt: onboarding.responseAt,
      docusignStatus: onboarding.docusignStatus,
      tenantSignatureName: signature?.name ?? null,
      tenantSignedAt: signature?.signedAt ?? null,
      expiresAt: onboarding.expiresAt,
      agreementVersion: snapshot.version,
      agreement: snapshot.agreement,
    };
  }

  async getPublicDocument(token: string): Promise<Buffer> {
    const { snapshot } = await this.loadReview(token);
    const signature = snapshotSignature(snapshot.agreement);
    if (signature?.provider === 'DOCUSIGN') {
      if (!signature.envelopeId) {
        throw new ConflictException(
          'The DocuSign envelope ID is missing from this signed lease',
        );
      }
      if (!this.docusign) {
        throw new ServiceUnavailableException(
          'DocuSign signed-document access is unavailable',
        );
      }
      return this.docusign.getCompletedDocument(signature.envelopeId);
    }
    return this.pdf.renderLeaseAgreement(
      leaseAgreementDocumentDataFromSnapshot(snapshotJson(snapshot.agreement)),
    );
  }

  async getManagerSignedDocument(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    leaseId: string,
  ): Promise<Buffer> {
    assertCanManage(role);
    const onboarding = await this.prisma.tenantLeaseOnboarding.findFirst({
      where: {
        leaseId,
        lease: {
          tenancy: {
            property: {
              organisationId,
              ...(role === MembershipRole.MANAGER
                ? { assignments: { some: { userId: managerUserId } } }
                : {}),
            },
          },
        },
      },
      include: {
        lease: true,
        snapshots: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!onboarding) {
      throw new NotFoundException('Lease was not found in this organisation');
    }
    if (
      onboarding.responseAction !== TenantLeaseReviewAction.ACCEPTED ||
      !onboarding.responseAt
    ) {
      throw new ConflictException('The tenant has not signed this lease yet');
    }
    const snapshot = onboarding.snapshots[0];
    if (!snapshot) {
      throw new ConflictException('No agreement snapshot is available');
    }
    const signature = snapshotSignature(snapshot.agreement);
    if (!signature) {
      throw new ConflictException('No tenant signature is available for this lease');
    }
    if (signature.provider === 'DOCUSIGN') {
      if (!signature.envelopeId) {
        throw new ConflictException(
          'The DocuSign envelope ID is missing from this signed lease',
        );
      }
      if (!this.docusign) {
        throw new ServiceUnavailableException(
          'DocuSign signed-document access is unavailable',
        );
      }
      return this.docusign.getCompletedDocument(signature.envelopeId);
    }
    return this.pdf.renderLeaseAgreement(
      leaseAgreementDocumentDataFromSnapshot(snapshotJson(snapshot.agreement)),
    );
  }

  async getManagerAgreementData(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    leaseId: string,
  ) {
    assertCanManage(role);
    const onboarding = await this.prisma.tenantLeaseOnboarding.findFirst({
      where: {
        leaseId,
        lease: {
          tenancy: {
            property: {
              organisationId,
              ...(role === MembershipRole.MANAGER
                ? { assignments: { some: { userId: managerUserId } } }
                : {}),
            },
          },
        },
      },
      include: {
        snapshots: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!onboarding) {
      throw new NotFoundException('Lease agreement was not found in this organisation');
    }
    const snapshot = onboarding.snapshots[0];
    if (!snapshot) {
      throw new ConflictException('No generated agreement is available for this lease');
    }
    return leaseAgreementDocumentDataFromSnapshot(
      snapshotJson(snapshot.agreement),
    );
  }

  async startDocuSignSigning(token: string): Promise<{ signingUrl: string }> {
    const { onboarding, snapshot } = await this.loadReview(token);
    if (
      onboarding.responseAt ||
      onboarding.lease.status !== LeaseStatus.PENDING_TENANT_REVIEW
    ) {
      throw new ConflictException('This lease offer is no longer open for signing');
    }
    if (!this.docusign?.isConfigured()) {
      throw new ServiceUnavailableException(
        'DocuSign signing is not configured. Add the DocuSign server settings before signing.',
      );
    }
    const tenantEmail = onboarding.lease.tenancy.tenant.email?.trim();
    if (!tenantEmail) {
      throw new ConflictException(
        'The tenant needs a valid email address before DocuSign signing can start.',
      );
    }

    let envelopeId = onboarding.docusignEnvelopeId;
    let docusignStatus = onboarding.docusignStatus?.toLowerCase() ?? null;
    if (docusignStatus === 'creating') {
      throw new ConflictException(
        'DocuSign signing is being prepared. Please try again shortly.',
      );
    }
    if (['completed', 'declined', 'voided'].includes(docusignStatus ?? '')) {
      throw new ConflictException(
        'This DocuSign envelope is no longer available to sign. Refresh the lease review.',
      );
    }

    if (!envelopeId) {
      const claimed = await this.prisma.tenantLeaseOnboarding.updateMany({
        where: {
          id: onboarding.id,
          tokenHash: tokenHash(token),
          expiresAt: { gt: new Date() },
          responseAt: null,
          docusignEnvelopeId: null,
          docusignStatus: null,
        },
        data: {
          docusignStatus: 'creating',
          docusignStatusUpdatedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'DocuSign signing is already being prepared. Refresh the lease review.',
        );
      }

      try {
        const document = await this.pdf.renderLeaseAgreement(
          leaseAgreementDocumentDataFromSnapshot(
            snapshotJson(snapshot.agreement),
          ),
          { docusignAnchor: true },
        );
        envelopeId = await this.docusign.createEnvelope({
          onboardingId: onboarding.id,
          transactionId: `${onboarding.id}-${snapshot.version}`,
          document,
          tenantName: onboarding.lease.tenancy.tenant.legalName,
          tenantEmail,
        });
        const persisted = await this.prisma.tenantLeaseOnboarding.updateMany({
          where: {
            id: onboarding.id,
            docusignStatus: 'creating',
            responseAt: null,
          },
          data: {
            docusignEnvelopeId: envelopeId,
            docusignStatus: 'sent',
            docusignStatusUpdatedAt: new Date(),
          },
        });
        if (persisted.count !== 1) {
          throw new ConflictException(
            'The lease changed while DocuSign signing was being prepared',
          );
        }
        docusignStatus = 'sent';
      } catch (error) {
        if (envelopeId) {
          try {
            await this.docusign.voidEnvelope(
              envelopeId,
              'PropEase could not save the signing session.',
            );
          } catch (cleanupError) {
            this.logger.error(
              `Failed to void an unsaved DocuSign envelope for onboarding ${onboarding.id}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
            );
            throw new ServiceUnavailableException(
              'DocuSign could not save the signing session. Contact your property manager before trying again.',
            );
          }
        }
        await this.prisma.tenantLeaseOnboarding.updateMany({
          where: { id: onboarding.id, docusignStatus: 'creating' },
          data: {
            docusignEnvelopeId: null,
            docusignStatus: null,
            docusignStatusUpdatedAt: new Date(),
          },
        });
        throw error;
      }
    }

    const returnUrl = new URL(reviewUrl(this.config, token));
    returnUrl.searchParams.set('docusign', 'completed');
    const signingUrl = await this.docusign.createRecipientView({
      envelopeId,
      onboardingId: onboarding.id,
      tenantName: onboarding.lease.tenancy.tenant.legalName,
      tenantEmail,
      returnUrl: returnUrl.toString(),
    });
    return { signingUrl };
  }

  async completeDocuSignSigning(token: string) {
    const { onboarding, snapshot } = await this.loadReview(token);
    if (!onboarding.docusignEnvelopeId || !this.docusign?.isConfigured()) {
      throw new ConflictException('No DocuSign signing session is available');
    }
    if (
      onboarding.responseAction === TenantLeaseReviewAction.ACCEPTED &&
      onboarding.responseAt
    ) {
      const signature = snapshotSignature(snapshot.agreement);
      return {
        leaseId: onboarding.leaseId,
        status: onboarding.lease.status,
        response: onboarding.responseAction,
        responseAt: onboarding.responseAt,
        tenantSignatureName: signature?.name ?? null,
        tenantSignedAt: signature?.signedAt ?? null,
      };
    }

    const status = await this.docusign.getEnvelopeStatus(
      onboarding.docusignEnvelopeId,
    );
    if (status !== 'completed') {
      throw new ConflictException(
        'DocuSign has not confirmed that the lease was signed yet.',
      );
    }
    const recipient = await this.docusign.getCompletedRecipient(
      onboarding.docusignEnvelopeId,
      onboarding.id,
    );
    const tenant = onboarding.lease.tenancy.tenant;
    const tenantEmail = tenant.email?.trim();
    if (!tenantEmail) {
      throw new ConflictException(
        'The tenant email on this lease is missing and cannot be verified.',
      );
    }
    if (
      recipient.email.trim().toLocaleLowerCase() !==
        tenantEmail.toLocaleLowerCase() ||
      recipient.name.trim().toLocaleLowerCase() !==
        tenant.legalName.trim().toLocaleLowerCase()
    ) {
      throw new ConflictException(
        'The completed DocuSign signature does not match the tenant named on this lease.',
      );
    }
    await this.prisma.tenantLeaseOnboarding.updateMany({
      where: { id: onboarding.id, docusignEnvelopeId: onboarding.docusignEnvelopeId },
      data: {
        docusignStatus: 'completed',
        docusignStatusUpdatedAt: new Date(),
      },
    });
    return this.recordResponse(
      token,
      {
        response: TenantLeaseReviewAction.ACCEPTED,
      },
      {
        provider: 'DOCUSIGN',
        envelopeId: onboarding.docusignEnvelopeId,
        name: recipient.name,
        signedAt: recipient.signedAt,
      },
    );
  }

  async handleDocuSignConnect(
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ received: true; matched: boolean }> {
    if (!rawBody?.length || !this.docusign?.verifyConnectSignature(rawBody, headers)) {
      throw new ForbiddenException('DocuSign webhook signature is invalid');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('DocuSign webhook payload is invalid JSON');
    }
    const root = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : null;
    const data =
      root?.data && typeof root.data === 'object' && !Array.isArray(root.data)
        ? root.data as Record<string, unknown>
        : null;
    const summary =
      data?.envelopeSummary &&
      typeof data.envelopeSummary === 'object' &&
      !Array.isArray(data.envelopeSummary)
        ? data.envelopeSummary as Record<string, unknown>
        : null;
    const envelopeId =
      typeof root?.envelopeId === 'string'
        ? root.envelopeId
        : typeof data?.envelopeId === 'string'
          ? data.envelopeId
          : typeof summary?.envelopeId === 'string'
            ? summary.envelopeId
            : null;
    const rawEnvelopeStatus =
      typeof root?.status === 'string'
        ? root.status
        : typeof summary?.status === 'string'
          ? summary.status
          : typeof data?.status === 'string'
            ? data.status
            : null;
    if (!envelopeId || !rawEnvelopeStatus) {
      throw new BadRequestException(
        'DocuSign webhook is missing its envelope ID or status',
      );
    }
    const envelopeStatus = rawEnvelopeStatus
      .toLowerCase()
      .replace(/^envelope[_ -]?/, '');

    const onboarding = await this.prisma.tenantLeaseOnboarding.findUnique({
      where: { docusignEnvelopeId: envelopeId },
      select: { id: true, docusignStatus: true },
    });
    if (!onboarding) {
      this.logger.warn(`Ignoring DocuSign event for an unknown envelope`);
      return { received: true, matched: false };
    }
    if (
      !['completed', 'declined', 'voided'].includes(
        onboarding.docusignStatus?.toLowerCase() ?? '',
      )
    ) {
      await this.prisma.tenantLeaseOnboarding.update({
        where: { id: onboarding.id },
        data: {
          docusignStatus: envelopeStatus.toLowerCase().slice(0, 32),
          docusignStatusUpdatedAt: new Date(),
        },
      });
    }
    return { received: true, matched: true };
  }

  async respond(token: string, input: TenantLeaseReviewInput) {
    if (input.response === TenantLeaseReviewAction.ACCEPTED) {
      throw new BadRequestException(
        'Lease acceptance must be completed through DocuSign.',
      );
    }
    return this.recordResponse(token, input);
  }

  private async recordResponse(
    token: string,
    input: TenantLeaseReviewInput,
    verifiedSignature?: {
      provider: 'DOCUSIGN';
      envelopeId: string;
      name: string;
      signedAt: Date;
    },
  ) {
    const { onboarding, snapshot } = await this.loadReview(token);
    if (
      onboarding.responseAt ||
      onboarding.lease.status !== LeaseStatus.PENDING_TENANT_REVIEW
    ) {
      throw new ConflictException('This lease offer has already been reviewed');
    }
    if (
      input.response === TenantLeaseReviewAction.CHANGES_REQUESTED &&
      !input.message?.trim()
    ) {
      throw new BadRequestException(
        'A note is required when requesting changes',
      );
    }
    if (
      input.response !== TenantLeaseReviewAction.ACCEPTED &&
      onboarding.docusignStatus?.toLowerCase() === 'creating'
    ) {
      throw new ConflictException(
        'DocuSign signing is being prepared. Please wait a moment before submitting this response.',
      );
    }
    if (input.response === TenantLeaseReviewAction.ACCEPTED) {
      if (!verifiedSignature) {
        throw new BadRequestException(
          'Lease acceptance must be verified by DocuSign.',
        );
      }
      const signatureName = verifiedSignature.name.trim();
      const tenantName = onboarding.lease.tenancy.tenant.legalName.trim();
      if (signatureName.toLocaleLowerCase() !== tenantName.toLocaleLowerCase()) {
        throw new BadRequestException(
          'The electronic signature must match the tenant name on the agreement',
        );
      }
    }
    if (
      input.response !== TenantLeaseReviewAction.ACCEPTED &&
      onboarding.docusignEnvelopeId
    ) {
      const currentStatus = onboarding.docusignStatus?.toLowerCase();
      if (currentStatus === 'completed') {
        throw new ConflictException(
          'This lease has already been signed through DocuSign.',
        );
      }
      if (!['declined', 'voided'].includes(currentStatus ?? '')) {
        if (!this.docusign?.isConfigured()) {
          throw new ServiceUnavailableException(
            'DocuSign is unavailable to cancel the pending signing session.',
          );
        }
        await this.docusign.voidEnvelope(
          onboarding.docusignEnvelopeId,
          'Tenant requested a change or declined the lease.',
        );
        await this.prisma.tenantLeaseOnboarding.update({
          where: { id: onboarding.id },
          data: {
            docusignStatus: 'voided',
            docusignStatusUpdatedAt: new Date(),
          },
        });
      }
    }

    const now = new Date();
    const signatureName = verifiedSignature?.name;
    const signedAt = verifiedSignature?.signedAt ?? now;
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    if (
      input.response === TenantLeaseReviewAction.ACCEPTED &&
      onboarding.lease.endDate < today
    ) {
      throw new ConflictException(
        'This lease offer has expired. Contact your property manager for an updated offer.',
      );
    }
    const status =
      input.response === TenantLeaseReviewAction.ACCEPTED
        ? onboarding.lease.startDate <= today
          ? LeaseStatus.ACTIVE
          : LeaseStatus.TENANT_ACCEPTED
        : input.response === TenantLeaseReviewAction.CHANGES_REQUESTED
          ? LeaseStatus.CHANGES_REQUESTED
          : LeaseStatus.TENANT_DECLINED;

    const lifecycleInspection = await this.prisma.$transaction(
      async (transaction) => {
        const claimed = await transaction.tenantLeaseOnboarding.updateMany({
          where: {
            id: onboarding.id,
            tokenHash: tokenHash(token),
            expiresAt: { gt: now },
            responseAt: null,
          },
          data: {
            responseAt: now,
            responseAction: input.response,
            responseNote: input.message?.trim() || null,
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException(
            'This lease offer has already been reviewed',
          );
        }
        const updatedLease = await transaction.lease.updateMany({
          where: {
            id: onboarding.leaseId,
            status: LeaseStatus.PENDING_TENANT_REVIEW,
          },
          data: {
            status,
            ...(input.response === TenantLeaseReviewAction.ACCEPTED ? { signedAt } : {}),
          },
        });
        if (updatedLease.count !== 1) {
          throw new ConflictException(
            'This lease offer is no longer reviewable',
          );
        }
        if (input.response === TenantLeaseReviewAction.ACCEPTED) {
          const tenancy = await transaction.tenancy.findUniqueOrThrow({
            where: { id: onboarding.lease.tenancyId },
            select: {
              id: true,
              unitId: true,
              moveInDate: true,
              moveOutDate: true,
            },
          });
          if (tenancy.moveOutDate && tenancy.moveOutDate < today) {
            throw new ConflictException('This tenancy has already ended');
          }
          if (onboarding.lease.amendsLeaseId) {
            const amendedLease = await transaction.lease.findFirst({
              where: {
                id: onboarding.lease.amendsLeaseId,
                tenancyId: tenancy.id,
                status: {
                  in: [
                    LeaseStatus.ACTIVE,
                    LeaseStatus.TENANT_ACCEPTED,
                    LeaseStatus.EXPIRED,
                  ],
                },
              },
              select: { id: true },
            });
            if (!amendedLease) {
              throw new ConflictException(
                'The lease this amendment refers to is no longer current',
              );
            }
            if (onboarding.lease.startDate <= today) {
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
                  terminationReason: `Superseded by approved lease amendment ${onboarding.leaseId}`,
                },
              });
              if (superseded.count !== 1) {
                throw new ConflictException(
                  'The lease this amendment refers to is no longer current',
                );
              }
            }

            if (onboarding.lease.startDate <= today) {
              const agreement = snapshotJson(snapshot.agreement);
              const agreementLease =
                agreement.lease && typeof agreement.lease === 'object'
                  ? (agreement.lease as Record<string, unknown>)
                  : {};
              const depositAmount = agreementLease.depositAmount;
              if (
                typeof depositAmount !== 'string' &&
                typeof depositAmount !== 'number'
              ) {
                throw new ConflictException(
                  'The approved lease deposit amount is invalid',
                );
              }
              const deposit = await transaction.deposit.findUnique({
                where: { tenancyId: tenancy.id },
                select: { id: true },
              });
              if (deposit) {
                await transaction.deposit.update({
                  where: { tenancyId: tenancy.id },
                  data: {
                    requiredAmount: new Prisma.Decimal(String(depositAmount)),
                  },
                });
              } else {
                await transaction.deposit.create({
                  data: {
                    tenancyId: tenancy.id,
                    requiredAmount: new Prisma.Decimal(String(depositAmount)),
                    receivedAmount: new Prisma.Decimal(0),
                    heldBalance: new Prisma.Decimal(0),
                    status: DepositStatus.NOT_RECEIVED,
                  },
                });
              }
              if (tenancy.unitId) {
                await transaction.unit.updateMany({
                  where: {
                    id: tenancy.unitId,
                    status: { not: UnitStatus.ARCHIVED },
                  },
                  data: {
                    rentAmount: onboarding.lease.rentAmount,
                    depositAmount: new Prisma.Decimal(String(depositAmount)),
                  },
                });
              }
            }
          } else {
            const tenancyStatus =
              tenancy.moveInDate <= today && onboarding.lease.startDate <= today
                ? TenancyStatus.ACTIVE
                : TenancyStatus.UPCOMING;
            await transaction.tenancy.update({
              where: { id: tenancy.id },
              data: { status: tenancyStatus },
            });
            if (tenancy.unitId) {
              const agreement = snapshotJson(snapshot.agreement);
              const agreementLease =
                agreement.lease && typeof agreement.lease === 'object'
                  ? (agreement.lease as Record<string, unknown>)
                  : {};
              const depositAmount = agreementLease.depositAmount;
              await transaction.unit.updateMany({
                where: {
                  id: tenancy.unitId,
                  status: { not: UnitStatus.ARCHIVED },
                },
                data: {
                  ...(tenancyStatus === TenancyStatus.ACTIVE
                    ? { status: UnitStatus.OCCUPIED }
                    : {}),
                  rentAmount: onboarding.lease.rentAmount,
                  ...(depositAmount !== undefined && depositAmount !== null
                    ? { depositAmount: new Prisma.Decimal(String(depositAmount)) }
                    : {}),
                },
              });
            }
          }
          await transaction.leaseAgreementSnapshot.create({
            data: {
              onboardingId: onboarding.id,
              leaseId: onboarding.leaseId,
              version: snapshot.version + 1,
              createdByUserId: onboarding.managerUserId,
              agreement: {
                ...snapshotJson(snapshot.agreement),
                execution: {
                tenantSignatureName: signatureName!,
                tenantSignedAt: signedAt.toISOString(),
                signatureProvider: verifiedSignature!.provider,
                docusignEnvelopeId: verifiedSignature!.envelopeId,
                },
              } as Prisma.InputJsonObject,
            },
          });
        } else if (
          input.response === TenantLeaseReviewAction.DECLINED &&
          !onboarding.lease.amendsLeaseId
        ) {
          await transaction.tenancy.update({
            where: { id: onboarding.lease.tenancyId },
            data: { status: TenancyStatus.TERMINATED },
          });
        }
        await transaction.notification.create({
          data: {
            organisationId: onboarding.lease.tenancy.property.organisationId,
            userId: onboarding.managerUserId,
            channel: 'IN_APP',
            template: 'tenant_lease_review_response',
            status: 'SENT',
            sentAt: now,
            deduplicationKey: `tenant-lease-response:${onboarding.id}:${onboarding.generation}`,
            payload: {
              title: 'Tenant lease response',
              message: this.responseMessage(
                input.response,
                onboarding.lease.tenancy.tenant.legalName,
              ),
              leaseId: onboarding.leaseId,
              tenancyId: onboarding.lease.tenancyId,
              response: input.response,
              responseMessage: input.message?.trim() ?? '',
              ...(input.response === TenantLeaseReviewAction.ACCEPTED
                ? {
                    tenantSignatureName: signatureName!,
                    tenantSignedAt: signedAt.toISOString(),
                    signatureProvider: verifiedSignature!.provider,
                    docusignEnvelopeId: verifiedSignature!.envelopeId,
                  }
                : {}),
            } satisfies Prisma.InputJsonObject,
          },
        });
        if (
          input.response === TenantLeaseReviewAction.ACCEPTED &&
          status === LeaseStatus.ACTIVE &&
          !onboarding.lease.amendsLeaseId
        ) {
          return ensureLeaseInspection(
            transaction,
            onboarding.leaseId,
            InspectionType.MOVE_IN,
          );
        }
        return null;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );

    if (lifecycleInspection) {
      if (!this.notifications) {
        throw new Error('Inspection notifications are unavailable');
      }
      await notifyLeaseInspectionCreated(
        this.notifications,
        lifecycleInspection,
      );
    }

    await this.sendResponseEmails(
      onboarding,
      input.response,
      input.message,
      token,
      status,
    );

    return {
      leaseId: onboarding.leaseId,
      status,
      response: input.response,
      responseAt: now,
      tenantSignatureName:
        input.response === TenantLeaseReviewAction.ACCEPTED
          ? signatureName!
          : null,
      tenantSignedAt:
        input.response === TenantLeaseReviewAction.ACCEPTED ? signedAt : null,
    };
  }

  async resend(
    organisationId: string,
    managerUserId: string,
    role: MembershipRole | undefined,
    leaseId: string,
    input: ResendTenantLeaseOnboardingInput,
  ) {
    assertCanManage(role);
    this.logger.log(`Lease review email resend requested for lease ${leaseId}`);
    const token = createReviewToken();
    const expiresAt = new Date(Date.now() + tokenLifetimeMs);
    const updated = await this.prisma.$transaction(
      async (transaction) => {
        const onboarding = await transaction.tenantLeaseOnboarding.findFirst({
          where: {
            leaseId,
            lease: {
              tenancy: {
                property: {
                  organisationId,
                  ...(role === MembershipRole.MANAGER
                    ? { assignments: { some: { userId: managerUserId } } }
                    : {}),
                },
              },
            },
          },
          include: {
            lease: {
              include: {
                tenancy: {
                  include: {
                    tenant: true,
                    property: {
                      select: {
                        id: true,
                        name: true,
                        address: true,
                        organisation: { select: { currency: true } },
                      },
                    },
                    unit: {
                      select: {
                        id: true,
                        unitNumber: true,
                        utilityArrangement: true,
                      },
                    },
                    deposit: true,
                  },
                },
              },
            },
            snapshots: { orderBy: { version: 'desc' }, take: 1 },
          },
        });
        if (!onboarding) {
          throw new NotFoundException(
            'Lease offer was not found in this organisation',
          );
        }
        if (
          onboarding.lease.status !== LeaseStatus.CHANGES_REQUESTED &&
          onboarding.lease.status !== LeaseStatus.PENDING_TENANT_REVIEW
        ) {
          throw new ConflictException(
            'Only pending or change-requested offers can be resent',
          );
        }
        if (onboarding.docusignStatus?.toLowerCase() === 'creating') {
          throw new ConflictException(
            'DocuSign signing is being prepared. Wait before resending this lease offer.',
          );
        }
        if (
          onboarding.docusignEnvelopeId &&
          !['declined', 'voided'].includes(
            onboarding.docusignStatus?.toLowerCase() ?? '',
          )
        ) {
          throw new ConflictException(
            'Cancel or finish the active DocuSign envelope before resending this lease offer',
          );
        }
        const hasEdits = Object.values(input).some(
          (value) => value !== undefined,
        );
        if (!onboarding.snapshots[0]) {
          throw new ConflictException('No agreement snapshot is available');
        }
        const current = onboarding.lease;
        const tenant = current.tenancy.tenant;
        const latestAgreement = onboarding.snapshots[0]
          ? snapshotJson(onboarding.snapshots[0].agreement)
          : {};
        const latestLease =
          latestAgreement.lease && typeof latestAgreement.lease === 'object'
            ? (latestAgreement.lease as Record<string, unknown>)
            : {};
        const previousAgreementFields =
          latestLease.agreement && typeof latestLease.agreement === 'object'
            ? (latestLease.agreement as LeaseAgreementFieldsInput)
            : undefined;
        const agreementFields =
          input.lease?.agreement ?? previousAgreementFields;
        validateAgreementFields(
          agreementFields,
          input.tenant?.phone ?? tenant.phone ?? undefined,
        );
        const lease = current;
        const tenancy = current.tenancy;
        const previousAgreement = snapshotJson(onboarding.snapshots[0].agreement);
        const previousAgreementLease =
          previousAgreement.lease &&
          typeof previousAgreement.lease === 'object'
            ? (previousAgreement.lease as Record<string, unknown>)
            : {};
        const startDate = input.lease?.startDate
          ? asDate(input.lease.startDate)
          : lease.startDate;
        const endDate = input.lease?.endDate
          ? asDate(input.lease.endDate)
          : lease.endDate;
        const moveInDate = input.moveInDate
          ? asDate(input.moveInDate)
          : tenancy.moveInDate;
        const moveOutDate =
          input.moveOutDate === undefined
            ? tenancy.moveOutDate
            : input.moveOutDate
              ? asDate(input.moveOutDate)
              : null;
        if (endDate < startDate) {
          throw new BadRequestException(
            'Lease end date must be on or after its start date',
          );
        }
        if (moveOutDate && moveOutDate < moveInDate) {
          throw new BadRequestException(
            'Move-out date cannot be before move-in date',
          );
        }
        const conflictingTenancy = await transaction.tenancy.findFirst({
          where: {
            id: { not: tenancy.id },
            ...(tenancy.unitId
              ? { unitId: tenancy.unitId }
              : { propertyId: tenancy.propertyId }),
            status: { in: [TenancyStatus.UPCOMING, TenancyStatus.ACTIVE] },
            moveInDate: {
              lte: moveOutDate ?? new Date('9999-12-31T00:00:00.000Z'),
            },
            OR: [{ moveOutDate: null }, { moveOutDate: { gte: moveInDate } }],
          },
          select: { id: true },
        });
        if (conflictingTenancy) {
          throw new ConflictException(
            'This rental space already has a tenancy during those dates',
          );
        }
        const updatedTenant = await transaction.tenant.update({
          where: { id: tenant.id },
          data: {
            legalName: input.tenant?.legalName?.trim(),
            email: input.tenant?.email?.trim().toLowerCase(),
            phone:
              input.tenant?.phone === undefined
                ? undefined
                : input.tenant.phone.trim() || null,
            emergencyContactName:
              input.tenant?.emergencyContactName === undefined
                ? undefined
                : input.tenant.emergencyContactName.trim() || null,
            emergencyContactPhone:
              input.tenant?.emergencyContactPhone === undefined
                ? undefined
                : input.tenant.emergencyContactPhone.trim() || null,
          },
        });
        const rentAmount =
          input.lease?.rentAmount ?? lease.rentAmount.toString();
        const depositAmount =
          input.lease?.depositAmount ??
          (typeof previousAgreementLease.depositAmount === 'string'
            ? previousAgreementLease.depositAmount
            : undefined) ??
          current.tenancy.deposit?.requiredAmount.toString() ??
          '0';
        await assertWholeFrancsIfRwf(transaction, organisationId, [
          input.lease?.rentAmount,
          input.lease?.depositAmount,
        ]);
        const updatedLease = await transaction.lease.update({
          where: { id: lease.id },
          data: {
            startDate,
            endDate,
            rentAmount: new Prisma.Decimal(rentAmount),
            dueDay: startDate.getUTCDate(),
            paymentFrequency:
              input.lease?.paymentFrequency?.trim() || undefined,
            terms: input.lease?.terms
              ? (input.lease.terms as Prisma.InputJsonValue)
              : undefined,
            status: LeaseStatus.PENDING_TENANT_REVIEW,
          },
        });
        if (!current.amendsLeaseId) {
          await transaction.tenancy.update({
            where: { id: tenancy.id },
            data: {
              moveInDate,
              moveOutDate,
              status: TenancyStatus.UPCOMING,
            },
          });
        }
        if (!current.amendsLeaseId && current.tenancy.deposit) {
          await transaction.deposit.update({
            where: { tenancyId: tenancy.id },
            data: {
              requiredAmount: new Prisma.Decimal(depositAmount),
            },
          });
        }

        const nextGeneration = onboarding.generation + 1;
        const updatedOnboarding =
          await transaction.tenantLeaseOnboarding.update({
            where: { id: onboarding.id },
            data: {
              tokenHash: tokenHash(token),
              expiresAt,
              generation: nextGeneration,
              responseAt: null,
              responseAction: null,
              responseNote: null,
              docusignEnvelopeId: null,
              docusignStatus: null,
              docusignStatusUpdatedAt: null,
            },
          });
        const nextVersion = (onboarding.snapshots[0]?.version ?? 0) + 1;
        const agreement = hasEdits
          ? this.buildAgreement({
              lease: updatedLease,
              tenant: updatedTenant,
              property: current.tenancy.property,
              unit: current.tenancy.unit,
              tenancy: {
                ...tenancy,
                moveInDate,
                moveOutDate,
              },
              depositAmount,
              agreementFields,
              version: nextVersion,
            })
          : (previousAgreement as Prisma.JsonObject);
        if (hasEdits) {
          await transaction.leaseAgreementSnapshot.create({
            data: {
              onboardingId: onboarding.id,
              leaseId: lease.id,
              version: nextVersion,
              createdByUserId: managerUserId,
              agreement: agreement as Prisma.InputJsonObject,
            },
          });
        }
        return {
          tenantEmail: updatedTenant.email ?? '',
          tenantName: updatedTenant.legalName,
          propertyName: current.tenancy.property.name,
          emailOffer: {
            agreement,
            currency: current.tenancy.property.organisation.currency,
            utilitiesResponsibility:
              current.tenancy.unit?.utilityArrangement ?? null,
          },
          leaseId: updatedLease.id,
          onboardingId: updatedOnboarding.id,
          generation: nextGeneration,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );
    const emailSent = await this.sendReviewEmail(
      updated.tenantEmail,
      updated.tenantName,
      updated.propertyName,
      token,
      expiresAt,
      updated.emailOffer,
    );
    return {
      leaseId: updated.leaseId,
      onboardingId: updated.onboardingId,
      status: LeaseStatus.PENDING_TENANT_REVIEW,
      generation: updated.generation,
      expiresAt,
      emailSent,
    };
  }

  private async loadReview(token: string) {
    if (!token || token.length > 128) {
      throw new NotFoundException('Lease review link is invalid or expired');
    }
    const onboarding = await this.prisma.tenantLeaseOnboarding.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: {
        manager: { select: { id: true, email: true, name: true } },
        lease: {
          include: {
            tenancy: {
              select: {
                id: true,
                propertyId: true,
                property: { select: { organisationId: true, name: true } },
                tenant: { select: { legalName: true, email: true } },
              },
            },
          },
        },
        snapshots: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!onboarding || onboarding.expiresAt <= new Date()) {
      throw new GoneException('Lease review link is invalid or expired');
    }
    const snapshot = onboarding.snapshots[0];
    if (!snapshot) {
      throw new ConflictException('No agreement snapshot is available');
    }
    return { onboarding, snapshot };
  }

  private async assertAgreementCurrency(
    organisationId: string,
    fields?: LeaseAgreementFieldsInput,
  ): Promise<void> {
    if (!fields?.currency) return;
    const organisation = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
      select: { currency: true },
    });
    if (!organisation) {
      throw new NotFoundException('Organisation was not found');
    }
    if (fields.currency !== organisation.currency) {
      throw new BadRequestException(
        'Lease currency must match the organisation currency',
      );
    }
  }

  private async recordPaidDeposit(
    transaction: Prisma.TransactionClient,
    tenancyId: string,
    recordedBy: string,
    amountValue: string,
    paidDate?: string,
  ): Promise<void> {
    const amount = new Prisma.Decimal(amountValue);
    if (amount.lte(0)) return;
    const deposit = await transaction.deposit.findUnique({
      where: { tenancyId },
    });
    if (!deposit) {
      throw new ConflictException('The tenancy deposit record is missing');
    }
    if (deposit.receivedAmount.gte(amount)) return;

    const additionalReceipt = amount.minus(deposit.receivedAmount);
    const receivedAmount = deposit.receivedAmount.plus(additionalReceipt);
    const heldBalance = deposit.heldBalance.plus(additionalReceipt);
    await transaction.deposit.update({
      where: { tenancyId },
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
        amount: additionalReceipt,
        date: paidDate ? asDate(paidDate) : asDate(new Date().toISOString()),
        reason: 'Deposit recorded as paid in the lease agreement',
        recordedBy,
      },
    });
  }

  private buildAgreement(input: {
    lease: {
      id: string;
      startDate: Date;
      endDate: Date;
      rentAmount: Prisma.Decimal;
      dueDay: number;
      paymentFrequency: string;
      terms: Prisma.JsonValue | null;
    };
    tenant: {
      id: string;
      legalName: string;
      email: string | null;
      phone: string | null;
      emergencyContactName?: string | null;
      emergencyContactPhone?: string | null;
    };
    property: { id: string; name: string; address: string };
    unit: { id: string; unitNumber: string } | null;
    tenancy: {
      id: string;
      moveInDate: Date;
      moveOutDate: Date | null;
      rentalSpaceLabel: string | null;
    };
    depositAmount: string;
    agreementFields?: LeaseAgreementFieldsInput;
    version: number;
  }): Prisma.JsonObject {
    return {
      version: input.version,
      leaseId: input.lease.id,
      tenant: {
        id: input.tenant.id,
        legalName: input.tenant.legalName,
        email: input.tenant.email,
        phone: input.tenant.phone,
        emergencyContactName: input.tenant.emergencyContactName ?? null,
        emergencyContactPhone: input.tenant.emergencyContactPhone ?? null,
      },
      property: {
        id: input.property.id,
        name: input.property.name,
        address: input.property.address,
      },
      rentalSpace: {
        id: input.unit?.id ?? null,
        label:
          input.unit?.unitNumber ??
          input.tenancy.rentalSpaceLabel ??
          'Entire property',
      },
      tenancy: {
        id: input.tenancy.id,
        moveInDate: input.tenancy.moveInDate.toISOString().slice(0, 10),
        moveOutDate:
          input.tenancy.moveOutDate?.toISOString().slice(0, 10) ?? null,
      },
      lease: {
        id: input.lease.id,
        startDate: input.lease.startDate.toISOString().slice(0, 10),
        endDate: input.lease.endDate.toISOString().slice(0, 10),
        rentAmount: input.lease.rentAmount.toString(),
        depositAmount: new Prisma.Decimal(input.depositAmount).toString(),
        dueDay: input.lease.dueDay,
        paymentFrequency: input.lease.paymentFrequency,
        terms: input.lease.terms ?? {},
        agreement: {
          agreementDate: new Date().toISOString().slice(0, 10),
          ...(input.agreementFields as Record<string, Prisma.InputJsonValue> | undefined),
        },
      },
    };
  }

  private async sendReviewEmail(
    email: string,
    tenantName: string,
    propertyName: string,
    token: string,
    expiresAt: Date,
    emailOffer: {
      agreement: Prisma.JsonObject;
      currency: string;
      utilitiesResponsibility: string | null;
    },
  ): Promise<boolean> {
    if (!email) {
      this.logger.warn(
        `Cannot send lease review email for ${propertyName}: tenant email is empty`,
      );
      return false;
    }
    try {
      const url = reviewUrl(this.config, token);
      const agreement = snapshotJson(emailOffer.agreement);
      const objectValue = (value: unknown): Record<string, unknown> =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {};
      const tenant = objectValue(agreement.tenant);
      const property = objectValue(agreement.property);
      const rentalSpace = objectValue(agreement.rentalSpace);
      const lease = objectValue(agreement.lease);
      const message = createTenantLeaseOfferEmail({
        tenantName: String(tenant.legalName ?? tenantName),
        propertyName: String(property.name ?? propertyName),
        unitLabel: String(rentalSpace.label ?? 'Entire property'),
        propertyAddress: String(property.address ?? ''),
        currency: emailOffer.currency,
        rentAmount: String(lease.rentAmount ?? ''),
        depositAmount: String(lease.depositAmount ?? '0'),
        startDate: String(lease.startDate ?? ''),
        endDate: String(lease.endDate ?? ''),
        paymentFrequency: String(lease.paymentFrequency ?? 'Monthly'),
        dueDay:
          typeof lease.dueDay === 'number' && Number.isFinite(lease.dueDay)
            ? lease.dueDay
            : 1,
        utilitiesResponsibility: emailOffer.utilitiesResponsibility,
        additionalTerms: lease.terms,
        loginUrl: tenantSignInUrl(this.config, email),
        logoUrl: new URL(
          '/images/new%20logo.png',
          dashboardUrl(this.config, '/'),
        ).toString(),
        reviewUrl: url,
        expiresAt,
      });
      await this.email.send(email, message.subject, message.text, message.html);
      this.logger.log(
        `Lease review email accepted by SMTP server for ${email} (${propertyName})`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to send lease review email to ${email} for ${propertyName}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  private async sendResponseEmails(
    onboarding: {
      id: string;
      manager?: { name?: string | null; email?: string | null } | null;
      lease: {
        id: string;
        startDate: Date;
        tenancy: {
          property: { name?: string | null };
          tenant: { legalName?: string | null; email?: string | null };
        };
      };
    },
    action: TenantLeaseReviewAction,
    message: string | undefined,
    token: string | undefined,
    leaseStatus: LeaseStatus,
  ): Promise<void> {
    const propertyName =
      onboarding.lease.tenancy.property.name || 'your property';
    const tenantName =
      onboarding.lease.tenancy.tenant.legalName || 'The tenant';
    const tenantEmail = onboarding.lease.tenancy.tenant.email?.trim();
    const managerEmail = onboarding.manager?.email?.trim();
    const managerName = onboarding.manager?.name || 'Property Manager';

    try {
      if (action === TenantLeaseReviewAction.ACCEPTED) {
        if (managerEmail) {
          const subject = `Lease accepted: ${tenantName} for ${propertyName}`;
          const text = [
            `Hello ${managerName},`,
            '',
            `${tenantName} has accepted the lease offer for ${propertyName}.`,
            'The agreed rent price and tenancy status have been updated in your PropEase workspace.',
            '',
            `View your dashboard: ${dashboardUrl(this.config)}`,
          ].join('\n');
          try {
            await this.email.send(managerEmail, subject, text);
            this.logger.log(
              `Lease acceptance notification email accepted by SMTP server for manager (${managerEmail})`,
            );
          } catch (error) {
            this.logger.error(
              `Failed to send lease acceptance notification email for onboarding ${onboarding.id} to manager (${managerEmail}): ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        if (tenantEmail && token) {
          const activationEmail = createTenantLeaseActivationEmail({
            tenantName,
            propertyName,
            loginUrl: tenantSignInUrl(this.config, tenantEmail),
            signedLeaseUrl: reviewUrl(this.config, token),
            leaseActive: leaseStatus === LeaseStatus.ACTIVE,
            leaseStartDate: onboarding.lease.startDate,
          });
          await this.email.send(
            tenantEmail,
            activationEmail.subject,
            activationEmail.text,
            activationEmail.html,
          );
          this.logger.log(
            `Lease activation email accepted by SMTP server for tenant (${tenantEmail})`,
          );
        }
      } else if (action === TenantLeaseReviewAction.CHANGES_REQUESTED) {
        if (managerEmail) {
          const subject = `Changes requested by ${tenantName} for ${propertyName}`;
          const text = [
            `Hello ${managerName},`,
            '',
            `${tenantName} has reviewed the lease offer for ${propertyName} and requested changes.`,
            '',
            `Note from tenant:`,
            `"${message?.trim() || 'No note provided'}"`,
            '',
            `You can update and resend the lease offer from your dashboard: ${dashboardUrl(this.config)}`,
          ].join('\n');
          await this.email.send(managerEmail, subject, text);
          this.logger.log(
            `Lease change request notification email accepted by SMTP server for manager (${managerEmail})`,
          );
        }
      } else if (action === TenantLeaseReviewAction.DECLINED) {
        if (managerEmail) {
          const subject = `Lease offer declined: ${tenantName} for ${propertyName}`;
          const text = [
            `Hello ${managerName},`,
            '',
            `${tenantName} has declined the lease offer for ${propertyName}.`,
            message?.trim() ? `\nReason provided:\n"${message.trim()}"` : '',
            '',
            `View your dashboard: ${dashboardUrl(this.config)}`,
          ]
            .filter(Boolean)
            .join('\n');
          await this.email.send(managerEmail, subject, text);
          this.logger.log(
            `Lease decline notification email accepted by SMTP server for manager (${managerEmail})`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to send lease response notification email for onboarding ${onboarding.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private responseMessage(
    action: TenantLeaseReviewAction,
    tenantName: string,
  ): string {
    switch (action) {
      case TenantLeaseReviewAction.ACCEPTED:
        return `${tenantName} accepted the lease offer.`;
      case TenantLeaseReviewAction.CHANGES_REQUESTED:
        return `${tenantName} requested changes to the lease offer.`;
      case TenantLeaseReviewAction.DECLINED:
        return `${tenantName} declined the lease offer.`;
    }
  }
}
