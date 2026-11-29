import { MaintenancePriority, MaintenanceStatus } from '@prisma/client';

export type TenantMaintenanceUpdateEmailInput = {
  tenantName: string;
  propertyName: string;
  unitLabel: string;
  category: string;
  description: string;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  assignedPersonName?: string | null;
  assignedPersonPhone?: string | null;
  managerNote?: string | null;
  resolutionNotes?: string | null;
  tenantPortalUrl: string;
};

const statusLabels: Record<MaintenanceStatus, string> = {
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  COMPLETION_REPORTED: 'Completion reported',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusMessage(status: MaintenanceStatus): string {
  switch (status) {
    case MaintenanceStatus.APPROVED:
      return 'Your maintenance request has been approved.';
    case MaintenanceStatus.ASSIGNED:
      return 'A worker has been assigned to your maintenance request.';
    case MaintenanceStatus.IN_PROGRESS:
      return 'Work on your maintenance request is in progress.';
    case MaintenanceStatus.COMPLETION_REPORTED:
      return 'The work has been reported as complete and is awaiting manager review.';
    case MaintenanceStatus.COMPLETED:
      return 'Your maintenance request has been marked complete.';
    case MaintenanceStatus.REJECTED:
      return 'Your maintenance request was not approved. Review the manager feedback below.';
    case MaintenanceStatus.SUBMITTED:
      return 'Your maintenance request has been updated.';
  }
}

function priorityLabel(priority: MaintenancePriority): string {
  switch (priority) {
    case MaintenancePriority.NORMAL:
      return 'Medium';
    case MaintenancePriority.LOW:
      return 'Low';
    case MaintenancePriority.HIGH:
      return 'High';
    case MaintenancePriority.URGENT:
      return 'Urgent';
  }
}

export function createTenantMaintenanceUpdateEmail(
  input: TenantMaintenanceUpdateEmailInput,
) {
  const status = statusLabels[input.status];
  const category = input.category.trim() || 'Maintenance request';
  const managerNote = input.managerNote?.trim();
  const resolutionNotes = input.resolutionNotes?.trim();
  const workerName = input.assignedPersonName?.trim();
  const workerPhone = input.assignedPersonPhone?.trim();
  const phoneLink = workerPhone?.replace(/[^\d+*#]/g, '');
  const subject = `${category} update: ${status} | PropEase`;
  const intro = statusMessage(input.status);
  const text = [
    `Hello ${input.tenantName},`,
    '',
    intro,
    '',
    `Request: ${category}`,
    `Status: ${status}`,
    `Priority: ${priorityLabel(input.priority)}`,
    `Property: ${input.propertyName}`,
    `Unit: ${input.unitLabel}`,
    `Description: ${input.description}`,
    ...(workerName ? ['', `Assigned worker: ${workerName}`] : []),
    ...(workerPhone ? [`Worker phone: ${workerPhone}`] : []),
    ...(managerNote ? ['', `Manager feedback: ${managerNote}`] : []),
    ...(resolutionNotes ? ['', `Completion summary: ${resolutionNotes}`] : []),
    '',
    'You can review this update in your Tenant Portal.',
    input.tenantPortalUrl,
    '',
    'PropEase',
  ].join('\n');
  const rows = [
    ['Request', category],
    ['Status', status],
    ['Priority', priorityLabel(input.priority)],
    ['Property', input.propertyName],
    ['Unit', input.unitLabel],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#64748b;font-size:13px;">${escapeHtml(label)}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#172f49;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(value)}</td>
        </tr>`,
    )
    .join('');
  const feedback = [
    ...(managerNote
      ? [
          `<tr><td style="padding:15px 16px;border-bottom:${resolutionNotes ? '1px solid #e8edf2' : '0'};">
            <div style="margin-bottom:6px;color:#526275;font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;">Manager feedback</div>
            <div style="color:#26384b;font-size:14px;line-height:1.6;white-space:pre-wrap;">${escapeHtml(managerNote)}</div>
          </td></tr>`,
        ]
      : []),
    ...(resolutionNotes
      ? [
          `<tr><td style="padding:15px 16px;">
            <div style="margin-bottom:6px;color:#526275;font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;">Completion summary</div>
            <div style="color:#26384b;font-size:14px;line-height:1.6;white-space:pre-wrap;">${escapeHtml(resolutionNotes)}</div>
          </td></tr>`,
        ]
      : []),
  ].join('');
  const worker = workerName
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;border:1px solid #dfe8f1;border-radius:7px;background:#f8fafc;">
        <tr><td style="padding:14px 16px;">
          <div style="margin-bottom:7px;color:#526275;font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;">Assigned worker</div>
          <div style="color:#172f49;font-size:14px;font-weight:700;">${escapeHtml(workerName)}</div>
          ${workerPhone ? `<div style="margin-top:5px;font-size:13px;"><a href="tel:${escapeHtml(phoneLink ?? '')}" style="color:#225b85;text-decoration:none;">${escapeHtml(workerPhone)}</a></div>` : ''}
        </td></tr>
      </table>`
    : '';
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
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(`${category}: ${status}`)}</div>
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
                <div style="display:inline-block;border:1px solid #c9dafa;border-radius:20px;padding:6px 11px;background:#eff6ff;color:#245caa;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;">${escapeHtml(status)}</div>
                <h1 style="margin:16px 0 12px;color:#14283f;font-size:25px;line-height:1.3;">Maintenance request update</h1>
                <p style="margin:0 0 22px;color:#526275;font-size:14px;line-height:1.65;">Hello <strong style="color:#26384b;">${escapeHtml(input.tenantName)}</strong>, ${escapeHtml(intro)}</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;border-collapse:collapse;border:1px solid #e8edf2;border-radius:7px;">
                  ${rows}
                </table>
                <div style="margin:0 0 8px;color:#172f49;font-size:13px;font-weight:700;">Request details</div>
                <div style="margin:0 0 18px;padding:13px 15px;border:1px solid #e8edf2;border-radius:7px;background:#fbfcfd;color:#526275;font-size:13px;line-height:1.65;white-space:pre-wrap;">${escapeHtml(input.description)}</div>
                ${worker}
                ${feedback ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;border:1px solid #e8edf2;border-radius:7px;background:#fbfcfd;">${feedback}</table>` : ''}
                <p style="margin:22px 0 16px;color:#526275;font-size:13px;line-height:1.65;">You can review the latest status in your Tenant Portal.</p>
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
