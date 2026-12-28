import { Injectable } from '@nestjs/common';
import type { OrganizationType, OrgRole } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import { rolesForOrganizationType } from '../identity/roles.decorator';
import type { UpdateMemberRolesDto, UpdateOrganizationDto } from './dto/organizations.dto';

export interface OrganizationProfile {
  id: string;
  name: string;
  type: OrganizationType;
  address: string | null;
  taxId: string | null;
  roles: OrgRole[];
}

export interface OrganizationMember {
  id: string;
  user: { id: string; email: string; name: string };
  roles: OrgRole[];
  createdAt: Date;
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getCurrent(auth: AuthContext): Promise<OrganizationProfile> {
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: auth.organizationId },
    });
    return {
      id: organization.id,
      name: organization.name,
      type: organization.type,
      address: organization.address,
      taxId: organization.taxId,
      roles: auth.roles,
    };
  }

  async updateCurrent(auth: AuthContext, dto: UpdateOrganizationDto): Promise<OrganizationProfile> {
    const organization = await this.prisma.organization.update({
      where: { id: auth.organizationId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.address !== undefined ? { address: dto.address.trim() || null } : {}),
        ...(dto.taxId !== undefined ? { taxId: dto.taxId.trim() || null } : {}),
      },
    });
    await this.audit.record({
      auth,
      entityType: 'Organization',
      entityId: organization.id,
      action: 'organization.updated',
      summary: 'Profil organisasi diperbarui',
      metadata: { fields: Object.keys(dto) },
    });
    return {
      id: organization.id,
      name: organization.name,
      type: organization.type,
      address: organization.address,
      taxId: organization.taxId,
      roles: auth.roles,
    };
  }

  async listMembers(auth: AuthContext): Promise<OrganizationMember[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { organizationId: auth.organizationId },
      include: {
        user: { select: { id: true, email: true, name: true } },
        roles: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((membership) => this.toMember(membership));
  }

  async updateMemberRoles(
    auth: AuthContext,
    membershipId: string,
    dto: UpdateMemberRolesDto,
  ): Promise<OrganizationMember> {
    const roles = [...new Set(dto.roles)];
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId: auth.organizationId },
      include: {
        organization: true,
        user: { select: { id: true, email: true, name: true } },
        roles: true,
      },
    });
    if (!membership) {
      throw ApiError.notFound('Anggota tidak ditemukan');
    }

    const allowedRoles = rolesForOrganizationType(membership.organization.type);
    if (roles.some((role) => !allowedRoles.includes(role))) {
      throw ApiError.conflict(
        'ROLE_ORG_MISMATCH',
        'Role tidak sesuai dengan tipe organisasi aktif',
      );
    }

    const currentlyAdmin = membership.roles.some((entry) => entry.role === 'CONTRACTOR_ADMIN');
    const nextIsAdmin = roles.includes('CONTRACTOR_ADMIN');
    if (currentlyAdmin && !nextIsAdmin) {
      await this.assertAnotherAdminExists(auth.organizationId, membership.id);
    }

    await this.prisma.$transaction([
      this.prisma.membershipRole.deleteMany({ where: { membershipId: membership.id } }),
      this.prisma.membershipRole.createMany({
        data: roles.map((role) => ({ membershipId: membership.id, role })),
      }),
    ]);

    await this.audit.record({
      auth,
      entityType: 'Membership',
      entityId: membership.id,
      action: 'member.roles_updated',
      summary: 'Role anggota diperbarui',
      metadata: { userId: membership.userId, roles },
    });

    return this.toMember({
      ...membership,
      roles: roles.map((role) => ({ membershipId: membership.id, role })),
    });
  }

  async removeMember(auth: AuthContext, membershipId: string): Promise<void> {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId: auth.organizationId },
      include: { organization: true, roles: true },
    });
    if (!membership) {
      throw ApiError.notFound('Anggota tidak ditemukan');
    }

    if (
      membership.organization.type === 'CONTRACTOR' &&
      membership.roles.some((entry) => entry.role === 'CONTRACTOR_ADMIN')
    ) {
      await this.assertAnotherAdminExists(auth.organizationId, membership.id);
    }

    await this.prisma.membership.delete({ where: { id: membership.id } });
    await this.audit.record({
      auth,
      entityType: 'Membership',
      entityId: membership.id,
      action: 'member.removed',
      summary: 'Anggota dilepas dari organisasi',
      metadata: { userId: membership.userId },
    });
  }

  private async assertAnotherAdminExists(
    organizationId: string,
    excludingMembershipId: string,
  ): Promise<void> {
    const anotherAdmin = await this.prisma.membershipRole.count({
      where: {
        role: 'CONTRACTOR_ADMIN',
        membership: {
          organizationId,
          id: { not: excludingMembershipId },
        },
      },
    });
    if (anotherAdmin === 0) {
      throw ApiError.conflict(
        'LAST_ADMIN_REQUIRED',
        'Organisasi harus memiliki minimal satu Contractor Admin',
      );
    }
  }

  private toMember(membership: {
    id: string;
    createdAt: Date;
    user: { id: string; email: string; name: string };
    roles: { role: OrgRole }[];
  }): OrganizationMember {
    return {
      id: membership.id,
      user: membership.user,
      roles: membership.roles.map((entry) => entry.role),
      createdAt: membership.createdAt,
    };
  }
}
