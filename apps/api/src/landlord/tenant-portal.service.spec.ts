import { PaymentMethod } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { ObjectStorageService } from '../files/object-storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TenantPortalService } from './tenant-portal.service.js';

describe('TenantPortalService manager contact', () => {
  it('uses the organisation owner email when a property has no assigned manager contact', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenant-1',
          legalName: 'Tenant',
          email: 'tenant@example.com',
          phone: null,
        }),
      },
      tenancy: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenancy-1',
          property: { id: 'property-1', name: 'Rental property' },
          unit: { unitNumber: 'A1' },
        }),
      },
      property: {
        findUnique: vi.fn().mockResolvedValue({
          owner: null,
          propertyOwner: null,
          assignments: [],
          organisation: { owner: { email: 'owner@example.com' } },
        }),
      },
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      { send } as unknown as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.contactManager('user-1', {
        tenancyId: 'tenancy-1',
        subject: 'Payment report',
        message: 'Please review my payment.',
      }),
    ).resolves.toEqual({ sent: true });

    expect(send).toHaveBeenCalledWith(
      'owner@example.com',
      'Payment report',
      expect.stringContaining('Please review my payment.'),
    );
  });
});

describe('TenantPortalService payment reports', () => {
  it('rejects a second pending or confirmed report for the same rent month', async () => {
    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'tenancy-1' }]),
      tenantPaymentReport: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'report-1', status: 'PENDING' }),
        create: vi.fn(),
      },
      storedFile: { findFirst: vi.fn() },
    };
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenant-1',
          legalName: 'Tenant',
          email: 'tenant@example.com',
          phone: null,
        }),
      },
      tenancy: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenancy-1',
          property: {
            id: 'property-1',
            name: 'Rental property',
            organisation: { id: 'organisation-1', currency: 'RWF' },
          },
          unit: { unitNumber: 'A1' },
        }),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.createPaymentReport('user-1', {
        tenancyId: 'tenancy-1',
        amount: '250000',
        receivedAt: '2026-11-19T12:00:00.000Z',
        rentPeriod: '2026-11',
        method: PaymentMethod.CASH,
      }),
    ).rejects.toThrow(
      'A payment report for 2026-11 has already been submitted and is pending',
    );

    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction.tenantPaymentReport.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenancyId: 'tenancy-1',
          rentPeriod: '2026-11',
          status: { in: ['PENDING', 'CONFIRMED'] },
        },
      }),
    );
    expect(transaction.tenantPaymentReport.create).not.toHaveBeenCalled();
  });
});

describe('TenantPortalService payment receipts', () => {
  it('only returns non-reversed payments belonging to the signed-in tenant', async () => {
    const payment = { id: 'payment-1' };
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenant-1',
          legalName: 'Tenant',
          email: 'tenant@example.com',
          phone: null,
        }),
      },
      payment: {
        findFirst: vi.fn().mockResolvedValue(payment),
      },
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(service.paymentReceipt('user-1', 'payment-1')).resolves.toBe(
      payment,
    );
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'payment-1', tenantId: 'tenant-1', reversedAt: null },
      }),
    );
  });
});

