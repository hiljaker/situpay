import { SetMetadata } from '@nestjs/common';
import type { OrgRole } from '@prisma/client';

export const ROLES_METADATA = 'situpay:roles';

export const Roles = (...roles: OrgRole[]) => SetMetadata(ROLES_METADATA, roles);

export const CONTRACTOR_ROLES: OrgRole[] = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
];

export const OWNER_ROLES: OrgRole[] = ['OWNER_REVIEWER', 'OWNER_VIEWER'];

export const ALL_ROLES: OrgRole[] = [...CONTRACTOR_ROLES, ...OWNER_ROLES];

export function rolesForOrganizationType(type: 'CONTRACTOR' | 'OWNER'): OrgRole[] {
  return type === 'CONTRACTOR' ? CONTRACTOR_ROLES : OWNER_ROLES;
}
