import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { getRequestContext } from '../../platform/http/request-context';
import type { AuthContext } from '../identity/auth.types';

export interface AuditRecordInput {
  auth?: Pick<AuthContext, 'userId' | 'organizationId' | 'roles'> | null;
  organizationId?: string | null;
  actorUserId?: string | null;
  actorOrgId?: string | null;
  actorRoles?: string[];
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  metadata?: Record<string, unknown> | null;
  client?: Prisma.TransactionClient;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditRecordInput): Promise<void> {
    const context = getRequestContext();
    const auth = input.auth;
    const organizationId = input.organizationId ?? auth?.organizationId ?? null;
    const actorUserId = input.actorUserId ?? auth?.userId ?? null;
    const actorOrgId = input.actorOrgId ?? auth?.organizationId ?? null;
    const actorRoles = input.actorRoles ?? auth?.roles ?? [];

    await (input.client ?? this.prisma).auditEvent.create({
      data: {
        organizationId,
        actorUserId,
        actorOrgId,
        actorRoles,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        requestId: context?.requestId ?? null,
        ip: context?.ip ?? null,
        userAgent: context?.userAgent ?? null,
        summary: input.summary.slice(0, 500),
        metadata:
          input.metadata === undefined || input.metadata === null
            ? undefined
            : (input.metadata as Prisma.InputJsonValue),
      },
    });
  }
}
