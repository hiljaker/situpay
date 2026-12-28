import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { InvitationStatus, OrganizationType, OrgRole, Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../../platform/security/password.service';
import { generateOpaqueToken, sha256Hex } from '../../platform/security/token';
import type { AuthContext, MeResponse } from '../identity/auth.types';
import { JobQueueService } from '../jobs/job-queue.service';
import type { CreateInvitationDto } from './dto/invitations.dto';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InvitationSummary {
  id: string;
  email: string;
  role: OrgRole;
  status: InvitationStatus;
  expiresAt: Date;
  createdAt: Date;
  project: { id: string; code: string; name: string };
  ownerOrg: { id: string; name: string };
}

export interface InvitationPreview {
  emailMasked: string;
  role: OrgRole;
  expiresAt: Date;
  project: { name: string; code: string };
  contractorOrg: { name: string };
  ownerOrg: { name: string };
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly jobs: JobQueueService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async create(
    auth: AuthContext,
    dto: CreateInvitationDto,
  ): Promise<{ invitation: InvitationSummary; inviteUrl: string }> {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, contractorOrgId: auth.organizationId },
      include: { ownerOrg: true, contractorOrg: true },
    });
    if (!project) {
      throw ApiError.notFound('Proyek tidak ditemukan');
    }

    const email = dto.email.trim().toLowerCase();

    const resolved = await this.resolveOwnerOrg(project.id, project.ownerOrgId, dto);

    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      const existingAccess = await this.prisma.projectOwnerAccess.findUnique({
        where: { projectId_userId: { projectId: project.id, userId: existingUser.id } },
      });
      if (existingAccess) {
        throw ApiError.conflict(
          'ALREADY_MEMBER',
          'Email ini sudah memiliki akses ke proyek tersebut',
        );
      }
      const existingMembership = await this.prisma.membership.findUnique({
        where: { userId_organizationId: { userId: existingUser.id, organizationId: resolved.id } },
        include: { roles: true },
      });
      if (existingMembership && existingMembership.roles.some((entry) => entry.role === dto.role)) {
        const hasAccess = await this.prisma.projectOwnerAccess.count({
          where: { userId: existingUser.id, projectId: project.id },
        });
        if (hasAccess > 0) {
          throw ApiError.conflict('ALREADY_MEMBER', 'Email ini sudah menjadi anggota proyek');
        }
      }
    }

    const pending = await this.prisma.invitation.findFirst({
      where: {
        contractorOrgId: auth.organizationId,
        projectId: project.id,
        email,
        status: 'PENDING',
      },
    });
    if (pending) {
      throw ApiError.conflict(
        'INVITATION_ALREADY_PENDING',
        'Undangan untuk email ini masih menunggu',
      );
    }

    const token = generateOpaqueToken(32);
    const invitation = await this.prisma.invitation.create({
      data: {
        contractorOrgId: auth.organizationId,
        ownerOrgId: resolved.id,
        projectId: project.id,
        email,
        role: dto.role,
        tokenHash: sha256Hex(token),
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        invitedByUserId: auth.userId,
      },
      include: { project: true, ownerOrg: true },
    });

    const webUrl = this.config.get('WEB_URL') ?? 'http://localhost:3000';
    const inviteUrl = `${webUrl}/invite/${token}`;

    await this.jobs.enqueue('EMAIL_SEND', {
      to: email,
      inviteUrl,
      projectName: project.name,
      contractorName: project.contractorOrg.name,
      ownerOrgName: resolved.name,
      role: dto.role,
    });

    await this.audit.record({
      auth,
      entityType: 'Invitation',
      entityId: invitation.id,
      action: 'invitation.created',
      summary: `Undangan owner dibuat untuk proyek ${project.name}`,
      metadata: { role: dto.role, projectId: project.id, ownerOrgId: resolved.id },
    });

    return { invitation: this.toSummary(invitation), inviteUrl };
  }

  async list(auth: AuthContext): Promise<InvitationSummary[]> {
    const invitations = await this.prisma.invitation.findMany({
      where: { contractorOrgId: auth.organizationId },
      include: { project: true, ownerOrg: true },
      orderBy: { createdAt: 'desc' },
    });
    return invitations.map((invitation) => this.toSummary(invitation));
  }

  async revoke(auth: AuthContext, invitationId: string): Promise<void> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { id: invitationId, contractorOrgId: auth.organizationId },
    });
    if (!invitation) {
      throw ApiError.notFound('Undangan tidak ditemukan');
    }
    if (invitation.status !== 'PENDING') {
      throw ApiError.conflict('INVITATION_NOT_PENDING', 'Undangan sudah tidak menunggu');
    }
    await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await this.audit.record({
      auth,
      entityType: 'Invitation',
      entityId: invitation.id,
      action: 'invitation.revoked',
      summary: 'Undangan owner dicabut',
    });
  }

  async preview(token: string): Promise<InvitationPreview> {
    const invitation = await this.findValidByToken(token);
    return {
      emailMasked: this.maskEmail(invitation.email),
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      project: { name: invitation.project.name, code: invitation.project.code },
      contractorOrg: { name: invitation.contractorOrg.name },
      ownerOrg: { name: invitation.ownerOrg.name },
    };
  }

  async accept(
    token: string,
    body: { name?: string; password?: string },
    sessionToken?: string,
  ): Promise<{ me: MeResponse; cookieToken?: string }> {
    const invitation = await this.findValidByToken(token);

    const existingUser = await this.prisma.user.findUnique({
      where: { email: invitation.email },
      include: { memberships: true },
    });

    let userId: string;
    let cookieToken: string | undefined;

    if (existingUser) {
      const sessionUser = sessionToken ? await this.resolveSessionUser(sessionToken) : null;
      if (!sessionUser || sessionUser.id !== existingUser.id) {
        throw ApiError.conflict(
          'ACCOUNT_EXISTS_SIGN_IN',
          'Email ini sudah terdaftar. Masuk terlebih dahulu lalu buka kembali tautan undangan.',
        );
      }
      userId = existingUser.id;
    } else {
      if (!body.name || !body.password) {
        throw ApiError.validation('Nama dan kata sandi wajib diisi untuk membuat akun', [
          { field: 'name', reason: 'required_for_new_account' },
          { field: 'password', reason: 'required_for_new_account' },
        ]);
      }
      const passwordHash = await this.passwords.hash(body.password);
      const created = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.invitation.updateMany({
          where: { id: invitation.id, status: 'PENDING' },
          data: { status: 'ACCEPTED', acceptedAt: new Date() },
        });
        if (claimed.count === 0) {
          throw ApiError.conflict('INVITATION_USED', 'Undangan sudah pernah dipakai');
        }
        const user = await tx.user.create({
          data: {
            email: invitation.email,
            name: body.name!.trim(),
            passwordHash,
          },
        });
        await this.grantAccess(
          tx,
          user.id,
          invitation.id,
          invitation.ownerOrgId,
          invitation.projectId,
          invitation.role,
        );
        return { user };
      });
      userId = created.user.id;
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { acceptedByUserId: userId },
      });
      cookieToken = generateOpaqueToken();
      const ttlDays = this.config.get<number>('SESSION_TTL_DAYS', 7);
      await this.prisma.session.create({
        data: {
          userId,
          tokenHash: sha256Hex(cookieToken),
          activeOrgId: invitation.ownerOrgId,
          expiresAt: new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000),
        },
      });
      await this.audit.record({
        organizationId: invitation.ownerOrgId,
        actorUserId: userId,
        actorOrgId: invitation.ownerOrgId,
        actorRoles: [invitation.role],
        entityType: 'Invitation',
        entityId: invitation.id,
        action: 'invitation.accepted',
        summary: 'Undangan owner diterima',
        metadata: { projectId: invitation.projectId, role: invitation.role },
      });
      return {
        me: await this.buildMe(userId, invitation.ownerOrgId),
        cookieToken,
      };
    }

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, status: 'PENDING' },
        data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedByUserId: userId },
      });
      if (claimed.count === 0) {
        throw ApiError.conflict('INVITATION_USED', 'Undangan sudah pernah dipakai');
      }
      await this.grantAccess(
        tx,
        userId,
        invitation.id,
        invitation.ownerOrgId,
        invitation.projectId,
        invitation.role,
      );
    });

    if (sessionToken) {
      await this.prisma.session.updateMany({
        where: { tokenHash: sha256Hex(sessionToken), userId },
        data: { activeOrgId: invitation.ownerOrgId },
      });
    }

    await this.audit.record({
      organizationId: invitation.ownerOrgId,
      actorUserId: userId,
      actorOrgId: invitation.ownerOrgId,
      actorRoles: [invitation.role],
      entityType: 'Invitation',
      entityId: invitation.id,
      action: 'invitation.accepted',
      summary: 'Undangan owner diterima',
      metadata: { projectId: invitation.projectId, role: invitation.role },
    });
    return { me: await this.buildMe(userId, invitation.ownerOrgId) };
  }

  private async resolveOwnerOrg(
    projectId: string,
    projectOwnerOrgId: string | null,
    dto: CreateInvitationDto,
  ): Promise<{ id: string; name: string; type: OrganizationType }> {
    if (projectOwnerOrgId) {
      const ownerOrg = await this.prisma.organization.findUniqueOrThrow({
        where: { id: projectOwnerOrgId },
      });
      return ownerOrg;
    }

    if (dto.ownerOrgId) {
      const ownerOrg = await this.prisma.organization.findFirst({
        where: { id: dto.ownerOrgId, type: 'OWNER' },
      });
      if (!ownerOrg) {
        throw ApiError.notFound('Organisasi owner tidak ditemukan');
      }
      await this.prisma.project.update({
        where: { id: projectId },
        data: { ownerOrgId: ownerOrg.id },
      });
      return ownerOrg;
    }

    if (dto.newOwnerOrgName) {
      const ownerOrg = await this.prisma.organization.create({
        data: { type: 'OWNER', name: dto.newOwnerOrgName.trim() },
      });
      await this.prisma.project.update({
        where: { id: projectId },
        data: { ownerOrgId: ownerOrg.id },
      });
      return ownerOrg;
    }

    throw ApiError.conflict(
      'PROJECT_OWNER_ORG_REQUIRED',
      'Proyek belum memiliki organisasi owner. Sertakan ownerOrgId atau newOwnerOrgName.',
    );
  }

  private async findValidByToken(token: string) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { project: true, contractorOrg: true, ownerOrg: true },
    });
    if (!invitation) {
      throw ApiError.notFound('Undangan tidak ditemukan');
    }
    if (invitation.status === 'ACCEPTED') {
      throw ApiError.conflict('INVITATION_USED', 'Undangan sudah pernah dipakai');
    }
    if (invitation.status === 'REVOKED') {
      throw ApiError.conflict('INVITATION_REVOKED', 'Undangan sudah dicabut');
    }
    if (invitation.status === 'EXPIRED' || invitation.expiresAt.getTime() <= Date.now()) {
      if (invitation.status === 'PENDING') {
        await this.prisma.invitation.update({
          where: { id: invitation.id },
          data: { status: 'EXPIRED' },
        });
      }
      throw ApiError.conflict('INVITATION_EXPIRED', 'Undangan sudah kedaluwarsa');
    }
    return invitation;
  }

  private async resolveSessionUser(token: string): Promise<{ id: string; email: string } | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      !session.user.isActive
    ) {
      return null;
    }
    return { id: session.user.id, email: session.user.email };
  }

  private async grantAccess(
    tx: Prisma.TransactionClient,
    userId: string,
    invitationId: string,
    ownerOrgId: string,
    projectId: string,
    role: OrgRole,
  ): Promise<void> {
    const membership = await tx.membership.upsert({
      where: { userId_organizationId: { userId, organizationId: ownerOrgId } },
      update: {},
      create: { userId, organizationId: ownerOrgId },
      include: { roles: true },
    });
    if (!membership.roles.some((entry) => entry.role === role)) {
      await tx.membershipRole.create({ data: { membershipId: membership.id, role } });
    }
    await tx.projectOwnerAccess.upsert({
      where: { projectId_userId: { projectId, userId } },
      update: {},
      create: { projectId, userId, invitationId },
    });
  }

  private async buildMe(userId: string, preferredOrgId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          orderBy: { createdAt: 'asc' },
          include: { organization: true, roles: true },
        },
      },
    });
    const organizations = user.memberships.map((membership) => ({
      id: membership.organization.id,
      name: membership.organization.name,
      type: membership.organization.type,
      roles: membership.roles.map((entry) => entry.role),
    }));
    return {
      user: { id: user.id, email: user.email, name: user.name },
      organizations,
      activeOrganization:
        organizations.find((organization) => organization.id === preferredOrgId) ??
        organizations[0] ??
        null,
    };
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    if (!local || !domain) {
      return email;
    }
    const visible = local.slice(0, 2);
    return `${visible}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}`;
  }

  private toSummary(invitation: {
    id: string;
    email: string;
    role: OrgRole;
    status: InvitationStatus;
    expiresAt: Date;
    createdAt: Date;
    project: { id: string; code: string; name: string };
    ownerOrg: { id: string; name: string };
  }): InvitationSummary {
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
      project: {
        id: invitation.project.id,
        code: invitation.project.code,
        name: invitation.project.name,
      },
      ownerOrg: { id: invitation.ownerOrg.id, name: invitation.ownerOrg.name },
    };
  }
}
