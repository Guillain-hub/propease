import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  AccountRole,
  AuthProvider,
  EmailLoginCodePurpose,
  MembershipRole,
  MembershipStatus,
  OrganisationType,
  Prisma,
  TenancyStatus,
} from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import type { TokenPayload } from 'google-auth-library';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { RequestPasswordResetDto } from './dto/request-password-reset.dto.js';
import type { GoogleAuthStartDto } from './dto/google-auth-start.dto.js';
import type { CompleteOnboardingDto } from './dto/complete-onboarding.dto.js';
import type { CompleteInvitationSetupDto } from './dto/complete-invitation-setup.dto.js';
import type { UpdateAccountProfileDto } from './dto/update-account-profile.dto.js';
import { ensureTrialSubscription } from '../landlord/trial-subscription.js';

interface RefreshTokenClaims {
  sub: string;
  sid: string;
  family: string;
  type: 'refresh';
}

interface GoogleOAuthState extends GoogleAuthStartDto {
  purpose: 'google-oauth';
  state: string;
  nonce: string;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role?: AccountRole | null;
  onboardingCompleted?: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

export interface AuthAccountProfile extends AuthenticatedUser {
  phone: string | null;
  idOrPassportNumber: string | null;
  idPlaceOfIssue: string | null;
  pendingInvitation: boolean;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  providers: AuthProvider[];
  memberships: Array<{
    organisationId: string;
    organisationName: string;
    organisationType: OrganisationType;
    organisationCountry: string;
    organisationCurrency: string;
    role: MembershipRole;
  }>;
  hasTenantAccess: boolean;
  role: AccountRole | null;
  onboardingCompleted: boolean;
}

export interface PendingGoogleLink {
  linkRequired: true;
  email: string;
  tenantFlow: boolean;
}

const accessLifetimeSeconds = 15 * 60;
const refreshLifetimeSeconds = 7 * 24 * 60 * 60;
const passwordResetLifetimeMs = 60 * 60 * 1000;
const emailLoginCodeLifetimeMs = 5 * 60 * 1000;
const emailLoginCodeResendDelayMs = 60 * 1000;
const emailLoginCodeDailyLimit = 10;
const emailLoginCodeMaxAttempts = 5;
const googleEmailFallbackErrors = new Set([
  'account_selection_required',
  'consent_required',
  'interaction_required',
  'login_required',
]);
const dummyPasswordHash = bcrypt.hash('invalid-login-timing-placeholder', 12);

function recordValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function addAccountAuditLogs(
  transaction: Prisma.TransactionClient,
  userId: string,
  action: string,
  metadata?: Prisma.InputJsonValue,
): Promise<void> {
  const organisations = await transaction.organisation.findMany({
    where: {
      OR: [
        { ownerUserId: userId },
        {
          members: {
            some: { userId, status: MembershipStatus.ACTIVE },
          },
        },
      ],
    },
    select: { id: true },
  });
  await Promise.all(
    organisations.map(({ id }) =>
      transaction.auditLog.create({
        data: {
          organisationId: id,
          userId,
          action,
          entityType: 'user',
          entityId: userId,
          ...(metadata ? { metadata } : {}),
        },
      }),
    ),
  );
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
  ) {}

  async register(
    input: RegisterDto,
    googleIdentity?: { subject: string; email: string },
  ): Promise<AuthTokens> {
    const email = input.email.trim().toLowerCase();
    const invitation = input.invitationToken
      ? await this.prisma.organisationInvitation.findFirst({
          where: {
            tokenHash: this.hashToken(input.invitationToken),
            email,
            acceptedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: {
            id: true,
            organisationId: true,
            role: true,
            propertyIds: true,
          },
        })
      : null;
    if (input.invitationToken && !invitation) {
      throw new BadRequestException(
        'This invitation link is invalid or expired',
      );
    }
    const passwordHash = await bcrypt.hash(input.password, 12);

    try {
      const user = await this.prisma.$transaction(async (transaction) => {
        if (invitation) {
          const claimed = await transaction.organisationInvitation.updateMany({
            where: {
              id: invitation.id,
              acceptedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: { acceptedAt: new Date() },
          });
          if (claimed.count !== 1) {
            throw new BadRequestException(
              'This invitation link is invalid or expired',
            );
          }
        }
        const createdUser = await transaction.user.create({
          data: {
            name: input.name.trim(),
            email,
            passwordHash,
            role: invitation
              ? invitation.role === MembershipRole.MANAGER
                ? AccountRole.MANAGER
                : AccountRole.LANDLORD
              : null,
            onboardingCompleted: false,
            ...(googleIdentity ? { emailVerifiedAt: new Date() } : {}),
          },
        });
        await this.upsertAuthProvider(transaction, {
          userId: createdUser.id,
          provider: googleIdentity ? AuthProvider.GOOGLE : AuthProvider.EMAIL_PASSWORD,
          ...(googleIdentity ? { providerSubject: googleIdentity.subject } : {}),
          providerEmail: googleIdentity?.email ?? email,
        });
        if (invitation) {
          await transaction.organisationMember.create({
            data: {
              organisationId: invitation.organisationId,
              userId: createdUser.id,
              role: invitation.role,
              status: MembershipStatus.INVITED,
            },
          });
          return createdUser;
        }
        return createdUser;
      });

      return this.createTokens(user);
    } catch (error) {
      const uniqueTarget =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
          ? error.meta?.target
          : undefined;
      const emailConflict =
        (Array.isArray(uniqueTarget) && uniqueTarget.includes('email')) ||
        (typeof uniqueTarget === 'string' &&
          uniqueTarget.toLowerCase().includes('email'));
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        emailConflict
      ) {
        throw new ConflictException(
          'We could not complete registration with those details. Please check the information and try again.',
        );
      }
      throw error;
    }
  }

  async login(input: LoginDto): Promise<AuthTokens> {
    const user = await this.authenticatePassword(input);
    await this.prisma.$transaction((transaction) =>
      this.upsertAuthProvider(transaction, {
        userId: user.id,
        provider: AuthProvider.EMAIL_PASSWORD,
        providerEmail: user.email,
      }),
    );
    return this.createTokens(user);
  }

  async loginTenant(input: LoginDto): Promise<AuthTokens> {
    const user = await this.authenticatePassword(input);
    try {
      await this.prisma.$transaction(async (transaction) => {
        await this.linkTenantProfile(transaction, user.id, user.email);
        await this.upsertAuthProvider(transaction, {
          userId: user.id,
          provider: AuthProvider.EMAIL_PASSWORD,
          providerEmail: user.email,
        });
      });
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ConflictException) {
        throw new UnauthorizedException('Email or password is incorrect');
      }
      throw error;
    }
    return this.createTokens(user);
  }

