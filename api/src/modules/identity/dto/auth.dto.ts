import { IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';

export class RegisterContractorDto {
  @IsString()
  @Length(2, 200)
  orgName!: string;

  @IsString()
  @Length(2, 200)
  name!: string;

  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class LoginDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class SwitchOrgDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  organizationId!: string;
}

export class UpdateProfileDto {
  @IsString()
  @Length(2, 200)
  name!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}
