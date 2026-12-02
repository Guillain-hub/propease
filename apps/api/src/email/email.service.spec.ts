import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailService } from './email.service.js';

describe('EmailService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends email through the Resend API', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const config = {
      get: (key: string) =>
        ({
          RESEND_API_KEY: 'resend-api-key',
          EMAIL_FROM_ADDRESS: 'security@example.com',
        })[key],
    };
    const service = new EmailService(config as ConfigService);

    await service.send(
      'person@example.com',
      'Subject',
      'Message',
      '<p>Message</p>',
    );

    expect(fetch).toHaveBeenCalledWith('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer resend-api-key',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'security@example.com',
        to: 'person@example.com',
        subject: 'Subject',
        text: 'Message',
        html: '<p>Message</p>',
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('fails explicitly when Resend settings are incomplete', async () => {
    const service = new EmailService({
      get: () => undefined,
    } as ConfigService);

    await expect(
      service.send('person@example.com', 'Subject', 'Message'),
    ).rejects.toThrow(/RESEND_API_KEY.*must be configured/);
  });

  it('surfaces Resend API failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Invalid API key' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const service = new EmailService({
      get: (key: string) =>
        ({
          RESEND_API_KEY: 'invalid-key',
          EMAIL_FROM_ADDRESS: 'security@example.com',
        })[key],
    } as ConfigService);

    await expect(
      service.send('person@example.com', 'Subject', 'Message'),
    ).rejects.toThrow(
      'Resend email API request failed with HTTP 401: Invalid API key',
    );
  });
});
