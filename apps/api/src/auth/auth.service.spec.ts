import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  AuthProvider,
  EmailLoginCodePurpose,
  MembershipStatus,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHmac } from 'node:crypto';
import { validate } from 'class-validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import { CompleteOnboardingDto } from './dto/complete-onboarding.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { AuthService } from './auth.service.js';

function makeService(user: unknown, resetToken: unknown = null) {
  const tokenRecord = { id: 'reset-token-1', userId: 'user-1' };
  const transaction = {
    emailLoginCode: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({ id: 'login-code-1' }),
    },
    passwordResetToken: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: tokenRecord.id }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
      create: vi.fn().mockResolvedValue(user),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    userAuthProvider: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    tenant: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn() },
    organisation: {
      findMany: vi.fn().mockResolvedValue([{ id: 'org-1' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    organisationInvitation: { findFirst: vi.fn(), updateMany: vi.fn() },
    organisationMember: { upsert: vi.fn() },
    propertyAssignment: { deleteMany: vi.fn(), createMany: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    authSession: {
      create: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue(user) },
    passwordResetToken: {
      findFirst: vi.fn().mockResolvedValue(resetToken),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  };
  const configValues: Record<string, string> = {
    AWS_REGION: 'us-east-1',
    EMAIL_FROM_ADDRESS: 'security@example.com',
    APP_ORIGINS: 'https://app.example.com',
  };
  const config = {
    get: (key: string) => configValues[key],
    getOrThrow: (key: string) => {
      const value = configValues[key];
      if (!value) throw new Error(`${key} is required`);
      return value;
    },
  };
  const send = vi.fn().mockResolvedValue(undefined);
  const service = new AuthService(
    prisma as unknown as PrismaService,
    {} as JwtService,
    config as ConfigService,
    { send } as unknown as EmailService,
  );
  return { service, prisma, transaction, send };
}

describe('ChangePasswordDto', () => {
  it('accepts an eight-character new password and rejects shorter values', async () => {
    const accepted = Object.assign(new ChangePasswordDto(), {
      currentPassword: 'current-password',
      newPassword: '12345678',
    });
    const rejected = Object.assign(new ChangePasswordDto(), {
      currentPassword: 'current-password',
      newPassword: '1234567',
    });

    await expect(validate(accepted)).resolves.toHaveLength(0);
    await expect(validate(rejected)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'newPassword' }),
      ]),
    );
  });
});

describe('Auth onboarding DTOs', () => {
  it('accepts registration before organisation details are collected', async () => {
    const input = Object.assign(new RegisterDto(), {
      name: 'New landlord',
      email: 'new@example.com',
      password: 'a-secure-password',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });

  it('requires company details and supported onboarding currencies', async () => {
    const missingCompanyName = Object.assign(new CompleteOnboardingDto(), {
      accountType: 'company',
      telephone: '+250788123456',
      country: 'RW',
      currency: 'RWF',
    });
    const unsupportedCurrency = Object.assign(new CompleteOnboardingDto(), {
      accountType: 'company',
      organisationName: 'North Homes',
      telephone: '+250788123456',
      country: 'RW',
      currency: 'CAD',
    });

    await expect(validate(missingCompanyName)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'organisationName' }),
      ]),
    );
    await expect(validate(unsupportedCurrency)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'currency' }),
      ]),
    );
  });
});

describe('AuthService password recovery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the same response for an unknown account without sending mail', async () => {
    const { service, send } = makeService(null);

    const result = await service.requestPasswordReset({
      email: 'unknown@example.com',
    });

    expect(result.message).toMatch(/if an active account exists/i);
    expect(send).not.toHaveBeenCalled();
  });

  it('stores only a hash and emails a one-hour reset link', async () => {
    const user = { id: 'user-1', email: 'owner@example.com', status: 'ACTIVE' };
    const { service, transaction, send } = makeService(user);

    const result = await service.requestPasswordReset({
      email: ' OWNER@example.com ',
    });

    expect(result.message).toMatch(/if an active account exists/i);
    expect(transaction.passwordResetToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: user.id,
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
        }),
      }),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][2]).toContain(
      'https://app.example.com/reset-password?token=',
    );
  });

  it('rejects invalid or expired reset links', async () => {
    const { service, prisma } = makeService(null, null);

    await expect(
      service.resetPassword('a'.repeat(64), 'a-secure-password'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('changes the password and revokes existing sessions atomically', async () => {
    const resetToken = {
      id: 'reset-token-1',
      userId: 'user-1',
      user: { email: 'owner@example.com' },
    };
    const { service, transaction, send } = makeService(null, resetToken);

    await expect(
      service.resetPassword('a'.repeat(64), 'a-secure-password'),
    ).resolves.toMatchObject({ message: expect.stringMatching(/reset/i) });

    expect(transaction.passwordResetToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: resetToken.id, usedAt: null }),
      }),
    );
    expect(transaction.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: resetToken.userId },
        data: expect.objectContaining({ passwordHash: expect.any(String) }),
      }),
    );
    expect(transaction.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: resetToken.userId, revokedAt: null },
      }),
    );
    expect(send).toHaveBeenCalledWith(
      resetToken.user.email,
      'Your PropEase password has changed',
      expect.stringContaining('changed successfully'),
    );
  });
});

