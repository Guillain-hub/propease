export type TenantLeaseActivationEmailInput = {
  tenantName: string;
  propertyName: string;
  loginUrl: string;
  signedLeaseUrl: string;
  leaseActive: boolean;
  leaseStartDate: Date;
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
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(value);
}

export function createTenantLeaseActivationEmail(
  input: TenantLeaseActivationEmailInput,
) {
  const activationMessage = input.leaseActive
    ? `Your lease for ${input.propertyName} has been activated in PropEase.`
    : `Your lease for ${input.propertyName} has been approved and is scheduled to start on ${displayDate(input.leaseStartDate)}.`;
  const subject = input.leaseActive
    ? `Your lease has been activated for ${input.propertyName} | PropEase`
    : `Your lease has been approved for ${input.propertyName} | PropEase`;
  const text = [
    `Hello ${input.tenantName},`,
    '',
    activationMessage,
    '',
    'Sign in using the same email address on your lease. If this is your first time, choose the email-code option. PropEase will match your tenant profile to the lease, then ask you to create a PropEase password before opening your account.',
    '',
    `Sign in to PropEase: ${input.loginUrl}`,
    `View your signed lease: ${input.signedLeaseUrl}`,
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
  </head>
  <body style="margin:0;padding:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif;color:#26384b;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f5f8;">
      <tr>
        <td align="center" style="padding:30px 16px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e3e9ef;border-radius:10px;overflow:hidden;">
            <tr>
              <td style="padding:24px 34px;background:#14283f;color:#ffffff;font-size:20px;font-weight:700;">PropEase</td>
            </tr>
            <tr>
              <td style="padding:30px 34px 26px;">
                <p style="margin:0 0 8px;color:#64748b;font-size:12px;">TENANT ACCOUNT</p>
                <h1 style="margin:0 0 18px;color:#14283f;font-size:25px;line-height:1.3;">${input.leaseActive ? 'Your lease is active' : 'Your lease is approved'}</h1>
                <p style="margin:0 0 18px;color:#26384b;font-size:15px;">Hello <strong>${escape(input.tenantName)}</strong>,</p>
                <p style="margin:0 0 22px;color:#526275;font-size:14px;line-height:1.65;">${escape(activationMessage)}</p>
                <p style="margin:0 0 20px;color:#526275;font-size:14px;line-height:1.65;">Sign in with the same email address used for your lease. If this is your first time, choose the email-code option. PropEase will match your tenant profile to the lease, then ask you to create a PropEase password before opening your account.</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;">
                  <tr><td align="center" bgcolor="#16794b" style="border-radius:6px;">
                    <a href="${escape(input.loginUrl)}" style="display:inline-block;padding:13px 22px;border:1px solid #16794b;border-radius:6px;background:#16794b;color:#ffffff;font-size:14px;font-weight:700;line-height:1.2;text-align:center;text-decoration:none;">Sign in</a>
                  </td></tr>
                </table>
                <p style="margin:0;color:#526275;font-size:13px;line-height:1.6;">You can also <a href="${escape(input.signedLeaseUrl)}" style="color:#17613f;font-weight:600;">view your signed lease</a>.</p>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #e8edf2;padding:16px 34px;background:#fbfcfd;color:#8794a3;font-size:11px;line-height:1.5;">PropEase · A clear place to manage your rental.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
