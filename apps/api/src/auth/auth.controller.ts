import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './current-user.decorator.js';
import { JwtAccessGuard } from './jwt-access.guard.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { GoogleAuthStartDto } from './dto/google-auth-start.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UpdateAccountProfileDto } from './dto/update-account-profile.dto.js';
import { RequestEmailLoginCodeDto } from './dto/request-email-login-code.dto.js';
import { VerifyEmailLoginCodeDto } from './dto/verify-email-login-code.dto.js';
import { CompleteOnboardingDto } from './dto/complete-onboarding.dto.js';
import { CompleteInvitationSetupDto } from './dto/complete-invitation-setup.dto.js';
import { SetupTenantPasswordDto } from './dto/setup-tenant-password.dto.js';
import type { AccessTokenClaims } from './auth.types.js';
import type { AuthAccountProfile, AuthTokens } from './auth.service.js';

const accessCookie = 'access_token';
const refreshCookie = 'refresh_token';
const googleStateCookie = 'google_oauth_state';
const googleFlowCookie = 'google_oauth_flow';
type RequestWithCookies = Request & {
  cookies?: Record<string, string | undefined>;
};

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(
    @Res({ passthrough: true }) response: Response,
    @Body() input: RegisterDto,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.register(input);
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Res({ passthrough: true }) response: Response,
    @Body() input: LoginDto,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.login(input);
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('tenant-login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async tenantLogin(
    @Res({ passthrough: true }) response: Response,
    @Body() input: LoginDto,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.loginTenant(input);
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('email-code/request')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  requestEmailLoginCode(@Body() input: RequestEmailLoginCodeDto) {
    return this.auth.requestEmailLoginCode(input.email);
  }

  @Post('email-code/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  async verifyEmailLoginCode(
    @Body() input: VerifyEmailLoginCodeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.verifyEmailLoginCode(input.email, input.code);
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('tenant-login/request-code')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  requestTenantLoginCode(@Body() input: RequestEmailLoginCodeDto) {
    return this.auth.requestEmailLoginCode(input.email, true);
  }

  @Post('tenant-login/verify-code')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  async verifyTenantLoginCode(
    @Body() input: VerifyEmailLoginCodeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.verifyEmailLoginCode(
      input.email,
      input.code,
      true,
    );
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('google/start')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async startGoogleAuth(
    @Body() input: GoogleAuthStartDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ authorizationUrl: string }> {
    const result = await this.auth.createGoogleAuthorizationUrl(input);
    response.cookie(googleStateCookie, result.stateCookie, {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth/google',
      maxAge: 5 * 60 * 1000,
    });
    response.cookie(googleFlowCookie, input.flow, {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth/google',
      maxAge: 5 * 60 * 1000,
    });
    return { authorizationUrl: result.authorizationUrl };
  }

  @Get('google/callback')
  async googleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') providerError: string | undefined,
    @Req() request: RequestWithCookies,
    @Res() response: Response,
  ): Promise<void> {
    const cookieOptions = {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax' as const,
      path: '/api/v1/auth/google',
    };
    response.clearCookie(googleStateCookie, cookieOptions);
    response.clearCookie(googleFlowCookie, cookieOptions);

    try {
      if (providerError) {
        const fallbackFlow = await this.auth.getGoogleEmailFallbackFlow(
          providerError,
          state,
          request.cookies?.[googleStateCookie],
        );
        if (fallbackFlow) {
          response.redirect(
            302,
            this.auth.frontendUrl(
              fallbackFlow === 'tenant'
                ? '/login?flow=tenant&googleFallback=otp'
                : '/login?googleFallback=otp',
            ),
          );
          return;
        }
        throw new Error('Google sign-in was not completed');
      }
      if (!code || !state) {
        throw new Error('Google sign-in was not completed');
      }
      const result = await this.auth.authenticateWithGoogle(
        code,
        state,
        request.cookies?.[googleStateCookie],
      );
      if ('linkRequired' in result) {
        const path = '/login';
        const query = new URLSearchParams({
          ...(result.tenantFlow ? { flow: 'tenant' } : {}),
          googleLink: 'required',
          email: result.email,
        });
        response.redirect(
          302,
          this.auth.frontendUrl(`${path}?${query.toString()}`),
        );
        return;
      }
      this.setCookies(response, result);
      response.redirect(
        302,
        this.auth.frontendUrl(
          request.cookies?.[googleFlowCookie] === 'tenant'
            ? '/auth-redirect?flow=tenant'
            : '/auth-redirect',
        ),
      );
    } catch (error) {
      const providerErrorCode =
        providerError && /^[a-z0-9._-]{1,64}$/i.test(providerError)
          ? providerError
          : providerError
            ? 'unrecognized'
            : null;
      const reason = providerErrorCode
        ? `Google returned ${providerErrorCode}`
        : !code || !state
          ? 'callback is missing the authorization code or state'
          : !request.cookies?.[googleStateCookie]
            ? 'OAuth state cookie is missing'
            : error instanceof HttpException
              ? error.message.replace(/[\r\n]+/g, ' ').slice(0, 160)
              : error instanceof Error
                ? error.name
                : 'unknown callback error';
      this.logger.warn(
        `Google sign-in failed (${reason}); returning to the auth page`,
      );
      const failedFlow = request.cookies?.[googleFlowCookie];
      response.redirect(
        302,
        this.auth.frontendUrl(
          failedFlow === 'tenant'
            ? '/login?flow=tenant&googleFallback=otp'
            : failedFlow === 'register'
              ? '/register?authError=google'
              : providerError === 'interaction_required'
                ? '/login?googleFallback=otp'
                : '/login?authError=google',
        ),
      );
    }
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async forgotPassword(
    @Body() input: RequestPasswordResetDto,
  ): Promise<{ message: string }> {
    return this.auth.requestPasswordReset(input);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async resetPassword(
    @Body() input: ResetPasswordDto,
  ): Promise<{ message: string }> {
    return this.auth.resetPassword(input.token, input.password);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async refresh(
    @Req() request: RequestWithCookies,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthTokens['user'] }> {
    const tokens = await this.auth.refresh(request.cookies?.[refreshCookie]);
    this.setCookies(response, tokens);
    return { user: tokens.user };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: RequestWithCookies,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(request.cookies?.[refreshCookie]);
    response.clearCookie(accessCookie, this.cookieOptions('/'));
    response.clearCookie(accessCookie, this.cookieOptions('/api/v1/auth'));
    response.clearCookie(accessCookie, this.cookieOptions('/api/v1'));
    response.clearCookie(refreshCookie, this.cookieOptions('/api/v1/auth'));
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAccessGuard)
  async me(
    @CurrentUser() user: AccessTokenClaims,
  ): Promise<{ user: AuthAccountProfile }> {
    return { user: await this.auth.getUser(user.sub) };
  }

  @Patch('profile')
  @UseGuards(JwtAccessGuard)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  updateProfile(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: UpdateAccountProfileDto,
  ) {
    return this.auth.updateAccountProfile(user.sub, input);
  }

  @Post('onboarding')
  @UseGuards(JwtAccessGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  completeOnboarding(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: CompleteOnboardingDto,
  ) {
    return this.auth.completeOnboarding(user.sub, input);
  }

  @Post('invitation/setup')
  @UseGuards(JwtAccessGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  completeInvitationSetup(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: CompleteInvitationSetupDto,
  ) {
    return this.auth.completeInvitationSetup(user.sub, input);
  }

  @Post('tenant/setup-password')
  @UseGuards(JwtAccessGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  setupTenantPassword(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: SetupTenantPasswordDto,
  ) {
    return this.auth.setupTenantPassword(
      user.sub,
      input.password,
      input.confirmPassword,
    );
  }

  @Patch('password')
  @UseGuards(JwtAccessGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  changePassword(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: ChangePasswordDto,
  ) {
    return this.auth.changePassword(
      user.sub,
      user.sid,
      input.currentPassword,
      input.newPassword,
    );
  }

  private setCookies(
    response: Response,
    tokens: AuthTokens,
  ): void {
    response.clearCookie(accessCookie, this.cookieOptions('/api/v1/auth'));
    response.clearCookie(accessCookie, this.cookieOptions('/api/v1'));
    response.cookie(accessCookie, tokens.accessToken, {
      ...this.cookieOptions('/'),
      maxAge: 15 * 60 * 1000,
    });
    response.cookie(refreshCookie, tokens.refreshToken, {
      ...this.cookieOptions('/api/v1/auth'),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private cookieOptions(path: string): {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'strict';
    path: string;
  } {
    return {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'strict',
      path,
    };
  }
}