describe('AuthService password changes', () => {
  it('rejects mismatched tenant password confirmation before updating the account', async () => {
    const { service, prisma } = makeService(null);

    await expect(
      service.setupTenantPassword(
        'tenant-user-1',
        'a-secure-tenant-password',
        'a-different-tenant-password',
      ),
    ).rejects.toThrow('Password confirmation does not match');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('lets an email-code-only tenant create a password once', async () => {
    const user = {
      id: 'tenant-user-1',
      email: 'tenant@example.com',
      status: 'ACTIVE',
      passwordHash: 'google-only-password-hash',
      authProviders: [{ provider: AuthProvider.EMAIL_OTP }],
      tenantProfile: {
        archivedAt: null,
        tenancies: [{ id: 'tenancy-1' }],
      },
    };
    const transaction = {
      user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      userAuthProvider: { upsert: vi.fn().mockResolvedValue({}) },
      organisation: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.setupTenantPassword(
        user.id,
        'a-secure-tenant-password',
        'a-secure-tenant-password',
      ),
    ).resolves.toEqual({ message: 'Tenant password set successfully' });
    expect(transaction.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: user.id,
          status: 'ACTIVE',
          passwordHash: user.passwordHash,
        },
        data: { passwordHash: expect.any(String) },
      }),
    );
    expect(transaction.userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          provider: AuthProvider.EMAIL_PASSWORD,
          providerEmail: user.email,
        }),
      }),
    );
  });

  it('rejects an incorrect current password without updating the account', async () => {
    const user = {
      id: 'user-1',
      passwordHash: await bcrypt.hash('correct-current-password', 4),
    };
    const { service, transaction } = makeService(user);

    await expect(
      service.changePassword(
        'user-1',
        'session-1',
        'incorrect-current-password',
        'a-secure-new-password',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
  });

  it('updates the password and preserves only the current authenticated session', async () => {
    const user = {
      id: 'user-1',
      passwordHash: await bcrypt.hash('correct-current-password', 4),
    };
    const { service, transaction } = makeService(user);

    await expect(
      service.changePassword(
        'user-1',
        'session-1',
        'correct-current-password',
        'a-secure-new-password',
      ),
    ).resolves.toEqual({ message: 'Password updated successfully' });
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', passwordHash: user.passwordHash },
      data: { passwordHash: expect.any(String) },
    });
    expect(transaction.authSession.updateMany).toHaveBeenLastCalledWith({
      where: { userId: 'user-1', id: { not: 'session-1' }, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organisationId: 'org-1',
        userId: 'user-1',
        action: 'account.password_updated',
        entityType: 'user',
        entityId: 'user-1',
      }),
    });
  });
});

describe('AuthService account profile updates', () => {
  it('normalizes profile fields and appends an audit entry for each active workspace', async () => {
    const { service, transaction } = makeService({ id: 'user-1' });
    transaction.organisation.findMany.mockResolvedValue([
      { id: 'org-1' },
      { id: 'org-2' },
    ]);

    await expect(
      service.updateAccountProfile('user-1', {
        name: '  Jordan Lee  ',
        email: ' JORDAN@EXAMPLE.COM ',
        phone: ' +250 700 000 000 ',
        idOrPassportNumber: ' ID-12345 ',
        idPlaceOfIssue: ' Kigali, Rwanda ',
      }),
    ).resolves.toEqual({ message: 'Profile updated successfully' });

    expect(transaction.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        name: 'Jordan Lee',
        email: 'jordan@example.com',
        phone: '+250 700 000 000',
        idOrPassportNumber: 'ID-12345',
        idPlaceOfIssue: 'Kigali, Rwanda',
      },
    });
    expect(transaction.organisation.updateMany).toHaveBeenCalledWith({
      where: { ownerUserId: 'user-1', type: 'LANDLORD' },
      data: {
        landlordLegalName: 'Jordan Lee',
        landlordTel: '+250 700 000 000',
        landlordId: 'ID-12345',
        landlordIdPlace: 'Kigali, Rwanda',
      },
    });
    expect(transaction.userAuthProvider.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', provider: AuthProvider.EMAIL_PASSWORD },
      data: { providerEmail: 'jordan@example.com' },
    });
    expect(transaction.auditLog.create).toHaveBeenCalledTimes(2);
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organisationId: 'org-1',
        action: 'account.profile_updated',
        metadata: {
          fields: [
            'name',
            'email',
            'phone',
            'idOrPassportNumber',
            'idPlaceOfIssue',
          ],
        },
      }),
    });
  });
});

describe('AuthService email and password login', () => {
  it('authenticates the account, records the provider, and starts a session', async () => {
    const user = {
      id: 'user-1',
      name: 'Owner User',
      email: 'owner@example.com',
      passwordHash: await bcrypt.hash('correct-password', 4),
      status: 'ACTIVE',
    };
    const transaction = {
      userAuthProvider: { upsert: vi.fn().mockResolvedValue({}) },
      user: { update: vi.fn().mockResolvedValue({}) },
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
      {
        getOrThrow: (key: string) => `${key}-test-secret`,
      } as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.login({ email: user.email, password: 'correct-password' }),
    ).resolves.toMatchObject({ user: { id: user.id, email: user.email } });
    expect(transaction.userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          provider: AuthProvider.EMAIL_PASSWORD,
          providerEmail: user.email,
        }),
      }),
    );
    expect(transaction.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: user.id },
        data: { lastLoginAt: expect.any(Date) },
      }),
    );
    expect(transaction.authSession.create).toHaveBeenCalledOnce();
  });

  it('uses the same credential error for unknown accounts and wrong passwords', async () => {
    const existing = {
      id: 'user-1',
      name: 'Account User',
      email: 'owner@example.com',
      passwordHash: await bcrypt.hash('correct-password', 4),
      status: 'ACTIVE',
    };
    const existingAccount = makeService(existing).service;
    const unknownAccount = makeService(null).service;

    await expect(
      existingAccount.login({ email: existing.email, password: 'wrong-password' }),
    ).rejects.toThrow('Email or password is incorrect');
    await expect(
      unknownAccount.login({ email: existing.email, password: 'wrong-password' }),
    ).rejects.toThrow('Email or password is incorrect');
  });
});

