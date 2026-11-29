import { IsEmail, MaxLength } from 'class-validator';

export class RequestEmailLoginCodeDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;
}
