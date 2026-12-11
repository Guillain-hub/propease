import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  constructor(private readonly config: ConfigService) {}

  async send(
    to: string,
    subject: string,
    text: string,
    html?: string,
  ): Promise<void> {
    const host = this.config.get<string>('SMTP_HOST')?.trim();
    const portValue = this.config.get<string>('SMTP_PORT')?.trim() || '587';
    const port = Number(portValue);
    const username = this.config.get<string>('SMTP_USERNAME')?.trim();
    const password = this.config.get<string>('SMTP_PASSWORD');
    const sender = this.config.get<string>('EMAIL_FROM_ADDRESS')?.trim();

    if (!host || !username || !password || !sender) {
      throw new Error(
        'SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD, and EMAIL_FROM_ADDRESS must be configured',
      );
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be an integer between 1 and 65535');
    }

    const secure =
      this.config.get<string>('SMTP_SECURE')?.trim().toLowerCase() === 'true' ||
      port === 465;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      requireTLS: !secure,
      auth: { user: username, pass: password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    try {
      const info = await transporter.sendMail({
        from: sender,
        to,
        subject,
        text,
        ...(html ? { html } : {}),
      });
      const normalizedRecipient = to.trim().toLowerCase();
      const acceptedRecipients: unknown[] = Array.isArray(info.accepted)
        ? info.accepted
        : [];
      const recipientAccepted = acceptedRecipients.some((recipient) => {
        if (typeof recipient === 'string') {
          return recipient.trim().toLowerCase() === normalizedRecipient;
        }
        return (
          recipient !== null &&
          typeof recipient === 'object' &&
          'address' in recipient &&
          typeof recipient.address === 'string' &&
          recipient.address.trim().toLowerCase() === normalizedRecipient
        );
      });
      if (!recipientAccepted) {
        throw new Error('SMTP server did not accept the email recipient');
      }
    } finally {
      transporter.close();
    }
  }
}