describe('AuthService account profile', () => {
  it('returns verification, provider, tenant, and organization role data from the account', async () => {
    const emailVerifiedAt = new Date('2026-01-02T03:04:05.000Z');
    const lastLoginAt = new Date('2026-02-03T04:05:06.000Z');
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          name: 'Manager User',
          email: 'manager@example.com',
          onboardingCompleted: true,
          status: 'ACTIVE',
          emailVerifiedAt,
          lastLoginAt,
          authProviders: [
            { provider: AuthProvider.EMAIL_PASSWORD },
            { provider: AuthProvider.GOOGLE },
          ],
          memberships: [
            {
              organisationId: 'organisation-1',
              role: 'MANAGER',
              status: MembershipStatus.ACTIVE,
              organisation: {
                name: 'North Homes',
                type: 'PROPERTY_MANAGEMENT_COMPANY',
              },
            },
          ],
          ownedOrganisations: [],
          tenantProfile: {
            archivedAt: null,
            tenancies: [{ id: 'tenancy-1' }],
          },
        }),
      },
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(service.getUser('user-1')).resolves.toMatchObject({
      emailVerifiedAt,
      lastLoginAt,
      providers: [AuthProvider.EMAIL_PASSWORD, AuthProvider.GOOGLE],
      memberships: [
        {
          organisationId: 'organisation-1',
          organisationName: 'North Homes',
          role: 'MANAGER',
        },
      ],
      hasTenantAccess: true,
    });
  });

  it('marks incomplete invited accounts as pending without granting active memberships', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          name: 'Invited User',
          email: 'invited@example.com',
          onboardingCompleted: false,
          status: 'ACTIVE',
          authProviders: [],
          memberships: [
            {
              organisationId: 'organisation-1',
              role: 'MANAGER',
              status: MembershipStatus.INVITED,
              organisation: {
                name: 'North Homes',
                type: 'PROPERTY_MANAGEMENT_COMPANY',
              },
            },
          ],
          ownedOrganisations: [],
          tenantProfile: null,
        }),
      },
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(service.getUser('user-1')).resolves.toMatchObject({
      pendingInvitation: true,
      memberships: [],
    });
  });
});

describe('AuthService account onboarding', () => {
  it('creates a landlord workspace with the submitted identity details', async () => {
    const profile = {
      id: 'user-1',
      name: 'Aline Landlord',
      email: 'aline@example.com',
      phone: '+250788123456',
      onboardingCompleted: true,
      status: 'ACTIVE',
      emailVerifiedAt: null,
      lastLoginAt: null,
      authProviders: [{ provider: AuthProvider.EMAIL_PASSWORD }],
      memberships: [
        {
          organisationId: 'organisation-1',
          role: 'OWNER',
          status: MembershipStatus.ACTIVE,
          organisation: { name: 'Aline Landlord', type: 'LANDLORD' },
        },
      ],
      ownedOrganisations: [],
      tenantProfile: null,
    };
    const transaction = {
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn(),
      },
      organisationMember: { findFirst: vi.fn().mockResolvedValue(null) },
      organisation: {
        create: vi.fn().mockResolvedValue({ id: 'organisation-1' }),
      },
      plan: { findUnique: vi.fn().mockResolvedValue({ id: 'free-trial' }) },
      subscription: {
        findUnique: vi.fn().mockResolvedValue(null),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ ...profile, onboardingCompleted: false })
          .mockResolvedValueOnce(profile),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.completeOnboarding('user-1', {
        accountType: 'landlord',
        legalLandlordName: 'Aline Landlord',
        idOrPassportNumber: 'ID-12345',
        idPlaceOfIssue: 'Kigali, Rwanda',
        telephone: '+250788123456',
        landlordApprovalEmail: 'leases@example.com',
        landlordPaymentMethod: 'MOBILE_MONEY',
        landlordBankName: 'Mobile Money',
        landlordBankAccount: '+250788123456',
        landlordBankAccountOwner: 'Aline Landlord',
        country: 'RW',
        currency: 'RWF',
      }),
    ).resolves.toMatchObject({ user: { onboardingCompleted: true } });

    expect(transaction.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-1',
          status: 'ACTIVE',
          onboardingCompleted: false,
        },
        data: expect.objectContaining({
          name: 'Aline Landlord',
          phone: '+250788123456',
          onboardingCompleted: true,
        }),
      }),
    );
    expect(transaction.organisation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Aline Landlord',
          type: 'LANDLORD',
          country: 'RW',
          currency: 'RWF',
          landlordLegalName: 'Aline Landlord',
          landlordId: 'ID-12345',
          landlordIdPlace: 'Kigali, Rwanda',
          landlordTel: '+250788123456',
          landlordApprovalEmail: 'leases@example.com',
          landlordPaymentMethod: 'MOBILE_MONEY',
          landlordBankName: 'Mobile Money',
          landlordBankAccount: '+250788123456',
          landlordBankAccountOwner: 'Aline Landlord',
          members: {
            create: expect.objectContaining({
              userId: 'user-1',
              role: 'OWNER',
              status: 'ACTIVE',
            }),
          },
        }),
      }),
    );
    expect(transaction.subscription.createMany).toHaveBeenCalledOnce();
  });

  it('keeps company onboarding free of one landlord’s reusable profile details', async () => {
    const profile = {
      id: 'user-1',
      name: 'Manager User',
      email: 'manager@example.com',
      phone: '+250788123456',
      onboardingCompleted: true,
      status: 'ACTIVE',
      emailVerifiedAt: null,
      lastLoginAt: null,
      authProviders: [],
      memberships: [
        {
          organisationId: 'organisation-1',
          role: 'OWNER',
          status: MembershipStatus.ACTIVE,
          organisation: {
            name: 'North Homes',
            type: 'PROPERTY_MANAGEMENT_COMPANY',
          },
        },
      ],
      ownedOrganisations: [],
      tenantProfile: null,
    };
    const transaction = {
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      organisationMember: { findFirst: vi.fn().mockResolvedValue(null) },
      organisation: {
        create: vi.fn().mockResolvedValue({ id: 'organisation-1' }),
      },
      plan: { findUnique: vi.fn().mockResolvedValue({ id: 'free-trial' }) },
      subscription: {
        findUnique: vi.fn().mockResolvedValue(null),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ ...profile, onboardingCompleted: false })
          .mockResolvedValueOnce(profile),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await service.completeOnboarding('user-1', {
      accountType: 'company',
      organisationName: 'North Homes',
      telephone: '+250788123456',
      legalLandlordName: 'Owner One',
      landlordBankAccount: '123456789',
      country: 'RW',
      currency: 'RWF',
    });

    expect(transaction.organisation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'North Homes',
          type: 'PROPERTY_MANAGEMENT_COMPANY',
          landlordTel: '+250788123456',
          landlordLegalName: null,
          landlordId: null,
          landlordIdPlace: null,
          landlordApprovalEmail: null,
          landlordPaymentMethod: null,
          landlordBankName: null,
          landlordBankAccount: null,
          landlordBankAccountOwner: null,
        }),
      }),
    );
  });

  it('rejects a concurrent onboarding completion before creating a second workspace', async () => {
    const transaction = {
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findUnique: vi.fn().mockResolvedValue({
          status: 'ACTIVE',
          onboardingCompleted: true,
        }),
      },
      organisationMember: { findFirst: vi.fn().mockResolvedValue(null) },
      organisation: { create: vi.fn() },
    };
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          name: 'Aline Landlord',
          email: 'aline@example.com',
          onboardingCompleted: false,
        }),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.completeOnboarding('user-1', {
        accountType: 'company',
        organisationName: 'North Homes',
        telephone: '+250788123456',
        country: 'RW',
        currency: 'RWF',
      }),
    ).rejects.toThrow('Onboarding has already been completed');
    expect(transaction.organisation.create).not.toHaveBeenCalled();
  });
});

