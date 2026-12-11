import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OrganisationsModule } from '../organisations/organisations.module.js';
import { LandlordSubscriptionModule } from '../landlord/landlord-subscription.module.js';
import { FilesController } from './files.controller.js';
import { ProfileAvatarController } from './profile-avatar.controller.js';
import { ObjectStorageService } from './object-storage.service.js';

@Module({
  imports: [AuthModule, OrganisationsModule, LandlordSubscriptionModule],
  controllers: [FilesController, ProfileAvatarController],
  providers: [ObjectStorageService],
  exports: [ObjectStorageService],
})
export class FilesModule {}
