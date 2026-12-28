import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { ApiError } from '../../platform/http/api-error';
import type { AuthContext } from './auth.types';
import type { AuthenticatedRequest } from './session-auth.guard';

export const CurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth) {
      throw ApiError.unauthenticated();
    }
    return request.auth;
  },
);
