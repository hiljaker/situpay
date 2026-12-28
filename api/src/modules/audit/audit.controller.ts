import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';
import { CurrentAuth } from '../identity/current-auth.decorator';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';

export interface AuditEventView {
  id: string;
  occurredAt: Date;
  organizationId: string | null;
  actorUserId: string | null;
  actorRoles: string[];
  entityType: string;
  entityId: string;
  action: string;
  requestId: string | null;
  summary: string;
  metadata: unknown;
}

@Controller('audit-events')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'FINANCE_AR')
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('actorUserId') actorUserId?: string,
    @Query('action') action?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ): Promise<{ items: AuditEventView[]; nextCursor: string | null }> {
    const limit = this.parseLimit(limitRaw);
    const where: Prisma.AuditEventWhereInput = { organizationId: auth.organizationId };
    if (entityType) where.entityType = entityType;
    if (entityId) where.entityId = entityId;
    if (actorUserId) where.actorUserId = actorUserId;
    if (action) where.action = action;
    if (from || to) {
      where.occurredAt = {};
      if (from) where.occurredAt.gte = this.parseDate(from, 'from');
      if (to) where.occurredAt.lte = this.parseDate(to, 'to');
    }
    if (cursor) {
      try {
        where.id = { lt: BigInt(cursor) };
      } catch {
        throw ApiError.validation('Cursor tidak valid', [
          { field: 'cursor', reason: 'invalid_bigint' },
        ]);
      }
    }

    const rows = await this.prisma.auditEvent.findMany({
      where,
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: page.map((row) => ({
        id: row.id.toString(),
        occurredAt: row.occurredAt,
        organizationId: row.organizationId,
        actorUserId: row.actorUserId,
        actorRoles: row.actorRoles,
        entityType: row.entityType,
        entityId: row.entityId,
        action: row.action,
        requestId: row.requestId,
        summary: row.summary,
        metadata: row.metadata,
      })),
      nextCursor: hasMore ? (page[page.length - 1]?.id.toString() ?? null) : null,
    };
  }

  private parseLimit(raw?: string): number {
    if (!raw) return 50;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw ApiError.validation('limit harus angka 1..100', [
        { field: 'limit', reason: 'out_of_range' },
      ]);
    }
    return parsed;
  }

  private parseDate(value: string, field: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw ApiError.validation(`${field} bukan tanggal ISO-8601 yang valid`, [
        { field, reason: 'invalid_date' },
      ]);
    }
    return date;
  }
}
