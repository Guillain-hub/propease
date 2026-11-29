import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { MembershipRole } from '@prisma/client';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../database/prisma.service.js';
import { LandlordPermissionsGuard } from './landlord-permissions.guard.js';

function requestContext(request: Partial<Request>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('LandlordPermissionsGuard', () => {
  it('allows accountants to read tenant payments', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.ACCOUNTANT,
      params: { organisationId: 'org-1' },
      method: 'GET',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/rent/payments' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
  });

  it('rejects accountant payment changes and other financial routes', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.ACCOUNTANT,
      params: { organisationId: 'org-1' },
      method: 'POST',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/rent/payments' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).rejects.toThrow(
      'Accountants can only view tenant payments',
    );
    await expect(guard.canActivate(requestContext({
      ...request,
      method: 'GET',
      route: { path: '/reports/financial' },
    }))).rejects.toThrow('Accountants can only view tenant payments');
  });

  it('rejects legacy staff until assigned a specific role', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.STAFF,
      params: { organisationId: 'org-1' },
      method: 'GET',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/properties' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).rejects.toThrow(
      'This legacy staff role has been restricted',
    );
  });

  it('checks manager property assignments before allowing a mutation', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'property-1' });
    const guard = new LandlordPermissionsGuard({
      property: { findFirst },
    } as unknown as PrismaService);
    const request = {
      organisationRole: MembershipRole.MANAGER,
      user: { sub: 'manager-1' },
      params: { organisationId: 'org-1', propertyId: 'property-1' },
      method: 'PATCH',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/properties/:propertyId' },
      body: { name: 'Updated property' },
    } as unknown as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'property-1',
          organisationId: 'org-1',
          assignments: { some: { userId: 'manager-1' } },
        },
      }),
    );
  });

  it('rejects manager mutations for unassigned properties', async () => {
    const guard = new LandlordPermissionsGuard({
      property: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService);
    const request = {
      organisationRole: MembershipRole.MANAGER,
      user: { sub: 'manager-1' },
      params: { organisationId: 'org-1', propertyId: 'property-2' },
      method: 'PATCH',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/properties/:propertyId' },
      body: { name: 'Updated property' },
    } as unknown as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows managers to create properties', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.MANAGER,
      user: { sub: 'manager-1' },
      params: { organisationId: 'org-1' },
      method: 'POST',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/properties' },
      body: { name: 'Manager property' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
  });

  it('allows assigned maintenance staff to report completion with notes and photos', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'request-1',
      status: 'IN_PROGRESS',
    });
    const guard = new LandlordPermissionsGuard({
      maintenanceRequest: { findFirst },
    } as unknown as PrismaService);
    const request = {
      organisationRole: MembershipRole.MAINTENANCE_STAFF,
      user: { sub: 'technician-1' },
      params: { organisationId: 'org-1', requestId: 'request-1' },
      method: 'PATCH',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/maintenance/:requestId' },
      body: {
        status: 'COMPLETION_REPORTED',
        resolutionNotes: 'Replaced the damaged tap.',
        completionPhotoFileIds: ['file-1'],
      },
    } as unknown as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'request-1',
          assignedToUserId: 'technician-1',
        }),
      }),
    );
  });

  it('does not allow maintenance staff to verify and close their own work', async () => {
    const guard = new LandlordPermissionsGuard({
      maintenanceRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'request-1',
          status: 'IN_PROGRESS',
        }),
      },
    } as unknown as PrismaService);
    const request = {
      organisationRole: MembershipRole.MAINTENANCE_STAFF,
      user: { sub: 'technician-1' },
      params: { organisationId: 'org-1', requestId: 'request-1' },
      method: 'PATCH',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/maintenance/:requestId' },
      body: {
        status: 'COMPLETED',
        resolutionNotes: 'Finished.',
      },
    } as unknown as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).rejects.toThrow(
      'Maintenance staff may only start assigned work or report its completion',
    );
  });

  it('allows managers to access assigned expense records', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.MANAGER,
      user: { sub: 'manager-1' },
      params: { organisationId: 'org-1' },
      method: 'GET',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/expenses' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
  });

  it('allows managers to read team data but not change membership roles', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.MANAGER,
      user: { sub: 'manager-1' },
      params: { organisationId: 'org-1', memberId: 'member-1' },
      method: 'GET',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/team' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
    await expect(guard.canActivate(requestContext({
      ...request,
      method: 'PATCH',
      route: { path: '/team/:memberId' },
    }))).rejects.toThrow(
      'Property managers cannot manage team access, billing, or organisation owners',
    );
  });

  it('allows administrators to manage team membership routes', async () => {
    const guard = new LandlordPermissionsGuard({} as PrismaService);
    const request = {
      organisationRole: MembershipRole.ADMIN,
      params: { organisationId: 'org-1', memberId: 'member-1' },
      method: 'DELETE',
      baseUrl: '/api/v1/organisations/org-1/landlord',
      route: { path: '/team/:memberId' },
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
  });
});
