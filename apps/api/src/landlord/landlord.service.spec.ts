import 'reflect-metadata';
import {
  DepositTransactionType,
  InspectionType,
  MembershipRole,
  MaintenanceStatus,
  PaymentMethod,
  PaymentType,
  Prisma,
  PropertyStatus,
  PropertyType,
  SubscriptionStatus,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { validate } from 'class-validator';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import {
  InspectionItemPhotosInput,
  OrganisationSettingsInput,
} from './dto/landlord.dto.js';
import { LandlordService } from './landlord.service.js';

const futureDate = new Date(Date.now() + 86400000);

describe('InspectionItemPhotosInput', () => {
  it('accepts standard UUID v4 photo file IDs', async () => {
    const input = Object.assign(new InspectionItemPhotosInput(), {
      area: 'Kitchen',
      photoFileIds: ['123e4567-e89b-42d3-a456-426614174000'],
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });
});

describe('OrganisationSettingsInput', () => {
  it('accepts landlord profile fields without requiring organisation fields', async () => {
    const input = Object.assign(new OrganisationSettingsInput(), {
      landlordLegalName: 'Jordan Lee',
      landlordApprovalEmail: 'leases@example.com',
      landlordPaymentMethod: 'BANK_TRANSFER',
      landlordBankName: 'Bank of Kigali',
      landlordBankAccount: '1234567890',
      landlordBankAccountOwner: 'Jordan Lee',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });

  it('allows optional email and payment defaults to be cleared', async () => {
    const input = Object.assign(new OrganisationSettingsInput(), {
      landlordApprovalEmail: '',
      landlordPaymentMethod: '',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });
});

describe('LandlordService property manager access', () => {
  it('creates a property and assigns it to the creating manager', async () => {
    const transaction = {
      property: {
        create: vi.fn().mockResolvedValue({ id: 'property-1' }),
      },
      propertyAssignment: {
        create: vi.fn().mockResolvedValue({}),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.createProperty('organisation-1', 'manager-1', MembershipRole.MANAGER, {
        name: 'Manager property',
        type: PropertyType.APARTMENT,
        address: 'Kigali, Rwanda',
      }),
    ).resolves.toMatchObject({ property: { id: 'property-1' } });
    expect(transaction.propertyAssignment.create).toHaveBeenCalledWith({
      data: { propertyId: 'property-1', userId: 'manager-1' },
    });
  });

  it('does not let managers assign property ownership when creating a property', async () => {
    const service = new LandlordService(
      {} as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.createProperty('organisation-1', 'manager-1', MembershipRole.MANAGER, {
        name: 'Manager property',
        type: PropertyType.APARTMENT,
        address: 'Kigali, Rwanda',
        propertyOwnerId: 'owner-1',
      }),
    ).rejects.toThrow('Only owners and administrators can assign property ownership');
  });
});

describe('LandlordService dashboard activity', () => {
  it('limits manager activity to assigned properties', async () => {
    const recentActivity = [
      {
        id: 'activity-1',
        action: 'property.updated',
        entityType: 'property',
        entityId: 'property-1',
        createdAt: new Date(),
      },
    ];
    const prisma = {
      propertyAssignment: {
        findMany: vi.fn().mockResolvedValue([{ propertyId: 'property-1' }]),
      },
      auditLog: { findMany: vi.fn().mockResolvedValue(recentActivity) },
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.dashboardActivity(
        'organisation-1',
        MembershipRole.MANAGER,
        'manager-1',
      ),
    ).resolves.toEqual({ recentActivity });
    expect(prisma.propertyAssignment.findMany).toHaveBeenCalledWith({
      where: { userId: 'manager-1', property: { organisationId: 'organisation-1' } },
      select: { propertyId: true },
    });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith({
      where: {
        organisationId: 'organisation-1',
        entityType: 'property',
        entityId: { in: ['property-1'] },
      },
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
  });

  it('does not load dashboard aggregates to retrieve owner activity', async () => {
    const prisma = {
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.dashboardActivity('organisation-1', MembershipRole.OWNER, 'owner-1'),
    ).resolves.toEqual({ recentActivity: [] });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organisationId: 'organisation-1' },
        take: 8,
      }),
    );
  });
});

describe('LandlordService settings updates', () => {
  it('updates only submitted landlord profile fields and audits the change', async () => {
    const transaction = {
      organisation: {
        update: vi.fn().mockResolvedValue({
          id: 'organisation-1',
          name: 'PropEase',
          country: 'RW',
          currency: 'RWF',
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await service.updateSettings(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      {
        landlordLegalName: '  Jordan Lee  ',
        landlordApprovalEmail: ' leases@example.com ',
        landlordPaymentMethod: 'BANK_TRANSFER',
        landlordBankName: ' Bank of Kigali ',
        landlordBankAccount: ' 1234567890 ',
        landlordBankAccountOwner: ' Jordan Lee ',
      },
    );

    expect(transaction.organisation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'organisation-1' },
        data: {
          landlordLegalName: 'Jordan Lee',
          landlordApprovalEmail: 'leases@example.com',
          landlordPaymentMethod: 'BANK_TRANSFER',
          landlordBankName: 'Bank of Kigali',
          landlordBankAccount: '1234567890',
          landlordBankAccountOwner: 'Jordan Lee',
        },
      }),
    );
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organisationId: 'organisation-1',
        userId: 'user-1',
        action: 'organisation.landlord_profile_updated',
        entityType: 'organisation',
        entityId: 'organisation-1',
      }),
    });
  });

});

describe('LandlordService financial report sources', () => {
  it('returns payment and expense details scoped to a manager’s assigned properties', async () => {
    const paymentFindMany = vi.fn().mockResolvedValue([{
      id: 'payment-1',
      amount: new Prisma.Decimal('1200'),
      receivedAt: new Date('2026-03-10T00:00:00.000Z'),
      method: PaymentMethod.BANK_TRANSFER,
      reference: 'BANK-001',
      tenant: { legalName: 'Tenant One' },
      tenancy: {
        property: { name: 'Property One' },
        unit: { unitNumber: 'A1', property: { name: 'Property One' } },
      },
      allocations: [],
    }]);
    const expenseFindMany = vi.fn().mockResolvedValue([{
      id: 'expense-1',
      amount: new Prisma.Decimal('50'),
      date: new Date('2026-03-11T00:00:00.000Z'),
      category: 'Repair',
      supplier: 'Local Supplier',
      property: { name: 'Property One' },
    }]);
    const transaction = {
      rentCharge: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('1000'), balance: new Prisma.Decimal('0') },
        }),
      },
      payment: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('1200') },
          _count: { _all: 1 },
        }),
        findMany: paymentFindMany,
      },
      paymentAllocation: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { allocatedAmount: new Prisma.Decimal('1000') },
        }),
      },
      expense: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('50') },
          _count: { _all: 1 },
        }),
        findMany: expenseFindMany,
      },
      maintenanceExpense: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('0') },
          _count: { _all: 0 },
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      deposit: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { receivedAmount: new Prisma.Decimal('0'), heldBalance: new Prisma.Decimal('0') },
        }),
      },
      unit: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const service = new LandlordService(
      transaction as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    const report = await service.getFinancialReport(
      'organisation-1',
      undefined,
      undefined,
      undefined,
      MembershipRole.MANAGER,
      'manager-1',
    );

    expect(report.sources.income).toMatchObject([{
      tenantName: 'Tenant One',
      propertyName: 'Property One',
      unitNumber: 'A1',
      method: PaymentMethod.BANK_TRANSFER,
      reference: 'BANK-001',
      amount: '1200',
    }]);
    expect(report.sources.expenses).toMatchObject([{
      sourceType: 'Property expense',
      category: 'Repair',
      propertyName: 'Property One',
      supplier: 'Local Supplier',
      amount: '50',
    }]);
    expect(JSON.stringify(paymentFindMany.mock.calls[0][0].where)).toContain('"userId":"manager-1"');
    expect(JSON.stringify(expenseFindMany.mock.calls[0][0].where)).toContain('"userId":"manager-1"');
  });
});

