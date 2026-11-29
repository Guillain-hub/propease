import {
  InspectionStatus,
  InspectionType,
  LeaseStatus,
  Prisma,
} from '@prisma/client';

export interface LeaseInspectionLifecycleResult {
  inspectionId: string;
  type: InspectionType;
  managerUserId: string;
  organisationId: string;
  tenant: {
    id: string;
    userId: string | null;
    email: string | null;
    legalName: string;
  };
  created: boolean;
}

export async function ensureLeaseInspection(
  transaction: Prisma.TransactionClient,
  leaseId: string,
  type: InspectionType,
): Promise<LeaseInspectionLifecycleResult | null> {
  const lease = await transaction.lease.findUnique({
    where: { id: leaseId },
    select: {
      id: true,
      status: true,
      tenancy: {
        select: {
          id: true,
          unitId: true,
          tenant: {
            select: {
              id: true,
              userId: true,
              email: true,
              legalName: true,
            },
          },
          property: {
            select: {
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
      tenantLeaseOnboarding: { select: { managerUserId: true } },
    },
  });
  if (!lease || !lease.tenancy.unitId) return null;
  if (type === InspectionType.MOVE_IN && lease.status !== LeaseStatus.ACTIVE) {
    return null;
  }
  if (
    type === InspectionType.MOVE_OUT &&
    lease.status !== LeaseStatus.ACTIVE &&
    lease.status !== LeaseStatus.TERMINATED &&
    lease.status !== LeaseStatus.EXPIRED
  ) {
    return null;
  }

  const lifecycleKey = `lease:${lease.id}:${type}`;
  const managerUserId =
    lease.tenantLeaseOnboarding?.managerUserId ??
    lease.tenancy.property.assignments[0]?.userId ??
    lease.tenancy.property.organisation.ownerUserId;
  const existing = await transaction.inspection.findFirst({
    where: { leaseId: lease.id, type },
    orderBy: { createdAt: 'asc' },
    select: { id: true, lifecycleKey: true },
  });

  let created = false;
  if (existing) {
    if (!existing.lifecycleKey) {
      await transaction.inspection.update({
        where: { id: existing.id },
        data: { leaseId: lease.id, lifecycleKey },
      });
    }
  } else {
    const result = await transaction.inspection.createMany({
      data: [{
        unitId: lease.tenancy.unitId,
        tenancyId: lease.tenancy.id,
        leaseId: lease.id,
        type,
        inspectorId: managerUserId,
        status: InspectionStatus.PENDING,
        lifecycleKey,
      }],
      skipDuplicates: true,
    });
    created = result.count === 1;
  }

  const inspection = await transaction.inspection.findUnique({
    where: { lifecycleKey },
    select: { id: true },
  });
  if (!inspection) {
    throw new Error(`Could not create or locate ${type} inspection for lease ${lease.id}`);
  }

  return {
    inspectionId: inspection.id,
    type,
    managerUserId,
    organisationId: lease.tenancy.property.organisationId,
    tenant: lease.tenancy.tenant,
    created,
  };
}
