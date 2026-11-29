import { MaintenancePriority, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsEmail,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class TenantProfileUpdateInput {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string | null;
}

export class TenantProfilePhotoCompleteInput {
  @IsUUID('4')
  fileId!: string;
}

export class TenantRequestInput {
  @IsUUID('4')
  tenancyId!: string;

  @IsIn(['MAINTENANCE'])
  type!: 'MAINTENANCE';

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  category!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(160)
  title!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(10_000)
  description!: string;

  @IsEnum(MaintenancePriority)
  priority!: MaintenancePriority;

  @IsOptional()
  @IsDateString()
  preferredDate?: string;

  @IsOptional()
  @ArrayMaxSize(6)
  @IsUUID('4', { each: true })
  photoFileIds?: string[];
}

export class TenantRequestUpdateInput {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  category!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(160)
  title!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(10_000)
  description!: string;

  @IsEnum(MaintenancePriority)
  priority!: MaintenancePriority;

  @IsOptional()
  @IsDateString()
  preferredDate?: string;

  @IsOptional()
  @ArrayMaxSize(6)
  @IsUUID('4', { each: true })
  photoFileIds?: string[];
}

export class TenantRequestMessageInput {
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  message!: string;
}

export class TenantInspectionCommentInput {
  @IsOptional()
  @IsUUID('4')
  inspectionItemId?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(2_000)
  comment!: string;

  @IsOptional()
  @IsBoolean()
  isDispute?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('4', { each: true })
  photoFileIds?: string[];
}

export class TenantInspectionItemResponseInput {
  @IsUUID('4')
  inspectionItemId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  comment!: string;
}

export class TenantInspectionItemDecisionInput {
  @IsUUID('4')
  inspectionItemId!: string;

  @IsIn(['CONFIRMED', 'FLAGGED'])
  status!: 'CONFIRMED' | 'FLAGGED';

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('4', { each: true })
  photoFileIds?: string[];
}

export class TenantInspectionResponseInput {
  @IsIn(['FLAG_DISCREPANCY', 'APPROVE'])
  action!: 'FLAG_DISCREPANCY' | 'APPROVE';

  @IsBoolean()
  confirmation!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  overallComment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => TenantInspectionItemResponseInput)
  itemComments?: TenantInspectionItemResponseInput[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => TenantInspectionItemDecisionInput)
  itemResponses?: TenantInspectionItemDecisionInput[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('4', { each: true })
  photoFileIds?: string[];
}

export class TenantPaymentReportInput {
  @IsUUID('4')
  tenancyId!: string;

  @IsString()
  @Matches(/^\d+(?:\.\d{1,2})?$/)
  amount!: string;

  @IsDateString()
  receivedAt!: string;

  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  rentPeriod!: string;

  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  reference?: string;

  @IsOptional()
  @IsUUID('4')
  proofFileId?: string;
}

export class TenantContactManagerInput {
  @IsUUID('4')
  tenancyId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  subject!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(5_000)
  message!: string;
}

export class TenantPaymentReportReviewInput {
  @IsEnum(['CONFIRMED', 'REJECTED'])
  status!: 'CONFIRMED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  managerNote?: string;
}
