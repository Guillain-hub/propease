import {
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CompleteInvitationSetupDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsString()
  @MinLength(7)
  @MaxLength(32)
  telephone!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  newPassword!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  confirmPassword!: string;
}
