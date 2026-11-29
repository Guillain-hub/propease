import { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../database/prisma.service.js';
import { LandlordSubscriptionGuard } from './landlord-subscription.guard.js';

function requestContext(request: Partial<Request>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('LandlordSubscriptionGuard', () => {
  it('allows requests without checking subscriptions while enforcement is disabled', async () => {
    const findUnique = vi.fn();
    const guard = new LandlordSubscriptionGuard({
      subscription: { findUnique },
    } as unknown as PrismaService);
    const request = {
      params: { organisationId: 'org-1' },
      path: '/organisations/org-1/landlord/properties',
      method: 'POST',
    } as Partial<Request>;

    await expect(guard.canActivate(requestContext(request))).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
