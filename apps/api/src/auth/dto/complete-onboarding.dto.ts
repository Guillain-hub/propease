import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CompleteOnboardingDto {
  @IsEnum(['landlord', 'company'])
  accountType!: 'landlord' | 'company';

  @ValidateIf((input) => input.accountType === 'landlord')
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  legalLandlordName?: string;

  @ValidateIf((input) => input.accountType === 'landlord')
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  idOrPassportNumber?: string;

  @ValidateIf((input) => input.accountType === 'landlord')
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  idPlaceOfIssue?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(32)
  telephone!: string;

  @ValidateIf((input) => input.accountType === 'company')
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  organisationName?: string;

  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country!: string;

  @IsIn(['RWF', 'USD', 'KES', 'UGX', 'TZS', 'EUR', 'GBP'])
  currency!: 'RWF' | 'USD' | 'KES' | 'UGX' | 'TZS' | 'EUR' | 'GBP';

  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;
}
