import { createHmac, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DocuSignService } from './docusign.service.js';

describe('DocuSignService', () => {
  it('creates an embedded signer envelope and recipient view through the account API', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const accountId = '123e4567-e89b-12d3-a456-426614174001';
    const values: Record<string, string> = {
      DOCUSIGN_INTEGRATION_KEY: 'integration-key',
      DOCUSIGN_USER_ID: '123e4567-e89b-12d3-a456-426614174000',
      DOCUSIGN_ACCOUNT_ID: accountId,
      DOCUSIGN_PRIVATE_KEY: privateKey,
      DOCUSIGN_API_BASE_PATH: 'https://demo.docusign.net/restapi',
      DOCUSIGN_OAUTH_BASE_PATH: 'https://account-d.docusign.com',
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ access_token: 'access-token', expires_in: 3600 }),
        { status: 200 },
      ))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ envelopeId: 'envelope-1' }),
        { status: 201 },
      ))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ url: 'https://demo.docusign.net/signing' }),
        { status: 201 },
      ));
    vi.stubGlobal('fetch', fetchMock);
    const service = new DocuSignService({
      get: (key: string) => values[key],
      getOrThrow: (key: string) => values[key],
    } as never);

    try {
      const envelopeId = await service.createEnvelope({
        onboardingId: 'onboarding-1',
        transactionId: 'onboarding-1-2',
        document: Buffer.from('%PDF-lease'),
        tenantName: 'Alex Tenant',
        tenantEmail: 'alex@example.test',
      });
      const signingUrl = await service.createRecipientView({
        envelopeId,
        onboardingId: 'onboarding-1',
        tenantName: 'Alex Tenant',
        tenantEmail: 'alex@example.test',
        returnUrl: 'https://app.example.test/tenant-lease-review?token=secret',
      });

      expect(envelopeId).toBe('envelope-1');
      expect(signingUrl).toBe('https://demo.docusign.net/signing');
      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        `https://demo.docusign.net/restapi/v2.1/accounts/${accountId}/envelopes`,
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
        }),
      );
      const envelopeRequest = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(envelopeRequest).toMatchObject({
        transactionId: 'onboarding-1-2',
        status: 'sent',
        recipients: {
          signers: [
            expect.objectContaining({
              clientUserId: 'onboarding-1',
              email: 'alex@example.test',
              tabs: {
                signHereTabs: [
                  expect.objectContaining({
                    anchorString: '__PROPEASE_TENANT_SIGNATURE__',
                  }),
                ],
              },
            }),
          ],
        },
      });
      expect(fetchMock).toHaveBeenNthCalledWith(
        3,
        `https://demo.docusign.net/restapi/v2.1/accounts/${accountId}/envelopes/envelope-1/views/recipient`,
        expect.objectContaining({ method: 'POST' }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('accepts a valid Connect HMAC and rejects altered payloads', () => {
    const secret = 'connect-secret-that-is-at-least-32-characters';
    const rawBody = Buffer.from('{"status":"completed","envelopeId":"env-1"}');
    const signature = createHmac('sha256', secret)
      .update(rawBody)
      .digest('base64');
    const service = new DocuSignService({
      get: (key: string) =>
        key === 'DOCUSIGN_CONNECT_HMAC_SECRET' ? secret : undefined,
    } as never);

    expect(
      service.verifyConnectSignature(rawBody, {
        'x-docusign-signature-1': signature,
      }),
    ).toBe(true);
    expect(
      service.verifyConnectSignature(Buffer.from(`${rawBody.toString()} `), {
        'x-docusign-signature-1': signature,
      }),
    ).toBe(false);
    expect(service.verifyConnectSignature(rawBody, {})).toBe(false);
  });
});