describe('TenantPortalService inspection responses', () => {
  function createService(status = 'AWAITING_TENANT_REVIEW') {
    const transaction = {
      inspectionItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'item-1' }]),
      },
      inspectionTenantComment: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue({ id: 'comment-1' }),
      },
      storedFile: { findMany: vi.fn().mockResolvedValue([]) },
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
      tenantMaintenanceAccess: { findUnique: vi.fn().mockResolvedValue(null) },
      inspectionMedia: { createMany: vi.fn() },
      inspection: {
        update: vi
          .fn()
          .mockImplementation(
            ({
              data,
            }: {
              data: { status: string; tenantAcknowledgedAt?: Date | null };
            }) =>
              Promise.resolve({
                id: 'inspection-1',
                status: data.status,
                tenantAcknowledgedAt: data.tenantAcknowledgedAt ?? null,
                updatedAt: new Date('2026-11-21T12:00:00.000Z'),
              }),
          ),
      },
    };
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenant-1',
          legalName: 'Tenant Name',
          email: 'tenant@example.com',
          phone: null,
        }),
      },
      inspection: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inspection-1',
          type: 'MOVE_IN',
          status,
          tenantAcknowledgedAt: null,
          tenancy: {
            id: 'tenancy-1',
            property: { organisationId: 'organisation-1' },
          },
        }),
        findUnique: vi.fn().mockResolvedValue({
          inspectorId: null,
          unit: {
            property: {
              organisationId: 'organisation-1',
              organisation: { ownerUserId: 'manager-1' },
              assignments: [],
            },
          },
        }),
      },
      $transaction: vi.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const notifications = {
      createInApp: vi.fn().mockResolvedValue(undefined),
      enqueueEmail: vi.fn().mockResolvedValue(undefined),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      notifications as unknown as NotificationsService,
    );
    return { service, transaction, notifications };
  }

  it('allows tenants to open files attached to their own inspection reports', async () => {
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tenant-1',
          organisationId: 'organisation-1',
          legalName: 'Tenant Name',
          email: 'tenant@example.com',
          phone: null,
          profilePhotoFileId: null,
        }),
      },
      storedFile: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inspection-photo-1',
          organisationId: 'organisation-1',
        }),
      },
    };
    const storage = {
      createTenantMaintenanceDownloadUrl: vi.fn().mockResolvedValue({
        downloadUrl: 'https://storage.example/inspection-photo',
      }),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      storage as unknown as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.createDownloadUrl('user-1', 'inspection-photo-1'),
    ).resolves.toEqual({
      downloadUrl: 'https://storage.example/inspection-photo',
    });
    const where = prisma.storedFile.findFirst.mock.calls[0][0].where;
    expect(where.OR).toContainEqual({
      inspectionMedia: {
        some: { inspection: { tenancy: { tenantId: 'tenant-1' } } },
      },
    });
  });

  it('flags room comments and notifies the property manager', async () => {
    const { service, transaction, notifications } = createService();
    const result = await service.respondToInspection('user-1', 'inspection-1', {
      action: 'FLAG_DISCREPANCY',
      confirmation: false,
      itemComments: [
        { inspectionItemId: 'item-1', comment: 'This damage was not present.' },
      ],
    });

    expect(transaction.inspectionTenantComment.create).toHaveBeenCalledWith({
      data: {
        inspectionId: 'inspection-1',
        tenantId: 'tenant-1',
        inspectionItemId: 'item-1',
        comment: 'This damage was not present.',
        isDispute: true,
      },
    });
    expect(result.inspection.status).toBe('DISPUTED');
    expect(notifications.createInApp).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'inspection_disputed' }),
    );
  });

  it('stores per-area tenant confirmations and flags independently', async () => {
    const { service, transaction } = createService();
    transaction.inspectionItem.findMany.mockResolvedValue([
      { id: 'item-1' },
      { id: 'item-2' },
    ]);

    const result = await service.respondToInspection('user-1', 'inspection-1', {
      action: 'FLAG_DISCREPANCY',
      confirmation: false,
      itemResponses: [
        { inspectionItemId: 'item-1', status: 'CONFIRMED' },
        { inspectionItemId: 'item-2', status: 'FLAGGED', comment: 'The window frame is cracked.' },
      ],
    });

    expect(transaction.inspectionTenantComment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inspectionItemId: 'item-1',
        comment: 'Tenant confirmed the recorded condition.',
        isDispute: false,
      }),
    });
    expect(transaction.inspectionTenantComment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inspectionItemId: 'item-2',
        comment: 'The window frame is cracked.',
        isDispute: true,
      }),
    });
    expect(result.inspection.status).toBe('DISPUTED');
  });

  it('records tenant sign-off and notifies the property manager', async () => {
    const { service, transaction, notifications } = createService();
    const result = await service.respondToInspection('user-1', 'inspection-1', {
      action: 'APPROVE',
      confirmation: true,
      overallComment: 'I reviewed the report.',
    });

    expect(transaction.inspection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'COMPLETED',
          tenantAcknowledgedAt: expect.any(Date),
        }),
      }),
    );
    expect(result.inspection.tenantAcknowledgedAt).toBeInstanceOf(Date);
    expect(notifications.createInApp).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'inspection_tenant_acknowledged' }),
    );
  });

  it('requires explicit tenant confirmation before signing', async () => {
    const { service, transaction } = createService();

    await expect(
      service.respondToInspection('user-1', 'inspection-1', {
        action: 'APPROVE',
        confirmation: false,
      }),
    ).rejects.toThrow('Confirm that you reviewed the report before signing');

    expect(transaction.inspection.update).not.toHaveBeenCalled();
  });

  it('accepts tenant-uploaded photos without a maintenance access link', async () => {
    const { service, transaction } = createService();
    transaction.storedFile.findMany.mockResolvedValue([
      { id: 'photo-1', tenantMaintenanceAccessId: null },
    ]);
    transaction.auditLog.findMany.mockResolvedValue([{ entityId: 'photo-1' }]);

    await service.respondToInspection('user-1', 'inspection-1', {
      action: 'FLAG_DISCREPANCY',
      confirmation: false,
      overallComment: 'This damage was not present.',
      photoFileIds: ['photo-1'],
    });

    expect(transaction.inspectionMedia.createMany).toHaveBeenCalledWith({
      data: [
        {
          inspectionId: 'inspection-1',
          fileId: 'photo-1',
          uploadedByTenantId: 'tenant-1',
        },
      ],
    });
  });
});

