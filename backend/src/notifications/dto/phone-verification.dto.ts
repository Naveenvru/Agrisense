import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class RequestPhoneVerificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  phoneNumber: string;
}

export class ConfirmPhoneVerificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  phoneNumber: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{6}$/, { message: 'Verification code must be a 6-digit number.' })
  code: string;
}
