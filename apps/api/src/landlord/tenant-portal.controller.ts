import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAccessGuard } from '../auth/jwt-access.guard.js';
import type { AccessTokenClaims } from '../auth/auth.types.js';
import { PdfService } from '../documents/pdf.service.js';
import { CreateUploadDto } from '../files/dto/create-upload.dto.js';
import {
  TenantContactManagerInput,
  TenantPaymentReportInput,
  TenantRequestInput,
  TenantRequestUpdateInput,
  TenantRequestMessageInput,
  TenantInspectionCommentInput,
  TenantInspectionResponseInput,
  TenantProfilePhotoCompleteInput,
  TenantProfileUpdateInput,
} from './dto/tenant-portal.dto.js';
import { TenantPortalService } from './tenant-portal.service.js';

@Controller('tenant-portal')
@UseGuards(JwtAccessGuard)
export class TenantPortalController {
  constructor(
    private readonly portal: TenantPortalService,
    private readonly pdf: PdfService,
  ) {}

  @Get()
  getPortal(@CurrentUser() user: AccessTokenClaims) {
    return this.portal.getPortal(user.sub);
  }

  @Patch('profile')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  updateProfile(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: TenantProfileUpdateInput,
  ) {
    return this.portal.updateProfile(user.sub, input);
  }

  @Post('profile/photo/upload-url')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  createProfilePhotoUploadUrl(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: CreateUploadDto,
  ) {
    return this.portal.createProfilePhotoUploadUrl(user.sub, input);
  }

  @Post('profile/photo/complete')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  completeProfilePhotoUpload(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: TenantProfilePhotoCompleteInput,
  ) {
    return this.portal.completeProfilePhotoUpload(user.sub, input.fileId);
  }

  @Post('requests')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  createRequest(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: TenantRequestInput,
  ) {
    return this.portal.createRequest(user.sub, input);
  }

  @Patch('requests/:requestId')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  updateRequest(
    @CurrentUser() user: AccessTokenClaims,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() input: TenantRequestUpdateInput,
  ) {
    return this.portal.updateRequest(user.sub, requestId, input);
  }

  @Delete('requests/:requestId')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  deleteRequest(
    @CurrentUser() user: AccessTokenClaims,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.portal.deleteRequest(user.sub, requestId);
  }

  @Post('requests/:requestId/messages')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  sendRequestMessage(
    @CurrentUser() user: AccessTokenClaims,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() input: TenantRequestMessageInput,
  ) {
    return this.portal.sendRequestMessage(user.sub, requestId, input);
  }

  @Post('inspections/:inspectionId/comments')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  addInspectionComment(
    @CurrentUser() user: AccessTokenClaims,
    @Param('inspectionId', ParseUUIDPipe) inspectionId: string,
    @Body() input: TenantInspectionCommentInput,
  ) {
    return this.portal.addInspectionComment(user.sub, inspectionId, input);
  }

  @Post('inspections/:inspectionId/acknowledge')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  acknowledgeInspection(
    @CurrentUser() user: AccessTokenClaims,
    @Param('inspectionId', ParseUUIDPipe) inspectionId: string,
  ) {
    return this.portal.acknowledgeInspection(user.sub, inspectionId);
  }

  @Patch('inspections/:inspectionId/response')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  respondToInspection(
    @CurrentUser() user: AccessTokenClaims,
    @Param('inspectionId', ParseUUIDPipe) inspectionId: string,
    @Body() input: TenantInspectionResponseInput,
  ) {
    return this.portal.respondToInspection(user.sub, inspectionId, input);
  }

  @Post('payment-reports')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  createPaymentReport(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: TenantPaymentReportInput,
  ) {
    return this.portal.createPaymentReport(user.sub, input);
  }

  @Get('payments/:paymentId/receipt')
  async paymentReceipt(
    @CurrentUser() user: AccessTokenClaims,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    const payment = await this.portal.paymentReceipt(user.sub, paymentId);
    const allocations = payment.allocations.length
      ? payment.allocations.map(({ allocatedAmount, rentCharge }) =>
          `${rentCharge.tenancy.unit?.property.name ?? 'Property'} / ${rentCharge.tenancy.unit?.unitNumber ?? 'Rental space'} — ${rentCharge.period}: ${allocatedAmount.toString()} ${payment.organisation.currency}`,
        ).join('\n')
      : 'No rent charge allocation recorded';
    const allocatedAmount = payment.allocations.reduce(
      (total, allocation) => total.plus(allocation.allocatedAmount),
      new Prisma.Decimal(0),
    );
    const unappliedCredit = payment.amount.minus(allocatedAmount);
    const content = await this.pdf.renderDocument('PropEase payment receipt', [
      {
        heading: 'Receipt details',
        body: [
          `Receipt: ${payment.id}`,
          `Organisation: ${payment.organisation.name}`,
          `Tenant: ${payment.tenant?.legalName ?? 'Unassigned'}`,
          `Amount: ${payment.amount.toString()} ${payment.organisation.currency}`,
          `Method: ${payment.method.replaceAll('_', ' ')}`,
          `Reference: ${payment.reference ?? 'Not provided'}`,
          `Charge period note: ${payment.note ?? 'Not provided'}`,
          `Received: ${payment.receivedAt.toISOString()}`,
          'Record status: Recorded by the property manager',
        ].join('\n'),
      },
      { heading: 'Rent allocations', body: allocations },
      {
        heading: 'Unapplied advance credit',
        body: `${unappliedCredit.toString()} ${payment.organisation.currency} currently remains available for future rent charges.`,
      },
      {
        heading: 'Important',
        body: 'This receipt confirms a payment record entered by the property manager. It is not proof of bank, card, or mobile-money settlement.',
      },
    ]);
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `attachment; filename="receipt-${payment.id}.pdf"`,
    });
  }

  @Post('contact-manager')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  contactManager(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: TenantContactManagerInput,
  ) {
    return this.portal.contactManager(user.sub, input);
  }

  @Post('uploads/upload-url')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  createUploadUrl(
    @CurrentUser() user: AccessTokenClaims,
    @Body() input: CreateUploadDto,
  ) {
    return this.portal.createUploadUrl(user.sub, input);
  }

  @Post('uploads/:fileId/complete')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  completeUpload(
    @CurrentUser() user: AccessTokenClaims,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.portal.completeUpload(user.sub, fileId);
  }

  @Get('files/:fileId/download-url')
  createDownloadUrl(
    @CurrentUser() user: AccessTokenClaims,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.portal.createDownloadUrl(user.sub, fileId);
  }
}
