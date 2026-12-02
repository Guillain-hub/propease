import { LeaseStatus, Prisma, TenancyStatus, UnitStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import { PrismaService } from '../database/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  RentChargesProcessor,
  getRentChargePeriod,
  getRentDueDate,
} from './rent-charges.processor.js';

describe('rent charge date helpers', () => {
  it('formats the rent period in UTC', () => {
    expect(getRentChargePeriod(new Date('2026-01-31T23:30:00.000Z'))).toBe(
      '2026-01',
    );
    expect(getRentChargePeriod(new Date('2026-02-01T00:30:00.000Z'))).toBe(
      '2026-02',
    );
  });

  it('clamps a due day to the last day of the month', () => {
    expect(getRentDueDate(new Date('2026-02-01T00:00:00.000Z'), 31)).toEqual(
      new Date('2026-02-28T00:00:00.000Z'),
    );
  });

  it('keeps valid due days within the rent month', () => {
    expect(getRentDueDate(new Date('2024-02-01T00:00:00.000Z'), 29)).toEqual(
      new Date('2024-02-29T00:00:00.000Z'),
    );
  });

  function chargeGenerationHarness(lease: Record<string, unknown>) {
    const transaction = {
      rentCharge: {
        create: vi.fn().mockResolvedValue({ id: 'charge-1' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          balance: { lte: vi.fn().mockReturnValue(false) },
          status: 'PENDING',
          tenancy: { id: 'tenancy-1', tenantId: 'tenant-1' },
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      payment: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      lease: {
        findMany: vi.fn().mockResolvedValue([{
          tenancyId: 'tenancy-1',
          rentAmount: 1000,
          tenancy: { property: { organisationId: 'organisation-1' } },
          ...lease,
        }]),
      },
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const processor = new RentChargesProcessor(
      prisma as unknown as PrismaService,
      {} as NotificationsService,
    );
    return { processor, prisma, transaction };
  }

  it('generates monthly charges on the lease due day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));

    try {
      const { processor, transaction } = chargeGenerationHarness({ dueDay: 19 });

      await processor.process({ name: 'generate-monthly-rent-charges' } as Job);

      expect(transaction.rentCharge.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            period: '2026-11',
            dueDate: new Date('2026-11-19T00:00:00.000Z'),
          }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the agreed due day even when it differs from the lease start day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));

    try {
      // Lease started on the 19th but the agreement says rent is due on the 5th.
      const { processor, transaction } = chargeGenerationHarness({
        startDate: new Date('2026-11-19T00:00:00.000Z'),
        dueDay: 5,
      });

      await processor.process({ name: 'generate-monthly-rent-charges' } as Job);

      expect(transaction.rentCharge.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            period: '2026-12',
            dueDate: new Date('2026-12-05T00:00:00.000Z'),
          }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips a month that is already billed without failing the run', async () => {
    const { processor, prisma, transaction } = chargeGenerationHarness({ dueDay: 3 });
    prisma.lease.findMany.mockResolvedValue([
      { tenancyId: 'tenancy-1', dueDay: 3, rentAmount: 1000, tenancy: { property: { organisationId: 'organisation-1' } } },
      { tenancyId: 'tenancy-2', dueDay: 3, rentAmount: 1000, tenancy: { property: { organisationId: 'organisation-1' } } },
    ]);
    transaction.rentCharge.create
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('duplicate', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      )
      .mockResolvedValueOnce({ id: 'charge-2' });

    await processor.process({ name: 'generate-monthly-rent-charges' } as Job);

    expect(transaction.rentCharge.create).toHaveBeenCalledTimes(2);
  });

  it('activates an accepted lease and tenancy when their effective dates arrive', async () => {
    const now = new Date();
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const transaction = {
      lease: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      tenancy: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      unit: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const prisma = {
      lease: {
        findMany: vi.fn()
          .mockResolvedValue([])
          .mockResolvedValueOnce([{
            id: 'lease-1',
            tenancy: {
              id: 'tenancy-1',
              unitId: 'unit-1',
              moveInDate: today,
              property: { organisationId: 'organisation-1' },
            },
          }])
          .mockResolvedValueOnce([]),
      },
      inspection: { findMany: vi.fn().mockResolvedValue([]) },
      tenancy: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
      rentCharge: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const processor = new RentChargesProcessor(
      prisma as unknown as PrismaService,
      {
        createInApp: vi.fn().mockResolvedValue({}),
        enqueueEmail: vi.fn().mockResolvedValue(undefined),
        sendDirectEmail: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsService,
    );

    await processor.process({ name: 'daily-rent-follow-up' } as Job);

    expect(prisma.lease.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: LeaseStatus.TENANT_ACCEPTED }),
      }),
    );
    expect(transaction.lease.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: LeaseStatus.ACTIVE },
      }),
    );
    expect(transaction.tenancy.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: TenancyStatus.ACTIVE },
      }),
    );
    expect(transaction.unit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: UnitStatus.OCCUPIED },
      }),
    );
    // The daily run also bills the current month so a lease activated
    // mid-month gets its charge without waiting for the next 1st.
    expect(prisma.lease.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'ACTIVE' }),
        select: expect.objectContaining({ dueDay: true }),
      }),
    );
  });

  it('supersedes the prior lease and applies the deposit when an amendment activates', async () => {
    const now = new Date();
    const today = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const transaction = {
      lease: {
        findFirst: vi.fn().mockResolvedValue({ id: 'lease-current' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      deposit: {
        findUnique: vi.fn().mockResolvedValue({ id: 'deposit-1' }),
        update: vi.fn().mockResolvedValue({}),
      },
      tenancy: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      unit: { updateMany: vi.fn() },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const prisma = {
      lease: {
        findMany: vi.fn()
          .mockResolvedValue([])
          .mockResolvedValueOnce([{
            id: 'lease-amendment',
            amendsLeaseId: 'lease-current',
            tenancy: {
              id: 'tenancy-1',
              unitId: 'unit-1',
              moveInDate: today,
              property: { organisationId: 'organisation-1' },
            },
            tenantLeaseOnboarding: {
              snapshots: [{
                agreement: { lease: { depositAmount: '1500' } },
              }],
            },
          }])
          .mockResolvedValueOnce([]),
      },
      inspection: { findMany: vi.fn().mockResolvedValue([]) },
      tenancy: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
      rentCharge: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const processor = new RentChargesProcessor(
      prisma as unknown as PrismaService,
      {
        createInApp: vi.fn().mockResolvedValue({}),
        enqueueEmail: vi.fn().mockResolvedValue(undefined),
        sendDirectEmail: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsService,
    );

    await processor.process({ name: 'daily-rent-follow-up' } as Job);

    expect(transaction.lease.updateMany).toHaveBeenCalledTimes(2);
    expect(transaction.lease.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ id: 'lease-current' }),
        data: expect.objectContaining({
          status: LeaseStatus.TERMINATED,
          terminationReason: 'Superseded by approved lease amendment lease-amendment',
        }),
      }),
    );
    expect(transaction.deposit.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenancyId: 'tenancy-1' },
        data: { requiredAmount: expect.anything() },
      }),
    );
  });

  it('notifies the assigned manager once for overdue inspections', async () => {
    const inspection = {
      id: 'inspection-1',
      type: 'ROUTINE',
      scheduledAt: new Date('2026-01-01T10:00:00.000Z'),
      inspectorId: 'manager-1',
      unit: {
        unitNumber: '101',
        property: {
          name: 'Main Street',
          organisationId: 'organisation-1',
          organisation: { ownerUserId: 'owner-1' },
          assignments: [],
        },
      },
      tenancy: { tenant: { legalName: 'Tenant Example' } },
    };
    const notifications = {
      createInApp: vi.fn().mockResolvedValue({ notificationId: 'notification-1' }),
      enqueueEmail: vi.fn().mockResolvedValue({ notificationId: 'email-1' }),
      sendDirectEmail: vi.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      lease: { findMany: vi.fn().mockResolvedValue([]) },
      inspection: { findMany: vi.fn().mockResolvedValue([inspection]) },
      tenancy: { findMany: vi.fn().mockResolvedValue([]) },
      rentCharge: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const processor = new RentChargesProcessor(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );

    await processor.process({ name: 'daily-rent-follow-up' } as Job);

    expect(prisma.inspection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          scheduledAt: { lt: expect.any(Date) },
        }),
      }),
    );
    expect(notifications.createInApp).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'manager-1',
        template: 'inspection_overdue',
        actionLabel: 'View inspection',
        actionUrl: '/dashboard?section=Inspections&inspection=inspection-1',
        deduplicationKey: 'inspection:inspection-1:overdue:manager:in-app',
      }),
    );
  });

  it('creates a move-out inspection for an active lease nearing its end', async () => {
    const lease = {
      id: 'lease-ending',
      status: LeaseStatus.ACTIVE,
      tenancy: {
        id: 'tenancy-1',
        unitId: 'unit-1',
        tenant: {
          id: 'tenant-1',
          userId: null,
          email: 'tenant@example.test',
          legalName: 'Tenant Example',
        },
        property: {
          organisationId: 'organisation-1',
          organisation: { ownerUserId: 'manager-1' },
          assignments: [],
        },
      },
      tenantLeaseOnboarding: { managerUserId: 'manager-1' },
    };
    const transaction = {
      lease: { findUnique: vi.fn().mockResolvedValue(lease) },
      inspection: {
        findFirst: vi.fn().mockResolvedValue(null),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({ id: 'move-out-inspection-1' }),
      },
    };
    const prisma = {
      lease: {
        findMany: vi.fn()
          .mockResolvedValue([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'lease-ending' }]),
      },
      inspection: { findMany: vi.fn().mockResolvedValue([]) },
      tenancy: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
      rentCharge: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const notifications = {
      createInApp: vi.fn().mockResolvedValue({ notificationId: 'notification-1' }),
      enqueueEmail: vi.fn().mockResolvedValue({ notificationId: 'email-1' }),
      sendDirectEmail: vi.fn().mockResolvedValue(undefined),
    };
    const processor = new RentChargesProcessor(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );

    await processor.process({ name: 'daily-rent-follow-up' } as Job);

    expect(prisma.lease.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              OR: [
                { terminationReason: null },
                {
                  terminationReason: {
                    not: { startsWith: 'Superseded by approved lease amendment' },
                  },
                },
              ],
            },
          ]),
        }),
      }),
    );
    expect(transaction.inspection.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({
          type: 'MOVE_OUT',
          status: 'PENDING',
          lifecycleKey: 'lease:lease-ending:MOVE_OUT',
        })],
        skipDuplicates: true,
      }),
    );
    expect(notifications.createInApp).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'inspection_assigned' }),
    );
    expect(notifications.sendDirectEmail).toHaveBeenCalledWith(
      'tenant@example.test',
      expect.stringContaining('Move out created'),
      expect.any(String),
    );
  });
});