describe('AuthService unified email code login', () => {
  const email = 'account@example.com';
  const secret = 'email-login-test-secret';
  const genericResponse = {
    message:
      'If an account exists or is eligible for sign-in with this email, a verification code has been sent.',
  };

  function makeConfig() {
    return {
      get: () => undefined,
      getOrThrow: () => secret,
    } as ConfigService;
  }

  it('sends a five-minute hashed code for an existing account', async () => {
    const emailSend = vi.fn().mockResolvedValue(undefined);
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'challenge-1' }),
    };
    const transaction = {
      emailLoginCode,
      user: { update: vi.fn(), updateMany: vi.fn() },
      authSession: { create: vi.fn() },
    };
    const prisma = {
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1', status: 'ACTIVE' }) },
      emailLoginCode,
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      makeConfig(),
      { send: emailSend } as unknown as EmailService,
    );

    const startedAt = Date.now();
    await expect(service.requestEmailLoginCode(` ${email.toUpperCase()} `))
      .resolves.toEqual(genericResponse);

    const emailBody = emailSend.mock.calls[0][2] as string;
    const code = emailBody.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeDefined();
    expect(emailSend).toHaveBeenCalledWith(
      email,
      'Your PropEase verification code',
      expect.stringContaining('expires in 5 minutes'),
    );
    const createdCode = emailLoginCode.create.mock.calls[0][0].data;
    expect(createdCode.email).toBe(email);
    expect(createdCode.codeHash).toBe(
      createHmac('sha256', secret).update(`${email}:${code}`).digest('hex'),
    );
    expect(createdCode.expiresAt.getTime()).toBeGreaterThanOrEqual(
      startedAt + 5 * 60 * 1000,
    );
    expect(createdCode.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 5 * 60 * 1000,
    );
  });

  it('returns a neutral response without sending mail when the account is unknown', async () => {
    const emailSend = vi.fn();
    const prisma = {
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      makeConfig(),
      { send: emailSend } as unknown as EmailService,
    );

    await expect(service.requestEmailLoginCode(email)).resolves.toEqual(genericResponse);
    expect(emailSend).not.toHaveBeenCalled();
  });

  it('authenticates an existing user and consumes a valid code once', async () => {
    const code = '123456';
    const challenge = {
      id: 'challenge-1',
      purpose: EmailLoginCodePurpose.SIGN_IN,
      googleSubject: null,
      invitationId: null,
      tenantFlow: false,
      codeHash: createHmac('sha256', secret).update(`${email}:${code}`).digest('hex'),
    };
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValueOnce(challenge).mockResolvedValueOnce(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const transaction = {
      emailLoginCode,
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          name: 'Account User',
          email,
          status: 'ACTIVE',
        }),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      userAuthProvider: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      emailLoginCode,
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
      makeConfig(),
      {} as EmailService,
    );

    await expect(service.verifyEmailLoginCode(email, code))
      .resolves.toMatchObject({ user: { id: 'user-1', email } });
    expect(prisma.$transaction).toHaveBeenNthCalledWith(
      1,
      expect.any(Function),
      { maxWait: 10_000, timeout: 20_000 },
    );
    await expect(service.verifyEmailLoginCode(email, code))
      .rejects.toThrow('The verification code is invalid or expired');
    expect(transaction.emailLoginCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'challenge-1', consumedAt: null }),
        data: { consumedAt: expect.any(Date) },
      }),
    );
    expect(transaction.userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'user-1',
          provider: AuthProvider.EMAIL_OTP,
        }),
      }),
    );
    expect(transaction.authSession.create).toHaveBeenCalledOnce();
  });

  it('rejects tenant code login when the account has no eligible tenancy', async () => {
    const code = '123456';
    const challenge = {
      id: 'challenge-landlord',
      purpose: EmailLoginCodePurpose.SIGN_IN,
      googleSubject: null,
      invitationId: null,
      tenantFlow: false,
      codeHash: createHmac('sha256', secret).update(`${email}:${code}`).digest('hex'),
    };
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValue(challenge),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const transaction = {
      emailLoginCode,
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'landlord-1',
          name: 'Landlord User',
          email,
          status: 'ACTIVE',
        }),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
      userAuthProvider: { upsert: vi.fn() },
      authSession: { create: vi.fn() },
    };
    const prisma = {
      emailLoginCode,
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn() } as unknown as JwtService,
      makeConfig(),
      {} as EmailService,
    );

    await expect(service.verifyEmailLoginCode(email, code, true))
      .rejects.toThrow('The verification code is invalid or expired');
    expect(transaction.userAuthProvider.upsert).not.toHaveBeenCalled();
    expect(transaction.authSession.create).not.toHaveBeenCalled();
  });

  it('creates one tenant account only for an eligible unlinked tenancy', async () => {
    const code = '123456';
    const challenge = {
      id: 'challenge-tenant',
      purpose: EmailLoginCodePurpose.SIGN_IN,
      googleSubject: null,
      invitationId: null,
      tenantFlow: false,
      codeHash: createHmac('sha256', secret).update(`${email}:${code}`).digest('hex'),
    };
    const tenant = {
      id: 'tenant-1',
      userId: null,
      legalName: 'Tenant User',
      phone: '+250711111111',
    };
    const transaction = {
      emailLoginCode: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      tenant: {
        findMany: vi.fn().mockResolvedValue([tenant]),
        findUnique: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'user-tenant',
          name: tenant.legalName,
          email,
          status: 'ACTIVE',
        }),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      leaseAgreementSnapshot: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      userAuthProvider: { upsert: vi.fn().mockResolvedValue({}) },
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      emailLoginCode: { findFirst: vi.fn().mockResolvedValue(challenge) },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
      makeConfig(),
      {} as EmailService,
    );

    await expect(service.verifyEmailLoginCode(email, code))
      .resolves.toMatchObject({ user: { id: 'user-tenant', email } });
    expect(transaction.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: tenant.legalName,
          email,
          passwordHash: expect.any(String),
          emailVerifiedAt: expect.any(Date),
        }),
      }),
    );
    expect(transaction.tenant.updateMany).toHaveBeenCalledWith({
      where: { id: tenant.id, userId: null, archivedAt: null },
      data: { userId: 'user-tenant' },
    });
    expect(transaction.user.update).toHaveBeenCalledWith({
      where: { id: 'user-tenant' },
      data: expect.objectContaining({
        name: 'Tenant User',
        phone: '+250711111111',
        role: 'TENANT',
        onboardingCompleted: true,
      }),
    });
    expect(transaction.userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'user-tenant',
          provider: AuthProvider.EMAIL_OTP,
        }),
      }),
    );
  });

  it('counts an incorrect code attempt without creating a session', async () => {
    const challenge = {
      id: 'challenge-1',
      codeHash: createHmac('sha256', secret).update(`${email}:123456`).digest('hex'),
    };
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValue(challenge),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = { emailLoginCode };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      makeConfig(),
      {} as EmailService,
    );

    await expect(service.verifyEmailLoginCode(email, '654321'))
      .rejects.toThrow('The verification code is invalid or expired');
    expect(emailLoginCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'challenge-1', attempts: { lt: 5 } }),
        data: { attempts: { increment: 1 } },
      }),
    );
  });

  it('links Google to an existing account only after email-code verification', async () => {
    const code = '123456';
    const challenge = {
      id: 'challenge-1',
      purpose: EmailLoginCodePurpose.GOOGLE_LINK,
      googleSubject: 'google-subject-1',
      invitationId: null,
      tenantFlow: false,
      codeHash: createHmac('sha256', secret).update(`${email}:${code}`).digest('hex'),
    };
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValue(challenge),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const userAuthProvider = {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    };
    const transaction = {
      emailLoginCode,
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          name: 'Account User',
          email,
          status: 'ACTIVE',
        }),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      userAuthProvider,
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      emailLoginCode,
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
      makeConfig(),
      {} as EmailService,
    );

    await expect(service.verifyEmailLoginCode(email, code))
      .resolves.toMatchObject({ user: { id: 'user-1', email } });
    expect(userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'user-1',
          provider: AuthProvider.GOOGLE,
          providerSubject: 'google-subject-1',
        }),
      }),
    );
    expect(transaction.authSession.create).toHaveBeenCalledOnce();
  });
});

