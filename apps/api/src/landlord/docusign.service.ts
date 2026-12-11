import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, sign, timingSafeEqual } from 'node:crypto';

type JsonRecord = Record<string, unknown>;

export interface DocuSignEnvelopeInput {
  onboardingId: string;
  transactionId: string;
  document: Buffer;
  tenantName: string;
  tenantEmail: string;
}

export interface DocuSignRecipient {
  clientUserId: string;
  email: string;
  name: string;
  signedAt: Date;
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function encodeBase64Url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

@Injectable()
export class DocuSignService {
  private readonly logger = new Logger(DocuSignService.name);
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private accessTokenRequest: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('DOCUSIGN_INTEGRATION_KEY') &&
        this.config.get<string>('DOCUSIGN_USER_ID') &&
        this.config.get<string>('DOCUSIGN_ACCOUNT_ID') &&
        this.config.get<string>('DOCUSIGN_PRIVATE_KEY') &&
        this.config.get<string>('DOCUSIGN_API_BASE_PATH') &&
        this.config.get<string>('DOCUSIGN_OAUTH_BASE_PATH') &&
        this.config.get<string>('DOCUSIGN_CONNECT_HMAC_SECRET'),
    );
  }

  verifyConnectSignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): boolean {
    const secret = this.config.get<string>('DOCUSIGN_CONNECT_HMAC_SECRET');
    if (!secret) return false;

    const signatures = Object.entries(headers)
      .filter(([name]) => /^x-docusign-signature-\d+$/i.test(name))
      .flatMap(([, value]) =>
        Array.isArray(value) ? value : value ? [value] : [],
      );
    const expected = createHmac('sha256', secret).update(rawBody).digest();

    return signatures.some((signature) => {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false;
      const actual = Buffer.from(signature, 'base64');
      return (
        actual.length === expected.length &&
        timingSafeEqual(actual, expected)
      );
    });
  }

  async createEnvelope(input: DocuSignEnvelopeInput): Promise<string> {
    const response = await this.apiRequest(
      'POST',
      '/envelopes',
      {
        transactionId: input.transactionId,
        emailSubject: 'Please review and sign your lease agreement',
        documents: [
          {
            documentBase64: input.document.toString('base64'),
            name: 'Lease agreement',
            fileExtension: 'pdf',
            documentId: '1',
          },
        ],
        recipients: {
          signers: [
            {
              email: input.tenantEmail,
              name: input.tenantName,
              recipientId: '1',
              routingOrder: '1',
              clientUserId: input.onboardingId,
              tabs: {
                signHereTabs: [
                  {
                    anchorString: '__PROPEASE_TENANT_SIGNATURE__',
                    anchorUnits: 'pixels',
                    anchorXOffset: '0',
                    anchorYOffset: '0',
                    anchorIgnoreIfNotPresent: false,
                  },
                ],
              },
            },
          ],
        },
        status: 'sent',
      },
    );
    if (typeof response.envelopeId !== 'string' || !response.envelopeId) {
      throw new ServiceUnavailableException(
        'DocuSign did not return an envelope ID',
      );
    }
    return response.envelopeId;
  }

  async createRecipientView(input: {
    envelopeId: string;
    onboardingId: string;
    tenantName: string;
    tenantEmail: string;
    returnUrl: string;
  }): Promise<string> {
    const response = await this.apiRequest(
      'POST',
      `/envelopes/${encodeURIComponent(input.envelopeId)}/views/recipient`,
      {
        returnUrl: input.returnUrl,
        authenticationMethod: 'email',
        email: input.tenantEmail,
        userName: input.tenantName,
        clientUserId: input.onboardingId,
        recipientId: '1',
      },
    );
    if (typeof response.url !== 'string' || !response.url) {
      throw new ServiceUnavailableException(
        'DocuSign did not return a signing URL',
      );
    }
    return response.url;
  }

  async getEnvelopeStatus(envelopeId: string): Promise<string> {
    const response = await this.apiRequest(
      'GET',
      `/envelopes/${encodeURIComponent(envelopeId)}`,
    );
    if (typeof response.status !== 'string') {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid envelope status',
      );
    }
    return response.status.toLowerCase();
  }

  async getCompletedRecipient(
    envelopeId: string,
    onboardingId: string,
  ): Promise<DocuSignRecipient> {
    const response = await this.apiRequest(
      'GET',
      `/envelopes/${encodeURIComponent(envelopeId)}/recipients`,
    );
    const signers = Array.isArray(response.signers) ? response.signers : [];
    const signer = signers.find(
      (recipient) =>
        isRecord(recipient) && recipient.clientUserId === onboardingId,
    );
    if (
      !isRecord(signer) ||
      typeof signer.email !== 'string' ||
      typeof signer.name !== 'string' ||
      typeof signer.status !== 'string' ||
      signer.status.toLowerCase() !== 'completed' ||
      typeof signer.signedDateTime !== 'string'
    ) {
      throw new ServiceUnavailableException(
        'DocuSign has not confirmed the tenant signature',
      );
    }
    const signedAt = new Date(signer.signedDateTime);
    if (Number.isNaN(signedAt.getTime())) {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid signature timestamp',
      );
    }
    return {
      clientUserId: onboardingId,
      email: signer.email,
      name: signer.name,
      signedAt,
    };
  }

  async getCompletedDocument(envelopeId: string): Promise<Buffer> {
    const response = await this.apiResponse(
      'GET',
      `/envelopes/${encodeURIComponent(envelopeId)}/documents/combined`,
    );
    if (!response.ok) {
      this.logger.error(
        `DocuSign signed-document download failed with HTTP ${response.status}`,
      );
      throw new ServiceUnavailableException(
        'The signed DocuSign document is temporarily unavailable',
      );
    }
    const document = Buffer.from(await response.arrayBuffer());
    if (document.length < 5 || document.subarray(0, 5).toString() !== '%PDF-') {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid signed document',
      );
    }
    return document;
  }

  async voidEnvelope(envelopeId: string, reason: string): Promise<void> {
    await this.apiRequest(
      'PUT',
      `/envelopes/${encodeURIComponent(envelopeId)}`,
      { status: 'voided', voidedReason: reason },
    );
  }

  private async apiRequest(
    method: string,
    path: string,
    body?: JsonRecord,
  ): Promise<JsonRecord> {
    const response = await this.apiResponse(
      method,
      path.startsWith('/') ? path : `/${path}`,
      body,
    );
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid API response',
      );
    }
    if (!response.ok) {
      this.logger.error(
        `DocuSign API request ${method} ${path} failed with HTTP ${response.status}`,
      );
      throw new ServiceUnavailableException(
        `DocuSign request failed with HTTP ${response.status}`,
      );
    }
    if (!isRecord(result)) {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid API response',
      );
    }
    return result;
  }

  private async apiResponse(
    method: string,
    path: string,
    body?: JsonRecord,
  ): Promise<Response> {
    const token = await this.getAccessToken();
    let response: Response;
    try {
      const requestUrl = path.startsWith('http')
        ? path
        : `${this.apiBasePath()}/v2.1/accounts/${encodeURIComponent(
            this.config.getOrThrow<string>('DOCUSIGN_ACCOUNT_ID'),
          )}${path}`;
      response = await fetch(
        requestUrl,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
    } catch {
      throw new ServiceUnavailableException(
        'DocuSign could not be reached. Please try again.',
      );
    }
    return response;
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 300_000) {
      return this.accessToken;
    }
    if (!this.accessTokenRequest) {
      this.accessTokenRequest = this.requestAccessToken().finally(() => {
        this.accessTokenRequest = null;
      });
    }
    return this.accessTokenRequest;
  }

  private async requestAccessToken(): Promise<string> {
    const integrationKey = this.config.getOrThrow<string>(
      'DOCUSIGN_INTEGRATION_KEY',
    );
    const userId = this.config.getOrThrow<string>('DOCUSIGN_USER_ID');
    const oauthBasePath = this.config
      .getOrThrow<string>('DOCUSIGN_OAUTH_BASE_PATH')
      .replace(/\/+$/, '');
    const privateKey = this.config
      .getOrThrow<string>('DOCUSIGN_PRIVATE_KEY')
      .replace(/\\n/g, '\n');
    const issuedAt = Math.floor(Date.now() / 1000);
    const header = encodeBase64Url(
      JSON.stringify({ alg: 'RS256', typ: 'JWT' }),
    );
    const claims = encodeBase64Url(
      JSON.stringify({
        iss: integrationKey,
        sub: userId,
        aud: new URL(oauthBasePath).hostname,
        iat: issuedAt,
        exp: issuedAt + 3600,
        scope: 'signature impersonation',
      }),
    );
    const unsignedToken = `${header}.${claims}`;
    const assertion = `${unsignedToken}.${sign(
      'RSA-SHA256',
      Buffer.from(unsignedToken),
      privateKey,
    ).toString('base64url')}`;

    let response: Response;
    try {
      response = await fetch(`${oauthBasePath}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
    } catch {
      throw new ServiceUnavailableException(
        'DocuSign authentication is unavailable. Please try again.',
      );
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new ServiceUnavailableException(
        'DocuSign returned an invalid authentication response',
      );
    }
    if (
      !response.ok ||
      !isRecord(result) ||
      typeof result.access_token !== 'string' ||
      typeof result.expires_in !== 'number'
    ) {
      this.logger.error(
        `DocuSign authentication failed with HTTP ${response.status}; confirm JWT consent and server configuration`,
      );
      throw new ServiceUnavailableException(
        'DocuSign authentication failed. Confirm the integration key, user consent, and server configuration.',
      );
    }
    this.accessToken = result.access_token;
    this.accessTokenExpiresAt = Date.now() + result.expires_in * 1000;
    return this.accessToken;
  }

  private apiBasePath(): string {
    return this.config
      .getOrThrow<string>('DOCUSIGN_API_BASE_PATH')
      .replace(/\/+$/, '');
  }
}
