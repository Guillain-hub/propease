import { describe, expect, it } from 'vitest';
import { createTenantPaymentReportEmail } from './tenant-payment-report-email.js';

const emailInput = {
  tenantName: 'Ada <script>alert(1)</script>',
  propertyName: 'House & Home',
  unitLabel: 'Unit "A"',
  amount: '250000',
  currency: 'RWF',
  rentPeriod: '2026-11',
  receivedAt: '2026-11-10T10:00:00.000Z',
  paymentMethod: 'BANK_TRANSFER',
  reference: 'Rent & utilities',
  tenantPortalUrl: 'https://app.example.test/tenant-portal?from=email&status=report',
};

describe('createTenantPaymentReportEmail', () => {
  it('creates a branded confirmation email with the report details', () => {
    const email = createTenantPaymentReportEmail({
      ...emailInput,
      status: 'CONFIRMED',
    });

    expect(email.subject).toContain('Payment report confirmed');
    expect(email.text).toContain('confirmed by the property manager');
    expect(email.html).toContain('House &amp; Home');
    expect(email.html).toContain('Unit &quot;A&quot;');
    expect(email.html).toContain('November 2026');
    expect(email.html).toContain('Open Tenant Portal</a>');
    expect(email.html).toContain(
      'href="https://app.example.test/tenant-portal?from=email&amp;status=report"',
    );
    expect(email.html).toContain('Ada &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.html).not.toContain('<script>');
  });

  it('shows and escapes the manager reason in the rejection email', () => {
    const email = createTenantPaymentReportEmail({
      ...emailInput,
      status: 'REJECTED',
      rejectionReason: 'Receipt is unclear & missing details.',
    });

    expect(email.subject).toContain('Update needed');
    expect(email.text).toContain(
      "Manager's reason: Receipt is unclear & missing details.",
    );
    expect(email.html).toContain("Manager's reason");
    expect(email.html).toContain('Receipt is unclear &amp; missing details.');
    expect(email.html).toContain('Action needed');
  });
});
