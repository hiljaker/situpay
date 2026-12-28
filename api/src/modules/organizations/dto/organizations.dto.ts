import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import type { OrgRole } from '@prisma/client';

export const ALL_ORG_ROLES: OrgRole[] = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
];

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  taxId?: string;
}

export class UpdateMemberRolesDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALL_ORG_ROLES, { each: true })
  roles!: OrgRole[];
}
