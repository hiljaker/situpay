import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateInvitationDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsUUID()
  projectId!: string;

  @IsIn(['OWNER_REVIEWER', 'OWNER_VIEWER'])
  role!: 'OWNER_REVIEWER' | 'OWNER_VIEWER';

  @IsOptional()
  @IsUUID()
  ownerOrgId?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  newOwnerOrgName?: string;
}

export class AcceptInvitationDto {
  @IsString()
  @MinLength(16)
  @MaxLength(512)
  token!: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password?: string;
}
