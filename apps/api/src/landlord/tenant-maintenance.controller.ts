import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreateUploadDto } from '../files/dto/create-upload.dto.js';
import { TenantMaintenanceService } from './tenant-maintenance.service.js';
import {
  TenantMaintenanceCompletionInput,
  TenantMaintenanceRequestInput,
} from './dto/tenant-maintenance.dto.js';

@Controller('tenant-maintenance/:token')
export class TenantMaintenanceController {
  constructor(private readonly maintenance: TenantMaintenanceService) {}

  @Get()
  getPortal(@Param('token') token: string) {
    return this.maintenance.getPortal(token);
  }

  @Post('requests')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  createRequest(
    @Param('token') token: string,
    @Body() input: TenantMaintenanceRequestInput,
  ) {
    return this.maintenance.createRequest(token, input);
  }

  @Post('requests/:requestId/completion')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  reportCompletion(
    @Param('token') token: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() input: TenantMaintenanceCompletionInput,
  ) {
    return this.maintenance.reportCompletion(token, requestId, input);
  }

  @Post('uploads/upload-url')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  createUploadUrl(
    @Param('token') token: string,
    @Body() input: CreateUploadDto,
  ) {
    return this.maintenance.createUploadUrl(token, input);
  }

  @Post('uploads/:fileId/complete')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  completeUpload(
    @Param('token') token: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.maintenance.completeUpload(token, fileId);
  }

  @Get('media/:fileId/download-url')
  createPhotoDownloadUrl(
    @Param('token') token: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.maintenance.createPhotoDownloadUrl(token, fileId);
  }
}