describe('TenantPortalService tenant account settings', () => {
  const tenant = {
    id: 'tenant-1',
    organisationId: 'organisation-1',
    legalName: 'Tenant One',
    email: 'tenant@example.com',
    phone: null,
    profilePhotoFileId: null,
  };

  it('updates the linked account and tenant contact fields together', async () => {
    const transaction = {
      user: { update: vi.fn().mockResolvedValue(undefined) },
      tenant: { update: vi.fn().mockResolvedValue(undefined) },
    };
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.updateProfile('user-1', {
        name: 'Updated Tenant',
        email: ' UPDATED@example.com ',
        phone: '+250 788 000 000',
      }),
    ).resolves.toEqual({
      id: 'tenant-1',
      name: 'Updated Tenant',
      email: 'updated@example.com',
      phone: '+250 788 000 000',
      profilePhotoFileId: null,
    });
    expect(transaction.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        name: 'Updated Tenant',
        email: 'updated@example.com',
        phone: '+250 788 000 000',
      },
    });
    expect(transaction.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      data: {
        legalName: 'Updated Tenant',
        email: 'updated@example.com',
        phone: '+250 788 000 000',
      },
    });
  });

  it('does not complete a profile photo upload requested by another account', async () => {
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      auditLog: { findFirst: vi.fn().mockResolvedValue(null) },
      storedFile: { findFirst: vi.fn().mockResolvedValue({ id: 'file-1' }) },
      tenantUpdate: vi.fn(),
    };
    const completeUpload = vi.fn();
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { completeUpload } as unknown as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.completeProfilePhotoUpload('user-1', 'file-1'),
    ).rejects.toThrow('Pending profile photo upload was not found');
    expect(completeUpload).not.toHaveBeenCalled();
  });
});

