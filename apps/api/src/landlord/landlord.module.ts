import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { OrganisationsModule } from '../organisations/organisations.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { FilesModule } from '../files/files.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  LandlordController,
  DocuSignConnectController,
  TenantLeaseTerminationReviewController,
  TenantLeaseReviewController,
  TeamInvitationController,
} from './landlord.controller.js';
import { TenantMaintenanceController } from './tenant-maintenance.controller.js';
import { TenantPortalController } from './tenant-portal.controller.js';
import { LandlordService } from './landlord.service.js';
import { LeaseTerminationService } from './lease-termination.service.js';
import { TenantMaintenanceService } from './tenant-maintenance.service.js';
import { TenantPortalService } from './tenant-portal.service.js';
import { TenantLeaseOnboardingService } from './tenant-lease-onboarding.service.js';
import { LandlordPermissionsGuard } from './landlord-permissions.guard.js';
import { LandlordSubscriptionModule } from './landlord-subscription.module.js';
import { DocuSignService } from './docusign.service.js';

@Module({
  imports: [
    AuthModule,
    EmailModule,
    OrganisationsModule,
    DocumentsModule,
    FilesModule,
    NotificationsModule,
    LandlordSubscriptionModule,
  ],
  controllers: [
    LandlordController,
    DocuSignConnectController,
    TenantLeaseReviewController,
    TenantLeaseTerminationReviewController,
    TeamInvitationController,
    TenantMaintenanceController,
    TenantPortalController,
  ],
  providers: [
    LandlordService,
    LeaseTerminationService,
    TenantLeaseOnboardingService,
    DocuSignService,
    TenantMaintenanceService,
    TenantPortalService,
    LandlordPermissionsGuard,
  ],
})
export class LandlordModule {}
