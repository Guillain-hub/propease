export type TenantMaintenanceAccessEmailInput = {
  tenantName: string;
  propertyName: string;
  unitLabel?: string;
  maintenanceUrl: string;
  expiresAt: Date;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function displayDate(value: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(value);
}

export function createTenantMaintenanceAccessEmail(
  input: TenantMaintenanceAccessEmailInput,
) {
  const subject = `Maintenance access for ${input.propertyName} | PropEase`;
  const expirationDate = displayDate(input.expiresAt);
  const text = [
    `Hello ${input.tenantName},`,
    '',
    `Your maintenance portal for ${input.propertyName}${input.unitLabel ? `, ${input.unitLabel},` : ''} is ready.`,
    'Use it to report maintenance issues and follow their progress.',
    '',
    `Open the maintenance portal: ${input.maintenanceUrl}`,
    `This secure link expires on ${expirationDate}.`,
    '',
    'This email is separate from your lease review. To review or respond to the lease offer, open the separate lease agreement email.',
    '',
    'If you were not expecting this link, contact your property manager.',
    '',
    'PropEase Team',
  ].join('\n');

  const escape = (value: string) => escapeHtml(value);
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${escape(subject)}</title>
    <style>
      @media only screen and (max-width:620px) {
        .email-outer { padding:12px !important; }
        .email-card { width:100% !important; }
        .email-header,.email-content,.email-footer { padding-left:20px !important;padding-right:20px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif;color:#26384b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your PropEase maintenance portal is ready.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f5f8;">
      <tr>
        <td class="email-outer" align="center" style="padding:30px 16px;">
          <table class="email-card" role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e3e9ef;border-radius:10px;overflow:hidden;">
            <tr>
              <td class="email-header" style="padding:24px 34px;background:#14283f;">
                <div style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:.2px;">PropEase</div>
                <div style="margin-top:5px;color:#c5d2df;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;">Property management, made simpler</div>
              </td>
            </tr>
            <tr>
              <td class="email-content" style="padding:30px 34px 26px;">
                <p style="margin:0 0 8px;color:#64748b;font-size:12px;">TENANT MAINTENANCE PORTAL</p>
                <h1 style="margin:0 0 18px;color:#14283f;font-size:25px;line-height:1.3;">Maintenance access is ready</h1>
                <p style="margin:0 0 18px;color:#26384b;font-size:15px;">Hello <strong>${escape(input.tenantName)}</strong>,</p>
                <p style="margin:0 0 20px;color:#526275;font-size:14px;line-height:1.65;">Use your secure portal to report maintenance issues and follow their progress for <strong>${escape(input.propertyName)}</strong>${input.unitLabel ? ` (${escape(input.unitLabel)})` : ''}.</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:20px;border:1px solid #e5ebf0;border-radius:7px;background:#f8fafc;">
                  <tr><td style="padding:15px 16px;">
                    <div style="margin-bottom:7px;color:#64748b;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Property</div>
                    <div style="color:#172f49;font-size:15px;font-weight:700;">${escape(input.propertyName)}</div>
                    ${input.unitLabel ? `<div style="margin-top:4px;color:#42566c;font-size:13px;">${escape(input.unitLabel)}</div>` : ''}
                  </td></tr>
                </table>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;">
                  <tr><td align="center" bgcolor="#16794b" style="border-radius:6px;">
                    <a href="${escape(input.maintenanceUrl)}" style="display:inline-block;padding:13px 22px;border:1px solid #16794b;border-radius:6px;background:#16794b;color:#ffffff;font-size:14px;font-weight:700;line-height:1.2;text-align:center;text-decoration:none;">Open Maintenance Portal</a>
                  </td></tr>
                </table>
                <p style="margin:0 0 16px;color:#8794a3;font-size:11px;line-height:1.5;">This secure link expires on ${escape(expirationDate)}.</p>
                <p style="margin:0 0 16px;border-left:3px solid #d5e4f1;padding:10px 12px;background:#f7f9fc;color:#526275;font-size:12px;line-height:1.6;"><strong>This email is separate from your lease review.</strong> To review or respond to the lease offer, open the separate lease agreement email.</p>
                <p style="margin:0;color:#526275;font-size:13px;line-height:1.6;">If you were not expecting this link, contact your property manager.<br><br><strong>PropEase Team</strong></p>
              </td>
            </tr>
            <tr>
              <td class="email-footer" style="border-top:1px solid #e8edf2;padding:16px 34px;background:#fbfcfd;color:#8794a3;font-size:11px;line-height:1.5;">PropEase · A clear place to manage your rental.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
