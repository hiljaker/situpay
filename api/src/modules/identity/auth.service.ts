import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { PasswordService } from '../../platform/security/password.service';
import { generateOpaqueToken, sha256Hex } from '../../platform/security/token';
import type { AuthContext, MeResponse } from './auth.types';
import type {
  ChangePasswordDto,
  LoginDto,
  RegisterContractorDto,
  UpdateProfileDto,
} from './dto/auth.dto';

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly password: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async registerContractor(
    dto: RegisterContractorDto,
    meta: SessionMeta,
  ): Promise<{ token: string; me: MeResponse }> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw ApiError.conflict('EMAIL_ALREADY_REGISTERED', 'Email sudah terdaftar');
    }

    const passwordHash = await this.password.hash(dto.password);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: { type: 'CONTRACTOR', name: dto.orgName.trim() },
        });
        const user = await tx.user.create({
          data: { email, passwordHash, name: dto.name.trim() },
        });
        await tx.membership.create({
          data: {
            userId: user.id,
            organizationId: organization.id,
            roles: { create: [{ role: 'CONTRACTOR_ADMIN' }] },
          },
        });
        return { organization, user };
      });

      const token = await this.issueSession(created.user.id, created.organization.id, meta);
      const me = await this.buildMe(created.user.id, created.organization.id);
      await this.audit.record({
        organizationId: created.organization.id,
        actorUserId: created.user.id,
        actorOrgId: created.organization.id,
        actorRoles: ['CONTRACTOR_ADMIN'],
        entityType: 'Organization',
        entityId: created.organization.id,
        action: 'auth.contractor_registered',
        summary: `Organisasi ${created.organization.name} terdaftar`,
        metadata: { userId: created.user.id },
      });
      return { token, me };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('EMAIL_ALREADY_REGISTERED', 'Email sudah terdaftar');
      }
      throw error;
    }
  }

  async login(dto: LoginDto, meta: SessionMeta): Promise<{ token: string; me: MeResponse }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        memberships: { orderBy: { createdAt: 'asc' }, select: { organizationId: true } },
      },
    });

    if (!user || !user.isActive) {
      await this.recordLoginFailed();
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah');
    }
    const valid = await this.password.verify(user.passwordHash, dto.password);
    if (!valid) {
      await this.recordLoginFailed();
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah');
    }

    const activeOrgId = user.memberships[0]?.organizationId ?? null;
    const token = await this.issueSession(user.id, activeOrgId, meta);
    const me = await this.buildMe(user.id, activeOrgId);
    await this.audit.record({
      organizationId: activeOrgId,
      actorUserId: user.id,
      actorOrgId: activeOrgId,
      actorRoles: me.activeOrganization?.roles ?? [],
      entityType: 'Session',
      entityId: 'session',
      action: 'auth.login',
      summary: 'Login berhasil',
    });
    return { token, me };
  }

  async logout(auth: AuthContext): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: auth.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      auth,
      entityType: 'Session',
      entityId: auth.sessionId,
      action: 'auth.logout',
      summary: 'Logout',
    });
  }

  private async recordLoginFailed(): Promise<void> {
    await this.audit.record({
      organizationId: null,
      actorUserId: null,
      actorOrgId: null,
      actorRoles: [],
      entityType: 'Session',
      entityId: 'anonymous',
      action: 'auth.login_failed',
      summary: 'Login gagal',
    });
  }

  async me(userId: string, organizationId: string): Promise<MeResponse> {
    return this.buildMe(userId, organizationId);
  }

  async switchOrganization(auth: AuthContext, organizationId: string): Promise<MeResponse> {
    const membership = await this.prisma.membership.findUnique({
      where: { userId_organizationId: { userId: auth.userId, organizationId } },
    });
    if (!membership) {
      throw ApiError.notFound('Organisasi tidak ditemukan');
    }
    await this.prisma.session.update({
      where: { id: auth.sessionId },
      data: { activeOrgId: organizationId },
    });
    const me = await this.buildMe(auth.userId, organizationId);
    await this.audit.record({
      organizationId,
      actorUserId: auth.userId,
      actorOrgId: auth.organizationId,
      actorRoles: auth.roles,
      entityType: 'Session',
      entityId: auth.sessionId,
      action: 'auth.org_switched',
      summary: 'Organisasi aktif diganti',
      metadata: { fromOrganizationId: auth.organizationId, toOrganizationId: organizationId },
    });
    return me;
  }

  async updateProfile(auth: AuthContext, dto: UpdateProfileDto): Promise<MeResponse> {
    await this.prisma.user.update({
      where: { id: auth.userId },
      data: { name: dto.name.trim() },
    });
    const me = await this.buildMe(auth.userId, auth.organizationId);
    await this.audit.record({
      auth,
      entityType: 'User',
      entityId: auth.userId,
      action: 'auth.profile_updated',
      summary: 'Profil pengguna diperbarui',
    });
    return me;
  }

  async changePassword(auth: AuthContext, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) {
      throw ApiError.unauthenticated();
    }
    const valid = await this.password.verify(user.passwordHash, dto.currentPassword);
    if (!valid) {
      throw new ApiError(401, 'INVALID_CURRENT_PASSWORD', 'Kata sandi saat ini salah');
    }
    const passwordHash = await this.password.hash(dto.newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      this.prisma.session.updateMany({
        where: { userId: user.id, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.audit.record({
      auth,
      entityType: 'User',
      entityId: auth.userId,
      action: 'auth.password_changed',
      summary: 'Kata sandi diubah; sesi lain dicabut',
    });
  }

  private async issueSession(
    userId: string,
    activeOrgId: string | null,
    meta: SessionMeta,
  ): Promise<string> {
    const token = generateOpaqueToken();
    const ttlDays = this.config.get<number>('SESSION_TTL_DAYS', 7);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256Hex(token),
        activeOrgId,
        expiresAt,
        ip: meta.ip?.slice(0, 64) ?? null,
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
      },
    });
    return token;
  }

  private async buildMe(userId: string, preferredOrgId: string | null): Promise<MeResponse> {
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
    const activeOrganization =
      organizations.find((organization) => organization.id === preferredOrgId) ??
      organizations[0] ??
      null;

    return {
      user: { id: user.id, email: user.email, name: user.name },
      organizations,
      activeOrganization,
    };
  }
}
