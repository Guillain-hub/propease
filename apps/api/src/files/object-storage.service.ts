import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MembershipRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import type { CreateUploadDto } from './dto/create-upload.dto.js';
import type { CreateProfileAvatarUploadDto } from './dto/create-profile-avatar-upload.dto.js';

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const uploadUrlLifetimeSeconds = 300;
const downloadUrlLifetimeSeconds = 300;
const allowedAvatarMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const maximumAvatarSizeBytes = 5 * 1024 * 1024;

@Injectable()
export class ObjectStorageService {
  private readonly logger = new Logger(ObjectStorageService.name);
  private readonly client: S3Client;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const accessKeyId = this.config.get<string>('S3_ACCESS_KEY_ID');
    const secretAccessKey = this.config.get<string>('S3_SECRET_ACCESS_KEY');
    this.client = new S3Client({
      region:
        this.config.get<string>('S3_REGION') ??
        this.config.getOrThrow<string>('AWS_REGION'),
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      ...(accessKeyId && secretAccessKey
        ? { credentials: { accessKeyId, secretAccessKey } }
        : {}),
    });
  }

  async createUploadUrl(
    organisationId: string,
    userId: string,
    input: CreateUploadDto,
  ): Promise<{ fileId: string; uploadUrl: string; expiresIn: number }> {
    return this.issueUploadUrl(organisationId, userId, input);
  }

  async createTenantMaintenanceUploadUrl(
    organisationId: string,
    accessId: string,
    input: CreateUploadDto,
  ): Promise<{ fileId: string; uploadUrl: string; expiresIn: number }> {
    if (!input.mimeType.startsWith('image/')) {
      throw new BadRequestException('Maintenance attachments must be images');
    }
    return this.issueUploadUrl(organisationId, null, input, accessId);
  }

  async createTenantPortalUploadUrl(
    organisationId: string,
    accessId: string,
    input: CreateUploadDto,
  ): Promise<{ fileId: string; uploadUrl: string; expiresIn: number }> {
    return this.issueUploadUrl(organisationId, null, input, accessId);
  }

  private async issueUploadUrl(
    organisationId: string,
    userId: string | null,
    input: CreateUploadDto,
    tenantMaintenanceAccessId?: string,
  ): Promise<{ fileId: string; uploadUrl: string; expiresIn: number }> {
    if (!allowedMimeTypes.has(input.mimeType)) {
      throw new BadRequestException('This file type is not supported');
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error('S3_BUCKET must be configured before file uploads are enabled');
    }

    const fileId = randomUUID();
    const storageKey = `${organisationId}/${fileId}`;
    const fileName = input.fileName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!fileName) {
      throw new BadRequestException('File name is required');
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.storedFile.create({
        data: {
          id: fileId,
          organisationId,
          storageKey,
          fileName,
          mimeType: input.mimeType,
          sizeBytes: BigInt(input.sizeBytes),
          tenantMaintenanceAccessId,
        },
      });
      if (userId) {
        await transaction.auditLog.create({
          data: {
            organisationId,
            userId,
            action: 'file.upload_requested',
            entityType: 'file',
            entityId: fileId,
          },
        });
      }
    });

    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ContentType: input.mimeType,
        Metadata: { 'file-id': fileId },
      }),
      { expiresIn: uploadUrlLifetimeSeconds },
    );

    return { fileId, uploadUrl, expiresIn: uploadUrlLifetimeSeconds };
  }

  async completeUpload(
    organisationId: string,
    userId: string,
    fileId: string,
  ): Promise<{ fileId: string; status: 'UPLOADED' }> {
    return this.finishUpload(organisationId, userId, fileId);
  }

  async completeTenantMaintenanceUpload(
    organisationId: string,
    accessId: string,
    fileId: string,
  ): Promise<{ fileId: string; status: 'UPLOADED' }> {
    return this.finishUpload(organisationId, null, fileId, accessId);
  }

  async completeTenantPortalUpload(
    organisationId: string,
    accessId: string,
    fileId: string,
  ): Promise<{ fileId: string; status: 'UPLOADED' }> {
    return this.finishUpload(organisationId, null, fileId, accessId);
  }

  private async finishUpload(
    organisationId: string,
    userId: string | null,
    fileId: string,
    tenantMaintenanceAccessId?: string,
  ): Promise<{ fileId: string; status: 'UPLOADED' }> {
    const file = await this.prisma.storedFile.findFirst({
      where: {
        id: fileId,
        organisationId,
        uploadStatus: 'PENDING',
        ...(tenantMaintenanceAccessId ? { tenantMaintenanceAccessId } : {}),
      },
    });
    if (!file) {
      throw new NotFoundException('Pending file upload was not found');
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error('S3_BUCKET must be configured before file uploads are enabled');
    }

    const object = await this.client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: file.storageKey }),
    );
    if (
      object.ContentLength !== Number(file.sizeBytes) ||
      object.ContentType !== file.mimeType ||
      object.Metadata?.['file-id'] !== file.id
    ) {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: file.storageKey }),
      );
      await this.prisma.$transaction(async (transaction) => {
        await transaction.storedFile.update({
          where: { id: file.id },
          data: { uploadStatus: 'FAILED' },
        });
        if (userId) {
          await transaction.auditLog.create({
            data: {
              organisationId,
              userId,
              action: 'file.upload_rejected',
              entityType: 'file',
              entityId: file.id,
            },
          });
        }
      });
      throw new BadRequestException('Uploaded file does not match its declared details');
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.storedFile.update({
        where: { id: file.id },
        data: { uploadStatus: 'UPLOADED' },
      });
      if (userId) {
        await transaction.auditLog.create({
          data: {
            organisationId,
            userId,
            action: 'file.uploaded',
            entityType: 'file',
            entityId: file.id,
          },
        });
      }
    });
    return { fileId: file.id, status: 'UPLOADED' };
  }

  async createTenantMaintenanceDownloadUrl(
    organisationId: string,
    fileId: string,
  ): Promise<{ downloadUrl: string; expiresIn: number }> {
    const file = await this.prisma.storedFile.findFirst({
      where: { id: fileId, organisationId, uploadStatus: 'UPLOADED' },
      select: { storageKey: true, fileName: true },
    });
    if (!file) throw new NotFoundException('Uploaded file was not found');
    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error(
        'S3_BUCKET must be configured before file downloads are enabled',
      );
    }
    const downloadUrl = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: file.storageKey,
        ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      }),
      { expiresIn: downloadUrlLifetimeSeconds },
    );
    return { downloadUrl, expiresIn: downloadUrlLifetimeSeconds };
  }

  async createDownloadUrl(
    organisationId: string,
    userId: string,
    fileId: string,
    role?: MembershipRole,
    preview = false,
  ): Promise<{ downloadUrl: string; expiresIn: number }> {
    if (
      role !== MembershipRole.OWNER &&
      role !== MembershipRole.ADMIN &&
      role !== MembershipRole.MANAGER &&
      role !== MembershipRole.ACCOUNTANT
    ) {
      throw new ForbiddenException('Your organisation role cannot download files');
    }

    const assignedProperty = {
      organisationId,
      assignments: { some: { userId } },
    };
    const file = await this.prisma.storedFile.findFirst({
      where: {
        id: fileId,
        organisationId,
        uploadStatus: 'UPLOADED',
        ...(role === MembershipRole.MANAGER
          ? {
              OR: [
                {
                  leaseDocuments: {
                    some: {
                      lease: {
                        tenancy: {
                          unit: { property: assignedProperty },
                        },
                      },
                    },
                  },
                },
                {
                  inspectionMedia: {
                    some: {
                      inspection: {
                        unit: { property: assignedProperty },
                      },
                    },
                  },
                },
                {
                  expenseEvidence: {
                    some: { property: assignedProperty },
                  },
                },
                {
                  utilityEvidence: {
                    some: { property: assignedProperty },
                  },
                },
                {
                  maintenanceInvoices: {
                    some: {
                      request: {
                        unit: { property: assignedProperty },
                      },
                    },
                  },
                },
                {
                  propertyPhotos: {
                    some: {
                      organisationId,
                      assignments: { some: { userId } },
                    },
                  },
                },
                {
                  tenantProfilePhotos: {
                    some: {
                      organisationId,
                      tenancies: {
                        some: {
                          unit: { property: assignedProperty },
                        },
                      },
                    },
                  },
                },
              ],
            }
          : role === MembershipRole.ACCOUNTANT
            ? {
                OR: [
                  {
                    expenseEvidence: {
                      some: { property: { organisationId } },
                    },
                  },
                  {
                    utilityEvidence: {
                      some: { property: { organisationId } },
                    },
                  },
                  {
                    maintenanceInvoices: {
                      some: {
                        request: {
                          unit: { property: { organisationId } },
                        },
                      },
                    },
                  },
                  {
                    propertyPhotos: {
                      some: { organisationId },
                    },
                  },
                  {
                    tenantProfilePhotos: {
                      some: { organisationId },
                    },
                  },
                ],
              }
            : {}),
        ...(preview
          ? {
              AND: [
                { mimeType: { startsWith: 'image/' } },
                {
                  OR: [
                    {
                      propertyPhotos: {
                        some: {
                          organisationId,
                          ...(role === MembershipRole.MANAGER
                            ? { assignments: { some: { userId } } }
                            : {}),
                        },
                      },
                    },
                    {
                      tenantProfilePhotos: {
                        some: {
                          organisationId,
                          ...(role === MembershipRole.MANAGER
                            ? {
                                tenancies: {
                                  some: {
                                    unit: { property: assignedProperty },
                                  },
                                },
                              }
                            : {}),
                        },
                      },
                    },
                  ],
                },
              ],
            }
          : {}),
      },
      select: { storageKey: true, fileName: true },
    });
    if (!file) {
      throw new NotFoundException('Uploaded file was not found');
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error('S3_BUCKET must be configured before file downloads are enabled');
    }

    const downloadUrl = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: file.storageKey,
        ResponseContentDisposition: `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      }),
      { expiresIn: downloadUrlLifetimeSeconds },
    );
    if (!preview) {
      await this.prisma.auditLog.create({
        data: {
          organisationId,
          userId,
          action: 'file.download_url_created',
          entityType: 'file',
          entityId: fileId,
        },
      });
    }
    return { downloadUrl, expiresIn: downloadUrlLifetimeSeconds };
  }

  async createProfileAvatarUploadUrl(
    userId: string,
    input: CreateProfileAvatarUploadDto,
  ): Promise<{ uploadUrl: string; expiresIn: number }> {
    if (
      !allowedAvatarMimeTypes.has(input.mimeType) ||
      input.sizeBytes < 1 ||
      input.sizeBytes > maximumAvatarSizeBytes
    ) {
      throw new BadRequestException(
        'Profile pictures must be JPEG, PNG, or WebP images no larger than 5 MB',
      );
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error(
        'S3_BUCKET must be configured before profile picture uploads are enabled',
      );
    }

    const storageKey = `user-avatars/${userId}/${randomUUID()}`;
    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ContentType: input.mimeType,
        ContentLength: input.sizeBytes,
      }),
      { expiresIn: uploadUrlLifetimeSeconds },
    );
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        pendingProfileImageKey: storageKey,
        pendingProfileImageSizeBytes: input.sizeBytes,
      },
    });

    return { uploadUrl, expiresIn: uploadUrlLifetimeSeconds };
  }

  async completeProfileAvatarUpload(
    userId: string,
  ): Promise<{ status: 'UPLOADED' }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        profileImageKey: true,
        pendingProfileImageKey: true,
        pendingProfileImageSizeBytes: true,
      },
    });
    const storageKey = user?.pendingProfileImageKey;
    if (!user || !storageKey) {
      throw new NotFoundException('Pending profile picture upload was not found');
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error(
        'S3_BUCKET must be configured before profile pictures can be saved',
      );
    }

    const object = await this.client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: storageKey }),
    );
    if (
      !allowedAvatarMimeTypes.has(object.ContentType ?? '') ||
      !object.ContentLength ||
      object.ContentLength > maximumAvatarSizeBytes ||
      object.ContentLength !== user.pendingProfileImageSizeBytes
    ) {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: storageKey }),
      );
      await this.prisma.user.updateMany({
        where: { id: userId, pendingProfileImageKey: storageKey },
        data: {
          pendingProfileImageKey: null,
          pendingProfileImageSizeBytes: null,
        },
      });
      throw new BadRequestException(
        'Uploaded profile picture must be JPEG, PNG, or WebP and no larger than 5 MB',
      );
    }

    const updated = await this.prisma.user.updateMany({
      where: { id: userId, pendingProfileImageKey: storageKey },
      data: {
        profileImageKey: storageKey,
        pendingProfileImageKey: null,
        pendingProfileImageSizeBytes: null,
      },
    });
    if (updated.count !== 1) {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: storageKey }),
      );
      throw new ConflictException(
        'Profile picture upload was replaced by a newer upload',
      );
    }

    if (user.profileImageKey && user.profileImageKey !== storageKey) {
      try {
        await this.client.send(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: user.profileImageKey,
          }),
        );
      } catch {
        this.logger.warn('Could not remove the previous profile picture object');
      }
    }

    return { status: 'UPLOADED' };
  }

  async createProfileAvatarDownloadUrl(
    userId: string,
  ): Promise<{ downloadUrl: string | null; expiresIn: number }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { profileImageKey: true },
    });
    if (!user) throw new NotFoundException('Account was not found');
    if (!user.profileImageKey) {
      return { downloadUrl: null, expiresIn: 0 };
    }

    const bucket = this.config.get<string>('S3_BUCKET');
    if (!bucket) {
      throw new Error(
        'S3_BUCKET must be configured before profile pictures can be shown',
      );
    }

    const downloadUrl = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: user.profileImageKey,
        ResponseContentDisposition: 'inline',
      }),
      { expiresIn: downloadUrlLifetimeSeconds },
    );
    return { downloadUrl, expiresIn: downloadUrlLifetimeSeconds };
  }
}
