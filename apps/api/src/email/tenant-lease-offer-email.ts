export type TenantLeaseOfferEmailInput = {
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  propertyAddress: string;
  currency: string;
  rentAmount: string;
  depositAmount: string;
  startDate: string;
  endDate: string;
  paymentFrequency: string;
  dueDay: number;
  utilitiesResponsibility?: string | null;
  additionalTerms?: unknown;
  loginUrl: string;
  logoUrl: string;
  reviewUrl: string;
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

function displayDate(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function displayAmount(value: string, currency: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return `${value} ${currency}`;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${value} ${currency}`;
  }
}

function ordinal(value: number): string {
  const mod100 = value % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? 'th'
      : value % 10 === 1
        ? 'st'
        : value % 10 === 2
          ? 'nd'
          : value % 10 === 3
            ? 'rd'
            : 'th';
  return `${value}${suffix}`;
}

function durationLabel(startDate: string, endDate: string): string {
  const start = new Date(`${startDate.slice(0, 10)}T00:00:00.000Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end < start
  ) {
    return 'As stated in the agreement';
  }
  const inclusiveDays =
    Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const months = Math.max(1, Math.round(inclusiveDays / 30.436875));
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  const parts: string[] = [];
  if (years) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`);
  if (remainingMonths) {
    parts.push(
      `${remainingMonths} ${remainingMonths === 1 ? 'month' : 'months'}`,
    );
  }
  return parts.join(', ') || '1 month';
}

function termEntries(value: unknown): Array<[string, string]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const entries: Array<[string, string]> = [];
  const add = (label: string, item: unknown) => {
    if (
      typeof item === 'string' ||
      typeof item === 'number' ||
      typeof item === 'boolean'
    ) {
      const text = String(item).trim();
      if (text) entries.push([label, text.slice(0, 300)]);
    } else if (Array.isArray(item)) {
      const values = item.filter((part): part is string | number | boolean =>
        ['string', 'number', 'boolean'].includes(typeof part),
      );
      if (values.length) entries.push([label, values.join(', ').slice(0, 300)]);
    } else if (item && typeof item === 'object') {
      for (const [childKey, childValue] of Object.entries(item)) {
        add(`${label} — ${humanize(childKey)}`, childValue);
        if (entries.length >= 6) break;
      }
    }
  };
  for (const [key, item] of Object.entries(value)) {
    add(humanize(key), item);
    if (entries.length >= 6) break;
  }
  return entries;
}

function humanize(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function createTenantLeaseOfferEmail(
  input: TenantLeaseOfferEmailInput,
): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `Your Lease Agreement for ${input.propertyName}`;
  const rent = displayAmount(input.rentAmount, input.currency);
  const deposit = displayAmount(input.depositAmount, input.currency);
  const startDate = displayDate(input.startDate);
  const endDate = displayDate(input.endDate);
  const duration = durationLabel(input.startDate, input.endDate);
  const dueDate = `The ${ordinal(input.dueDay)} of each month`;
  const utilities =
    input.utilitiesResponsibility?.trim() ||
    'Not specified in this offer; see the full agreement for details.';
  const conditions = termEntries(input.additionalTerms);
  const loginUrl = input.loginUrl;
  const logoUrl = input.logoUrl;
  const reviewUrl = input.reviewUrl;
  const expirationDate = displayDate(input.expiresAt.toISOString());

  const text = [
    `Hi ${input.tenantName},`,
    `Welcome to PropEase. Your lease agreement for ${input.propertyName} (${input.unitLabel}) is ready in PropEase.`,
    '',
    'Here are the key terms:',
    `Monthly rent: ${rent} (due ${dueDate})`,
    `Security deposit: ${deposit}`,
    `Lease start date: ${startDate}`,
    `Lease end date: ${endDate}`,
    `Lease duration: ${duration}`,
    `Payment frequency: ${humanize(input.paymentFrequency)}`,
    `Utilities responsibility: ${utilities}`,
    `Property location: ${input.propertyAddress}`,
    ...(conditions.length
      ? [
          '',
          'ADDITIONAL CONDITIONS',
          ...conditions.map(([label, value]) => `${label}: ${value}`),
        ]
      : []),
    '',
    'Sign in to PropEase using this email address. Your tenant profile will be connected to the details on your lease, and you will be asked to create a PropEase password the first time you sign in.',
    '',
    `Sign in to PropEase: ${loginUrl}`,
    '',
    'You can also open the secure lease review link below to read the agreement and respond. If you have questions or want to request changes, we are happy to help.',
    `Review the full agreement: ${reviewUrl}`,
    `This secure review link expires on ${expirationDate}.`,
    '',
    'Best,',
    'PropEase Team',
  ].join('\n');

  const rows = [
    ['Monthly rent', rent],
    ['Security deposit', deposit],
    ['Lease start', startDate],
    ['Lease end', endDate],
    ['Lease duration', duration],
    ['Payment frequency', humanize(input.paymentFrequency)],
    ['Payment due', dueDate],
  ];
  const escape = (value: string) => escapeHtml(value);
  const summaryRows = rows
    .map(
      ([label, value]) => `
        <tr>
          <td class="summary-label" style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#64748b;font-size:13px;">${escape(label)}</td>
          <td class="summary-value" style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#172f49;font-size:13px;font-weight:600;text-align:right;">${escape(value)}</td>
        </tr>`,
    )
    .join('');
  const conditionRows = conditions
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:7px 0;color:#64748b;font-size:12px;vertical-align:top;">${escape(label)}</td>
          <td style="padding:7px 0;color:#334155;font-size:12px;text-align:right;vertical-align:top;">${escape(value)}</td>
        </tr>`,
    )
    .join('');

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
        .summary-label,.summary-value { padding:9px 7px !important;font-size:12px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif;color:#26384b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your lease has been updated. Sign in to PropEase to access your tenant account.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f5f8;">
      <tr>
        <td class="email-outer" align="center" style="padding:30px 16px;">
          <table class="email-card" role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e3e9ef;border-radius:10px;overflow:hidden;">
            <tr>
              <td class="email-header" style="padding:24px 34px;background:#14283f;">
                <img src="${escape(logoUrl)}" width="168" alt="PropEase" style="display:block;width:168px;max-width:100%;height:auto;border:0;">
              </td>
            </tr>
            <tr>
              <td class="email-content" style="padding:30px 34px 26px;">
                <p style="margin:0 0 8px;color:#64748b;font-size:12px;">LEASE OFFER</p>
                <h1 style="margin:0 0 18px;color:#14283f;font-size:25px;line-height:1.3;">${escape(subject)}</h1>
                <p style="margin:0 0 10px;color:#26384b;font-size:15px;">Hi <strong>${escape(input.tenantName)}</strong>,</p>
                <p style="margin:0 0 22px;color:#526275;font-size:14px;line-height:1.65;">Welcome to PropEase. Your lease agreement for <strong>${escape(input.propertyName)}</strong> (${escape(input.unitLabel)}) is ready. Sign in with Google using this email address and your tenant profile will be connected to the details on your lease. The first time you sign in, you will be asked to create a PropEase password.</p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:20px;border:1px solid #e5ebf0;border-radius:7px;background:#f8fafc;">
                  <tr><td style="padding:15px 16px;">
                    <div style="margin-bottom:7px;color:#64748b;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Property</div>
                    <div style="color:#172f49;font-size:15px;font-weight:700;">${escape(input.propertyName)}</div>
                    <div style="margin-top:4px;color:#42566c;font-size:13px;">${escape(input.unitLabel)}</div>
                    <div style="margin-top:4px;color:#64748b;font-size:12px;line-height:1.5;">${escape(input.propertyAddress)}</div>
                  </td></tr>
                </table>

                <div style="margin:0 0 8px;color:#172f49;font-size:14px;font-weight:700;">Here are the key terms</div>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e8edf2;border-radius:7px;">
                  ${summaryRows}
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:19px;border-top:1px solid #e8edf2;">
                  <tr><td style="padding:15px 0 0;">
                    <div style="margin-bottom:5px;color:#172f49;font-size:13px;font-weight:700;">Utilities responsibility</div>
                    <div style="color:#526275;font-size:13px;line-height:1.6;">${escape(utilities)}</div>
                  </td></tr>
                </table>
                ${
                  conditions.length
                    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;border-top:1px solid #e8edf2;">
                  <tr><td style="padding-top:14px;">
                    <div style="margin-bottom:4px;color:#172f49;font-size:13px;font-weight:700;">Additional conditions</div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${conditionRows}</table>
                  </td></tr>
                </table>`
                    : ''
                }

                <p style="margin:22px 0 16px;color:#526275;font-size:13px;line-height:1.65;">View your lease and respond to the offer. You can sign in to your tenant account using the same email address.</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;">
                  <tr><td align="center" bgcolor="#225b85" style="border-radius:6px;">
                    <a href="${escape(reviewUrl)}" style="display:inline-block;padding:13px 22px;border:1px solid #225b85;border-radius:6px;background:#225b85;color:#ffffff;font-size:14px;font-weight:700;line-height:1.2;text-align:center;text-decoration:none;">View Lease</a>
                  </td></tr>
                </table>
                <p style="margin:0 0 8px;color:#526275;font-size:13px;line-height:1.65;">To access your tenant account, <a href="${escape(loginUrl)}" style="color:#225b85;font-weight:700;">sign in to PropEase</a>. If anything is unclear, we are happy to help.</p>
                <p style="margin:0 0 16px;color:#8794a3;font-size:11px;line-height:1.5;">This secure review link expires on ${escape(expirationDate)}.</p>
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
