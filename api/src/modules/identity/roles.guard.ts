import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrgRole } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { ROLES_METADATA } from './roles.decorator';
import type { AuthenticatedRequest } from './session-auth.guard';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<OrgRole[] | undefined>(ROLES_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = request.auth;
    if (!auth) {
      throw ApiError.unauthenticated();
    }
    if (!required.some((role) => auth.roles.includes(role))) {
      throw ApiError.forbidden('FORBIDDEN_ROLE', 'Role Anda tidak diizinkan untuk aksi ini');
    }
    return true;
  }
}
