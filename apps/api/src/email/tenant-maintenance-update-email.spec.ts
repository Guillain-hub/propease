import { MaintenancePriority, MaintenanceStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { createTenantMaintenanceUpdateEmail } from './tenant-maintenance-update-email.js';

const emailInput = {
  tenantName: 'Ada <script>alert(1)</script>',
  propertyName: 'House & Home',
  unitLabel: 'Unit "A"',
  category: 'General maintenance',
  description: 'The kitchen tap is leaking & needs repair.',
  priority: MaintenancePriority.NORMAL,
  tenantPortalUrl: 'https://app.example.test/tenant-portal?from=email&status=maintenance',
};

describe('createTenantMaintenanceUpdateEmail', () => {
  it('creates a branded assignment email with worker contact and tenant feedback', () => {
    const email = createTenantMaintenanceUpdateEmail({
      ...emailInput,
      status: MaintenanceStatus.ASSIGNED,
      assignedPersonName: 'Alex Worker',
      assignedPersonPhone: '+250 788 123 456',
      managerNote: 'Alex will contact you to arrange a visit.',
    });

    expect(email.subject).toContain('General maintenance update: Assigned');
    expect(email.text).toContain('A worker has been assigned');
    expect(email.text).toContain('Alex Worker');
    expect(email.text).toContain('Alex will contact you to arrange a visit.');
    expect(email.html).toContain('Alex Worker');
    expect(email.html).toContain('href="tel:+250788123456"');
    expect(email.html).toContain(
      'href="https://app.example.test/tenant-portal?from=email&amp;status=maintenance"',
    );
    expect(email.html).toContain('House &amp; Home');
    expect(email.html).toContain('Unit &quot;A&quot;');
    expect(email.html).toContain('Ada &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.html).not.toContain('<script>');
  });

  it('includes escaped manager feedback in a rejection email', () => {
    const email = createTenantMaintenanceUpdateEmail({
      ...emailInput,
      status: MaintenanceStatus.REJECTED,
      managerNote: 'Please clarify the issue & provide a photo.',
    });

    expect(email.subject).toContain('Rejected');
    expect(email.text).toContain(
      'Manager feedback: Please clarify the issue & provide a photo.',
    );
    expect(email.html).toContain('Manager feedback');
    expect(email.html).toContain(
      'Please clarify the issue &amp; provide a photo.',
    );
  });
});