  async requestEmailLoginCode(
    rawEmail: string,
    tenantOnly = false,
  ): Promise<{ message: string }> {
    const message =
      'If an account exists or is eligible for sign-in with this email, a verification code has been sent.';
    const email = rawEmail.trim().toLowerCase();
    const [user, tenants] = await Promise.all([
      this.prisma.user.findUnique({
        where: { email },
        select: { id: true, status: true },
      }),
      this.findEligibleTenantProfiles(this.prisma, email),
    ]);

    const tenantEligible =
      tenants.length === 1 &&
      (tenants[0].userId === null || tenants[0].userId === user?.id);
    if (
      (user && user.status !== 'ACTIVE') ||
      (tenantOnly && !tenantEligible) ||
      (!user && !tenantEligible)
    ) {
      return { message };
    }

    const pendingGoogleLink = await this.prisma.emailLoginCode.findFirst({
      where: {
        email,
        purpose: EmailLoginCodePurpose.GOOGLE_LINK,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: emailLoginCodeMaxAttempts },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        googleSubject: true,
        invitationId: true,
        tenantFlow: true,
      },
    });
    await this.createEmailLoginCode(
      email,
      pendingGoogleLink?.googleSubject
        ? {
            purpose: EmailLoginCodePurpose.GOOGLE_LINK,
            googleSubject: pendingGoogleLink.googleSubject,
            ...(pendingGoogleLink.invitationId
              ? { invitationId: pendingGoogleLink.invitationId }
              : {}),
            ...(pendingGoogleLink.tenantFlow ? { tenantFlow: true } : {}),
          }
        : {},
    );
    return { message };
  }

  async verifyEmailLoginCode(
    rawEmail: string,
    code: string,
    tenantOnly = false,
  ): Promise<AuthTokens> {
    const email = rawEmail.trim().toLowerCase();
    const now = new Date();
    const challenge = await this.prisma.emailLoginCode.findFirst({
      where: {
        email,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: emailLoginCodeMaxAttempts },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        codeHash: true,
        purpose: true,
        googleSubject: true,
        invitationId: true,
        tenantFlow: true,
      },
    });
    if (!challenge) {
      throw new BadRequestException('The verification code is invalid or expired');
    }

    const expectedHash = Buffer.from(challenge.codeHash, 'hex');
    const suppliedHash = Buffer.from(this.hashEmailLoginCode(email, code), 'hex');
    if (
      expectedHash.length !== suppliedHash.length ||
      !timingSafeEqual(expectedHash, suppliedHash)
    ) {
      await this.prisma.emailLoginCode.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          attempts: { lt: emailLoginCodeMaxAttempts },
        },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('The verification code is invalid or expired');
    }

    const result = await this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.emailLoginCode.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          expiresAt: { gt: now },
          attempts: { lt: emailLoginCodeMaxAttempts },
        },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('The verification code is invalid or expired');
      }

      if (challenge.purpose === EmailLoginCodePurpose.GOOGLE_LINK) {
        const linkedUser = await transaction.user.findUnique({
          where: { email },
          select: { id: true, name: true, email: true, status: true },
        });
        if (
          !linkedUser ||
          linkedUser.status !== 'ACTIVE' ||
          !challenge.googleSubject
        ) {
          return null;
        }

        const tenantProfiles = await this.findEligibleTenantProfiles(
          transaction,
          email,
        );
        const tenantEligible =
          tenantProfiles.length === 1 &&
          (tenantProfiles[0].userId === null ||
            tenantProfiles[0].userId === linkedUser.id);
        if (tenantOnly && !tenantEligible) return null;
        if (
          challenge.tenantFlow ||
          tenantEligible
        ) {
          await this.linkTenantProfile(transaction, linkedUser.id, email);
        }
        if (challenge.invitationId) {
          await this.acceptGoogleInvitationById(
            transaction,
            linkedUser.id,
            email,
            challenge.invitationId,
          );
        }
        await this.upsertAuthProvider(transaction, {
          userId: linkedUser.id,
          provider: AuthProvider.GOOGLE,
          providerSubject: challenge.googleSubject,
          providerEmail: email,
        });
        await transaction.user.updateMany({
          where: { id: linkedUser.id, emailVerifiedAt: null },
          data: { emailVerifiedAt: now },
        });
        return linkedUser;
      }

      let loginUser = await transaction.user.findUnique({
        where: { email },
        select: { id: true, name: true, email: true, status: true },
      });
      if (loginUser?.status === 'DISABLED') return null;

      const tenants = await this.findEligibleTenantProfiles(transaction, email);
      if (
        tenantOnly &&
        (tenants.length !== 1 ||
          (loginUser !== null &&
            tenants[0].userId !== null &&
            tenants[0].userId !== loginUser.id))
      ) {
        return null;
      }

      if (!loginUser) {
        if (tenants.length !== 1 || tenants[0].userId !== null) return null;
        loginUser = await transaction.user.create({
          data: {
            name: tenants[0].legalName.trim().slice(0, 160),
            email,
            passwordHash: await bcrypt.hash(
              randomBytes(48).toString('base64url'),
              12,
            ),
            emailVerifiedAt: now,
          },
          select: { id: true, name: true, email: true, status: true },
        });
        await this.linkTenantProfile(transaction, loginUser.id, email);
      } else {
        if (
          tenants.length === 1 &&
          (tenants[0].userId === null || tenants[0].userId === loginUser.id)
        ) {
          await this.linkTenantProfile(transaction, loginUser.id, email);
        }
      }

      await this.upsertAuthProvider(transaction, {
        userId: loginUser.id,
        provider: AuthProvider.EMAIL_OTP,
        providerEmail: email,
      });
      await transaction.user.updateMany({
        where: { id: loginUser.id, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      return loginUser;
    }, { maxWait: 10_000, timeout: 20_000 });
    if (!result) {
      throw new BadRequestException('The verification code is invalid or expired');
    }
    return this.createTokens(result);
  }

  private async createEmailLoginCode(
    email: string,
    context: {
      purpose?: EmailLoginCodePurpose;
      googleSubject?: string;
      invitationId?: string;
      tenantFlow?: boolean;
    } = {},
  ): Promise<boolean> {
    const now = new Date();
    const [recentRequest, dailyRequestCount] = await Promise.all([
      this.prisma.emailLoginCode.findFirst({
        where: {
          email,
          createdAt: {
            gt: new Date(now.getTime() - emailLoginCodeResendDelayMs),
          },
        },
        select: { id: true },
      }),
      this.prisma.emailLoginCode.count({
        where: {
          email,
          createdAt: { gt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
        },
      }),
    ]);
    if (recentRequest || dailyRequestCount >= emailLoginCodeDailyLimit) {
      return false;
    }

    const code = String(randomInt(100_000, 1_000_000));
    const challenge = await this.prisma.$transaction(async (transaction) => {
      await transaction.emailLoginCode.updateMany({
        where: { email, consumedAt: null },
        data: { consumedAt: now },
      });
      return transaction.emailLoginCode.create({
        data: {
          email,
          codeHash: this.hashEmailLoginCode(email, code),
          expiresAt: new Date(now.getTime() + emailLoginCodeLifetimeMs),
          ...(context.purpose ? { purpose: context.purpose } : {}),
          ...(context.googleSubject ? { googleSubject: context.googleSubject } : {}),
          ...(context.invitationId ? { invitationId: context.invitationId } : {}),
          ...(context.tenantFlow ? { tenantFlow: true } : {}),
        },
        select: { id: true },
      });
    });

    try {
      await this.email.send(
        email,
        context.purpose === EmailLoginCodePurpose.GOOGLE_LINK
          ? 'Verify your PropEase account link'
          : 'Your PropEase verification code',
        [
          `Your PropEase verification code is ${code}.`,
          '',
          'It expires in 5 minutes and can only be used once.',
          'If you did not request this code, you can ignore this email.',
        ].join('\n'),
      );
    } catch (error) {
      await this.prisma.emailLoginCode.deleteMany({
        where: { id: challenge.id },
      });
      this.logger.error(
        'PropEase verification code email could not be sent',
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException(
        'A verification code could not be sent. Try again later.',
      );
    }

    return true;
  }

  async createGoogleAuthorizationUrl(
    input: GoogleAuthStartDto,
  ): Promise<{ authorizationUrl: string; stateCookie: string }> {

    const client = this.createGoogleClient();
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const stateCookie = await this.jwt.signAsync(
      {
        ...input,
        purpose: 'google-oauth',
        state,
        nonce,
      },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        issuer: 'propease-api',
        audience: 'propease-google-oauth',
        expiresIn: 5 * 60,
      },
    );
    return {
      stateCookie,
      authorizationUrl: client.generateAuthUrl({
        access_type: 'online',
        prompt: input.flow === 'register' ? 'select_account' : 'none',
        scope: ['openid', 'email', 'profile'],
        state,
        nonce,
      }),
    };
  }

  async getGoogleEmailFallbackFlow(
    providerError: string,
    state: string | undefined,
    stateCookie: string | undefined,
  ): Promise<'login' | 'tenant' | null> {
    if (!googleEmailFallbackErrors.has(providerError)) return null;

    const oauthState = await this.verifyGoogleOAuthState(state, stateCookie);
    return oauthState.flow === 'login' || oauthState.flow === 'tenant'
      ? oauthState.flow
      : null;
  }

  async authenticateWithGoogle(
    code: string,
    state: string,
    stateCookie: string | undefined,
  ): Promise<AuthTokens | PendingGoogleLink> {
    const oauthState = await this.verifyGoogleOAuthState(state, stateCookie);

    const client = this.createGoogleClient();
    const expectedAudience = this.config.getOrThrow<string>('GOOGLE_CLIENT_ID');
    let payload: TokenPayload | undefined;
    try {
      const { tokens } = await client.getToken(code);
      if (!tokens.id_token) throw new Error('Google did not return an ID token');
      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: expectedAudience,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Google identity could not be verified');
    }
    const audiences = Array.isArray(payload?.aud)
      ? payload.aud
      : [payload?.aud];
    if (
      !payload?.sub ||
      !payload.email ||
      payload.email_verified !== true ||
      payload.nonce !== oauthState.nonce ||
      !payload.iss ||
      !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss) ||
      !payload.exp ||
      payload.exp * 1000 <= Date.now() ||
      !audiences.includes(expectedAudience)
    ) {
      throw new UnauthorizedException(
        'Google must verify the email address to continue',
      );
    }

    const email = payload.email.trim().toLowerCase();
    const linkedIdentity = await this.prisma.userAuthProvider.findUnique({
      where: {
        provider_providerSubject: {
          provider: AuthProvider.GOOGLE,
          providerSubject: payload.sub,
        },
      },
      select: {
        user: { select: { id: true, name: true, email: true, status: true } },
      },
    });
    const existing = linkedIdentity?.user ?? (await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true, status: true },
    }));
    if (existing?.status === 'DISABLED') {
      throw new UnauthorizedException('This account is unavailable');
    }

    if (linkedIdentity && existing) {
      if (oauthState.flow === 'tenant') {
        await this.prisma.$transaction((transaction) =>
          this.linkTenantProfile(transaction, existing.id, email),
        );
      }
      if (oauthState.invitationToken) {
        await this.acceptGoogleInvitation(
          existing.id,
          email,
          oauthState.invitationToken,
        );
      }
      return this.createTokens(existing);
    }

    if (existing) {
      const currentGoogleLink = await this.prisma.userAuthProvider.findUnique({
        where: {
          userId_provider: {
            userId: existing.id,
            provider: AuthProvider.GOOGLE,
          },
        },
        select: { providerSubject: true },
      });
      if (currentGoogleLink) {
        throw new ConflictException(
          'A different Google account is already linked to this PropEase account',
        );
      }

      if (oauthState.flow === 'tenant') {
        const tenants = await this.findEligibleTenantProfiles(this.prisma, email);
        if (
          tenants.length !== 1 ||
          (tenants[0].userId !== null && tenants[0].userId !== existing.id)
        ) {
          throw new UnauthorizedException(
            'No active tenant profile matches this Google account',
          );
        }
      }

      const invitationId = oauthState.invitationToken
        ? await this.findGoogleInvitationId(
            email,
            oauthState.invitationToken,
          )
        : undefined;
      const sent = await this.createEmailLoginCode(email, {
        purpose: EmailLoginCodePurpose.GOOGLE_LINK,
        googleSubject: payload.sub,
        ...(invitationId ? { invitationId } : {}),
        ...(oauthState.flow === 'tenant' ? { tenantFlow: true } : {}),
      });
      if (!sent) {
        throw new BadRequestException(
          'Wait before requesting another verification code, then try Google sign-in again',
        );
      }
      return {
        linkRequired: true,
        email,
        tenantFlow: oauthState.flow === 'tenant',
      };
    }

    if (oauthState.flow === 'tenant' || oauthState.flow === 'login') {
      const tenantProfiles = await this.findEligibleTenantProfiles(
        this.prisma,
        email,
      );
      if (tenantProfiles.length === 1 && tenantProfiles[0].userId === null) {
        const name = payload.name?.trim() || email.split('@')[0] || 'Tenant';
        return this.registerTenantFromGoogle(
          email,
          name.slice(0, 160),
          payload.sub,
        );
      }
    }

    if (oauthState.flow === 'tenant') {
      throw new UnauthorizedException(
        'No active tenant profile matches this Google account',
      );
    }

    if (oauthState.flow !== 'register') {
      throw new UnauthorizedException(
        'No PropEase account is linked to this Google account. Create an account first.',
      );
    }

    const name =
      payload.name?.trim() ||
      email.split('@')[0] ||
      'Google user';
    const password = randomBytes(48).toString('base64url');
    return this.register(
      {
        name: name.slice(0, 160),
        email,
        password,
        ...(oauthState.invitationToken
          ? { invitationToken: oauthState.invitationToken }
          : {}),
      },
      { subject: payload.sub, email },
    );
  }

  frontendUrl(path: string): string {
    const origin =
      this.config.get<string>('WEB_APP_URL')?.trim() ||
      this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
    return new URL(path, origin).toString();
  }

  private async verifyGoogleOAuthState(
    state: string | undefined,
    stateCookie: string | undefined,
  ): Promise<GoogleOAuthState> {
    if (!stateCookie) {
      throw new UnauthorizedException('Google sign-in state is missing');
    }

    let oauthState: GoogleOAuthState;
    try {
      oauthState = await this.jwt.verifyAsync<GoogleOAuthState>(stateCookie, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        issuer: 'propease-api',
        audience: 'propease-google-oauth',
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Google sign-in state is invalid or expired');
    }

    if (oauthState.purpose !== 'google-oauth' || !oauthState.nonce) {
      throw new UnauthorizedException('Google sign-in state is invalid');
    }
    if (!oauthState.state || oauthState.state !== state) {
      throw new UnauthorizedException('Google sign-in state does not match');
    }
    return oauthState;
  }

  private createGoogleClient(): OAuth2Client {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID')?.trim();
    const clientSecret = this.config.get<string>('GOOGLE_CLIENT_SECRET')?.trim();
    const redirectUri = this.config.get<string>('GOOGLE_REDIRECT_URI')?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
      );
    }
    return new OAuth2Client(clientId, clientSecret, redirectUri);
  }

  private async findEligibleTenantProfiles(
    client: Pick<Prisma.TransactionClient, 'tenant'>,
    email: string,
  ) {
    return client.tenant.findMany({
      where: {
        email: { equals: email, mode: 'insensitive' },
        archivedAt: null,
        tenancies: {
          some: {
            status: { in: [TenancyStatus.ACTIVE, TenancyStatus.UPCOMING] },
          },
        },
      },
      select: { id: true, userId: true, legalName: true },
    });
  }

  private async upsertAuthProvider(
    transaction: Prisma.TransactionClient,
    input: {
      userId: string;
      provider: AuthProvider;
      providerSubject?: string;
      providerEmail?: string;
    },
  ): Promise<void> {
    if (input.provider === AuthProvider.GOOGLE) {
      if (!input.providerSubject) {
        throw new BadRequestException('A Google identity subject is required');
      }
      const [subjectOwner, userLink] = await Promise.all([
        transaction.userAuthProvider.findUnique({
          where: {
            provider_providerSubject: {
              provider: AuthProvider.GOOGLE,
              providerSubject: input.providerSubject,
            },
          },
          select: { userId: true },
        }),
        transaction.userAuthProvider.findUnique({
          where: {
            userId_provider: {
              userId: input.userId,
              provider: AuthProvider.GOOGLE,
            },
          },
          select: { providerSubject: true },
        }),
      ]);
      if (
        (subjectOwner && subjectOwner.userId !== input.userId) ||
        (userLink && userLink.providerSubject !== input.providerSubject)
      ) {
        throw new ConflictException(
          'This Google account is already linked to another PropEase account',
        );
      }
    }

    await transaction.userAuthProvider.upsert({
      where: {
        userId_provider: {
          userId: input.userId,
          provider: input.provider,
        },
      },
      create: {
        userId: input.userId,
        provider: input.provider,
        providerSubject: input.providerSubject,
        providerEmail: input.providerEmail,
      },
      update: {
        providerEmail: input.providerEmail,
      },
    });
  }

  private async findGoogleInvitationId(
    email: string,
    token: string,
  ): Promise<string> {
    const invitation = await this.prisma.organisationInvitation.findFirst({
      where: {
        tokenHash: this.hashToken(token),
        email,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!invitation) {
      throw new BadRequestException('This invitation link is invalid or expired');
    }
    return invitation.id;
  }

  private async acceptGoogleInvitation(
    userId: string,
    email: string,
    token: string,
  ): Promise<void> {
    const invitationId = await this.findGoogleInvitationId(email, token);
    await this.prisma.$transaction((transaction) =>
      this.acceptGoogleInvitationById(
        transaction,
        userId,
        email,
        invitationId,
      ),
    );
  }

  private async acceptGoogleInvitationById(
    transaction: Prisma.TransactionClient,
    userId: string,
    email: string,
    invitationId: string,
  ): Promise<void> {
    const invitation = await transaction.organisationInvitation.findFirst({
      where: {
        id: invitationId,
        email,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        organisationId: true,
        role: true,
        propertyIds: true,
      },
    });
    if (!invitation) {
      throw new BadRequestException('This invitation link is invalid or expired');
    }

    const account = await transaction.user.findUnique({
      where: { id: userId },
      select: { email: true, status: true, onboardingCompleted: true },
    });
    if (
      !account ||
      account.status !== 'ACTIVE' ||
      account.email !== email
    ) {
      throw new UnauthorizedException('Account is unavailable');
    }
    const requiresAccountSetup = !account.onboardingCompleted;

    const claimed = await transaction.organisationInvitation.updateMany({
      where: {
        id: invitation.id,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BadRequestException('This invitation link is invalid or expired');
    }
    await transaction.organisationMember.upsert({
      where: {
        organisationId_userId: {
          organisationId: invitation.organisationId,
          userId,
        },
      },
      create: {
        organisationId: invitation.organisationId,
        userId,
        role: invitation.role,
        status: requiresAccountSetup
          ? MembershipStatus.INVITED
          : MembershipStatus.ACTIVE,
        ...(requiresAccountSetup ? {} : { joinedAt: new Date() }),
      },
      update: {
        role: invitation.role,
        status: requiresAccountSetup
          ? MembershipStatus.INVITED
          : MembershipStatus.ACTIVE,
        joinedAt: requiresAccountSetup ? null : new Date(),
      },
    });
    if (!requiresAccountSetup) {
      await transaction.propertyAssignment.deleteMany({
        where: {
          userId,
          property: { organisationId: invitation.organisationId },
        },
      });
      if (invitation.propertyIds.length) {
        await transaction.propertyAssignment.createMany({
          data: invitation.propertyIds.map((propertyId) => ({
            propertyId,
            userId,
          })),
        });
      }
      await transaction.auditLog.create({
        data: {
          organisationId: invitation.organisationId,
          userId,
          action: 'team.invitation_accepted',
          entityType: 'organisation_member',
          entityId: userId,
        },
      });
    }
  }

  private async registerTenantFromGoogle(
    email: string,
    name: string,
    googleSubject: string,
  ): Promise<AuthTokens> {
    const passwordHash = await bcrypt.hash(randomBytes(48).toString('base64url'), 12);
    try {
      const user = await this.prisma.$transaction(async (transaction) => {
        const createdUser = await transaction.user.create({
          data: {
            name,
            email,
            passwordHash,
            emailVerifiedAt: new Date(),
            role: AccountRole.TENANT,
            onboardingCompleted: true,
          },
        });
        await this.upsertAuthProvider(transaction, {
          userId: createdUser.id,
          provider: AuthProvider.GOOGLE,
          providerSubject: googleSubject,
          providerEmail: email,
        });
        await this.linkTenantProfile(transaction, createdUser.id, email);
        return createdUser;
      });
      return this.createTokens(user);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  private async authenticatePassword(input: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.trim().toLowerCase() },
    });
    const passwordMatches = await bcrypt.compare(
      input.password,
      user?.passwordHash ?? (await dummyPasswordHash),
    );

    if (!user || user.status !== 'ACTIVE' || !passwordMatches) {
      throw new UnauthorizedException('Email or password is incorrect');
    }

    return user;
  }

  private async linkTenantProfile(
    transaction: Prisma.TransactionClient,
    userId: string,
    email: string,
  ): Promise<void> {
    const tenants = await transaction.tenant.findMany({
      where: {
        email: { equals: email.trim(), mode: 'insensitive' },
        archivedAt: null,
        tenancies: {
          some: {
            status: { in: [TenancyStatus.ACTIVE, TenancyStatus.UPCOMING] },
          },
        },
      },
      select: { id: true, userId: true, legalName: true, phone: true },
    });
    if (tenants.length !== 1) {
      throw new UnauthorizedException(
        'No active tenant profile matches this email. Ask your property manager to verify the email on your lease.',
      );
    }

    const tenant = tenants[0];
    const account = await transaction.user.findUnique({
      where: { id: userId },
      select: {
        idOrPassportNumber: true,
        idPlaceOfIssue: true,
      },
    });
    const needsLeaseIdentity =
      !account?.idOrPassportNumber?.trim() ||
      !account.idPlaceOfIssue?.trim();
    const latestLeaseSnapshot = needsLeaseIdentity
      ? await transaction.leaseAgreementSnapshot.findFirst({
          where: {
            lease: {
              tenancy: {
                tenantId: tenant.id,
                status: { in: [TenancyStatus.ACTIVE, TenancyStatus.UPCOMING] },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          select: { agreement: true },
        })
      : null;
    const snapshot = recordValue(latestLeaseSnapshot?.agreement);
    const lease = recordValue(snapshot.lease);
    const leaseAgreement = recordValue(lease.agreement);
    const leaseTenantId = nonEmptyString(leaseAgreement.tenantId);
    const leaseTenantIdPlace = nonEmptyString(leaseAgreement.tenantIdPlace);
    const profileData = {
      name: tenant.legalName.trim().slice(0, 160),
      ...(tenant.phone?.trim() ? { phone: tenant.phone.trim() } : {}),
      ...(!account?.idOrPassportNumber?.trim() && leaseTenantId
        ? { idOrPassportNumber: leaseTenantId }
        : {}),
      ...(!account?.idPlaceOfIssue?.trim() && leaseTenantIdPlace
        ? { idPlaceOfIssue: leaseTenantIdPlace }
        : {}),
      role: AccountRole.TENANT,
      onboardingCompleted: true,
    };
    if (tenant.userId === userId) {
      await transaction.user.update({
        where: { id: userId },
        data: profileData,
      });
      return;
    }
    if (tenant.userId) {
      throw new UnauthorizedException(
        'This tenant profile is linked to another account. Ask your property manager for help.',
      );
    }

    const currentTenant = await transaction.tenant.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (currentTenant) {
      throw new ConflictException(
        'This account is already linked to a different tenant profile',
      );
    }

    const linked = await transaction.tenant.updateMany({
      where: { id: tenant.id, userId: null, archivedAt: null },
      data: { userId },
    });
    if (linked.count !== 1) {
      throw new ConflictException(
        'This tenant profile was linked to another account',
      );
    }
    await transaction.user.update({
      where: { id: userId },
      data: profileData,
    });
  }

  async requestPasswordReset(
    input: RequestPasswordResetDto,
  ): Promise<{ message: string }> {
    const message =
      'If an active account exists for that email, password reset instructions will be sent.';
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.trim().toLowerCase() },
      select: { id: true, email: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') return { message };

    const token = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(token);
    const resetToken = await this.prisma.$transaction(async (transaction) => {
      await transaction.passwordResetToken.deleteMany({
        where: { userId: user.id, usedAt: null },
      });
      return transaction.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + passwordResetLifetimeMs),
        },
        select: { id: true },
      });
    });

    try {
      const appUrl =
        this.config.get<string>('WEB_APP_URL')?.trim() ||
        this.config.getOrThrow<string>('APP_ORIGINS').split(',')[0].trim();
      const resetUrl = new URL('/reset-password', appUrl);
      resetUrl.searchParams.set('token', token);

      await this.email.send(
        user.email,
        'Reset your PropEase password',
        [
          'We received a request to reset your PropEase password.',
          '',
          `Use this link within 1 hour: ${resetUrl.toString()}`,
          '',
          'If you did not request this, you can ignore this email.',
        ].join('\n'),
      );
    } catch (error) {
      await this.prisma.passwordResetToken.deleteMany({
        where: { id: resetToken.id, usedAt: null },
      });
      this.logger.error(
        `Password reset email could not be sent for user ${user.id}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    return { message };
  }

  async changePassword(
    userId: string,
    currentSessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, email: true },
    });
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.user.updateMany({
        where: { id: userId, passwordHash: user.passwordHash },
        data: { passwordHash },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Password changed before this request completed');
      }
      await this.upsertAuthProvider(transaction, {
        userId,
        provider: AuthProvider.EMAIL_PASSWORD,
        providerEmail: user.email,
      });
      await transaction.authSession.updateMany({
        where: {
          userId,
          id: { not: currentSessionId },
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      await addAccountAuditLogs(
        transaction,
        userId,
        'account.password_updated',
      );
    });
    const notificationSent = await this.sendPasswordChangedNotification(
      userId,
      user.email,
    );
    return {
      message: notificationSent
        ? 'Password updated successfully'
        : 'Password updated successfully, but the confirmation email could not be sent.',
    };
  }

  async setupTenantPassword(
    userId: string,
    password: string,
    confirmPassword: string,
  ): Promise<{ message: string }> {
    if (password !== confirmPassword) {
      throw new BadRequestException('Password confirmation does not match');
    }

    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
        passwordHash: true,
        authProviders: { select: { provider: true } },
        tenantProfile: {
          select: {
            archivedAt: true,
            tenancies: {
              where: {
                status: { in: [TenancyStatus.ACTIVE, TenancyStatus.UPCOMING] },
              },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });
    if (
      !account ||
      account.status !== 'ACTIVE' ||
      account.tenantProfile?.archivedAt ||
      !account.tenantProfile?.tenancies.length
    ) {
      throw new ForbiddenException(
        'An active tenant profile is required to set a tenant password',
      );
    }
    const providers = account.authProviders.map(({ provider }) => provider);
    if (
      !providers.includes(AuthProvider.GOOGLE) &&
      !providers.includes(AuthProvider.EMAIL_OTP)
    ) {
      throw new ForbiddenException(
        'Sign in with Google or an email code before setting your tenant password',
      );
    }
    if (providers.includes(AuthProvider.EMAIL_PASSWORD)) {
      throw new ConflictException('A password is already set for this account');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          passwordHash: account.passwordHash,
        },
        data: { passwordHash },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Tenant account setup changed before this request completed',
        );
      }
      await this.upsertAuthProvider(transaction, {
        userId,
        provider: AuthProvider.EMAIL_PASSWORD,
        providerEmail: account.email,
      });
      await addAccountAuditLogs(
        transaction,
        userId,
        'account.tenant_password_set',
      );
    });

    return { message: 'Tenant password set successfully' };
  }

  async updateAccountProfile(
    userId: string,
    input: UpdateAccountProfileDto,
  ): Promise<{ message: string }> {
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    const phone = input.phone?.trim() || null;
    const idOrPassportNumber = input.idOrPassportNumber?.trim() || null;
    const idPlaceOfIssue = input.idPlaceOfIssue?.trim() || null;

    try {
      await this.prisma.$transaction(async (transaction) => {
        await transaction.user.update({
          where: { id: userId },
          data: {
            name,
            email,
            ...(input.phone !== undefined ? { phone } : {}),
            ...(input.idOrPassportNumber !== undefined
              ? { idOrPassportNumber }
              : {}),
            ...(input.idPlaceOfIssue !== undefined ? { idPlaceOfIssue } : {}),
          },
        });
        await transaction.organisation.updateMany({
          where: { ownerUserId: userId, type: OrganisationType.LANDLORD },
          data: {
            landlordLegalName: name,
            ...(input.phone !== undefined ? { landlordTel: phone } : {}),
            ...(input.idOrPassportNumber !== undefined
              ? { landlordId: idOrPassportNumber }
              : {}),
            ...(input.idPlaceOfIssue !== undefined
              ? { landlordIdPlace: idPlaceOfIssue }
              : {}),
          },
        });
        await transaction.userAuthProvider.updateMany({
          where: { userId, provider: AuthProvider.EMAIL_PASSWORD },
          data: { providerEmail: email },
        });
        await addAccountAuditLogs(
          transaction,
          userId,
          'account.profile_updated',
          {
            fields: [
              'name',
              'email',
              ...(input.phone !== undefined ? ['phone'] : []),
              ...(input.idOrPassportNumber !== undefined
                ? ['idOrPassportNumber']
                : []),
              ...(input.idPlaceOfIssue !== undefined ? ['idPlaceOfIssue'] : []),
            ],
          },
        );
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

    return { message: 'Profile updated successfully' };
  }

  async resetPassword(
    token: string,
    password: string,
  ): Promise<{ message: string }> {
    const tokenHash = this.hashToken(token);
    const resetToken = await this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
        user: { status: 'ACTIVE' },
      },
      select: { id: true, userId: true, user: { select: { email: true } } },
    });
    if (!resetToken) {
      throw new BadRequestException(
        'This password reset link is invalid or expired',
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(
          'This password reset link is invalid or expired',
        );
      }

      await transaction.user.update({
        where: { id: resetToken.userId },
        data: { passwordHash, emailVerifiedAt: now },
      });
      await this.upsertAuthProvider(transaction, {
        userId: resetToken.userId,
        provider: AuthProvider.EMAIL_PASSWORD,
        providerEmail: resetToken.user.email,
      });
      await transaction.authSession.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    const notificationSent = await this.sendPasswordChangedNotification(
      resetToken.userId,
      resetToken.user.email,
    );
    return {
      message: notificationSent
        ? 'Your password has been reset. You can now log in.'
        : 'Your password has been reset, but the confirmation email could not be sent.',
    };
  }

  private async sendPasswordChangedNotification(
    userId: string,
    email: string,
  ): Promise<boolean> {
    try {
      await this.email.send(
        email,
        'Your PropEase password has changed',
        [
          'Your PropEase password was changed successfully.',
          '',
          'If you did not make this change, contact your property administrator and reset your password again.',
        ].join('\n'),
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Password change notification could not be sent for user ${userId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  async refresh(rawToken: string | undefined): Promise<AuthTokens> {
    if (!rawToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const claims = await this.verifyRefreshToken(rawToken);
    const session = await this.prisma.authSession.findUnique({
      where: { id: claims.sid },
      include: { user: true },
    });

    if (
      !session ||
      session.userId !== claims.sub ||
      session.tokenFamilyId !== claims.family
    ) {
      throw new UnauthorizedException('Refresh token is invalid');
    }

    if (session.revokedAt) {
      await this.revokeTokenFamily(claims.family);
      throw new UnauthorizedException('Refresh token has already been used');
    }

    const suppliedHash = this.hashToken(rawToken);
    const storedHash = Buffer.from(session.refreshTokenHash, 'hex');
    const actualHash = Buffer.from(suppliedHash, 'hex');
    if (
      storedHash.length !== actualHash.length ||
      !timingSafeEqual(storedHash, actualHash)
    ) {
      throw new UnauthorizedException('Refresh token is invalid');
    }

    if (session.user.status !== 'ACTIVE') {
      await this.revokeTokenFamily(claims.family);
      throw new UnauthorizedException('Account is disabled');
    }

    const tokens = await this.buildTokens(session.user, claims.family);
    const now = new Date();
    const rotated = await this.prisma.$transaction(async (transaction) => {
      const result = await transaction.authSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          refreshTokenHash: suppliedHash,
        },
        data: { revokedAt: now },
      });

      if (result.count !== 1) {
        await transaction.authSession.updateMany({
          where: { tokenFamilyId: claims.family, revokedAt: null },
          data: { revokedAt: now },
        });
        return false;
      }

      await transaction.authSession.create({
        data: {
          id: tokens.sessionId,
          userId: session.userId,
          tokenFamilyId: claims.family,
          refreshTokenHash: this.hashToken(tokens.refreshToken),
          expiresAt: new Date(Date.now() + refreshLifetimeSeconds * 1000),
        },
      });
      return true;
    });

    if (!rotated) {
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.toAuthenticatedUser(session.user),
    };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }

    const claims = await this.verifyRefreshToken(rawToken);
    await this.prisma.authSession.updateMany({
      where: {
        id: claims.sid,
        userId: claims.sub,
        tokenFamilyId: claims.family,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  async completeInvitationSetup(
    userId: string,
    input: CompleteInvitationSetupDto,
  ): Promise<{ user: AuthAccountProfile }> {
    if (input.newPassword !== input.confirmPassword) {
      throw new BadRequestException('Password confirmation does not match');
    }

    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    await this.prisma.$transaction(async (transaction) => {
      const account = await transaction.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          status: true,
          onboardingCompleted: true,
        },
      });
      if (!account || account.status !== 'ACTIVE') {
        throw new UnauthorizedException('Account is unavailable');
      }

      const pendingMemberships =
        await transaction.organisationMember.findMany({
          where: { userId, status: MembershipStatus.INVITED },
          select: { organisationId: true },
        });
      if (!pendingMemberships.length) {
        throw new BadRequestException(
          'No pending workspace invitation needs account setup',
        );
      }
      if (account.onboardingCompleted) {
        throw new BadRequestException('Account setup has already been completed');
      }

      const updatedAccount = await transaction.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          onboardingCompleted: false,
        },
        data: {
          name: input.name.trim(),
          phone: input.telephone.trim(),
          passwordHash,
          onboardingCompleted: true,
        },
      });
      if (updatedAccount.count !== 1) {
        throw new ConflictException(
          'Account setup was already completed. Sign in again to continue.',
        );
      }

      for (const { organisationId } of pendingMemberships) {
        const invitation =
          await transaction.organisationInvitation.findFirst({
            where: {
              organisationId,
              email: account.email,
              acceptedAt: { not: null },
            },
            orderBy: { acceptedAt: 'desc' },
            select: { propertyIds: true },
          });
        const activated = await transaction.organisationMember.updateMany({
          where: {
            organisationId,
            userId,
            status: MembershipStatus.INVITED,
          },
          data: {
            status: MembershipStatus.ACTIVE,
            joinedAt: new Date(),
          },
        });
        if (activated.count !== 1) {
          throw new ConflictException(
            'The workspace invitation was already accepted',
          );
        }

        if (invitation?.propertyIds.length) {
          await transaction.propertyAssignment.createMany({
            data: invitation.propertyIds.map((propertyId) => ({
              propertyId,
              userId,
            })),
          });
        }
        await transaction.auditLog.create({
          data: {
            organisationId,
            userId,
            action: 'team.invitation_accepted',
            entityType: 'organisation_member',
            entityId: userId,
          },
        });
      }
    });

    return { user: await this.getUser(userId) };
  }

  async completeOnboarding(
    userId: string,
    input: CompleteOnboardingDto,
  ): Promise<{ user: AuthAccountProfile }> {
    const account = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, onboardingCompleted: true },
    });
    if (!account) throw new UnauthorizedException('Account is unavailable');
    if (account.onboardingCompleted) {
      return { user: await this.getUser(userId) };
    }

    if (input.accountType === 'landlord') {
      if (!input.legalLandlordName || !input.idOrPassportNumber || !input.idPlaceOfIssue) {
        throw new BadRequestException('Landlord identification details are required');
      }
    } else if (!input.organisationName) {
      throw new BadRequestException('Organisation name is required');
    }

    await this.prisma.$transaction(async (transaction) => {
      const pendingInvitation = await transaction.organisationMember.findFirst({
        where: { userId, status: MembershipStatus.INVITED },
        select: { organisationId: true },
      });
      if (pendingInvitation) {
        throw new BadRequestException(
          'Complete your invitation account setup before creating a workspace',
        );
      }

      const updateResult = await transaction.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          onboardingCompleted: false,
        },
        data: {
          ...(input.accountType === 'landlord'
            ? {
                name:
                  input.fullName?.trim() ||
                  input.legalLandlordName?.trim() ||
                  account.name,
              }
            : {}),
          phone: input.telephone.trim(),
          ...(input.accountType === 'landlord'
            ? {
                idOrPassportNumber: input.idOrPassportNumber!.trim(),
                idPlaceOfIssue: input.idPlaceOfIssue!.trim(),
              }
            : {}),
          role: AccountRole.LANDLORD,
          onboardingCompleted: true,
        },
      });
      if (updateResult.count !== 1) {
        const currentAccount = await transaction.user.findUnique({
          where: { id: userId },
          select: { status: true, onboardingCompleted: true },
        });
        if (!currentAccount || currentAccount.status !== 'ACTIVE') {
          throw new UnauthorizedException('Account is unavailable');
        }
        if (currentAccount.onboardingCompleted) {
          throw new BadRequestException('Onboarding has already been completed');
        }
        throw new BadRequestException('Onboarding could not be completed. Please try again');
      }

      const organisationName =
        input.accountType === 'landlord'
          ? input.legalLandlordName!.trim()
          : input.organisationName!.trim();
      const organisation = await transaction.organisation.create({
        data: {
          name: organisationName,
          type: input.accountType === 'landlord'
            ? OrganisationType.LANDLORD
            : OrganisationType.PROPERTY_MANAGEMENT_COMPANY,
          ownerUserId: userId,
          country: input.country,
          currency: input.currency,
          landlordLegalName:
            input.accountType === 'landlord'
              ? input.legalLandlordName?.trim() || null
              : null,
          landlordId:
            input.accountType === 'landlord'
              ? input.idOrPassportNumber?.trim() || null
              : null,
          landlordIdPlace:
            input.accountType === 'landlord'
              ? input.idPlaceOfIssue?.trim() || null
              : null,
          landlordTel: input.telephone.trim(),
          landlordApprovalEmail:
            input.accountType === 'landlord'
              ? input.landlordApprovalEmail?.trim() || account.email
              : null,
          landlordPaymentMethod:
            input.accountType === 'landlord'
              ? input.landlordPaymentMethod ?? null
              : null,
          landlordBankName:
            input.accountType === 'landlord'
              ? input.landlordBankName?.trim() || null
              : null,
          landlordBankAccount:
            input.accountType === 'landlord'
              ? input.landlordBankAccount?.trim() || null
              : null,
          landlordBankAccountOwner:
            input.accountType === 'landlord'
              ? input.landlordBankAccountOwner?.trim() || null
              : null,
          members: {
            create: {
              userId,
              role: MembershipRole.OWNER,
              status: MembershipStatus.ACTIVE,
              joinedAt: new Date(),
            },
          },
        },
        select: { id: true },
      });
      await ensureTrialSubscription(transaction, organisation.id);
    });

    return { user: await this.getUser(userId) };
  }

  async getUser(userId: string): Promise<AuthAccountProfile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        idOrPassportNumber: true,
        idPlaceOfIssue: true,
        role: true,
        onboardingCompleted: true,
        status: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        authProviders: { select: { provider: true } },
        memberships: {
          where: {
            status: { in: [MembershipStatus.ACTIVE, MembershipStatus.INVITED] },
          },
          select: {
            organisationId: true,
            role: true,
            status: true,
            organisation: {
              select: { name: true, type: true, country: true, currency: true },
            },
          },
        },
        ownedOrganisations: {
          select: { id: true, name: true, type: true, country: true, currency: true },
        },
        tenantProfile: {
          select: {
            archivedAt: true,
            tenancies: {
              where: {
                status: { in: [TenancyStatus.ACTIVE, TenancyStatus.UPCOMING] },
              },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is unavailable');
    }

    const activeMemberships = user.memberships.filter(
      (membership) => membership.status === MembershipStatus.ACTIVE,
    );
    const memberships = activeMemberships.map((membership) => ({
      organisationId: membership.organisationId,
      organisationName: membership.organisation.name,
      organisationType: membership.organisation.type,
      organisationCountry: membership.organisation.country,
      organisationCurrency: membership.organisation.currency,
      role: membership.role,
    }));
    for (const organisation of user.ownedOrganisations) {
      if (!memberships.some((membership) => membership.organisationId === organisation.id)) {
        memberships.push({
          organisationId: organisation.id,
          organisationName: organisation.name,
          organisationType: organisation.type,
          organisationCountry: organisation.country,
          organisationCurrency: organisation.currency,
          role: MembershipRole.OWNER,
        });
      }
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      idOrPassportNumber: user.idOrPassportNumber,
      idPlaceOfIssue: user.idPlaceOfIssue,
      role: user.role,
      onboardingCompleted: user.onboardingCompleted,
      pendingInvitation:
        !user.onboardingCompleted &&
        user.memberships.some(
          (membership) => membership.status === MembershipStatus.INVITED,
        ),
      emailVerifiedAt: user.emailVerifiedAt,
      lastLoginAt: user.lastLoginAt,
      providers: user.authProviders.map(({ provider }) => provider),
      memberships,
      hasTenantAccess: Boolean(
        user.tenantProfile &&
          !user.tenantProfile.archivedAt &&
          user.tenantProfile.tenancies.length,
      ),
    };
  }

  private async createTokens(user: AuthenticatedUser): Promise<AuthTokens> {
    const tokens = await this.buildTokens(user, randomUUID());
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: user.id },
        data: { lastLoginAt: now },
      });
      await transaction.authSession.create({
        data: {
          id: tokens.sessionId,
          userId: user.id,
          tokenFamilyId: tokens.familyId,
          refreshTokenHash: this.hashToken(tokens.refreshToken),
          expiresAt: new Date(now.getTime() + refreshLifetimeSeconds * 1000),
        },
      });
    });
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user,
    };
  }

  private async buildTokens(
    user: AuthenticatedUser,
    familyId: string,
  ): Promise<AuthTokens & { sessionId: string; familyId: string }> {
    const sessionId = randomUUID();
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { sub: user.id, sid: sessionId, type: 'access' },
        {
          secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
          algorithm: 'HS256',
          issuer: 'propease-api',
          audience: 'propease-web',
          expiresIn: accessLifetimeSeconds,
        },
      ),
      this.jwt.signAsync(
        { sub: user.id, sid: sessionId, family: familyId, type: 'refresh' },
        {
          secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
          algorithm: 'HS256',
          issuer: 'propease-api',
          audience: 'propease-web',
          expiresIn: refreshLifetimeSeconds,
        },
      ),
    ]);

    return {
      accessToken,
      refreshToken,
      user,
      sessionId,
      familyId,
    };
  }

  private async verifyRefreshToken(token: string): Promise<RefreshTokenClaims> {
    let claims: RefreshTokenClaims;
    try {
      claims = await this.jwt.verifyAsync<RefreshTokenClaims>(token, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        issuer: 'propease-api',
        audience: 'propease-web',
        algorithms: ['HS256'],
      });
    } catch (error) {
      if (error instanceof Error) {
        throw new UnauthorizedException('Refresh token is invalid or expired');
      }
      throw error;
    }

    if (
      claims.type !== 'refresh' ||
      !claims.sub ||
      !claims.sid ||
      !claims.family
    ) {
      throw new UnauthorizedException('Refresh token is invalid');
    }
    return claims;
  }

  private async revokeTokenFamily(familyId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { tokenFamilyId: familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private hashEmailLoginCode(email: string, code: string): string {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(`${email}:${code}`)
      .digest('hex');
  }

  private toAuthenticatedUser(user: AuthenticatedUser): AuthenticatedUser {
    return { id: user.id, name: user.name, email: user.email };
  }
}
