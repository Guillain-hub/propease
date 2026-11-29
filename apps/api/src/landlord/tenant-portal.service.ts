import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  MaintenanceMediaStage,
  MaintenanceStatus,
  InspectionStatus,
  Prisma,
  TenancyStatus,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ObjectStorageService } from '../files/object-storage.service.js';
import type { CreateUploadDto } from '../files/dto/create-upload.dto.js';
import type {
  TenantContactManagerInput,
  TenantPaymentReportInput,
  TenantRequestInput,
  TenantRequestUpdateInput,
  TenantRequestMessageInput,
  TenantInspectionCommentInput,
  TenantInspectionResponseInput,
  TenantProfileUpdateInput,
} from './dto/tenant-portal.dto.js';
import { sendInspectionNotice } from './inspection-notifications.js';

const paymentProofMimeTypes = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];
const requestPhotoMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];

@Injectable()
export class TenantPortalService {
  private readonly logger = new Logger(TenantPortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly storage: ObjectStorageService,
    private readonly notifications: NotificationsService,
  ) {}

  async getPortal(userId: string) {
    const tenant = await this.findTenant(userId);
    const [tenancies, requests, inspections, notifications] = await Promise.all(
      [
        this.prisma.tenancy.findMany({
          where: { tenantId: tenant.id },
          include: {
            property: {
              select: {
                id: true,
                name: true,
                address: true,
                owner: { select: { name: true, email: true, phone: true } },
                propertyOwner: {
                  select: { name: true, email: true, phone: true },
                },
                assignments: {
                  take: 5,
                  include: {
                    user: { select: { name: true, email: true, phone: true } },
                  },
                },
                organisation: {
                  select: { id: true, name: true, currency: true },
                },
              },
            },
            unit: {
              select: {
                id: true,
                unitNumber: true,
                bedrooms: true,
                bathrooms: true,
                rentAmount: true,
                depositAmount: true,
              },
            },
            leases: {
              orderBy: { startDate: 'desc' },
              include: {
                documents: {
                  where: { documentStatus: { not: 'ARCHIVED' } },
                  orderBy: { version: 'desc' },
                  include: {
                    file: {
                      select: { id: true, fileName: true, mimeType: true },
                    },
                  },
                },
              },
            },
            deposit: {
              include: { transactions: { orderBy: { date: 'desc' } } },
            },
            rentCharges: { orderBy: { period: 'desc' } },
            payments: {
              orderBy: { receivedAt: 'desc' },
              include: {
                proofFile: {
                  select: { id: true, fileName: true, mimeType: true },
                },
                allocations: {
                  include: { rentCharge: { select: { period: true } } },
                },
              },
            },
            paymentReports: {
              orderBy: { createdAt: 'desc' },
              include: {
                proofFile: {
                  select: { id: true, fileName: true, mimeType: true },
                },
              },
            },
            maintenanceAccess: {
              select: { id: true, expiresAt: true, revokedAt: true },
            },
          },
          orderBy: [{ moveInDate: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.maintenanceRequest.findMany({
          where: { tenantId: tenant.id },
          include: {
            assignedTo: { select: { name: true, phone: true } },
            unit: {
              select: {
                id: true,
                unitNumber: true,
                property: { select: { name: true } },
              },
            },
            media: {
              include: {
                file: { select: { id: true, fileName: true, mimeType: true } },
              },
              orderBy: { createdAt: 'asc' },
            },
            activities: { orderBy: { createdAt: 'asc' } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.inspection.findMany({
          where: {
            tenancy: { tenantId: tenant.id },
            status: { not: 'CANCELLED' },
          },
          include: {
            inspector: { select: { name: true } },
            unit: {
              select: {
                unitNumber: true,
                property: { select: { name: true, address: true } },
              },
            },
            tenancy: {
              select: {
                id: true,
                tenant: { select: { id: true, legalName: true } },
              },
            },
            lease: {
              select: {
                id: true,
                startDate: true,
                endDate: true,
                status: true,
              },
            },
            items: {
              include: {
                maintenanceRequest: { select: { id: true, status: true } },
              },
            },
            media: {
              include: {
                file: { select: { id: true, fileName: true, mimeType: true } },
              },
              orderBy: { createdAt: 'asc' },
            },
            tenantComments: {
              include: {
                tenant: { select: { id: true, legalName: true } },
                inspectionItem: { select: { id: true, area: true } },
                resolvedBy: { select: { id: true, name: true } },
                media: {
                  include: {
                    file: {
                      select: { id: true, fileName: true, mimeType: true },
                    },
                  },
                },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: [
            { scheduledAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
          ],
        }),
        this.prisma.notification.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            channel: true,
            template: true,
            payload: true,
            status: true,
            createdAt: true,
          },
        }),
      ],
    );

    return {
      tenant: {
        id: tenant.id,
        name: tenant.legalName,
        email: tenant.email,
        phone: tenant.phone,
        profilePhotoFileId: tenant.profilePhotoFileId,
      },
      tenancies,
      requests: requests.map((request) =>
        request.shareTechnicianWithTenant !== false
          ? request
          : {
              ...request,
              assignedPersonName: null,
              assignedPersonPhone: null,
              assignedTo: null,
            },
      ),
      inspections,
      notifications,
    };
  }

  async updateProfile(userId: string, input: TenantProfileUpdateInput) {
    const tenant = await this.findTenant(userId);
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    const phone = input.phone?.trim() || null;
    try {
      await this.prisma.$transaction(async (transaction) => {
        await transaction.user.update({
          where: { id: userId },
          data: { name, email, phone },
        });
        await transaction.tenant.update({
          where: { id: tenant.id },
          data: { legalName: name, email, phone },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An account already uses this email address',
        );
      }
      throw error;
    }
    return {
      id: tenant.id,
      name,
      email,
      phone,
      profilePhotoFileId: tenant.profilePhotoFileId,
    };
  }

  async createProfilePhotoUploadUrl(userId: string, input: CreateUploadDto) {
    const tenant = await this.findTenant(userId);
    if (!requestPhotoMimeTypes.includes(input.mimeType)) {
      throw new BadRequestException(
        'Profile photos must be JPG, PNG, or WebP images',
      );
    }
    if (input.sizeBytes > 5 * 1024 * 1024) {
      throw new BadRequestException('Profile photos cannot exceed 5 MB');
    }
    return this.storage.createUploadUrl(tenant.organisationId, userId, input);
  }

  async completeProfilePhotoUpload(userId: string, fileId: string) {
    const tenant = await this.findTenant(userId);
    const [uploadRequest, pendingFile] = await Promise.all([
      this.prisma.auditLog.findFirst({
        where: {
          organisationId: tenant.organisationId,
          userId,
          action: 'file.upload_requested',
          entityType: 'file',
          entityId: fileId,
        },
        select: { id: true },
      }),
      this.prisma.storedFile.findFirst({
        where: {
          id: fileId,
          organisationId: tenant.organisationId,
          uploadStatus: 'PENDING',
          mimeType: { in: requestPhotoMimeTypes },
          sizeBytes: { lte: BigInt(5 * 1024 * 1024) },
        },
        select: { id: true },
      }),
    ]);
    if (!uploadRequest || !pendingFile) {
      throw new NotFoundException('Pending profile photo upload was not found');
    }
    await this.storage.completeUpload(tenant.organisationId, userId, fileId);
    await this.prisma.tenant.update({
      where: { id: tenant.id },
      data: { profilePhotoFileId: fileId },
    });
    return { profilePhotoFileId: fileId };
  }

  async createRequest(userId: string, input: TenantRequestInput) {
    const tenant = await this.findTenant(userId);
    const tenancy = await this.findTenancy(tenant.id, input.tenancyId);
    if (!tenancy.unitId) {
      throw new BadRequestException(
        'A rental unit is required to submit this request',
      );
    }
    if (
      tenancy.status !== TenancyStatus.ACTIVE &&
      tenancy.status !== TenancyStatus.UPCOMING
    ) {
      throw new ForbiddenException('Requests are unavailable for this tenancy');
    }

    const fileIds = [...new Set(input.photoFileIds ?? [])];
    if (fileIds.length > 6)
      throw new BadRequestException('Attach no more than six photos');
    const details = `${input.title.trim()}\n\n${input.description.trim()}`;
    const request = await this.prisma.$transaction(async (transaction) => {
      const files = fileIds.length
        ? await this.findTenantPhotoFiles(
            transaction,
            userId,
            tenancy.id,
            tenancy.property.organisation.id,
            fileIds,
          )
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException(
          'One or more request photos are not available',
        );
      }

      return transaction.maintenanceRequest.create({
        data: {
          unitId: tenancy.unitId!,
          tenantId: tenant.id,
          category: input.category.trim(),
          description: input.preferredDate
            ? `${details}\n\nPreferred date: ${input.preferredDate}`
            : details,
          priority: input.priority,
          media: {
            create: files.map((file) => ({
              fileId: file.id,
              stage: MaintenanceMediaStage.REQUEST,
              uploadedByTenantId: tenant.id,
            })),
          },
          activities: {
            create: {
              actorTenantId: tenant.id,
              actorLabel: tenant.legalName,
              action: 'REQUEST_SUBMITTED',
              toStatus: MaintenanceStatus.SUBMITTED,
              details: 'Maintenance request submitted',
            },
          },
        },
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
      });
    });
    return { request };
  }

  async updateRequest(
    userId: string,
    requestId: string,
    input: TenantRequestUpdateInput,
  ) {
    const tenant = await this.findTenant(userId);
    const request = await this.prisma.maintenanceRequest.findFirst({
      where: { id: requestId, tenantId: tenant.id },
      select: { id: true, status: true },
    });
    if (!request)
      throw new NotFoundException('Maintenance request was not found');
    if (request.status !== MaintenanceStatus.SUBMITTED) {
      throw new ConflictException(
        'Maintenance requests can only be edited while they are open',
      );
    }

    const details = `${input.title.trim()}\n\n${input.description.trim()}`;
    const description = input.preferredDate
      ? `${details}\n\nPreferred date: ${input.preferredDate}`
      : details;

    const updated = await this.prisma.maintenanceRequest.update({
      where: { id: request.id },
      data: {
        category: input.category.trim(),
        description,
        priority: input.priority,
      },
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
    });
    return { request: updated };
  }

  async deleteRequest(userId: string, requestId: string) {
    const tenant = await this.findTenant(userId);
    const request = await this.prisma.maintenanceRequest.findFirst({
      where: { id: requestId, tenantId: tenant.id },
      select: { id: true, status: true },
    });
    if (!request)
      throw new NotFoundException('Maintenance request was not found');
    if (request.status !== MaintenanceStatus.SUBMITTED) {
      throw new ConflictException(
        'Maintenance requests can only be deleted while they are open',
      );
    }
    await this.prisma.maintenanceRequest.delete({ where: { id: request.id } });
    return { deleted: true };
  }

  async addInspectionComment(
    userId: string,
    inspectionId: string,
    input: TenantInspectionCommentInput,
  ) {
    const tenant = await this.findTenant(userId);
    const inspection = await this.prisma.inspection.findFirst({
      where: { id: inspectionId, tenancy: { tenantId: tenant.id } },
      select: {
        id: true,
        type: true,
        status: true,
        tenancy: {
          select: {
            id: true,
            property: { select: { organisationId: true } },
          },
        },
      },
    });
    const inspectionTenancy = inspection?.tenancy;
    if (!inspection || !inspectionTenancy) {
      throw new NotFoundException('Inspection was not found');
    }
    if (
      ![
        InspectionStatus.AWAITING_TENANT_REVIEW,
        InspectionStatus.DISPUTED,
        InspectionStatus.COMPLETED,
        InspectionStatus.REPORT_SUBMITTED,
      ].some((status) => status === inspection.status)
    ) {
      throw new ConflictException(
        'Tenant comments are available after a report is submitted',
      );
    }

    if (input.inspectionItemId) {
      const item = await this.prisma.inspectionItem.findFirst({
        where: { id: input.inspectionItemId, inspectionId },
        select: { id: true },
      });
      if (!item)
        throw new BadRequestException(
          'The selected finding does not belong to this inspection',
        );
    }

    const fileIds = [...new Set(input.photoFileIds ?? [])];
    if (fileIds.length > 6)
      throw new BadRequestException('Attach no more than six photos');
    const comment = await this.prisma.$transaction(async (transaction) => {
      const files = fileIds.length
        ? await this.findTenantPhotoFiles(
            transaction,
            userId,
            inspectionTenancy.id,
            inspectionTenancy.property.organisationId,
            fileIds,
          )
        : [];
      if (files.length !== fileIds.length) {
        throw new BadRequestException(
          'One or more inspection photos are not available',
        );
      }

      const created = await transaction.inspectionTenantComment.create({
        data: {
          inspectionId,
          tenantId: tenant.id,
          inspectionItemId: input.inspectionItemId,
          comment: input.comment.trim(),
          isDispute: input.isDispute ?? false,
          media: {
            create: files.map((file) => ({
              inspectionId,
              fileId: file.id,
              uploadedByTenantId: tenant.id,
            })),
          },
        },
        include: { media: { select: { id: true, fileId: true } } },
      });
      if (input.isDispute) {
        await transaction.inspection.update({
          where: { id: inspectionId },
          data: {
            status: InspectionStatus.DISPUTED,
            tenantAcknowledgedAt: null,
          },
        });
      }
      return created;
    });

    const manager = await this.inspectionManagerContext(inspectionId);
    await sendInspectionNotice(this.notifications, {
      organisationId: manager.organisationId,
      inspectionId,
      recipient: { userId: manager.userId, email: null },
      role: 'manager',
      template: input.isDispute
        ? 'inspection_disputed'
        : 'inspection_tenant_comment',
      title: input.isDispute
        ? 'Tenant disputed an inspection finding'
        : 'Tenant commented on an inspection',
      message: `${tenant.legalName} ${input.isDispute ? 'disputed a finding in' : 'commented on'} the ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection: ${input.comment.trim()}`,
      actionLabel: input.isDispute ? 'Review dispute' : 'View inspection',
      actionUrl: `/dashboard?section=Inspections&inspection=${inspectionId}`,
      deduplicationKey: `inspection:${inspectionId}:tenant-comment:${comment.id}`,
    });
    return { comment };
  }

  async acknowledgeInspection(userId: string, inspectionId: string) {
    const tenant = await this.findTenant(userId);
    const inspection = await this.prisma.inspection.findFirst({
      where: { id: inspectionId, tenancy: { tenantId: tenant.id } },
      select: { id: true, status: true },
    });
    if (!inspection) throw new NotFoundException('Inspection was not found');
    if (
      inspection.status !== InspectionStatus.AWAITING_TENANT_REVIEW &&
      inspection.status !== InspectionStatus.REPORT_SUBMITTED &&
      inspection.status !== InspectionStatus.COMPLETED
    ) {
      throw new ConflictException(
        'This inspection report cannot be acknowledged in its current state',
      );
    }
    const unresolvedDisputes = await this.prisma.inspectionTenantComment.count({
      where: {
        inspectionId,
        isDispute: true,
        resolvedAt: null,
      },
    });
    if (unresolvedDisputes) {
      throw new ConflictException(
        'Resolve or withdraw open disputes before acknowledging the report',
      );
    }
    const acknowledgedAt = new Date();
    const updated = await this.prisma.inspection.update({
      where: { id: inspectionId },
      data: {
        status: InspectionStatus.COMPLETED,
        tenantAcknowledgedAt: acknowledgedAt,
      },
      select: { id: true, status: true, tenantAcknowledgedAt: true },
    });
    const manager = await this.inspectionManagerContext(inspectionId);
    await sendInspectionNotice(this.notifications, {
      organisationId: manager.organisationId,
      inspectionId,
      recipient: { userId: manager.userId, email: null },
      role: 'manager',
      template: 'inspection_tenant_acknowledged',
      title: 'Tenant confirmed inspection report',
      message: `${tenant.legalName} confirmed the inspection report.`,
      actionLabel: 'View inspection',
      actionUrl: `/dashboard?section=Inspections&inspection=${inspectionId}`,
      deduplicationKey: `inspection:${inspectionId}:tenant-acknowledged`,
    });
    return { inspection: updated };
  }

  async respondToInspection(
    userId: string,
    inspectionId: string,
    input: TenantInspectionResponseInput,
  ) {
    const tenant = await this.findTenant(userId);
    const inspection = await this.prisma.inspection.findFirst({
      where: { id: inspectionId, tenancy: { tenantId: tenant.id } },
      select: {
        id: true,
        type: true,
        status: true,
        tenantAcknowledgedAt: true,
        tenancy: {
          select: {
            id: true,
            property: { select: { organisationId: true } },
          },
        },
      },
    });
    const inspectionTenancy = inspection?.tenancy;
    if (!inspection || !inspectionTenancy) {
      throw new NotFoundException('Inspection was not found');
    }
    if (inspection.tenantAcknowledgedAt) {
      throw new ConflictException(
        'This inspection report has already been signed',
      );
    }
    if (
      inspection.status !== InspectionStatus.AWAITING_TENANT_REVIEW &&
      inspection.status !== InspectionStatus.DISPUTED &&
      inspection.status !== InspectionStatus.COMPLETED &&
      inspection.status !== InspectionStatus.REPORT_SUBMITTED
    ) {
      throw new ConflictException(
        'This inspection report is not ready for a tenant response',
      );
    }
    if (input.action === 'APPROVE' && !input.confirmation) {
      throw new BadRequestException(
        'Confirm that you reviewed the report before signing',
      );
    }

    const overallComment = input.overallComment?.trim() ?? '';
    const itemComments = (input.itemComments ?? [])
      .map((item) => ({
        inspectionItemId: item.inspectionItemId,
        comment: item.comment.trim(),
      }))
      .filter((item) => item.comment);
    const itemResponses = (input.itemResponses ?? []).map((item) => ({
      inspectionItemId: item.inspectionItemId,
      status: item.status,
      comment: item.comment?.trim() ?? '',
      photoFileIds: [...new Set(item.photoFileIds ?? [])],
    }));
    if (
      input.action === 'FLAG_DISCREPANCY' &&
      !overallComment &&
      !itemComments.length &&
      !itemResponses.some((item) => item.status === 'FLAGGED')
    ) {
      throw new BadRequestException(
        'Add a comment describing the discrepancy before flagging the report',
      );
    }
    if (
      input.action === 'FLAG_DISCREPANCY' &&
      itemResponses.some((item) => item.status === 'FLAGGED' && !item.comment)
    ) {
      throw new BadRequestException('Add a reason for every flagged inspection area');
    }

    const itemIds = [
      ...itemComments.map((item) => item.inspectionItemId),
      ...itemResponses.map((item) => item.inspectionItemId),
    ];
    if (new Set(itemIds).size !== itemIds.length) {
      throw new BadRequestException(
        'Each inspection area can have only one response',
      );
    }
    const fileIds = [...new Set(input.photoFileIds ?? [])];
    if (fileIds.length > 6)
      throw new BadRequestException('Attach no more than six photos');
    const itemPhotoIds = itemResponses.flatMap((item) => item.photoFileIds);
    if (itemPhotoIds.length > 48)
      throw new BadRequestException('Attach no more than six photos per inspection area');
    const allFileIds = [...new Set([...fileIds, ...itemPhotoIds])];

    const updated = await this.prisma.$transaction(async (transaction) => {
      const inspectionItems = await transaction.inspectionItem.findMany({
        where: { inspectionId },
        select: { id: true },
      });
      if (itemIds.length) {
        const selectedItems = inspectionItems.filter((item) => itemIds.includes(item.id));
        if (selectedItems.length !== itemIds.length) {
          throw new BadRequestException(
            'A selected area does not belong to this inspection',
          );
        }
      }
      const responsesToPersist = [...itemResponses];
      if (input.action === 'APPROVE') {
        if (responsesToPersist.some((item) => item.status === 'FLAGGED')) {
          throw new BadRequestException('Resolve or submit flagged areas before approving the report');
        }
        for (const item of inspectionItems) {
          if (!responsesToPersist.some((response) => response.inspectionItemId === item.id) &&
            !itemComments.some((comment) => comment.inspectionItemId === item.id)) {
            responsesToPersist.push({
              inspectionItemId: item.id,
              status: 'CONFIRMED',
              comment: '',
              photoFileIds: [],
            });
          }
        }
      }

      if (input.action === 'APPROVE') {
        const unresolvedDisputes =
          await transaction.inspectionTenantComment.count({
            where: { inspectionId, isDispute: true, resolvedAt: null },
          });
        if (unresolvedDisputes) {
          throw new ConflictException(
            'Resolve open discrepancies before signing the report',
          );
        }
      }

      const files = allFileIds.length
        ? await this.findTenantPhotoFiles(
            transaction,
            userId,
            inspectionTenancy.id,
            inspectionTenancy.property.organisationId,
            allFileIds,
          )
        : [];
      if (files.length !== allFileIds.length) {
        throw new BadRequestException(
          'One or more inspection photos are not available',
        );
      }

      const filesById = new Map(files.map((file) => [file.id, file]));
      const hasDisputes = Boolean(
        (input.action === 'FLAG_DISCREPANCY' &&
          (overallComment || itemComments.length > 0)) ||
        responsesToPersist.some((item) => item.status === 'FLAGGED'),
      );
      const comments = [
        ...(overallComment
          ? [{ inspectionItemId: null, comment: overallComment, isDispute: input.action === 'FLAG_DISCREPANCY' }]
          : []),
        ...itemComments.map((item) => ({
          ...item,
          isDispute: input.action === 'FLAG_DISCREPANCY',
        })),
      ];
      for (const comment of comments) {
        await transaction.inspectionTenantComment.create({
          data: {
            inspectionId,
            tenantId: tenant.id,
            inspectionItemId: comment.inspectionItemId,
            comment: comment.comment,
            isDispute: comment.isDispute,
          },
        });
      }
      for (const response of responsesToPersist) {
        const media = response.photoFileIds
          .map((fileId) => filesById.get(fileId))
          .filter((file): file is NonNullable<typeof file> => Boolean(file));
        await transaction.inspectionTenantComment.create({
          data: {
            inspectionId,
            tenantId: tenant.id,
            inspectionItemId: response.inspectionItemId,
            comment: response.comment ||
              (response.status === 'CONFIRMED' ? 'Tenant confirmed the recorded condition.' : ''),
            isDispute: response.status === 'FLAGGED',
            ...(media.length
              ? {
                  media: {
                    create: media.map((file) => ({
                      inspectionId,
                      fileId: file.id,
                      uploadedByTenantId: tenant.id,
                    })),
                  },
                }
              : {}),
          },
        });
      }
      if (fileIds.length) {
        await transaction.inspectionMedia.createMany({
          data: fileIds.map((fileId) => ({
            inspectionId,
            fileId,
            uploadedByTenantId: tenant.id,
          })),
        });
      }

      return transaction.inspection.update({
        where: { id: inspectionId },
        data: hasDisputes
          ? {
              status: InspectionStatus.DISPUTED,
              tenantAcknowledgedAt: null,
            }
          : {
              status: InspectionStatus.COMPLETED,
              tenantAcknowledgedAt: new Date(),
            },
        select: {
          id: true,
          status: true,
          tenantAcknowledgedAt: true,
          updatedAt: true,
        },
      });
    });

    const manager = await this.inspectionManagerContext(inspectionId);
    const isDispute = input.action === 'FLAG_DISCREPANCY';
    await sendInspectionNotice(this.notifications, {
      organisationId: manager.organisationId,
      inspectionId,
      recipient: { userId: manager.userId, email: null },
      role: 'manager',
      template: isDispute
        ? 'inspection_disputed'
        : 'inspection_tenant_acknowledged',
      title: isDispute
        ? 'Tenant flagged an inspection discrepancy'
        : 'Tenant signed the inspection report',
      message: isDispute
        ? `${tenant.legalName} flagged a discrepancy in the ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection.`
        : `${tenant.legalName} signed the ${inspection.type.replaceAll('_', ' ').toLowerCase()} inspection report.`,
      actionLabel: isDispute ? 'Review discrepancy' : 'View signed report',
      actionUrl: `/dashboard?section=Inspections&inspection=${inspectionId}`,
      deduplicationKey: `inspection:${inspectionId}:tenant-response:${updated.updatedAt.toISOString()}`,
    });
    return { inspection: updated };
  }

  private async inspectionManagerContext(inspectionId: string) {
    const inspection = await this.prisma.inspection.findUnique({
      where: { id: inspectionId },
      select: {
        inspectorId: true,
        unit: {
          select: {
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
      },
    });
    if (!inspection) throw new NotFoundException('Inspection was not found');
    return {
      organisationId: inspection.unit.property.organisationId,
      userId:
        inspection.inspectorId ??
        inspection.unit.property.assignments[0]?.userId ??
        inspection.unit.property.organisation.ownerUserId,
    };
  }

  async sendRequestMessage(
    userId: string,
    requestId: string,
    input: TenantRequestMessageInput,
  ) {
    const tenant = await this.findTenant(userId);
    const request = await this.prisma.maintenanceRequest.findFirst({
      where: { id: requestId, tenantId: tenant.id },
      include: {
        unit: {
          include: {
            property: {
              include: {
                owner: true,
                propertyOwner: true,
                assignments: {
                  take: 5,
                  include: { user: { select: { name: true, email: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!request) throw new NotFoundException('Request was not found');
    const activity = await this.prisma.maintenanceActivity.create({
      data: {
        requestId,
        actorTenantId: tenant.id,
        actorLabel: tenant.legalName,
        action: 'TENANT_MESSAGE',
        details: input.message.trim(),
      },
    });

    const managerEmail =
      request.unit.property.assignments.find(
        (assignment) => assignment.user.email,
      )?.user.email ??
      request.unit.property.owner?.email ??
      request.unit.property.propertyOwner?.email;
    let managerNotified = false;
    if (managerEmail) {
      try {
        await this.email.send(
          managerEmail,
          `Tenant reply: ${request.category}`,
          `${tenant.legalName} replied to a request for ${request.unit.property.name} / ${request.unit.unitNumber}:\n\n${input.message.trim()}`,
        );
        managerNotified = true;
      } catch (error) {
        this.logger.error(
          `Tenant request reply was saved but manager email could not be sent: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { activity, managerNotified };
  }

  async createPaymentReport(userId: string, input: TenantPaymentReportInput) {
    const tenant = await this.findTenant(userId);
    const tenancy = await this.findTenancy(tenant.id, input.tenancyId);
    const amount = new Prisma.Decimal(input.amount);
    if (!amount.isFinite() || amount.lte(0)) {
      throw new BadRequestException('Payment amount must be greater than zero');
    }
    if (
      tenancy.property.organisation.currency === 'RWF' &&
      !amount.isInteger()
    ) {
      throw new BadRequestException(
        'RWF payment reports must use whole francs',
      );
    }
    const receivedAt = new Date(input.receivedAt);
    if (Number.isNaN(receivedAt.getTime())) {
      throw new BadRequestException('Payment date is invalid');
    }
    let proofFileId: string | null = null;
    let proofAccessId: string | null = null;
    if (input.proofFileId) {
      const access = await this.activeMaintenanceAccess(tenancy.id);
      if (!access)
        throw new ForbiddenException(
          'Payment proof uploads are unavailable for this tenancy',
        );
      proofAccessId = access.id;
      proofFileId = input.proofFileId;
    }

    const report = await this.prisma.$transaction(
      async (transaction) => {
        await transaction.$queryRaw(
          Prisma.sql`SELECT "id" FROM "tenancies" WHERE "id" = CAST(${tenancy.id} AS UUID) FOR UPDATE`,
        );
        const existingReport = await transaction.tenantPaymentReport.findFirst({
          where: {
            tenancyId: tenancy.id,
            rentPeriod: input.rentPeriod,
            status: { in: ['PENDING', 'CONFIRMED'] },
          },
          select: { id: true, status: true },
        });
        if (existingReport) {
          throw new ConflictException(
            `A payment report for ${input.rentPeriod} has already been submitted and is ${existingReport.status.toLowerCase()}`,
          );
        }

        if (proofFileId) {
          if (!proofAccessId) {
            throw new ForbiddenException(
              'Payment proof uploads are unavailable for this tenancy',
            );
          }
          const proofFile = await transaction.storedFile.findFirst({
            where: {
              id: proofFileId,
              organisationId: tenancy.property.organisation.id,
              tenantMaintenanceAccessId: proofAccessId,
              uploadStatus: 'UPLOADED',
              mimeType: { in: paymentProofMimeTypes },
            },
            select: { id: true },
          });
          if (!proofFile)
            throw new BadRequestException(
              'The payment proof upload is not available',
            );
        }

        return transaction.tenantPaymentReport.create({
          data: {
            tenantId: tenant.id,
            tenancyId: tenancy.id,
            submittedByUserId: userId,
            proofFileId,
            amount,
            receivedAt,
            rentPeriod: input.rentPeriod,
            method: input.method,
            reference: input.reference?.trim() || null,
          },
          include: {
            proofFile: { select: { id: true, fileName: true, mimeType: true } },
          },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );

    const managerEmail = await this.findManagerEmail(tenancy.property.id);
    let managerNotified = false;
    if (managerEmail) {
      try {
        await this.email.send(
          managerEmail,
          `Tenant payment report for ${input.rentPeriod}`,
          [
            `${tenant.legalName} submitted a payment report.`,
            `Property: ${tenancy.property.name}`,
            `Unit: ${tenancy.unit?.unitNumber ?? tenancy.rentalSpaceLabel ?? 'Rental space'}`,
            `Rent period: ${input.rentPeriod}`,
            `Amount: ${amount.toString()} ${tenancy.property.organisation.currency}`,
            `Received: ${receivedAt.toISOString()}`,
            `Method: ${input.method.replaceAll('_', ' ')}`,
            `Reference: ${report.reference ?? 'Not provided'}`,
            'This report is not a recorded or confirmed rent payment.',
          ].join('\n'),
        );
        managerNotified = true;
      } catch (error) {
        this.logger.error(
          `Tenant payment report ${report.id} was saved but manager email could not be sent: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { report, managerNotified };
  }

  async paymentReceipt(userId: string, paymentId: string) {
    const tenant = await this.findTenant(userId);
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, tenantId: tenant.id, reversedAt: null },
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
    });
    if (!payment)
      throw new NotFoundException(
        'Recorded payment was not found for this tenant',
      );
    return payment;
  }

  async contactManager(userId: string, input: TenantContactManagerInput) {
    const tenant = await this.findTenant(userId);
    const tenancy = await this.findTenancy(tenant.id, input.tenancyId);
    const managerEmail = await this.findManagerEmail(tenancy.property.id);
    if (!managerEmail)
      throw new NotFoundException(
        'No manager email is available for this property',
      );
    await this.email.send(
      managerEmail,
      input.subject.trim(),
      `${tenant.legalName} (${tenant.email ?? 'tenant account'}) sent a message about ${tenancy.property.name} / ${tenancy.unit?.unitNumber ?? tenancy.rentalSpaceLabel ?? 'rental space'}:\n\n${input.message.trim()}`,
    );
    return { sent: true };
  }

  async createUploadUrl(userId: string, input: CreateUploadDto) {
    const tenant = await this.findTenant(userId);
    if (input.tenancyId) {
      const tenancy = await this.findTenancy(tenant.id, input.tenancyId);
      if (!requestPhotoMimeTypes.includes(input.mimeType)) {
        throw new BadRequestException(
          'Tenant request attachments must be JPEG, PNG, or WebP images',
        );
      }
      return this.storage.createUploadUrl(
        tenancy.property.organisationId,
        userId,
        input,
      );
    }

    const tenancy = await this.currentTenancy(tenant.id);
    const access = await this.activeMaintenanceAccess(tenancy.id);
    if (!access)
      throw new ForbiddenException('Uploads are unavailable for this tenancy');
    return this.storage.createTenantPortalUploadUrl(
      tenancy.property.organisationId,
      access.id,
      input,
    );
  }

  async completeUpload(userId: string, fileId: string) {
    const tenant = await this.findTenant(userId);
    const uploadRequest = await this.prisma.auditLog.findFirst({
      where: {
        organisationId: tenant.organisationId,
        userId,
        action: 'file.upload_requested',
        entityType: 'file',
        entityId: fileId,
      },
      select: { id: true },
    });
    if (uploadRequest) {
      const pendingFile = await this.prisma.storedFile.findFirst({
        where: {
          id: fileId,
          organisationId: tenant.organisationId,
          uploadStatus: 'PENDING',
          mimeType: { in: requestPhotoMimeTypes },
        },
        select: { id: true },
      });
      if (pendingFile) {
        return this.storage.completeUpload(
          tenant.organisationId,
          userId,
          fileId,
        );
      }
    }

    const tenancies = await this.prisma.tenancy.findMany({
      where: { tenantId: tenant.id },
      select: { id: true, property: { select: { organisationId: true } } },
    });
    for (const tenancy of tenancies) {
      const access = await this.prisma.tenantMaintenanceAccess.findUnique({
        where: { tenancyId: tenancy.id },
        select: { id: true },
      });
      if (!access) continue;
      const pendingFile = await this.prisma.storedFile.findFirst({
        where: {
          id: fileId,
          organisationId: tenancy.property.organisationId,
          tenantMaintenanceAccessId: access.id,
          uploadStatus: 'PENDING',
        },
        select: { id: true },
      });
      if (pendingFile) {
        return this.storage.completeTenantPortalUpload(
          tenancy.property.organisationId,
          access.id,
          fileId,
        );
      }
    }
    throw new NotFoundException('Pending tenant upload was not found');
  }

  private async findTenantPhotoFiles(
    transaction: Prisma.TransactionClient,
    userId: string,
    tenancyId: string,
    organisationId: string,
    fileIds: string[],
  ) {
    const [files, uploadedFiles, access] = await Promise.all([
      transaction.storedFile.findMany({
        where: {
          id: { in: fileIds },
          organisationId,
          uploadStatus: 'UPLOADED',
          mimeType: { in: requestPhotoMimeTypes },
        },
        select: { id: true, tenantMaintenanceAccessId: true },
      }),
      transaction.auditLog.findMany({
        where: {
          organisationId,
          userId,
          action: 'file.uploaded',
          entityType: 'file',
          entityId: { in: fileIds },
        },
        select: { entityId: true },
      }),
      transaction.tenantMaintenanceAccess.findUnique({
        where: { tenancyId },
        select: { id: true },
      }),
    ]);
    const tenantUploadedFileIds = new Set(
      uploadedFiles.map((entry) => entry.entityId),
    );
    return files.filter(
      (file) =>
        tenantUploadedFileIds.has(file.id) ||
        file.tenantMaintenanceAccessId === access?.id,
    );
  }

  async createDownloadUrl(userId: string, fileId: string) {
    const tenant = await this.findTenant(userId);
    const file = await this.prisma.storedFile.findFirst({
      where: {
        id: fileId,
        uploadStatus: 'UPLOADED',
        OR: [
          {
            leaseDocuments: {
              some: { lease: { tenancy: { tenantId: tenant.id } } },
            },
          },
          { tenantPaymentReportProof: { is: { tenantId: tenant.id } } },
          { paymentProof: { is: { tenantId: tenant.id } } },
          {
            maintenanceRequestMedia: {
              some: { request: { tenantId: tenant.id } },
            },
          },
          {
            inspectionMedia: {
              some: { inspection: { tenancy: { tenantId: tenant.id } } },
            },
          },
          { tenantProfilePhotos: { some: { id: tenant.id } } },
        ],
      },
      select: { id: true, organisationId: true },
    });
    if (!file)
      throw new NotFoundException('File was not found for this tenant');
    return this.storage.createTenantMaintenanceDownloadUrl(
      file.organisationId,
      file.id,
    );
  }

  private async findTenant(userId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { userId, archivedAt: null },
      select: {
        id: true,
        organisationId: true,
        legalName: true,
        email: true,
        phone: true,
        profilePhotoFileId: true,
      },
    });
    if (!tenant) {
      throw new ForbiddenException(
        'This account is not linked to an active tenant profile',
      );
    }
    return tenant;
  }

  private async findTenancy(tenantId: string, tenancyId: string) {
    const tenancy = await this.prisma.tenancy.findFirst({
      where: { id: tenancyId, tenantId },
      include: {
        property: {
          select: {
            id: true,
            name: true,
            owner: { select: { name: true, email: true } },
            propertyOwner: { select: { name: true, email: true } },
            assignments: {
              take: 5,
              include: { user: { select: { name: true, email: true } } },
            },
            organisationId: true,
            organisation: { select: { id: true, currency: true } },
          },
        },
        unit: { select: { unitNumber: true } },
      },
    });
    if (!tenancy) throw new NotFoundException('Tenancy was not found');
    return tenancy;
  }

  private async currentTenancy(tenantId: string) {
    const active = await this.prisma.tenancy.findFirst({
      where: { tenantId, status: TenancyStatus.ACTIVE },
      orderBy: { moveInDate: 'desc' },
      include: { property: { select: { organisationId: true } } },
    });
    const tenancy =
      active ??
      (await this.prisma.tenancy.findFirst({
        where: { tenantId, status: TenancyStatus.UPCOMING },
        orderBy: { moveInDate: 'asc' },
        include: { property: { select: { organisationId: true } } },
      }));
    if (!tenancy) throw new NotFoundException('No active tenancy was found');
    return tenancy;
  }

  private async findManagerEmail(propertyId: string) {
    const property = await this.prisma.property.findUnique({
      where: { id: propertyId },
      select: {
        owner: { select: { email: true } },
        propertyOwner: { select: { email: true } },
        organisation: {
          select: { owner: { select: { email: true } } },
        },
        assignments: {
          include: { user: { select: { email: true } } },
        },
      },
    });
    return (
      property?.assignments.find((assignment) => assignment.user.email)?.user
        .email ??
      property?.owner?.email ??
      property?.propertyOwner?.email ??
      property?.organisation.owner.email ??
      null
    );
  }

  private async activeMaintenanceAccess(tenancyId: string) {
    const access = await this.prisma.tenantMaintenanceAccess.findUnique({
      where: { tenancyId },
      select: { id: true, expiresAt: true, revokedAt: true },
    });
    if (!access || access.revokedAt || access.expiresAt <= new Date())
      return null;
    return access;
  }
}