function makeTransaction() {
  return {
    tenant: { findFirst: vi.fn().mockResolvedValue({ id: 'tenant-1' }) },
    rentCharge: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'charge-1',
          period: '2026-11',
          balance: new Prisma.Decimal('100.00'),
          dueDate: futureDate,
          status: 'PENDING',
        },
      ]),
      findUnique: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'charge-period',
        tenancyId: 'tenancy-1',
        balance: new Prisma.Decimal('500.00'),
        dueDate: futureDate,
        status: 'PENDING',
        tenancy: { id: 'tenancy-1', tenantId: 'tenant-1' },
      }),
      create: vi.fn().mockResolvedValue({
        id: 'charge-period',
        tenancyId: 'tenancy-1',
        balance: new Prisma.Decimal('500.00'),
        dueDate: futureDate,
        status: 'PENDING',
      }),
      update: vi.fn().mockResolvedValue({}),
    },
    payment: {
      create: vi.fn().mockResolvedValue({ id: 'payment-1' }),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({ id: 'payment-1' }),
    },
    paymentAllocation: { create: vi.fn().mockResolvedValue({}) },
    tenancy: { findFirst: vi.fn().mockResolvedValue({ id: 'tenancy-1', status: 'ACTIVE' }) },
    tenantPaymentReport: {
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    lease: { findFirst: vi.fn() },
    notification: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    deposit: { findFirst: vi.fn(), update: vi.fn().mockResolvedValue({}) },
    depositTransaction: { create: vi.fn().mockResolvedValue({ id: 'deposit-transaction-1' }) },
    unit: { findFirst: vi.fn().mockResolvedValue({ id: 'unit-1' }) },
    inspection: {
      create: vi.fn().mockResolvedValue({ id: 'inspection-1', status: 'SCHEDULED' }),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: 'inspection-1', status: 'IN_PROGRESS' }),
    },
    inspectionItem: {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
      create: vi.fn().mockResolvedValue({ id: 'inspection-item-1' }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    inspectionTenantComment: {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
    maintenanceRequest: {
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: 'request-1', status: MaintenanceStatus.IN_PROGRESS }),
    },
    maintenanceExpense: {
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({ id: 'expense-1' }),
      create: vi.fn().mockResolvedValue({ id: 'expense-1' }),
    },
    storedFile: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
}

function serviceFor(
  transaction: ReturnType<typeof makeTransaction>,
  emailService: EmailService = {} as unknown as EmailService,
) {
  const prisma = {
    lease: { findMany: vi.fn().mockResolvedValue([]) },
    inspection: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'inspection-1',
        type: InspectionType.ROUTINE,
        inspectorId: 'user-1',
        scheduledAt: new Date(),
        unit: {
          unitNumber: '101',
          property: {
            name: 'Example Property',
            organisationId: 'organisation-1',
            organisation: { ownerUserId: 'owner-1' },
            assignments: [{ userId: 'user-1' }],
          },
        },
        tenancy: null,
      }),
    },
    $transaction: vi.fn(
      async (callback: (value: never) => Promise<unknown>) =>
        callback(transaction as never),
    ),
  };
  return {
    landlord: new LandlordService(
      prisma as unknown as PrismaService,
      emailService,
      {
        get: () => undefined,
        getOrThrow: () => 'http://localhost:3000',
      } as ConfigService,
      undefined,
      {
        createInApp: vi.fn().mockResolvedValue({}),
        enqueueEmail: vi.fn().mockResolvedValue(undefined),
        sendDirectEmail: vi.fn().mockResolvedValue(undefined),
      } as never,
    ),
    prisma,
  };
}

