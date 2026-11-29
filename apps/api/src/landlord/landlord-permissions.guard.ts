import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { MembershipRole } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service.js';

const accountantRoutes = new Set([
  'GET /rent/payments',
  'GET /rent/payments/:paymentId/receipt',
]);

@Injectable()
export class LandlordPermissionsGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const role = request.organisationRole;
    const organisationId = request.params.organisationId;
    const userId = request.user?.sub;
    const method = request.method.toUpperCase();
    const path = request.route?.path;
    const routePath =
      typeof path === 'string' ? `${request.baseUrl}${path}` : '';
    const landlordPath = routePath.split('/landlord').pop() ?? '';

    if (role === MembershipRole.OWNER || role === MembershipRole.ADMIN) return true;

    if (role === MembershipRole.STAFF) {
      throw new ForbiddenException(
        'This legacy staff role has been restricted. Ask an owner or administrator to assign a specific role.',
      );
    }

    if (role === MembershipRole.ACCOUNTANT) {
      if (accountantRoutes.has(`${method} ${landlordPath}`)) return true;
      throw new ForbiddenException('Accountants can only view tenant payments');
    }

    if (role === MembershipRole.MAINTENANCE_STAFF) {
      if (!userId || typeof organisationId !== 'string') {
        throw new ForbiddenException('Maintenance assignment is required');
      }
      if (method === 'GET' && landlordPath === '/maintenance') return true;
      const requestParam = request.params.requestId;
      const requestId =
        typeof requestParam === 'string'
          ? requestParam
          : landlordPath.match(/^\/maintenance\/([0-9a-f-]+)$/i)?.[1];
      if (method === 'PATCH' && requestId) {
        const assignedRequest = await this.prisma.maintenanceRequest.findFirst({
          where: {
            id: requestId,
            assignedToUserId: userId,
            unit: { property: { organisationId } },
          },
          select: { id: true, status: true },
        });
        if (!assignedRequest) {
          throw new ForbiddenException('You can only update maintenance requests assigned to you');
        }
        const body = request.body as Record<string, unknown> | undefined;
        const transitions: Record<string, string[]> = {
          ASSIGNED: ['IN_PROGRESS'],
          IN_PROGRESS: ['COMPLETION_REPORTED'],
        };
        const allowedKeys = new Set([
          'status',
          'resolutionNotes',
          'completionPhotoFileIds',
        ]);
        if (
          !body ||
          Object.keys(body).some((key) => !allowedKeys.has(key)) ||
          !transitions[assignedRequest.status]?.includes(String(body.status)) ||
          body.status === 'COMPLETION_REPORTED' &&
            (typeof body.resolutionNotes !== 'string' ||
              body.resolutionNotes.trim().length < 2) ||
          body.completionPhotoFileIds !== undefined &&
            (!Array.isArray(body.completionPhotoFileIds) ||
              body.completionPhotoFileIds.length > 6 ||
              body.completionPhotoFileIds.some((fileId) => typeof fileId !== 'string'))
        ) {
          throw new ForbiddenException('Maintenance staff may only start assigned work or report its completion');
        }
        return true;
      }
      throw new ForbiddenException('Maintenance staff can access assigned maintenance requests only');
    }

    if (role === MembershipRole.MANAGER) {
      if (
        (landlordPath.startsWith('/team') && method !== 'GET') ||
        landlordPath.startsWith('/subscription') ||
        landlordPath.startsWith('/settings') ||
        landlordPath.startsWith('/property-owners')
      ) {
        throw new ForbiddenException('Property managers cannot manage team access, billing, or organisation owners');
      }
      if (userId && typeof organisationId === 'string') {
        await this.assertManagerAssignments(
          request,
          landlordPath,
          organisationId,
          userId,
        );
      }
      return true;
    }

    throw new ForbiddenException('Your organisation role cannot access this workspace');
  }

  private async assertManagerAssignments(
    request: Request,
    path: string,
    organisationId: string,
    userId: string,
  ): Promise<void> {
    const method = request.method.toUpperCase();
    const assignedProperty = {
      organisationId,
      assignments: { some: { userId } },
    };
    const body = request.body as Record<string, unknown> | undefined;
    const ids = new Set<string>();
    for (const key of [
      'propertyId',
      'unitId',
      'tenantId',
      'tenancyId',
      'leaseId',
      'inspectionId',
      'chargeId',
      'rentChargeId',
      'depositId',
      'paymentId',
      'expenseId',
      'billId',
      'requestId',
      'noticeId',
    ]) {
      if (key === 'tenantId' && request.method === 'POST' && path === '/tenancies') {
        continue;
      }
      const value = request.params[key] ?? body?.[key];
      if (typeof value === 'string') ids.add(`${key}:${value}`);
    }
    if (Array.isArray(body?.allocations)) {
      for (const item of body.allocations) {
        if (
          item &&
          typeof item === 'object' &&
          'rentChargeId' in item &&
          typeof item.rentChargeId === 'string'
        ) {
          ids.add(`rentChargeId:${item.rentChargeId}`);
        }
      }
    }

    for (const entry of ids) {
      const [kind, id] = entry.split(':', 2);
      let permitted = false;
      switch (kind) {
        case 'propertyId':
          permitted = Boolean(
            await this.prisma.property.findFirst({
              where: { id, ...assignedProperty },
              select: { id: true },
            }),
          );
          break;
        case 'unitId':
          permitted = Boolean(
            await this.prisma.unit.findFirst({
              where: { id, property: assignedProperty },
              select: { id: true },
            }),
          );
          break;
        case 'tenantId':
          permitted = Boolean(
            await this.prisma.tenant.findFirst({
              where: {
                id,
                organisationId,
                tenancies: { some: { property: assignedProperty } },
              },
              select: { id: true },
            }),
          );
          break;
        case 'tenancyId':
          permitted = Boolean(
            await this.prisma.tenancy.findFirst({
              where: { id, property: assignedProperty },
              select: { id: true },
            }),
          );
          break;
        case 'leaseId':
          permitted = Boolean(
            await this.prisma.lease.findFirst({
              where: { id, tenancy: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
        case 'inspectionId':
          permitted = Boolean(
            await this.prisma.inspection.findFirst({
              where: { id, unit: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
        case 'chargeId':
        case 'rentChargeId':
          permitted = Boolean(
            await this.prisma.rentCharge.findFirst({
              where: { id, tenancy: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
        case 'depositId':
          permitted = Boolean(
            await this.prisma.deposit.findFirst({
              where: { id, tenancy: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
        case 'paymentId':
          permitted = Boolean(
            await this.prisma.payment.findFirst({
              where: {
                id,
                organisationId,
                allocations: {
                  some: {
                    rentCharge: {
                      tenancy: { property: assignedProperty },
                    },
                  },
                  every: {
                    rentCharge: {
                      tenancy: { property: assignedProperty },
                    },
                  },
                },
              },
              select: { id: true },
            }),
          );
          break;
        case 'expenseId':
          permitted = Boolean(
            await this.prisma.expense.findFirst({
              where: { id, property: assignedProperty },
              select: { id: true },
            }),
          );
          break;
        case 'billId':
          permitted = Boolean(
            await this.prisma.utilityBill.findFirst({
              where: { id, property: assignedProperty },
              select: { id: true },
            }),
          );
          break;
        case 'requestId':
          permitted = Boolean(
            await this.prisma.maintenanceRequest.findFirst({
              where: { id, unit: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
        case 'noticeId':
          permitted = Boolean(
            await this.prisma.notice.findFirst({
              where: { id, tenancy: { property: assignedProperty } },
              select: { id: true },
            }),
          );
          break;
      }
      if (!permitted) {
        throw new ForbiddenException('You can only access records for properties assigned to you');
      }
    }

    if (
      method === 'POST' &&
      (path === '/tenants' || path === '/properties') &&
      ids.size === 0
    ) return;
    if (method !== 'GET' && ids.size === 0) {
      throw new ForbiddenException('This operation requires an assigned property');
    }
  }
}
