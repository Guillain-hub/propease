import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAccessGuard } from '../auth/jwt-access.guard.js';
import type { AccessTokenClaims } from '../auth/auth.types.js';
import { CreateProfileAvatarUploadDto } from './dto/create-profile-avatar-upload.dto.js';
import { ObjectStorageService } from './object-storage.service.js';

@Controller('auth/profile/avatar')
@UseGuards(JwtAccessGuard)
export class ProfileAvatarController {
  constructor(private readonly storage: ObjectStorageService) {}

  @Post('upload-url')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  createUploadUrl(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: CreateProfileAvatarUploadDto,
  ) {
    return this.storage.createProfileAvatarUploadUrl(user.sub, input);
  }

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  completeUpload(@CurrentUser() user: AccessTokenClaims) {
    return this.storage.completeProfileAvatarUpload(user.sub);
  }

  @Get('download-url')
  @Header('Cache-Control', 'no-store')
  createDownloadUrl(@CurrentUser() user: AccessTokenClaims) {
    return this.storage.createProfileAvatarDownloadUrl(user.sub);
  }
}
