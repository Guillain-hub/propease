import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MaintenanceMediaStage, MaintenancePriority, MaintenanceStatus, TenancyStatus } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { createTenantMaintenanceAccessEmail } from '../email/tenant-maintenance-access-email.js';
import { ObjectStorageService } from '../files/object-storage.service.js';
import type { CreateUploadDto } from '../files/dto/create-upload.dto.js';
import type {
  TenantMaintenanceCompletionInput,
  TenantMaintenanceRequestInput,
} from './dto/tenant-maintenance.dto.js';

const accessLifetimeMs = 365 * 24 * 60 * 60 * 1000;
const allowedPhotoMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function createAccessToken(): string {
  return randomBytes(32).toString('base64url');
}

@Injectable()
export class TenantMaintenanceService {
  private readonly logger = new Logger(TenantMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    private readonly storage: ObjectStorageService,
  ) {}

  async issueAccessForTenancy(tenancyId: string): Promise<boolean> {
    const tenancy = await this.prisma.tenancy.findUnique({
      where: { id: tenancyId },
      include: {
        tenant: { select: { id: true, legalName: true, email: true } },
        property: { select: { name: true } },
        unit: { select: { unitNumber: true } },
      },
    });
    if (!tenancy) throw new NotFoundException('Tenancy was not found');
    const email = tenancy.tenant.email?.trim().toLowerCase();
    if (!email) return false;

    const token = createAccessToken();
    const minimumExpiry = new Date(Date.now() + accessLifetimeMs);
    const moveOutExpiry = tenancy.moveOutDate
      ? new Date(tenancy.moveOutDate.getTime() + 90 * 24 * 60 * 60 * 1000)
      : minimumExpiry;
    const expiresAt = moveOutExpiry > minimumExpiry ? moveOutExpiry : minimumExpiry;
    await this.prisma.tenantMaintenanceAccess.upsert({
      where: { tenancyId },
      create: {
        tenancyId,
        tokenHash: hashToken(token),
        expiresAt,
      },
      update: {
        tokenHash: hashToken(token),
        expiresAt,
        revokedAt: null,
      },
    });

    const base =
      this.config.get<string>('WEB_APP_URL')?.trim() ||
      this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
    const url = new URL('/tenant-maintenance', base);
    url.searchParams.set('token', token);
    try {
      const message = createTenantMaintenanceAccessEmail({
        tenantName: tenancy.tenant.legalName,
        propertyName: tenancy.property.name,
        unitLabel: tenancy.unit ? `Unit ${tenancy.unit.unitNumber}` : undefined,
        maintenanceUrl: url.toString(),
        expiresAt,
      });
      await this.email.send(
        email,
        message.subject,
        message.text,
        message.html,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to send maintenance access link to ${email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  async getPortal(token: string) {
    const access = await this.findAccess(token);
    const tenancy = access.tenancy;
    const requests = tenancy.unitId
      ? await this.prisma.maintenanceRequest.findMany({
        where: {
          tenantId: tenancy.tenantId,
          unitId: tenancy.unitId,
        },
        include: {
          assignedTo: { select: { id: true, name: true, email: true, phone: true } },
          unit: { select: { id: true, unitNumber: true, property: { select: { name: true } } } },
          media: {
            include: { file: { select: { id: true, fileName: true, mimeType: true } } },
            orderBy: { createdAt: 'asc' },
          },
          activities: {
            include: {
              actorUser: { select: { name: true } },
              actorTenant: { select: { legalName: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
      })
      : [];
    return {
      tenant: { id: tenancy.tenant.id, name: tenancy.tenant.legalName },
      property: { id: tenancy.property.id, name: tenancy.property.name },
      unit: tenancy.unit
        ? { id: tenancy.unit.id, unitNumber: tenancy.unit.unitNumber }
        : { id: null, unitNumber: tenancy.rentalSpaceLabel ?? tenancy.property.name },
      requests: requests.map((request) => request.shareTechnicianWithTenant !== false
        ? request
        : {
            ...request,
            assignedPersonName: null,
            assignedPersonPhone: null,
            assignedTo: null,
          }),
      expiresAt: access.expiresAt,
    };
  }

  async createRequest(token: string, input: TenantMaintenanceRequestInput) {
    const access = await this.findAccess(token);
    const tenancy = access.tenancy;
    if (!tenancy.unitId) {
      throw new BadRequestException('A rental unit is required to submit a maintenance request');
    }
    if (
      tenancy.status !== TenancyStatus.ACTIVE &&
      tenancy.status !== TenancyStatus.UPCOMING
    ) {
      throw new ConflictException('Maintenance requests are unavailable for this tenancy');
    }
    const fileIds = [...new Set(input.photoFileIds ?? [])];
    if (fileIds.length > 6) {
      throw new BadRequestException('Attach no more than six request photos');
    }

    const request = await this.prisma.$transaction(async (transaction) => {
      const files = fileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: fileIds },
              organisationId: tenancy.property.organisationId,
              tenantMaintenanceAccessId: access.id,
              uploadStatus: 'UPLOADED',
              mimeType: { in: [...allowedPhotoMimeTypes] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException('One or more request photos are not available');
      }

      const created = await transaction.maintenanceRequest.create({
        data: {
          unitId: tenancy.unitId!,
          tenantId: tenancy.tenantId,
          category: input.category.trim(),
          description: input.description.trim(),
          priority: input.priority ?? MaintenancePriority.NORMAL,
          media: {
            create: files.map((file) => ({
              fileId: file.id,
              stage: MaintenanceMediaStage.REQUEST,
              uploadedByTenantId: tenancy.tenantId,
            })),
          },
          activities: {
            create: {
              actorTenantId: tenancy.tenantId,
              actorLabel: tenancy.tenant.legalName,
              action: 'REQUEST_SUBMITTED',
              toStatus: MaintenanceStatus.SUBMITTED,
              details: 'Tenant submitted a maintenance request',
            },
          },
        },
      });
      return created;
    });
    return { request };
  }

  async reportCompletion(
    token: string,
    requestId: string,
    input: TenantMaintenanceCompletionInput,
  ) {
    const access = await this.findAccess(token);
    const tenancy = access.tenancy;
    const unitId = tenancy.unitId;
    if (!unitId) {
      throw new NotFoundException('Maintenance request was not found');
    }
    const fileIds = [...new Set(input.photoFileIds ?? [])];
    if (fileIds.length > 6) {
      throw new BadRequestException('Attach no more than six completion photos');
    }

    const request = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.maintenanceRequest.findFirst({
        where: {
          id: requestId,
          tenantId: tenancy.tenantId,
          unitId,
          status: MaintenanceStatus.IN_PROGRESS,
        },
      });
      if (!existing) {
        throw new ConflictException('Only an in-progress request can have completion reported');
      }
      const files = fileIds.length
        ? await transaction.storedFile.findMany({
            where: {
              id: { in: fileIds },
              organisationId: tenancy.property.organisationId,
              tenantMaintenanceAccessId: access.id,
              uploadStatus: 'UPLOADED',
              mimeType: { in: [...allowedPhotoMimeTypes] },
            },
            select: { id: true },
          })
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException('One or more completion photos are not available');
      }
      const updated = await transaction.maintenanceRequest.update({
        where: { id: existing.id },
        data: {
          status: MaintenanceStatus.COMPLETION_REPORTED,
          completionReportedAt: new Date(),
          resolutionNotes: input.resolutionNotes.trim(),
          media: {
            create: files.map((file) => ({
              fileId: file.id,
              stage: MaintenanceMediaStage.COMPLETION,
              uploadedByTenantId: tenancy.tenantId,
            })),
          },
          activities: {
            create: {
              actorTenantId: tenancy.tenantId,
              actorLabel: tenancy.tenant.legalName,
              action: 'COMPLETION_REPORTED',
              fromStatus: existing.status,
              toStatus: MaintenanceStatus.COMPLETION_REPORTED,
              details: input.resolutionNotes.trim(),
            },
          },
        },
      });
      return updated;
    });
    return { request };
  }

  async createUploadUrl(token: string, input: CreateUploadDto) {
    const access = await this.findAccess(token);
    if (!allowedPhotoMimeTypes.has(input.mimeType)) {
      throw new BadRequestException('Maintenance attachments must be JPEG, PNG, or WebP images');
    }
    if (input.sizeBytes > 10 * 1024 * 1024) {
      throw new BadRequestException('Maintenance photos must be 10 MB or smaller');
    }
    return this.storage.createTenantMaintenanceUploadUrl(
      access.tenancy.property.organisationId,
      access.id,
      input,
    );
  }

  async completeUpload(token: string, fileId: string) {
    const access = await this.findAccess(token);
    return this.storage.completeTenantMaintenanceUpload(
      access.tenancy.property.organisationId,
      access.id,
      fileId,
    );
  }

  async createPhotoDownloadUrl(token: string, fileId: string) {
    const access = await this.findAccess(token);
    if (!access.tenancy.unitId) {
      throw new NotFoundException('Maintenance photo was not found');
    }
    const attachment = await this.prisma.maintenanceRequestMedia.findFirst({
      where: {
        fileId,
        request: {
          tenantId: access.tenancy.tenantId,
          unitId: access.tenancy.unitId,
        },
      },
      select: { fileId: true },
    });
    if (!attachment) throw new NotFoundException('Maintenance photo was not found');
    return this.storage.createTenantMaintenanceDownloadUrl(
      access.tenancy.property.organisationId,
      fileId,
    );
  }

  private async findAccess(token: string) {
    if (!token || token.length > 128) {
      throw new NotFoundException('Maintenance access link was not found');
    }
    const access = await this.prisma.tenantMaintenanceAccess.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        tenancy: {
          include: {
            tenant: { select: { id: true, legalName: true, email: true } },
            property: { select: { id: true, organisationId: true, name: true } },
            unit: { select: { id: true, unitNumber: true } },
          },
        },
      },
    });
    if (!access) throw new NotFoundException('Maintenance access link was not found');
    if (access.revokedAt || access.expiresAt <= new Date()) {
      throw new GoneException('This maintenance access link has expired');
    }
    return access;
  }
}
