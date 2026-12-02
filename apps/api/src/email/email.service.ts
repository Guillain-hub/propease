import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class EmailService {
  constructor(private readonly config: ConfigService) {}

  async send(
    to: string,
    subject: string,
    text: string,
    html?: string,
  ): Promise<void> {
    const apiKey = this.config.get<string>('RESEND_API_KEY')?.trim();
    const sender = this.config.get<string>('EMAIL_FROM_ADDRESS')?.trim();

    if (!apiKey || !sender) {
      throw new Error(
        'RESEND_API_KEY and EMAIL_FROM_ADDRESS must be configured',
      );
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: sender,
        to,
        subject,
        text,
        ...(html ? { html } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const error = (await response.json()) as { message?: unknown };
      const detail =
        typeof error.message === 'string' ? `: ${error.message}` : '';
      throw new Error(
        `Resend email API request failed with HTTP ${response.status}${detail}`,
      );
    }
  }
}
