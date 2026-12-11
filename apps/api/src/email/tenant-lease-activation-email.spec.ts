import { describe, expect, it } from 'vitest';
import { createTenantLeaseActivationEmail } from './tenant-lease-activation-email.js';

describe('createTenantLeaseActivationEmail', () => {
  const sharedInput = {
    tenantName: 'Ada <Tenant>',
    propertyName: 'House & Home',
    loginUrl: 'https://app.example.test/tenant-login?email=ada%40example.test',
    signedLeaseUrl: 'https://app.example.test/tenant-lease-review?token=secure',
    leaseStartDate: new Date('2027-01-01T00:00:00.000Z'),
  };

  it('emails an active tenant a sign-in button and preserves the signed lease link', () => {
    const email = createTenantLeaseActivationEmail({
      ...sharedInput,
      leaseActive: true,
    });

    expect(email.subject).toContain('Your lease has been activated');
    expect(email.text).toContain('has been activated in PropEase');
    expect(email.text).toContain('create a PropEase password');
    expect(email.html).toContain('Ada &lt;Tenant&gt;');
    expect(email.html).toContain('House &amp; Home');
    expect(email.html).toContain('>Sign in</a>');
    expect(email.html).toContain(
      'href="https://app.example.test/tenant-login?email=ada%40example.test"',
    );
    expect(email.html).toContain('view your signed lease');
    expect(email.html).not.toContain('<Tenant>');
  });

  it('does not describe a future lease as active', () => {
    const email = createTenantLeaseActivationEmail({
      ...sharedInput,
      leaseActive: false,
    });

    expect(email.subject).toContain('Your lease has been approved');
    expect(email.text).toContain('scheduled to start on January 1, 2027');
  });
});