describe('LandlordService payment ledger', () => {
  let tx: ReturnType<typeof makeTransaction>;

  beforeEach(() => {
    tx = makeTransaction();
  });

  it('loads termination requests as a lease relation when listing leases', async () => {
    const { landlord, prisma } = serviceFor(makeTransaction());

    await landlord.listLeases('organisation-1', MembershipRole.OWNER, 'user-1');

    expect(prisma.lease.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          terminationRequests: expect.objectContaining({
            orderBy: { createdAt: 'desc' },
            take: 1,
          }),
          tenantLeaseOnboarding: expect.objectContaining({
            select: expect.objectContaining({
              snapshots: expect.any(Object),
            }),
          }),
        }),
      }),
    );
  });

  describe('LandlordService inspection and maintenance workflow', () => {
    it('creates inspections as scheduled even when the appointment date has passed', async () => {
      const tx = makeTransaction();
      const { landlord } = serviceFor(tx);

      await landlord.createInspection('organisation-1', 'user-1', MembershipRole.OWNER, {
        unitId: 'unit-1',
        type: InspectionType.ROUTINE,
        inspectedAt: '2026-01-01T10:00:00.000Z',
        items: [],
      });

      expect(tx.inspection.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'SCHEDULED',
            inspectorId: 'user-1',
          }),
        }),
      );
    });

    it('stores external inspector details and a tenant note without assigning an organisation member', async () => {
      const tx = makeTransaction();
      const { landlord } = serviceFor(tx);

      await landlord.createInspection('organisation-1', 'user-1', MembershipRole.OWNER, {
        unitId: 'unit-1',
        type: InspectionType.ROUTINE,
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        inspectorName: 'Local Inspector',
        inspectorPhone: '+250 788 000 000',
        tenantNote: 'Please confirm access to the unit.',
        items: [],
      });

      expect(tx.inspection.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            inspectorId: null,
            inspectorName: 'Local Inspector',
            inspectorPhone: '+250 788 000 000',
            tenantNote: 'Please confirm access to the unit.',
          }),
        }),
      );
    });

    it('updates existing inspection findings without deleting maintenance-linked items', async () => {
      const tx = makeTransaction();
      tx.inspection.findFirst.mockResolvedValue({ id: 'inspection-1', status: 'IN_PROGRESS' });
      tx.inspectionItem.findMany.mockResolvedValue([
        { id: 'inspection-item-1', maintenanceRequest: { id: 'request-1' } },
      ]);
      const { landlord } = serviceFor(tx);

      await landlord.saveInspectionDraft('organisation-1', 'user-1', MembershipRole.OWNER, 'inspection-1', {
        items: [{
          id: 'inspection-item-1',
          area: 'Kitchen',
          condition: 'NEEDS_REPAIR',
          notes: 'Repair the leaking sink.',
        }],
      });

      expect(tx.inspectionItem.update).toHaveBeenCalledWith({
        where: { id: 'inspection-item-1' },
        data: {
          area: 'Kitchen',
          condition: 'NEEDS_REPAIR',
          notes: 'Repair the leaking sink.',
        },
      });
      expect(tx.inspectionItem.deleteMany).toHaveBeenCalledWith({
        where: { inspectionId: 'inspection-1', id: { notIn: ['inspection-item-1'] } },
      });
    });

    it('resubmits a disputed report only after resolving every flagged item', async () => {
      const tx = makeTransaction();
      tx.inspection.findFirst.mockResolvedValue({ id: 'inspection-1', status: 'DISPUTED' });
      tx.inspectionTenantComment.findMany.mockResolvedValue([{
        id: 'comment-1',
        inspectionItem: { area: 'Doors and windows' },
      }]);
      tx.inspectionItem.findMany
        .mockResolvedValueOnce([{
          id: 'item-1',
          area: 'Doors and windows',
          maintenanceRequest: null,
        }])
        .mockResolvedValueOnce([{
          id: 'item-1',
          area: 'Doors and windows',
          notes: 'Window frame repaired and accepted.',
        }]);
      const { landlord } = serviceFor(tx);

      await landlord.submitInspectionReport(
        'organisation-1',
        'manager-1',
        MembershipRole.OWNER,
        'inspection-1',
        {
          items: [{
            id: 'item-1',
            area: 'Doors and windows',
            condition: 'FAIR',
            notes: 'Window frame repaired and accepted.',
          }],
          resolvedTenantCommentIds: ['comment-1'],
        },
      );

      expect(tx.inspectionTenantComment.update).toHaveBeenCalledWith({
        where: { id: 'comment-1' },
        data: expect.objectContaining({
          resolvedByUserId: 'manager-1',
          resolutionNote: 'Window frame repaired and accepted.',
          resolvedAt: expect.any(Date),
        }),
      });
      expect(tx.inspection.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: 'AWAITING_TENANT_REVIEW',
          reviewedByUserId: 'manager-1',
          reviewedAt: expect.any(Date),
        }),
      }));
    });

    it('requires a completion report before a manager can verify completion', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.IN_PROGRESS,
        assignedToUserId: 'technician-1',
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await expect(
        landlord.updateMaintenance(
          'organisation-1',
          'user-1',
          MembershipRole.OWNER,
          'request-1',
          { status: MaintenanceStatus.COMPLETED },
        ),
      ).rejects.toThrow('A completion report must be submitted before manager verification');
      expect(tx.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('supports direct manager start and resolution with a recorded final cost', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst
        .mockResolvedValueOnce({
          id: 'request-1',
          status: MaintenanceStatus.SUBMITTED,
          priority: 'NORMAL',
          assignedToUserId: null,
          assignedPersonName: null,
          assignedPersonPhone: null,
          shareTechnicianWithTenant: true,
          managerNote: null,
          actualCost: null,
          tenant: null,
        })
        .mockResolvedValueOnce({
          id: 'request-1',
          status: MaintenanceStatus.IN_PROGRESS,
          priority: 'NORMAL',
          assignedToUserId: null,
          assignedPersonName: null,
          assignedPersonPhone: null,
          shareTechnicianWithTenant: true,
          managerNote: null,
          actualCost: null,
          tenant: null,
        });
      const { landlord, prisma } = serviceFor(tx);

      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        { status: MaintenanceStatus.IN_PROGRESS },
      );
      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        {
          status: MaintenanceStatus.COMPLETED,
          actualCost: '2500',
          actualCostPayer: 'OWNER_EXPENSE',
        },
      );

      const updates = tx.maintenanceRequest.update.mock.calls.map(([input]) => input.data);
      expect(updates[0].status).toBe(MaintenanceStatus.IN_PROGRESS);
      expect(updates[1].status).toBe(MaintenanceStatus.COMPLETED);
      expect(updates[1].actualCost.toString()).toBe('2500');
      expect(updates[1].actualCostPayer).toBe('OWNER_EXPENSE');
      expect(tx.maintenanceExpense.create).toHaveBeenCalledOnce();
      expect(prisma.$transaction).toHaveBeenLastCalledWith(
        expect.any(Function),
        { maxWait: 10_000, timeout: 20_000 },
      );
    });

    it('allows a manager to resolve an open request directly when recording its final cost', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.SUBMITTED,
        priority: 'NORMAL',
        assignedToUserId: null,
        assignedPersonName: null,
        assignedPersonPhone: null,
        shareTechnicianWithTenant: true,
        managerNote: null,
        actualCost: null,
        tenant: null,
      });
      const { landlord } = serviceFor(tx);

      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        {
          status: MaintenanceStatus.COMPLETED,
          actualCost: '0',
          actualCostPayer: 'OWNER_EXPENSE',
        },
      );

      expect(tx.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: MaintenanceStatus.COMPLETED,
            actualCost: expect.anything(),
          }),
        }),
      );
      expect(tx.maintenanceExpense.create).toHaveBeenCalledOnce();
    });

    it('allows a manager to correct the final cost of an already resolved request', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.COMPLETED,
        priority: 'NORMAL',
        actualCost: new Prisma.Decimal('200000'),
        actualCostPayer: 'OWNER_EXPENSE',
      });
      tx.maintenanceExpense.findFirst.mockResolvedValue({ id: 'expense-1' });
      const { landlord } = serviceFor(tx);

      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        {
          status: MaintenanceStatus.COMPLETED,
          actualCost: '20000',
          actualCostPayer: 'OWNER_EXPENSE',
        },
      );

      const update = tx.maintenanceRequest.update.mock.calls[0][0].data;
      expect(update.actualCost.toString()).toBe('20000');
      expect(tx.maintenanceExpense.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'expense-1' },
          data: expect.objectContaining({ amount: expect.anything() }),
        }),
      );
      const expenseUpdate = tx.maintenanceExpense.update.mock.calls[0][0].data;
      expect(expenseUpdate.amount.toString()).toBe('20000');
      expect(tx.maintenanceExpense.create).not.toHaveBeenCalled();
    });

    it('requires an external worker name, phone, and tenant note before assigning an approved request', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.APPROVED,
        assignedToUserId: null,
        assignedPersonName: null,
        assignedPersonPhone: null,
        managerNote: null,
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await expect(
        landlord.updateMaintenance(
          'organisation-1',
          'user-1',
          MembershipRole.OWNER,
          'request-1',
          { status: MaintenanceStatus.ASSIGNED, assignedPersonName: 'Alex' },
        ),
      ).rejects.toThrow('Enter the worker name, phone number, and a note');
      expect(tx.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('does not allow a submitted request to skip manager approval before assignment', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.SUBMITTED,
        assignedToUserId: null,
        assignedPersonName: null,
        assignedPersonPhone: null,
        managerNote: null,
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await expect(
        landlord.updateMaintenance(
          'organisation-1',
          'user-1',
          MembershipRole.OWNER,
          'request-1',
          {
            status: MaintenanceStatus.ASSIGNED,
            assignedToUserId: 'technician-1',
          },
        ),
      ).rejects.toThrow('Cannot move a submitted request to assigned');
      expect(tx.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('requires a reason before rejecting a maintenance request', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.SUBMITTED,
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await expect(
        landlord.updateMaintenance(
          'organisation-1',
          'user-1',
          MembershipRole.OWNER,
          'request-1',
          { status: MaintenanceStatus.REJECTED },
        ),
      ).rejects.toThrow('Add a reason before rejecting the maintenance request');
      expect(tx.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('requires a reason before returning a completion report to in progress', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.COMPLETION_REPORTED,
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await expect(
        landlord.updateMaintenance(
          'organisation-1',
          'user-1',
          MembershipRole.OWNER,
          'request-1',
          { status: MaintenanceStatus.IN_PROGRESS },
        ),
      ).rejects.toThrow('Add a reason before returning or reopening this maintenance request');
      expect(tx.maintenanceRequest.update).not.toHaveBeenCalled();
    });

    it('assigns an external worker and saves the tenant-facing note', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.APPROVED,
        assignedToUserId: null,
        assignedPersonName: null,
        assignedPersonPhone: null,
        managerNote: null,
        actualCost: null,
        tenant: { legalName: 'Ada Tenant', email: 'ada@example.test' },
        unit: {
          unitNumber: 'A-1',
          property: { name: 'House & Home' },
        },
      });
      tx.maintenanceRequest.update.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.ASSIGNED,
        category: 'General maintenance',
        description: 'The kitchen tap is leaking.',
        priority: 'NORMAL',
        assignedPersonName: 'Alex Worker',
        assignedPersonPhone: '+250 788 123 456',
        managerNote: 'Alex will contact you to arrange a visit.',
        resolutionNotes: null,
      });
      const send = vi.fn().mockResolvedValue(undefined);
      const { landlord } = serviceFor(tx, { send } as unknown as EmailService);

      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        {
          status: MaintenanceStatus.ASSIGNED,
          assignedPersonName: 'Alex Worker',
          assignedPersonPhone: '+250 788 123 456',
          managerNote: 'Alex will contact you to arrange a visit.',
        },
      );

      expect(tx.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: MaintenanceStatus.ASSIGNED,
            assignedPersonName: 'Alex Worker',
            assignedPersonPhone: '+250 788 123 456',
            managerNote: 'Alex will contact you to arrange a visit.',
            activities: {
              create: expect.objectContaining({
                action: 'WORKER_ASSIGNED',
                details: 'Assigned to Alex Worker · +250 788 123 456 — Alex will contact you to arrange a visit.',
              }),
            },
          }),
        }),
      );
      expect(send).toHaveBeenCalledWith(
        'ada@example.test',
        expect.stringContaining('General maintenance update: Assigned'),
        expect.stringContaining('Alex will contact you to arrange a visit.'),
        expect.stringContaining('Alex Worker'),
      );
    });

    it('starts only a scheduled inspection before a report can be submitted', async () => {
      const tx = makeTransaction();
      tx.inspection.findFirst.mockResolvedValue({
        id: 'inspection-1',
        status: 'SCHEDULED',
      });
      const { landlord } = serviceFor(tx);

      await landlord.startInspection(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'inspection-1',
      );

      expect(tx.inspection.update).toHaveBeenCalledWith({
        where: { id: 'inspection-1' },
        data: { status: 'IN_PROGRESS' },
      });
    });

    it('records a completed request reopening in maintenance history', async () => {
      const tx = makeTransaction();
      tx.maintenanceRequest.findFirst.mockResolvedValue({
        id: 'request-1',
        status: MaintenanceStatus.COMPLETED,
        assignedToUserId: 'technician-1',
        actualCost: null,
      });
      const { landlord } = serviceFor(tx);

      await landlord.updateMaintenance(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'request-1',
        {
          status: MaintenanceStatus.IN_PROGRESS,
          managerNote: 'Tenant reported that the leak is still active.',
        },
      );

      expect(tx.maintenanceRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: MaintenanceStatus.IN_PROGRESS,
            completedAt: null,
            activities: {
              create: expect.objectContaining({ action: 'REQUEST_REOPENED' }),
            },
          }),
        }),
      );
    });
  });

  it('rejects allocations greater than the recorded payment', async () => {
    const { landlord, prisma } = serviceFor(tx);
    await expect(
      landlord.createPayment(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        {
          tenantId: 'tenant-1',
          amount: '50.00',
          method: PaymentMethod.CASH,
          receivedAt: new Date().toISOString(),
          allocations: [{ rentChargeId: 'charge-1', amount: '51.00' }],
        },
      ),
    ).rejects.toThrow('Payment allocations cannot exceed the payment amount');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects payments with no selected rent month', async () => {
    const { landlord, prisma } = serviceFor(tx);
    await expect(
      landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
        tenantId: 'tenant-1',
        amount: '50.00',
        method: PaymentMethod.CASH,
        receivedAt: new Date().toISOString(),
        allocations: [],
      }),
    ).rejects.toThrow('Select a rent charge or record the payment for a selected rent month');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('records a security deposit payment in both payment and deposit ledgers', async () => {
    const tx = makeTransaction();
    tx.deposit.findFirst.mockResolvedValue({
      id: 'deposit-1',
      requiredAmount: new Prisma.Decimal('500.00'),
      receivedAmount: new Prisma.Decimal('100.00'),
      heldBalance: new Prisma.Decimal('100.00'),
    });
    const { landlord } = serviceFor(tx);

    await landlord.createPayment(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      {
        tenantId: 'tenant-1',
        tenancyId: 'tenancy-1',
        paymentType: PaymentType.SECURITY_DEPOSIT,
        amount: '400.00',
        method: PaymentMethod.BANK_TRANSFER,
        note: 'Security deposit received',
        receivedAt: new Date().toISOString(),
        allocations: [],
      },
    );

    expect(tx.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          depositId: 'deposit-1',
          paymentType: PaymentType.SECURITY_DEPOSIT,
          amount: new Prisma.Decimal('400.00'),
        }),
      }),
    );
    expect(tx.deposit.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          receivedAmount: new Prisma.Decimal('500.00'),
          heldBalance: new Prisma.Decimal('500.00'),
          status: 'HELD',
        }),
      }),
    );
    expect(tx.depositTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          depositId: 'deposit-1',
          type: DepositTransactionType.RECEIPT,
          amount: new Prisma.Decimal('400.00'),
        }),
      }),
    );
    expect(tx.rentCharge.update).not.toHaveBeenCalled();
  });

  it('requires an active lease covering the month when creating a rent charge', async () => {
    const tx = makeTransaction();
    tx.lease.findFirst.mockResolvedValue(null);
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.createCharge('organisation-1', 'user-1', MembershipRole.OWNER, {
        tenancyId: 'tenancy-1',
        period: '2026-10',
        dueDate: '2026-10-05',
        amount: '500.00',
      }),
    ).rejects.toThrow('An active lease covering the selected rent month is required');
    expect(tx.lease.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenancyId: 'tenancy-1',
          status: 'ACTIVE',
          startDate: { lte: new Date('2026-10-31T00:00:00.000Z') },
          endDate: { gte: new Date('2026-10-01T00:00:00.000Z') },
        }),
      }),
    );
    expect(tx.rentCharge.create).not.toHaveBeenCalled();
  });

  it('scopes rent charges to the organisation tenant and applies partial allocations', async () => {
    const { landlord, prisma } = serviceFor(tx);
    await landlord.createPayment(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      {
        tenantId: 'tenant-1',
        amount: '60.00',
        method: PaymentMethod.MOBILE_MONEY,
        note: 'November 2026 rent',
        receivedAt: new Date().toISOString(),
        allocations: [{ rentChargeId: 'charge-1', amount: '60.00' }],
      },
    );

    expect(tx.rentCharge.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenancy: expect.objectContaining({
            tenantId: 'tenant-1',
            unit: { property: { organisationId: 'organisation-1' } },
          }),
        }),
      }),
    );
    expect(tx.rentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          balance: new Prisma.Decimal('40.00'),
          status: 'PARTIALLY_PAID',
        }),
      }),
    );
    expect(tx.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: 'November 2026 rent' }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 20_000,
    });
  });

  it('applies a period-based payment only to the selected month charge', async () => {
    const tx = makeTransaction();
    tx.rentCharge.findUnique.mockResolvedValue({
      id: 'charge-selected-month',
      tenancyId: 'tenancy-1',
      balance: new Prisma.Decimal('100.00'),
      dueDate: futureDate,
      status: 'PENDING',
    });
    const { landlord } = serviceFor(tx);

    await landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      allocationStrategy: 'PERIOD',
      rentPeriod: '2026-10',
      amount: '60.00',
      method: PaymentMethod.CASH,
      receivedAt: new Date().toISOString(),
      allocations: [],
    });

    expect(tx.rentCharge.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenancyId_period: { tenancyId: 'tenancy-1', period: '2026-10' } },
      }),
    );
    expect(tx.rentCharge.findMany).not.toHaveBeenCalled();
    expect(tx.paymentAllocation.create).toHaveBeenCalledWith({
      data: {
        paymentId: 'payment-1',
        rentChargeId: 'charge-selected-month',
        allocatedAmount: new Prisma.Decimal('60.00'),
      },
    });
    expect(tx.rentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'charge-selected-month' },
        data: expect.objectContaining({
          balance: new Prisma.Decimal('40.00'),
          status: 'PARTIALLY_PAID',
        }),
      }),
    );
  });

  it('records a tenant report and confirms it in the same transaction', async () => {
    const tx = makeTransaction();
    tx.rentCharge.findUnique.mockResolvedValue({
      id: 'charge-selected-month',
      tenancyId: 'tenancy-1',
      balance: new Prisma.Decimal('100.00'),
      dueDate: futureDate,
      status: 'PENDING',
    });
    tx.tenantPaymentReport.findFirst.mockResolvedValue({
      id: 'report-1',
      amount: new Prisma.Decimal('100.00'),
      receivedAt: new Date('2026-10-10T10:00:00.000Z'),
      rentPeriod: '2026-10',
      method: PaymentMethod.CASH,
      reference: 'tenant-ref',
      proofFileId: 'proof-1',
      tenant: { legalName: 'Tenant One', email: 'tenant@example.com' },
      tenancy: {
        rentalSpaceLabel: null,
        unit: { unitNumber: 'A1' },
        property: {
          name: 'Maple Apartments',
          organisation: { currency: 'RWF' },
        },
      },
    });
    const send = vi.fn().mockResolvedValue(undefined);
    const { landlord } = serviceFor(tx, { send } as unknown as EmailService);

    const result = await landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      tenantPaymentReportId: 'report-1',
      allocationStrategy: 'PERIOD',
      rentPeriod: '2026-10',
      amount: '100.00',
      method: PaymentMethod.CASH,
      reference: 'tenant-ref',
      receivedAt: '2026-10-10T00:00:00.000Z',
      allocations: [],
    });

    expect(result.tenantNotified).toBe(true);
    expect(send).toHaveBeenCalledWith(
      'tenant@example.com',
      expect.stringContaining('Payment report confirmed'),
      expect.stringContaining('confirmed by the property manager'),
      expect.stringContaining('Open Tenant Portal'),
    );
    expect(tx.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ proofFileId: 'proof-1' }),
      }),
    );
    expect(tx.tenantPaymentReport.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'report-1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'CONFIRMED',
          reviewedByUserId: 'user-1',
        }),
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tenant_payment_report.confirmed',
          entityId: 'report-1',
        }),
      }),
    );
  });

  it('rejects changed payment details for a selected tenant report', async () => {
    const tx = makeTransaction();
    tx.tenantPaymentReport.findFirst.mockResolvedValue({
      id: 'report-1',
      amount: new Prisma.Decimal('100.00'),
      receivedAt: new Date('2026-10-10T10:00:00.000Z'),
      rentPeriod: '2026-10',
      method: PaymentMethod.CASH,
      reference: 'tenant-ref',
      proofFileId: null,
    });
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
        tenantId: 'tenant-1',
        tenancyId: 'tenancy-1',
        tenantPaymentReportId: 'report-1',
        allocationStrategy: 'PERIOD',
        rentPeriod: '2026-10',
        amount: '90.00',
        method: PaymentMethod.CASH,
        reference: 'tenant-ref',
        receivedAt: '2026-10-10T00:00:00.000Z',
        allocations: [],
      }),
    ).rejects.toThrow('Payment details must match the selected tenant report');
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.tenantPaymentReport.updateMany).not.toHaveBeenCalled();
  });

  it('emails the tenant the rejection reason after rejecting their payment report', async () => {
    const tx = makeTransaction();
    tx.tenantPaymentReport.findFirst.mockResolvedValue({
      id: 'report-1',
      status: 'PENDING',
    });
    tx.tenantPaymentReport.update.mockResolvedValue({
      id: 'report-1',
      rentPeriod: '2026-11',
      amount: new Prisma.Decimal('100.00'),
      receivedAt: new Date('2026-11-10T10:00:00.000Z'),
      method: PaymentMethod.BANK_TRANSFER,
      reference: null,
      tenant: {
        id: 'tenant-1',
        legalName: 'Tenant One',
        email: 'tenant@example.com',
      },
      tenancy: {
        id: 'tenancy-1',
        rentalSpaceLabel: null,
        property: {
          name: 'Maple Apartments',
          organisation: { currency: 'RWF' },
        },
        unit: {
          unitNumber: 'A1',
        },
      },
      proofFile: null,
    });
    const send = vi.fn().mockResolvedValue(undefined);
    const { landlord } = serviceFor(tx, { send } as unknown as EmailService);

    const result = await landlord.reviewTenantPaymentReport(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'report-1',
      { status: 'REJECTED', managerNote: 'Please upload a readable receipt.' },
    );

    expect(tx.tenantPaymentReport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'REJECTED',
          managerNote: 'Please upload a readable receipt.',
        }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'tenant@example.com',
      expect.stringContaining('Update needed: payment report'),
      expect.stringContaining("Manager's reason: Please upload a readable receipt."),
      expect.stringContaining('Please upload a readable receipt.'),
    );
    expect(result.tenantNotified).toBe(true);
    expect(result.report.tenant).toEqual({ id: 'tenant-1', legalName: 'Tenant One' });
  });

  it('requires a rejection reason before updating the report', async () => {
    const tx = makeTransaction();
    const { landlord, prisma } = serviceFor(tx);

    await expect(
      landlord.reviewTenantPaymentReport(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'report-1',
        { status: 'REJECTED', managerNote: '   ' },
      ),
    ).rejects.toThrow('Provide a reason when rejecting a tenant payment report');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('creates a selected-month charge only when an active lease covers the month', async () => {
    const tx = makeTransaction();
    tx.lease.findFirst.mockResolvedValue({
      rentAmount: new Prisma.Decimal('500.00'),
      dueDay: 5,
    });
    const { landlord } = serviceFor(tx);

    await landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      allocationStrategy: 'PERIOD',
      rentPeriod: '2026-10',
      amount: '500.00',
      method: PaymentMethod.CASH,
      receivedAt: new Date().toISOString(),
      allocations: [],
    });

    expect(tx.lease.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenancyId: 'tenancy-1',
          status: 'ACTIVE',
          startDate: { lte: new Date('2026-10-31T00:00:00.000Z') },
          endDate: { gte: new Date('2026-10-01T00:00:00.000Z') },
        }),
      }),
    );
    expect(tx.rentCharge.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenancyId: 'tenancy-1',
          period: '2026-10',
          dueDate: new Date('2026-10-05T00:00:00.000Z'),
          amount: new Prisma.Decimal('500.00'),
          balance: new Prisma.Decimal('500.00'),
        }),
      }),
    );
    expect(tx.paymentAllocation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          rentChargeId: 'charge-period',
          allocatedAmount: new Prisma.Decimal('500.00'),
        }),
      }),
    );
  });

  it('rejects a missing selected-month charge when no active lease covers it', async () => {
    const tx = makeTransaction();
    tx.lease.findFirst.mockResolvedValue(null);
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.createPayment('organisation-1', 'user-1', MembershipRole.OWNER, {
        tenantId: 'tenant-1',
        tenancyId: 'tenancy-1',
        allocationStrategy: 'PERIOD',
        rentPeriod: '2026-10',
        amount: '500.00',
        method: PaymentMethod.CASH,
        receivedAt: new Date().toISOString(),
        allocations: [],
      }),
    ).rejects.toThrow('an active lease covering the month is required');
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.rentCharge.create).not.toHaveBeenCalled();
  });

  it('explicitly applies an existing receipt balance to the selected rent month', async () => {
    const tx = makeTransaction();
    tx.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      amount: new Prisma.Decimal('500.00'),
      reversedAt: null,
      allocations: [],
    });
    tx.rentCharge.findUnique.mockResolvedValue({
      id: 'charge-october',
      balance: new Prisma.Decimal('500.00'),
      dueDate: futureDate,
      status: 'PENDING',
    });
    const { landlord } = serviceFor(tx);

    await landlord.reconcilePayment(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'payment-1',
      { tenancyId: 'tenancy-1', rentPeriod: '2026-10' },
    );

    expect(tx.paymentAllocation.create).toHaveBeenCalledWith({
      data: {
        paymentId: 'payment-1',
        rentChargeId: 'charge-october',
        allocatedAmount: new Prisma.Decimal('500.00'),
      },
    });
    expect(tx.rentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'charge-october' },
        data: expect.objectContaining({
          balance: new Prisma.Decimal('0'),
          status: 'PAID',
        }),
      }),
    );
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.payment.findMany).not.toHaveBeenCalled();
  });

  it('does not reconcile an existing allocation into a different rent month', async () => {
    const tx = makeTransaction();
    tx.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      amount: new Prisma.Decimal('500.00'),
      reversedAt: null,
      allocations: [{
        allocatedAmount: new Prisma.Decimal('100.00'),
        rentCharge: { tenancyId: 'tenancy-1', period: '2026-09' },
      }],
    });
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.reconcilePayment(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'payment-1',
        { tenancyId: 'tenancy-1', rentPeriod: '2026-10' },
      ),
    ).rejects.toThrow('A payment cannot be reconciled across different tenancies or rent months');
    expect(tx.rentCharge.findUnique).not.toHaveBeenCalled();
    expect(tx.paymentAllocation.create).not.toHaveBeenCalled();
  });

  it('creates a charge during reconciliation only when an active lease covers the month', async () => {
    const tx = makeTransaction();
    tx.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      amount: new Prisma.Decimal('500.00'),
      reversedAt: null,
      allocations: [],
    });
    tx.lease.findFirst.mockResolvedValue({
      rentAmount: new Prisma.Decimal('500.00'),
      dueDay: 5,
    });
    const { landlord } = serviceFor(tx);

    await landlord.reconcilePayment(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'payment-1',
      { tenancyId: 'tenancy-1', rentPeriod: '2026-10' },
    );

    expect(tx.rentCharge.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenancyId: 'tenancy-1',
          period: '2026-10',
          dueDate: new Date('2026-10-05T00:00:00.000Z'),
        }),
      }),
    );
    expect(tx.payment.findMany).not.toHaveBeenCalled();
  });

  it('does not reconcile or create a missing charge without an active lease', async () => {
    const tx = makeTransaction();
    tx.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      tenantId: 'tenant-1',
      tenancyId: 'tenancy-1',
      amount: new Prisma.Decimal('500.00'),
      reversedAt: null,
      allocations: [],
    });
    tx.lease.findFirst.mockResolvedValue(null);
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.reconcilePayment(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        'payment-1',
        { tenancyId: 'tenancy-1', rentPeriod: '2026-10' },
      ),
    ).rejects.toThrow('an active lease covering the month is required');
    expect(tx.paymentAllocation.create).not.toHaveBeenCalled();
    expect(tx.rentCharge.create).not.toHaveBeenCalled();
  });

  it('rejects payment allocations that span multiple rent months', async () => {
    const tx = makeTransaction();
    tx.rentCharge.findMany.mockResolvedValue([
      {
        id: 'charge-1',
        tenancyId: 'tenancy-1',
        period: '2026-10',
        balance: new Prisma.Decimal('50'),
        dueDate: futureDate,
        status: 'PENDING',
      },
      {
        id: 'charge-2',
        tenancyId: 'tenancy-1',
        period: '2026-11',
        balance: new Prisma.Decimal('100'),
        dueDate: futureDate,
        status: 'PENDING',
      },
    ]);
    const { landlord } = serviceFor(tx);

    await expect(
      landlord.createPayment(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        {
          tenantId: 'tenant-1',
          amount: '100',
          method: PaymentMethod.CASH,
          receivedAt: new Date().toISOString(),
          allocations: [
            { rentChargeId: 'charge-1', amount: '50' },
            { rentChargeId: 'charge-2', amount: '50' },
          ],
        },
      ),
    ).rejects.toThrow('A rent payment can only be allocated to one rent month');
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('refuses to record a payment against another tenant’s charge', async () => {
    tx.rentCharge.findMany.mockResolvedValue([]);
    const { landlord } = serviceFor(tx);
    await expect(
      landlord.createPayment(
        'organisation-1',
        'user-1',
        MembershipRole.OWNER,
        {
          tenantId: 'tenant-1',
          amount: '25.00',
          method: PaymentMethod.CASH,
          receivedAt: new Date().toISOString(),
          allocations: [{ rentChargeId: 'other-tenant-charge', amount: '25.00' }],
        },
      ),
    ).rejects.toThrow('One or more rent charges do not belong to this tenant');
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('reverses an allocated payment and restores the rent charge balance', async () => {
    tx.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      reversedAt: null,
      allocations: [
        {
          rentChargeId: 'charge-1',
          allocatedAmount: new Prisma.Decimal('60.00'),
          rentCharge: {
            balance: new Prisma.Decimal('40.00'),
            status: 'PARTIALLY_PAID',
            amount: new Prisma.Decimal('100.00'),
            dueDate: futureDate,
          },
        },
      ],
    });
    const { landlord } = serviceFor(tx);

    await landlord.reversePayment(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'payment-1',
      { reason: 'Duplicate entry' },
    );

    expect(tx.rentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'charge-1' },
        data: expect.objectContaining({
          balance: new Prisma.Decimal('100.00'),
          status: 'PENDING',
        }),
      }),
    );
    expect(tx.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'payment-1' },
        data: expect.objectContaining({
          reversedBy: 'user-1',
          reversalReason: 'Duplicate entry',
        }),
      }),
    );
  });

  it('records a deposit receipt in the deposit ledger without changing rent', async () => {
    tx.deposit.findFirst.mockResolvedValue({
      id: 'deposit-1',
      requiredAmount: new Prisma.Decimal('500.00'),
      receivedAmount: new Prisma.Decimal('0.00'),
      heldBalance: new Prisma.Decimal('0.00'),
    });
    const { landlord } = serviceFor(tx);

    await landlord.addDepositTransaction(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'deposit-1',
      {
        type: DepositTransactionType.RECEIPT,
        amount: '100.00',
        date: new Date().toISOString(),
        reason: 'Move-in deposit',
      },
    );

    expect(tx.deposit.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'deposit-1' },
        data: expect.objectContaining({
          receivedAmount: new Prisma.Decimal('100.00'),
          heldBalance: new Prisma.Decimal('100.00'),
        }),
      }),
    );
    expect(tx.depositTransaction.create).toHaveBeenCalled();
    expect(tx.rentCharge.update).not.toHaveBeenCalled();
    expect(tx.payment.create).not.toHaveBeenCalled();
  });
});