describe('AuthService invitation registration', () => {
  it('creates new public accounts without a workspace until onboarding completes', async () => {
    const createdUser = {
      id: 'user-2',
      name: 'New landlord',
      email: 'new@example.com',
    };
    const transaction = {
      user: {
        create: vi.fn().mockResolvedValue(createdUser),
        update: vi.fn().mockResolvedValue({}),
      },
      userAuthProvider: {
        upsert: vi.fn().mockResolvedValue({}),
      },
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
      {
        getOrThrow: (key: string) => `${key}-test-secret`,
      } as ConfigService,
      {} as EmailService,
    );

    await service.register({
      name: createdUser.name,
      email: createdUser.email,
      password: 'a-secure-password',
    });

    expect(transaction.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: createdUser.email,
          onboardingCompleted: false,
        }),
      }),
    );
    expect(transaction.user.update).toHaveBeenCalledOnce();
    expect(transaction.authSession.create).toHaveBeenCalledOnce();
  });

  it('keeps new invitees inactive until account setup is complete', async () => {
    const invitation = {
      id: 'invitation-1',
      organisationId: 'organisation-1',
      role: 'MANAGER',
      propertyIds: ['property-1'],
    };
    const createdUser = {
      id: 'user-2',
      name: 'New manager',
      email: 'manager@example.com',
    };
    const transaction = {
      organisationInvitation: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        create: vi.fn().mockResolvedValue(createdUser),
        update: vi.fn(),
      },
      userAuthProvider: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      organisationMember: { create: vi.fn().mockResolvedValue({}) },
      propertyAssignment: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      authSession: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      organisationInvitation: {
        findFirst: vi.fn().mockResolvedValue(invitation),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const config = {
      get: vi.fn(),
      getOrThrow: vi.fn((key: string) => `${key}-test-secret`),
    };
    const jwt = { signAsync: vi.fn().mockResolvedValue('signed-token') };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
      { send: vi.fn() } as unknown as EmailService,
    );

    await service.register({
      name: createdUser.name,
      email: createdUser.email,
      password: 'a-secure-password',
      invitationToken: 'a'.repeat(64),
    });

    expect(prisma.organisationInvitation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          email: createdUser.email,
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          acceptedAt: null,
        }),
      }),
    );
    expect(
      transaction.organisationInvitation.updateMany,
    ).toHaveBeenCalledOnce();
    expect(transaction.organisationMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organisationId: invitation.organisationId,
          userId: createdUser.id,
          role: invitation.role,
          status: 'INVITED',
        }),
      }),
    );
    expect(transaction.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ onboardingCompleted: false }),
      }),
    );
    expect(transaction.propertyAssignment.createMany).not.toHaveBeenCalled();
    expect(transaction.auditLog.create).not.toHaveBeenCalled();
    expect(transaction.userAuthProvider.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          provider: AuthProvider.EMAIL_PASSWORD,
        }),
      }),
    );
    expect(transaction.authSession.create).toHaveBeenCalledOnce();
  });

  it('saves the invitee profile and password before activating workspace access', async () => {
    const finalProfile = {
      id: 'user-2',
      name: 'New manager',
      email: 'manager@example.com',
      phone: '+250788123456',
      idOrPassportNumber: null,
      idPlaceOfIssue: null,
      role: 'MANAGER',
      onboardingCompleted: true,
      status: 'ACTIVE',
      emailVerifiedAt: null,
      lastLoginAt: null,
      authProviders: [{ provider: AuthProvider.EMAIL_PASSWORD }],
      memberships: [
        {
          organisationId: 'organisation-1',
          role: 'MANAGER',
          status: 'ACTIVE',
          organisation: {
            name: 'North Homes',
            type: 'PROPERTY_MANAGEMENT_COMPANY',
            country: 'RW',
            currency: 'RWF',
          },
        },
      ],
      ownedOrganisations: [],
      tenantProfile: null,
    };
    const memberUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const transaction = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-2',
          email: 'manager@example.com',
          status: 'ACTIVE',
          onboardingCompleted: false,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      organisationMember: {
        findMany: vi.fn().mockResolvedValue([
          { organisationId: 'organisation-1' },
        ]),
        updateMany: memberUpdate,
      },
      organisationInvitation: {
        findFirst: vi.fn().mockResolvedValue({ propertyIds: ['property-1'] }),
      },
      propertyAssignment: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(finalProfile) },
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.completeInvitationSetup('user-2', {
        name: 'New manager',
        telephone: '+250788123456',
        newPassword: 'a-secure-password',
        confirmPassword: 'a-secure-password',
      }),
    ).resolves.toMatchObject({
      user: {
        name: 'New manager',
        phone: '+250788123456',
        onboardingCompleted: true,
        pendingInvitation: false,
      },
    });

    expect(transaction.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-2',
          status: 'ACTIVE',
          onboardingCompleted: false,
        },
        data: expect.objectContaining({
          name: 'New manager',
          phone: '+250788123456',
          onboardingCompleted: true,
        }),
      }),
    );
    const storedHash = transaction.user.updateMany.mock.calls[0][0].data.passwordHash;
    expect(storedHash).not.toBe('a-secure-password');
    expect(storedHash).toMatch(/^\$2[aby]\$12\$/);
    expect(memberUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organisationId: 'organisation-1',
          userId: 'user-2',
          status: MembershipStatus.INVITED,
        },
        data: expect.objectContaining({ status: MembershipStatus.ACTIVE }),
      }),
    );
    expect(transaction.propertyAssignment.createMany).toHaveBeenCalledWith({
      data: [{ propertyId: 'property-1', userId: 'user-2' }],
    });
  });
});

