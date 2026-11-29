import { NotificationsService } from '../notifications/notifications.service.js';
import type { LeaseInspectionLifecycleResult } from './inspection-lifecycle.js';

export interface InspectionNoticeRecipient {
  userId: string | null;
  email: string | null;
}

export interface InspectionNotice {
  organisationId: string;
  inspectionId: string;
  recipient: InspectionNoticeRecipient;
  role: 'manager' | 'tenant';
  template: string;
  title: string;
  message: string;
  actionLabel: string;
  actionUrl: string;
  deduplicationKey: string;
}

export async function sendInspectionNotice(
  notifications: NotificationsService,
  input: InspectionNotice,
): Promise<void> {
  const { recipient } = input;
  if (recipient.userId) {
    await Promise.all([
      notifications.createInApp({
        userId: recipient.userId,
        organisationId: input.organisationId,
        template: input.template,
        title: input.title,
        message: input.message,
        actionLabel: input.actionLabel,
        actionUrl: input.actionUrl,
        deduplicationKey: `${input.deduplicationKey}:${input.role}:in-app`,
      }),
      notifications.enqueueEmail({
        userId: recipient.userId,
        organisationId: input.organisationId,
        template: input.template,
        subject: input.title,
        text: `${input.message}\n\n${input.actionLabel}: ${input.actionUrl}`,
        deduplicationKey: `${input.deduplicationKey}:${input.role}:email`,
      }),
    ]);
    return;
  }

  if (!recipient.email) {
    throw new Error(`Inspection ${input.inspectionId} recipient has no account or email address`);
  }
  await notifications.sendDirectEmail(
    recipient.email,
    input.title,
    `${input.message}\n\n${input.actionLabel}: ${input.actionUrl}`,
  );
}

export async function notifyLeaseInspectionCreated(
  notifications: NotificationsService,
  inspection: LeaseInspectionLifecycleResult,
): Promise<void> {
  const label = inspection.type.replaceAll('_', ' ').toLowerCase();
  await Promise.all([
    sendInspectionNotice(notifications, {
      organisationId: inspection.organisationId,
      inspectionId: inspection.inspectionId,
      recipient: { userId: inspection.managerUserId, email: null },
      role: 'manager',
      template: 'inspection_assigned',
      title: `New ${label} assigned`,
      message: `A ${label} inspection is pending for ${inspection.tenant.legalName}.`,
      actionLabel: 'View inspection',
      actionUrl: `/dashboard?section=Inspections&inspection=${inspection.inspectionId}`,
      deduplicationKey: `inspection:${inspection.inspectionId}:created`,
    }),
    sendInspectionNotice(notifications, {
      organisationId: inspection.organisationId,
      inspectionId: inspection.inspectionId,
      recipient: {
        userId: inspection.tenant.userId,
        email: inspection.tenant.email,
      },
      role: 'tenant',
      template: 'inspection_created',
      title: `${label.charAt(0).toUpperCase()}${label.slice(1)} created`,
      message: `Your property manager created a ${label} inspection. You can view its details in your tenant portal.`,
      actionLabel: 'View inspection',
      actionUrl: `/tenant-portal?inspection=${inspection.inspectionId}`,
      deduplicationKey: `inspection:${inspection.inspectionId}:created`,
    }),
  ]);
}