describe('LandlordService tenant assignment', () => {
  it('creates tenancy, lease, opening charge, payment and deposit receipt atomically', async () => {
    const tx = Object.assign(makeTransaction(), {
      unit: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'unit-1',
          propertyId: 'property-1',
          status: 'AVAILABLE',
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      tenant: {
        findFirst: vi.fn(),
        create: vi.fn().mockResolvedValue({ id: 'tenant-1' }),
      },
      tenancy: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'tenancy-1',
          deposit: { id: 'deposit-1' },
        }),
      },
      lease: { create: vi.fn().mockResolvedValue({ id: 'lease-1' }) },
      rentCharge: {
        create: vi.fn().mockResolvedValue({ id: 'charge-1' }),
        findMany: vi.fn(),
        update: vi.fn(),
      },
      payment: {
        create: vi.fn().mockResolvedValue({ id: 'payment-1' }),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
    });
    const { landlord, prisma } = serviceFor(tx);

    const result = await landlord.assignTenantToUnit(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'unit-1',
      {
        legalName: 'Tenant Example',
        phone: '+250780000000',
        moveInDate: new Date().toISOString().slice(0, 10),
        leaseExpiryDate: '2027-12-31',
        rentAmount: '100000',
        depositAmount: '100000',
        dueDay: 1,
        rentReceived: true,
        depositReceived: true,
        paymentMethod: PaymentMethod.CASH,
        receivedAt: new Date().toISOString(),
      },
    );

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.tenancy.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deposit: {
            create: expect.objectContaining({
              requiredAmount: new Prisma.Decimal('100000'),
              receivedAmount: new Prisma.Decimal('100000'),
              heldBalance: new Prisma.Decimal('100000'),
            }),
          },
        }),
      }),
    );
    expect(tx.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant-1',
          tenancyId: 'tenancy-1',
          amount: new Prisma.Decimal('100000'),
          allocations: {
            create: {
              rentChargeId: 'charge-1',
              allocatedAmount: new Prisma.Decimal('100000'),
            },
          },
        }),
      }),
    );
    expect(tx.depositTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          depositId: 'deposit-1',
          type: DepositTransactionType.RECEIPT,
          amount: new Prisma.Decimal('100000'),
        }),
      }),
    );
    expect(result).toMatchObject({
      tenant: { id: 'tenant-1' },
      tenancy: { id: 'tenancy-1' },
      lease: { id: 'lease-1' },
      charge: { id: 'charge-1' },
      payment: { id: 'payment-1' },
    });
  });
});

