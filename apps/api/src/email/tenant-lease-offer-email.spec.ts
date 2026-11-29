import { describe, expect, it } from 'vitest';
import { createTenantLeaseOfferEmail } from './tenant-lease-offer-email.js';

describe('createTenantLeaseOfferEmail', () => {
  it('renders lease details and escapes dynamic HTML content', () => {
    const email = createTenantLeaseOfferEmail({
      tenantName: 'Ada <script>alert(1)</script>',
      propertyName: 'House & Home',
      unitLabel: 'Unit "A"',
      propertyAddress: '5 High <Street>',
      currency: 'USD',
      rentAmount: '1250',
      depositAmount: '1250',
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      paymentFrequency: 'MONTHLY',
      dueDay: 1,
      utilitiesResponsibility: 'Tenant pays water & power',
      additionalTerms: { pets: 'No pets' },
      reviewUrl:
        'https://app.example.test/tenant-lease-review?token=secret&source=email',
      expiresAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    expect(email.subject).toBe('Your Lease Agreement for House & Home');
    expect(email.html).toContain('Ada &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('House &amp; Home');
    expect(email.html).toContain('Unit &quot;A&quot;');
    expect(email.html).toContain('5 High &lt;Street&gt;');
    expect(email.html).toContain('Security deposit');
    expect(email.html).toContain('No pets');
    expect(email.html).toContain(
      'href="https://app.example.test/tenant-lease-review?token=secret&amp;source=email"',
    );
    expect(email.html).toContain('Review Your Lease Agreement</a>');
    expect(email.html).toContain('display:inline-block');
    expect(email.text).toContain('Tenant pays water & power');
    expect(email.text).toContain('Review the full agreement:');
    expect(email.text).toContain('Welcome to PropEase.');
    expect(email.text).toContain(
      'We are happy to help if anything is unclear.',
    );
  });
});