describe('TenantPortalService tenant maintenance uploads', () => {
  const tenant = {
    id: 'tenant-1',
    organisationId: 'organisation-1',
    legalName: 'Tenant',
    email: 'tenant@example.com',
    phone: null,
  };
  const tenancy = {
    id: 'tenancy-1',
    status: 'ACTIVE',
    unitId: 'unit-1',
    property: {
      organisationId: 'organisation-1',
      organisation: { id: 'organisation-1' },
    },
  };

  it('creates a tenant-owned request-photo upload without maintenance-link access', async () => {
    const createUploadUrl = vi
      .fn()
      .mockResolvedValue({ fileId: 'photo-1', uploadUrl: 'signed-url' });
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      tenancy: { findFirst: vi.fn().mockResolvedValue(tenancy) },
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { createUploadUrl } as unknown as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.createUploadUrl('user-1', {
        tenancyId: 'tenancy-1',
        fileName: 'leak.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).resolves.toEqual({ fileId: 'photo-1', uploadUrl: 'signed-url' });

    expect(createUploadUrl).toHaveBeenCalledWith('organisation-1', 'user-1', {
      tenancyId: 'tenancy-1',
      fileName: 'leak.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    });
  });

  it('completes tenant-owned uploads without maintenance-link access', async () => {
    const completeUpload = vi
      .fn()
      .mockResolvedValue({ fileId: 'photo-1', status: 'UPLOADED' });
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      auditLog: {
        findFirst: vi.fn().mockResolvedValue({ id: 'upload-request-1' }),
      },
      storedFile: { findFirst: vi.fn().mockResolvedValue({ id: 'photo-1' }) },
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { completeUpload } as unknown as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(service.completeUpload('user-1', 'photo-1')).resolves.toEqual({
      fileId: 'photo-1',
      status: 'UPLOADED',
    });
    expect(completeUpload).toHaveBeenCalledWith(
      'organisation-1',
      'user-1',
      'photo-1',
    );
  });

  it('attaches only photos uploaded by the signed-in tenant to maintenance requests', async () => {
    const transaction = {
      storedFile: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'photo-1', tenantMaintenanceAccessId: null },
          ]),
      },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([{ entityId: 'photo-1' }]),
      },
      tenantMaintenanceAccess: { findUnique: vi.fn().mockResolvedValue(null) },
      maintenanceRequest: {
        create: vi.fn().mockResolvedValue({ id: 'request-1' }),
      },
    };
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      tenancy: { findFirst: vi.fn().mockResolvedValue(tenancy) },
      $transaction: vi.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await service.createRequest('user-1', {
      tenancyId: 'tenancy-1',
      category: 'Plumbing',
      title: 'Leaking sink',
      description: 'The kitchen sink is leaking.',
      priority: 'NORMAL',
      photoFileIds: ['photo-1'],
    });

    expect(transaction.maintenanceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          media: {
            create: [
              {
                fileId: 'photo-1',
                stage: 'REQUEST',
                uploadedByTenantId: 'tenant-1',
              },
            ],
          },
        }),
        include: {
          activities: true,
          media: {
            include: {
              file: {
                select: { id: true, fileName: true, mimeType: true },
              },
            },
          },
        },
      }),
    );
  });

  it('rejects request photos that were not uploaded by the tenant', async () => {
    const transaction = {
      storedFile: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'photo-1', tenantMaintenanceAccessId: null },
          ]),
      },
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
      tenantMaintenanceAccess: { findUnique: vi.fn().mockResolvedValue(null) },
      maintenanceRequest: { create: vi.fn() },
    };
    const prisma = {
      tenant: { findFirst: vi.fn().mockResolvedValue(tenant) },
      tenancy: { findFirst: vi.fn().mockResolvedValue(tenancy) },
      $transaction: vi.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new TenantPortalService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as ObjectStorageService,
      {} as NotificationsService,
    );

    await expect(
      service.createRequest('user-1', {
        tenancyId: 'tenancy-1',
        category: 'Plumbing',
        title: 'Leaking sink',
        description: 'The kitchen sink is leaking.',
        priority: 'NORMAL',
        photoFileIds: ['photo-1'],
      }),
    ).rejects.toThrow('One or more request photos are not available');
    expect(transaction.maintenanceRequest.create).not.toHaveBeenCalled();
  });
});
