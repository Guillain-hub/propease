import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CompleteOnboardingDto {
  @IsIn(['landlord', 'company'])
  accountType!: 'landlord' | 'company';

  @ValidateIf(
    (input) =>
      input.accountType === 'landlord' || input.legalLandlordName !== undefined,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  legalLandlordName?: string;

  @ValidateIf(
    (input) =>
      input.accountType === 'landlord' || input.idOrPassportNumber !== undefined,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  idOrPassportNumber?: string;

  @ValidateIf(
    (input) =>
      input.accountType === 'landlord' || input.idPlaceOfIssue !== undefined,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  idPlaceOfIssue?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(32)
  telephone!: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  landlordApprovalEmail?: string;

  @IsOptional()
  @IsIn(['BANK_TRANSFER', 'MOBILE_MONEY', 'CASH'])
  landlordPaymentMethod?: 'BANK_TRANSFER' | 'MOBILE_MONEY' | 'CASH';

  @IsOptional()
  @IsString()
  @MaxLength(160)
  landlordBankName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  landlordBankAccount?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  landlordBankAccountOwner?: string;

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