describe('LandlordService team invitations', () => {
  it('emails a single-use registration link to a new collaborator', async () => {
    const transaction = {
      organisationInvitation: {
        upsert: vi.fn().mockResolvedValue({ id: 'invitation-1' }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'Landlord' }),
      },
      organisation: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ name: 'North Homes' }),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      { send } as unknown as EmailService,
      {
        get: (key: string) =>
          key === 'WEB_APP_URL' ? 'https://app.example.com' : undefined,
        getOrThrow: () => 'https://app.example.com',
      } as ConfigService,
    );

    await service.inviteTeamMember(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      {
        email: ' New.Manager@example.com ',
        role: MembershipRole.ACCOUNTANT,
      },
    );

    expect(transaction.organisationInvitation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          email: 'new.manager@example.com',
          role: MembershipRole.ACCOUNTANT,
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
        }),
      }),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toBe('new.manager@example.com');
    expect(send.mock.calls[0][2]).toContain(
      'https://app.example.com/register?invitation=',
    );
    expect(send.mock.calls[0][2]).not.toContain(
      transaction.organisationInvitation.upsert.mock.calls[0][0].create
        .tokenHash,
    );
  });

  it('suspends a team member and removes their property assignments', async () => {
    const member = {
      role: MembershipRole.MANAGER,
      userId: 'member-1',
    };
    const transaction = {
      organisationMember: {
        findUnique: vi.fn().mockResolvedValue(member),
        update: vi.fn().mockResolvedValue({ ...member, status: 'SUSPENDED' }),
      },
      propertyAssignment: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      organisationInvitation: { findFirst: vi.fn() },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await service.removeTeamMember(
      'organisation-1',
      'admin-1',
      MembershipRole.ADMIN,
      'member-1',
    );

    expect(transaction.organisationMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'SUSPENDED' },
      }),
    );
    expect(transaction.propertyAssignment.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: 'member-1',
        property: { organisationId: 'organisation-1' },
      },
    });
  });

  it('does not allow administrators to remove another administrator', async () => {
    const transaction = {
      organisationMember: {
        findUnique: vi.fn().mockResolvedValue({ role: MembershipRole.ADMIN }),
      },
      organisationInvitation: { findFirst: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.removeTeamMember(
        'organisation-1',
        'admin-1',
        MembershipRole.ADMIN,
        'admin-2',
      ),
    ).rejects.toThrow('Your role cannot remove this team member');
  });
});

