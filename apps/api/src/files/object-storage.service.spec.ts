import { ForbiddenException } from '@nestjs/common';
import { MembershipRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../database/prisma.service.js';
import { ObjectStorageService } from './object-storage.service.js';

function storageFor(findFirst: ReturnType<typeof vi.fn>) {
  const prisma = {
    storedFile: { findFirst },
  } as unknown as PrismaService;
  const config = {
    getOrThrow: () => 'us-east-1',
    get: () => undefined,
  };
  return new ObjectStorageService(prisma, config as never);
}

describe('ObjectStorageService role access', () => {
  it('creates signed uploads against a custom S3-compatible endpoint', async () => {
    const values: Record<string, string> = {
      S3_ENDPOINT: 'https://project.storage.supabase.co/storage/v1/s3',
      S3_REGION: 'eu-central-1',
      S3_BUCKET: 'private-files',
      S3_ACCESS_KEY_ID: 'server-access-key',
      S3_SECRET_ACCESS_KEY: 'server-secret-key',
    };
    const transaction = {
      storedFile: { create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<void>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const config = {
      get: (key: string) => values[key],
      getOrThrow: (key: string) => values[key],
    };
    const storage = new ObjectStorageService(prisma, config as never);

    const upload = await storage.createUploadUrl('org-1', 'user-1', {
      fileName: 'condition.png',
      mimeType: 'image/png',
      sizeBytes: 128,
    });

    const signedUrl = new URL(upload.uploadUrl);
    expect(signedUrl.origin).toBe('https://project.storage.supabase.co');
    expect(signedUrl.pathname).toMatch(
      /^\/storage\/v1\/s3\/private-files\/org-1\//,
    );
    expect(transaction.storedFile.create).toHaveBeenCalledOnce();
  });

  it('limits manager downloads to files linked to assigned properties', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const storage = storageFor(findFirst);

    await expect(
      storage.createDownloadUrl(
        'org-1',
        'manager-1',
        'file-1',
        MembershipRole.MANAGER,
      ),
    ).rejects.toThrow('Uploaded file was not found');

    const where = findFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        {
          expenseEvidence: {
            some: {
              property: {
                organisationId: 'org-1',
                assignments: { some: { userId: 'manager-1' } },
              },
            },
          },
        },
      ]),
    );
  });

  it('denies maintenance staff downloads', async () => {
    const findFirst = vi.fn();
    const storage = storageFor(findFirst);

    await expect(
      storage.createDownloadUrl(
        'org-1',
        'maintenance-1',
        'file-1',
        MembershipRole.MAINTENANCE_STAFF,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('only creates preview URLs for photos attached to this organisation', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const storage = storageFor(findFirst);

    await expect(
      storage.createDownloadUrl(
        'org-1',
        'manager-1',
        'file-1',
        MembershipRole.MANAGER,
        true,
      ),
    ).rejects.toThrow('Uploaded file was not found');

    const where = findFirst.mock.calls[0][0].where;
    expect(where.AND).toEqual(expect.arrayContaining([
      { mimeType: { startsWith: 'image/' } },
      {
        OR: expect.arrayContaining([
          {
            propertyPhotos: {
              some: {
                organisationId: 'org-1',
                assignments: { some: { userId: 'manager-1' } },
              },
            },
          },
          {
            tenantProfilePhotos: {
              some: {
                organisationId: 'org-1',
                tenancies: {
                  some: {
                    unit: {
                      property: {
                        organisationId: 'org-1',
                        assignments: { some: { userId: 'manager-1' } },
                      },
                    },
                  },
                },
              },
            },
          },
        ]),
      },
    ]));
    expect(where.OR).toEqual(expect.arrayContaining([
      {
        tenantProfilePhotos: {
          some: {
            organisationId: 'org-1',
            tenancies: {
              some: {
                unit: {
                  property: {
                    organisationId: 'org-1',
                    assignments: { some: { userId: 'manager-1' } },
                  },
                },
              },
            },
          },
        },
      },
    ]));
  });
});
