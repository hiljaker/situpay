import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { sha256Hex } from '../../platform/security/token';
import type { AuthContext } from './auth.types';
import { SESSION_COOKIE } from './cookies';

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw ApiError.unauthenticated();
    }

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: {
        user: {
          include: {
            memberships: {
              include: { roles: true, organization: true },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      !session.user.isActive
    ) {
      throw ApiError.unauthenticated();
    }

    const memberships = session.user.memberships;
    const active =
      memberships.find((membership) => membership.organizationId === session.activeOrgId) ??
      memberships[0];
    if (!active) {
      throw ApiError.unauthenticated();
    }

    request.auth = {
      sessionId: session.id,
      userId: session.user.id,
      user: { id: session.user.id, email: session.user.email, name: session.user.name },
      organizationId: active.organizationId,
      organizationName: active.organization.name,
      organizationType: active.organization.type,
      roles: active.roles.map((entry) => entry.role),
    };
    return true;
  }
}
