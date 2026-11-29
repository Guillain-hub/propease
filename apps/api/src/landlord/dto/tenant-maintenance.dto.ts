import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MaintenancePriority } from '@prisma/client';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class TenantMaintenanceRequestInput {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  category!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  description!: string;

  @IsOptional()
  @IsEnum(MaintenancePriority)
  priority?: MaintenancePriority;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @Matches(uuidPattern, { each: true })
  photoFileIds?: string[];
}

export class TenantMaintenanceCompletionInput {
  @IsString()
  @MinLength(2)
  @MaxLength(10000)
  resolutionNotes!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @Matches(uuidPattern, { each: true })
  photoFileIds?: string[];
}
