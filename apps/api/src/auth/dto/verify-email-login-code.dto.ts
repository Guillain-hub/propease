import { IsEmail, Matches, MaxLength } from 'class-validator';

export class VerifyEmailLoginCodeDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @Matches(/^\d{6}$/)
  code!: string;
}
