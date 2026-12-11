import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

describe('AuthController Google callback', () => {
  it.each([
    {
      flow: 'login',
      expectedPath: '/login?googleFallback=otp',
    },
    {
      flow: 'tenant',
      expectedPath: '/login?flow=tenant&googleFallback=otp',
    },
    {
      flow: undefined,
      expectedPath: '/login?googleFallback=otp',
    },
  ])(
    'routes interaction_required for $flow flow to email-code sign-in when state validation fails',
    async ({ flow, expectedPath }) => {
      const auth = {
        getGoogleEmailFallbackFlow: vi
          .fn()
          .mockRejectedValue(new Error('Google sign-in state is missing')),
        frontendUrl: vi.fn((path: string) => `https://web.example${path}`),
      } as unknown as AuthService;
      const config = {
        get: () => 'development',
      } as unknown as ConfigService;
      const controller = new AuthController(auth, config);
      const response = {
        clearCookie: vi.fn(),
        redirect: vi.fn(),
      } as unknown as Response;

      await controller.googleCallback(
        undefined,
        'oauth-state',
        'interaction_required',
        {
          cookies: flow ? { google_oauth_flow: flow } : {},
        } as never,
        response,
      );

      expect(auth.frontendUrl).toHaveBeenCalledWith(expectedPath);
      expect(response.redirect).toHaveBeenCalledWith(
        302,
        `https://web.example${expectedPath}`,
      );
    },
  );
});
