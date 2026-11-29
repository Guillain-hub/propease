export type TenantPaymentReportEmailInput = {
  status: 'CONFIRMED' | 'REJECTED';
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  amount: string;
  currency: string;
  rentPeriod: string;
  receivedAt: Date | string;
  paymentMethod: string;
  reference?: string | null;
  rejectionReason?: string | null;
  tenantPortalUrl: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatAmount(amount: string, currency: string): string {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return `${amount} ${currency}`;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(numericAmount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function formatDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function formatRentPeriod(value: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return value;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return new Intl.DateTimeFormat('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatPaymentMethod(value: string): string {
  return value
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function createTenantPaymentReportEmail(
  input: TenantPaymentReportEmailInput,
) {
  const confirmed = input.status === 'CONFIRMED';
  const rentPeriod = formatRentPeriod(input.rentPeriod);
  const amount = formatAmount(input.amount, input.currency);
  const receivedDate = formatDate(input.receivedAt);
  const method = formatPaymentMethod(input.paymentMethod);
  const reference = input.reference?.trim() || 'Not provided';
  const rejectionReason =
    input.rejectionReason?.trim() || 'Please contact your property manager for more information.';
  const subject = confirmed
    ? `Payment report confirmed for ${rentPeriod} | PropEase`
    : `Update needed: payment report for ${rentPeriod} | PropEase`;
  const heading = confirmed ? 'Payment report confirmed' : 'Payment report needs attention';
  const preview = confirmed
    ? `Your ${rentPeriod} payment report has been confirmed and recorded.`
    : `Your ${rentPeriod} payment report was not approved. Review the manager's reason.`;
  const intro = confirmed
    ? `Your payment report has been confirmed by the property manager and recorded toward rent for ${rentPeriod}.`
    : `Your payment report for ${rentPeriod} was not approved by the property manager. Please review the reason below.`;
  const statusColor = confirmed ? '#16794b' : '#a84a21';
  const statusBackground = confirmed ? '#e9f7ef' : '#fff1e9';
  const statusBorder = confirmed ? '#bce6ce' : '#f2cdbd';
  const text = [
    `Hello ${input.tenantName},`,
    '',
    intro,
    '',
    `Property: ${input.propertyName}`,
    `Unit: ${input.unitLabel}`,
    `Rent month: ${rentPeriod}`,
    `Amount reported: ${amount}`,
    `Payment method: ${method}`,
    `Payment date: ${receivedDate}`,
    `Reference: ${reference}`,
    ...(confirmed ? [] : ['', `Manager's reason: ${rejectionReason}`]),
    '',
    confirmed
      ? 'You can review the update in your Tenant Portal.'
      : 'Please contact your property manager if you have questions, or submit a corrected report in your Tenant Portal.',
    '',
    'PropEase',
  ].join('\n');
  const detailRows = [
    ['Property', input.propertyName],
    ['Unit', input.unitLabel],
    ['Rent month', rentPeriod],
    ['Amount reported', amount],
    ['Payment method', method],
    ['Payment date', receivedDate],
    ['Reference', reference],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <td class="detail-label" style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#64748b;font-size:13px;">${escapeHtml(label)}</td>
          <td class="detail-value" style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#172f49;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(value)}</td>
        </tr>`,
    )
    .join('');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${escapeHtml(subject)}</title>
    <style>
      @media only screen and (max-width:620px) {
        .email-outer { padding:12px !important; }
        .email-card { width:100% !important; }
        .email-header,.email-content,.email-footer { padding-left:20px !important;padding-right:20px !important; }
        .detail-label,.detail-value { padding:9px 7px !important;font-size:12px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif;color:#26384b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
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
                <div style="display:inline-block;border:1px solid ${statusBorder};border-radius:20px;padding:6px 11px;background:${statusBackground};color:${statusColor};font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;">${confirmed ? 'Confirmed' : 'Action needed'}</div>
                <h1 style="margin:16px 0 12px;color:#14283f;font-size:25px;line-height:1.3;">${escapeHtml(heading)}</h1>
                <p style="margin:0 0 12px;color:#26384b;font-size:15px;">Hello <strong>${escapeHtml(input.tenantName)}</strong>,</p>
                <p style="margin:0 0 22px;color:#526275;font-size:14px;line-height:1.65;">${escapeHtml(intro)}</p>
                ${
                  confirmed
                    ? ''
                    : `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;border:1px solid #f2cdbd;border-radius:7px;background:#fff8f4;">
                  <tr><td style="padding:15px 16px;">
                    <div style="margin-bottom:6px;color:#873c1c;font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;">Manager's reason</div>
                    <div style="color:#513b32;font-size:14px;line-height:1.6;white-space:pre-wrap;">${escapeHtml(rejectionReason)}</div>
                  </td></tr>
                </table>`
                }
                <div style="margin:0 0 9px;color:#172f49;font-size:13px;font-weight:700;">Report details</div>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e8edf2;border-radius:7px;">
                  ${detailRows}
                </table>
                <p style="margin:22px 0 16px;color:#526275;font-size:13px;line-height:1.65;">${
                  confirmed
                    ? 'You can review this update in your Tenant Portal.'
                    : 'If you believe this was rejected by mistake, contact your property manager. You can also submit a corrected report in your Tenant Portal.'
                }</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
                  <tr><td align="center" bgcolor="#225b85" style="border-radius:6px;">
                    <a href="${escapeHtml(input.tenantPortalUrl)}" style="display:inline-block;padding:13px 22px;border:1px solid #225b85;border-radius:6px;background:#225b85;color:#ffffff;font-size:14px;font-weight:700;line-height:1.2;text-align:center;text-decoration:none;">Open Tenant Portal</a>
                  </td></tr>
                </table>
                <p style="margin:0;color:#526275;font-size:13px;line-height:1.6;">Best,<br><strong>PropEase Team</strong></p>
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