describe('AuthService Google OAuth', () => {
  it('uses silent Google sign-in for login and account selection for registration', async () => {
    const configValues: Record<string, string> = {
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      GOOGLE_REDIRECT_URI:
        'http://localhost:4000/api/v1/auth/google/callback',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
    };
    const config = {
      get: (key: string) => configValues[key],
      getOrThrow: (key: string) => {
        const value = configValues[key];
        if (!value) throw new Error(`${key} is required`);
        return value;
      },
    };
    const jwt = new JwtService({});
    const service = new AuthService(
      {} as PrismaService,
      jwt,
      config as ConfigService,
      {} as EmailService,
    );

    const result = await service.createGoogleAuthorizationUrl({
      flow: 'register',
      name: 'New landlord',
      organisationName: 'North Homes',
      organisationType: 'LANDLORD',
    });
    const authorizationUrl = new URL(result.authorizationUrl);
    const state = await jwt.verifyAsync<{
      state: string;
      nonce: string;
      purpose: string;
      organisationName: string;
    }>(result.stateCookie, {
      secret: configValues.JWT_ACCESS_SECRET,
      issuer: 'propease-api',
      audience: 'propease-google-oauth',
    });

    expect(authorizationUrl.origin).toBe('https://accounts.google.com');
    expect(authorizationUrl.searchParams.get('client_id')).toBe(
      configValues.GOOGLE_CLIENT_ID,
    );
    expect(authorizationUrl.searchParams.get('state')).toBe(state.state);
    expect(authorizationUrl.searchParams.get('nonce')).toBe(state.nonce);
    expect(authorizationUrl.searchParams.get('scope')).toContain('email');
    expect(authorizationUrl.searchParams.get('prompt')).toBe('select_account');
    expect(state).toMatchObject({
      purpose: 'google-oauth',
      organisationName: 'North Homes',
    });

    const login = await service.createGoogleAuthorizationUrl({ flow: 'login' });
    expect(new URL(login.authorizationUrl).searchParams.get('prompt')).toBe(
      'none',
    );
    const tenant = await service.createGoogleAuthorizationUrl({
      flow: 'tenant',
    });
    expect(new URL(tenant.authorizationUrl).searchParams.get('prompt')).toBe(
      'none',
    );
  });

  it('only uses the email fallback for allowed errors with valid login state', async () => {
    const loginState = {
      purpose: 'google-oauth',
      state: 'login-state',
      nonce: 'login-nonce',
      flow: 'login' as const,
    };
    const tenantState = { ...loginState, flow: 'tenant' as const };
    const registrationState = { ...loginState, flow: 'register' as const };
    const jwt = {
      verifyAsync: vi
        .fn()
        .mockResolvedValueOnce(loginState)
        .mockResolvedValueOnce(tenantState)
        .mockResolvedValueOnce(registrationState)
        .mockResolvedValue(loginState),
    };
    const service = new AuthService(
      {} as PrismaService,
      jwt as unknown as JwtService,
      { getOrThrow: () => 'a'.repeat(32) } as unknown as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.getGoogleEmailFallbackFlow(
        'login_required',
        'login-state',
        'signed-state',
      ),
    ).resolves.toBe('login');
    await expect(
      service.getGoogleEmailFallbackFlow(
        'interaction_required',
        'login-state',
        'signed-state',
      ),
    ).resolves.toBe('tenant');
    await expect(
      service.getGoogleEmailFallbackFlow(
        'consent_required',
        'login-state',
        'signed-state',
      ),
    ).resolves.toBeNull();
    await expect(
      service.getGoogleEmailFallbackFlow(
        'access_denied',
        'login-state',
        'signed-state',
      ),
    ).resolves.toBeNull();
    await expect(
      service.getGoogleEmailFallbackFlow(
        'login_required',
        'mismatched-state',
        'signed-state',
      ),
    ).rejects.toThrow('Google sign-in state does not match');
  });

  it('requires an email code before linking Google to an existing account', async () => {
    const email = 'owner@example.com';
    const oauthState = {
      purpose: 'google-oauth',
      state: 'state-token',
      nonce: 'nonce-token',
      flow: 'login' as const,
    };
    const payload = {
      sub: 'google-subject-1',
      email,
      email_verified: true,
      nonce: oauthState.nonce,
      iss: 'https://accounts.google.com',
      exp: Math.floor(Date.now() / 1000) + 3600,
      aud: 'google-client-id',
      name: 'Owner User',
    };
    const emailLoginCode = {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'challenge-1' }),
    };
    const transaction = {
      emailLoginCode,
      user: { update: vi.fn() },
      authSession: { create: vi.fn() },
    };
    const existingUser = {
      id: 'user-1',
      name: 'Owner User',
      email,
      status: 'ACTIVE',
    };
    const userAuthProvider = {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(existingUser) },
      userAuthProvider,
      tenant: { findMany: vi.fn().mockResolvedValue([]) },
      emailLoginCode,
      $transaction: vi.fn(
        async (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const jwt = { verifyAsync: vi.fn().mockResolvedValue(oauthState) };
    const emailSend = vi.fn().mockResolvedValue(undefined);
    const service = new AuthService(
      prisma as unknown as PrismaService,
      jwt as unknown as JwtService,
      {
        getOrThrow: (key: string) =>
          key === 'GOOGLE_CLIENT_ID' ? 'google-client-id' : 'email-code-secret',
      } as ConfigService,
      { send: emailSend } as unknown as EmailService,
    );
    Object.defineProperty(service, 'createGoogleClient', {
      value: () => ({
        getToken: vi.fn().mockResolvedValue({ tokens: { id_token: 'id-token' } }),
        verifyIdToken: vi.fn().mockResolvedValue({ getPayload: () => payload }),
      }),
    });

    await expect(
      service.authenticateWithGoogle('authorization-code', oauthState.state, 'signed-state'),
    ).resolves.toEqual({ linkRequired: true, email, tenantFlow: false });

    const pendingChallenge = emailLoginCode.create.mock.calls[0][0].data;
    expect(pendingChallenge).toMatchObject({
      email,
      purpose: EmailLoginCodePurpose.GOOGLE_LINK,
      googleSubject: payload.sub,
    });
    expect(emailSend).toHaveBeenCalledOnce();
    expect(userAuthProvider.upsert).not.toHaveBeenCalled();
    expect(transaction.authSession.create).not.toHaveBeenCalled();
  });

  describe('AuthService tenant login', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function makeTenantLoginService(tenantMatches: Array<{
      id: string;
      userId: string | null;
      legalName: string;
      phone: string | null;
    }>, latestLeaseAgreement?: unknown) {
      const passwordHash = await bcrypt.hash('a-secure-password', 4);
      const user = {
        id: 'user-1',
        name: 'Tenant User',
        email: 'tenant@example.com',
        passwordHash,
        status: 'ACTIVE',
      };
      const transaction = {
        tenant: {
          findMany: vi.fn().mockResolvedValue(tenantMatches),
          findUnique: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        user: {
          findUnique: vi.fn().mockResolvedValue({
            idOrPassportNumber: null,
            idPlaceOfIssue: null,
          }),
          update: vi.fn(),
        },
        leaseAgreementSnapshot: {
          findFirst: vi.fn().mockResolvedValue(
            latestLeaseAgreement
              ? { agreement: latestLeaseAgreement }
              : null,
          ),
        },
        userAuthProvider: { upsert: vi.fn().mockResolvedValue({}) },
        authSession: { create: vi.fn().mockResolvedValue({}) },
      };
      const prisma = {
        user: { findUnique: vi.fn().mockResolvedValue(user) },
        $transaction: vi.fn(
          async (callback: (tx: typeof transaction) => Promise<unknown>) =>
            callback(transaction),
        ),
      };
      const service = new AuthService(
        prisma as unknown as PrismaService,
        { signAsync: vi.fn().mockResolvedValue('signed-token') } as unknown as JwtService,
        {
          getOrThrow: (key: string) => `${key}-test-secret`,
        } as ConfigService,
        {} as EmailService,
      );
      return { service, prisma, transaction };
    }

    it('links an authenticated account to its unique active tenant profile', async () => {
      const { service, transaction } = await makeTenantLoginService([
        {
          id: 'tenant-1',
          userId: null,
          legalName: 'Lease Tenant',
          phone: '+250711111111',
        },
      ]);

      await expect(
        service.loginTenant({
          email: 'TENANT@example.com',
          password: 'a-secure-password',
        }),
      ).resolves.toMatchObject({ user: { id: 'user-1' } });

      expect(transaction.tenant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            email: { equals: 'tenant@example.com', mode: 'insensitive' },
            archivedAt: null,
            tenancies: {
              some: { status: { in: ['ACTIVE', 'UPCOMING'] } },
            },
          }),
        }),
      );
      expect(transaction.tenant.updateMany).toHaveBeenCalledWith({
        where: { id: 'tenant-1', userId: null, archivedAt: null },
        data: { userId: 'user-1' },
      });
      expect(transaction.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: expect.objectContaining({
          name: 'Lease Tenant',
          phone: '+250711111111',
          role: 'TENANT',
          onboardingCompleted: true,
        }),
      });
    });

    it('fills missing identity fields from the latest lease snapshot', async () => {
      const { service, transaction } = await makeTenantLoginService(
        [
          {
            id: 'tenant-1',
            userId: null,
            legalName: 'Lease Tenant',
            phone: '+250711111111',
          },
        ],
        {
          lease: {
            agreement: {
              tenantId: 'ID-LEASE-123',
              tenantIdPlace: 'Kigali, Rwanda',
            },
          },
        },
      );

      await service.loginTenant({
        email: 'tenant@example.com',
        password: 'a-secure-password',
      });

      expect(transaction.leaseAgreementSnapshot.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            lease: expect.objectContaining({
              tenancy: expect.objectContaining({ tenantId: 'tenant-1' }),
            }),
          }),
          orderBy: { createdAt: 'desc' },
        }),
      );
      expect(transaction.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: expect.objectContaining({
          idOrPassportNumber: 'ID-LEASE-123',
          idPlaceOfIssue: 'Kigali, Rwanda',
        }),
      });
    });

    it('rejects login when no active tenant profile matches the account email', async () => {
      const { service, transaction } = await makeTenantLoginService([]);

      await expect(
        service.loginTenant({
          email: 'tenant@example.com',
          password: 'a-secure-password',
        }),
      ).rejects.toThrow('Email or password is incorrect');
      expect(transaction.authSession.create).not.toHaveBeenCalled();
    });
  });

  it('refuses Google sign-in when OAuth credentials are not configured', async () => {
    const service = new AuthService(
      {} as PrismaService,
      {} as JwtService,
      {
        get: () => undefined,
        getOrThrow: (key: string) => {
          throw new Error(`${key} is required`);
        },
      } as ConfigService,
      {} as EmailService,
    );

    await expect(
      service.createGoogleAuthorizationUrl({ flow: 'login' }),
    ).rejects.toThrow(/Google sign-in is not configured/);
  });
});
