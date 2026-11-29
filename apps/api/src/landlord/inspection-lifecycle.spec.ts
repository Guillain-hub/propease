import { InspectionType, LeaseStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ensureLeaseInspection } from './inspection-lifecycle.js';

describe('ensureLeaseInspection', () => {
  it('creates only one move-in inspection when activation is processed repeatedly', async () => {
    const transaction = {
      lease: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'lease-1',
          status: LeaseStatus.ACTIVE,
          tenancy: {
            id: 'tenancy-1',
            unitId: 'unit-1',
            tenant: {
              id: 'tenant-1',
              userId: 'tenant-user-1',
              email: 'tenant@example.test',
              legalName: 'Tenant Example',
            },
            property: {
              organisationId: 'organisation-1',
              organisation: { ownerUserId: 'owner-1' },
              assignments: [{ userId: 'manager-1' }],
            },
          },
          tenantLeaseOnboarding: { managerUserId: 'assigned-manager-1' },
        }),
      },
      inspection: {
        findFirst: vi.fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'inspection-1',
            lifecycleKey: 'lease:lease-1:MOVE_IN',
          }),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({ id: 'inspection-1' }),
      },
    };

    const first = await ensureLeaseInspection(
      transaction as never,
      'lease-1',
      InspectionType.MOVE_IN,
    );
    const repeated = await ensureLeaseInspection(
      transaction as never,
      'lease-1',
      InspectionType.MOVE_IN,
    );

    expect(first).toMatchObject({
      inspectionId: 'inspection-1',
      managerUserId: 'assigned-manager-1',
      created: true,
    });
    expect(repeated).toMatchObject({
      inspectionId: 'inspection-1',
      created: false,
    });
    expect(transaction.inspection.createMany).toHaveBeenCalledOnce();
    expect(transaction.inspection.createMany).toHaveBeenCalledWith({
      data: [{
        unitId: 'unit-1',
        tenancyId: 'tenancy-1',
        leaseId: 'lease-1',
        type: InspectionType.MOVE_IN,
        inspectorId: 'assigned-manager-1',
        status: 'PENDING',
        lifecycleKey: 'lease:lease-1:MOVE_IN',
      }],
      skipDuplicates: true,
    });
  });
});
