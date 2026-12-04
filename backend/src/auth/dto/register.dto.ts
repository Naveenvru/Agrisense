import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { UserRole } from '../../users/user.entity';

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsString()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  @IsNotEmpty()
  password: string;

  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @IsIn([UserRole.FARMER, UserRole.BUYER], {
    message: 'Role must be farmer or buyer',
  })
  @IsNotEmpty()
  role: UserRole.FARMER | UserRole.BUYER;

  @IsString()
  @IsOptional()
  preferredLanguage?: string;
}