describe('LandlordService property photos', () => {
  it('creates a property and initial units when subscription enforcement is disabled', async () => {
    const transaction = {
      subscription: {
        findUnique: vi.fn().mockResolvedValue({ id: 'subscription-1' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          status: SubscriptionStatus.EXPIRED,
          plan: { unitLimit: 0 },
        }),
      },
      unit: {
        count: vi.fn().mockResolvedValue(1),
        create: vi.fn().mockResolvedValue({ id: 'unit-1' }),
      },
      property: {
        create: vi.fn().mockResolvedValue({ id: 'property-1' }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (
          callback: (tx: typeof transaction) => Promise<unknown>,
          _options?: unknown,
        ) => callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    const result = await service.createProperty(
      'organisation-1',
      'owner-1',
      MembershipRole.OWNER,
      {
        name: 'Main house',
        type: PropertyType.HOUSE,
        address: 'Kigali, Rwanda',
        status: PropertyStatus.INACTIVE,
        units: [{
          unitNumber: 'Main Residence',
          rentAmount: '150000',
          depositAmount: '150000',
          bedrooms: 3,
          bathrooms: 2,
          sizeSqm: '120.5',
        }],
      },
    );

    expect(result.units).toEqual([{ id: 'unit-1' }]);
    expect(transaction.subscription.findUnique).not.toHaveBeenCalled();
    expect(transaction.unit.count).not.toHaveBeenCalled();
    expect(transaction.property.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: PropertyStatus.INACTIVE }),
    });
    expect(transaction.unit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        propertyId: 'property-1',
        unitNumber: 'Main Residence',
        rentAmount: new Prisma.Decimal('150000'),
        depositAmount: new Prisma.Decimal('150000'),
        bedrooms: 3,
        bathrooms: 2,
        sizeSqm: new Prisma.Decimal('120.5'),
        status: 'AVAILABLE',
      }),
    });
    expect(transaction.auditLog.create).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  });

  it('requires house unit bedrooms, bathrooms and size', async () => {
    const service = new LandlordService(
      {} as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.createProperty(
        'organisation-1',
        'owner-1',
        MembershipRole.OWNER,
        {
          name: 'Main house',
          type: PropertyType.HOUSE,
          address: 'Kigali, Rwanda',
          units: [{
            unitNumber: 'Main Residence',
            rentAmount: '150000',
            depositAmount: '150000',
          }],
        },
      ),
    ).rejects.toThrow(
      'House rental spaces require bedrooms, bathrooms and a positive size',
    );
  });

  it('does not allow a second active unit on a house', async () => {
    const transaction = {
      unit: {
        findFirst: vi.fn().mockResolvedValue({ id: 'existing-unit' }),
        create: vi.fn(),
      },
    };
    const prisma = {
      property: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'property-1',
          type: PropertyType.HOUSE,
        }),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.createUnits(
        'organisation-1',
        'owner-1',
        MembershipRole.OWNER,
        'property-1',
        {
          units: [{
            unitNumber: 'Main Residence',
            rentAmount: '150000',
            depositAmount: '150000',
            bedrooms: 3,
            bathrooms: 2,
            sizeSqm: '120',
          }],
        },
      ),
    ).rejects.toThrow('A house can only have one active Main Residence unit');
    expect(transaction.unit.create).not.toHaveBeenCalled();
  });

  it('links only an uploaded image from the same organisation to a property', async () => {
    const transaction = {
      storedFile: {
        findFirst: vi.fn().mockResolvedValue({ id: 'photo-1' }),
      },
      property: {
        create: vi.fn().mockResolvedValue({ id: 'property-1' }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await service.createProperty(
      'organisation-1',
      'owner-1',
      MembershipRole.OWNER,
      {
        name: 'Apartment building',
        type: PropertyType.APARTMENT_BUILDING,
        address: '123 Main Street',
        photoFileId: 'photo-1',
      },
    );

    expect(transaction.storedFile.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'photo-1',
        organisationId: 'organisation-1',
        uploadStatus: 'UPLOADED',
        mimeType: { startsWith: 'image/' },
      },
      select: { id: true },
    });
    expect(transaction.property.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ photoFileId: 'photo-1' }),
    });
  });

  it('rejects a photo that is not an uploaded image', async () => {
    const transaction = {
      storedFile: { findFirst: vi.fn().mockResolvedValue(null) },
      property: { create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await expect(
      service.createProperty(
        'organisation-1',
        'owner-1',
        MembershipRole.OWNER,
        {
          name: 'Apartment building',
          type: PropertyType.APARTMENT_BUILDING,
          address: '123 Main Street',
          photoFileId: 'photo-1',
        },
      ),
    ).rejects.toThrow('Select a successfully uploaded image');
    expect(transaction.property.create).not.toHaveBeenCalled();
  });
});

