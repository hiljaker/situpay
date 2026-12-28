import type { OrganizationType, OrgRole } from '@prisma/client';

export interface AuthContext {
  sessionId: string;
  userId: string;
  user: {
    id: string;
    email: string;
    name: string;
  };
  organizationId: string;
  organizationName: string;
  organizationType: OrganizationType;
  roles: OrgRole[];
}

export interface AuthOrganization {
  id: string;
  name: string;
  type: OrganizationType;
  roles: OrgRole[];
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    name: string;
  };
  organizations: AuthOrganization[];
  activeOrganization: AuthOrganization | null;
}
