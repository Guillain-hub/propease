import { describe, expect, it } from 'vitest';
import { createTenantMaintenanceAccessEmail } from './tenant-maintenance-access-email.js';

describe('createTenantMaintenanceAccessEmail', () => {
  it('creates a distinct branded maintenance email with a portal button', () => {
    const email = createTenantMaintenanceAccessEmail({
      tenantName: 'Ada <script>alert(1)</script>',
      propertyName: 'House & Home',
      unitLabel: 'Unit "A"',
      maintenanceUrl:
        'https://app.example.test/tenant-maintenance?token=secret&source=email',
      expiresAt: new Date('2027-01-01T00:00:00.000Z'),
    });

    expect(email.subject).toContain('Maintenance access for House & Home');
    expect(email.html).toContain('Ada &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('House &amp; Home');
    expect(email.html).toContain('Unit &quot;A&quot;');
    expect(email.html).toContain(
      'href="https://app.example.test/tenant-maintenance?token=secret&amp;source=email"',
    );
    expect(email.html).toContain('Open Maintenance Portal</a>');
    expect(email.html).not.toContain('lease review');
    expect(email.html).not.toContain('lease agreement email');
    expect(email.text).toContain(`Open the maintenance portal: https://app.example.test/tenant-maintenance?token=secret&source=email`);
    expect(email.text).not.toContain('lease review');
    expect(email.text).toContain('1 January 2027');
  });
});