describe('LandlordService tenancy status synchronization', () => {
  it('ends a tenancy and frees its unit when the tenant moves out early', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const transaction = {
      tenancy: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'tenancy-1',
            unitId: 'unit-1',
            moveInDate: new Date(`${today}T00:00:00.000Z`),
            moveOutDate: new Date(Date.now() + 10 * 86400000),
            status: 'ACTIVE',
          })
          .mockResolvedValueOnce(null),
        update: vi.fn().mockResolvedValue({ id: 'tenancy-1', status: 'ENDED' }),
      },
      lease: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      unit: { update: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (value: never) => Promise<unknown>) =>
          callback(transaction as never),
      ),
    };
    const landlord = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await landlord.moveOut(
      'organisation-1',
      'user-1',
      MembershipRole.OWNER,
      'tenancy-1',
      { moveOutDate: today },
    );

    expect(transaction.tenancy.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { moveOutDate: expect.any(Date), status: 'ENDED' } }),
    );
    expect(transaction.unit.update).toHaveBeenCalledWith({
      where: { id: 'unit-1' },
      data: { status: 'AVAILABLE' },
    });
  });

  describe('LandlordService record archiving', () => {
    it('lets only administrators archive a tenant', async () => {
      const prisma = { $transaction: vi.fn() };
      const landlord = new LandlordService(
        prisma as unknown as PrismaService,
        {} as unknown as EmailService,
        {} as ConfigService,
      );

      await expect(
        landlord.archiveTenant(
          'organisation-1',
          'owner-1',
          MembershipRole.OWNER,
          'tenant-1',
        ),
      ).rejects.toThrow('Only administrators can archive tenants');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('archives tenants without deleting their linked history', async () => {
      const syncTransaction = {
        tenancy: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
        lease: { updateMany: vi.fn() },
        unit: { updateMany: vi.fn() },
      };
      const archiveTransaction = {
        tenant: {
          findFirst: vi.fn().mockResolvedValue({ id: 'tenant-1' }),
          update: vi.fn().mockResolvedValue({ id: 'tenant-1', archivedAt: new Date() }),
        },
        tenancy: { findFirst: vi.fn().mockResolvedValue(null) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      const prisma = {
        $transaction: vi
          .fn()
          .mockImplementationOnce((callback: (tx: typeof syncTransaction) => Promise<unknown>) =>
            callback(syncTransaction),
          )
          .mockImplementationOnce((callback: (tx: typeof archiveTransaction) => Promise<unknown>) =>
            callback(archiveTransaction),
          ),
      };
      const landlord = new LandlordService(
        prisma as unknown as PrismaService,
        {} as unknown as EmailService,
        {} as ConfigService,
      );

      await landlord.archiveTenant(
        'organisation-1',
        'admin-1',
        MembershipRole.ADMIN,
        'tenant-1',
      );

      expect(archiveTransaction.tenant.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tenant-1' },
          data: { archivedAt: expect.any(Date) },
        }),
      );
      expect(archiveTransaction.auditLog.create).toHaveBeenCalled();
    });

    it('archives an available unit while retaining its tenancy history', async () => {
      const syncTransaction = {
        tenancy: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
        lease: { updateMany: vi.fn() },
        unit: { updateMany: vi.fn() },
      };
      const archiveTransaction = {
        unit: {
          findFirst: vi.fn().mockResolvedValue({ id: 'unit-1', status: 'AVAILABLE' }),
          update: vi.fn().mockResolvedValue({ id: 'unit-1', status: 'ARCHIVED' }),
        },
        tenancy: { findFirst: vi.fn().mockResolvedValue(null) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      const prisma = {
        $transaction: vi
          .fn()
          .mockImplementationOnce((callback: (tx: typeof syncTransaction) => Promise<unknown>) =>
            callback(syncTransaction),
          )
          .mockImplementationOnce((callback: (tx: typeof archiveTransaction) => Promise<unknown>) =>
            callback(archiveTransaction),
          ),
      };
      const landlord = new LandlordService(
        prisma as unknown as PrismaService,
        {} as unknown as EmailService,
        {} as ConfigService,
      );

      await landlord.archiveUnit(
        'organisation-1',
        'admin-1',
        MembershipRole.ADMIN,
        'unit-1',
      );

      expect(archiveTransaction.unit.update).toHaveBeenCalledWith({
        where: { id: 'unit-1' },
        data: { status: 'ARCHIVED' },
      });
      expect(archiveTransaction.auditLog.create).toHaveBeenCalled();
    });
  });

  it('activates an upcoming tenancy once its move-in date arrives', async () => {
    const transaction = {
      tenancy: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'tenancy-1', unitId: 'unit-1' }])
          .mockResolvedValueOnce([{ unitId: 'unit-1' }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue({ id: 'tenancy-1' }),
      },
      lease: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      unit: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (value: never) => Promise<unknown>) =>
          callback(transaction as never),
      ),
      tenancy: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const landlord = new LandlordService(
      prisma as unknown as PrismaService,
      {} as unknown as EmailService,
      {} as ConfigService,
    );

    await Promise.all([
      landlord.listTenancies('organisation-1'),
      landlord.listTenancies('organisation-1'),
    ]);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.tenancy.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'ACTIVE' } }),
    );
    expect(transaction.unit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'OCCUPIED' } }),
    );
  });
});
