import { Injectable } from '@nestjs/common';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';
import type { PortalActivityQueryDto } from './dto/portal-activity-query.dto';

export interface PortalActivityItem {
  id: string;
  occurredAt: Date;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  contractId: string;
  contractNumber: string;
}

/**
 * Actions that are safe and relevant for the owner portal activity feed.
 * Internal-only steps (draft edits, measurements, internal approvals) are excluded.
 */
export const OWNER_ACTIVITY_ACTIONS = [
  'payment_application.internal_approved',
  'payment_application.owner_certified',
  'payment_application.owner_changes_requested',
  'payment_application.owner_rejected',
  'certificate.issued',
  'change_order.internal_approved',
  'change_order.owner_changes_requested',
  'change_order.owner_rejected',
  'change_order.approved',
  'handover_event.created',
  'handover_event.owner_confirmed',
  'handover_event.owner_rejected',
  'payment.recorded',
  'payment.allocated',
  'payment.voided',
  'payment_allocation.reversed',
  'contract.closed',
] as const;

function metadataContractId(metadata: unknown): string | null {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>).contractId;
  return typeof value === 'string' ? value : null;
}

@Injectable()
export class PortalService {
  constructor(private readonly prisma: PrismaService) {}

  async listActivity(
    auth: AuthContext,
    query: PortalActivityQueryDto,
  ): Promise<PortalActivityItem[]> {
    if (auth.organizationType !== 'OWNER') {
      throw ApiError.forbidden('FORBIDDEN_ROLE', 'Endpoint ini hanya untuk organisasi owner');
    }
    const limit = query.limit ?? 50;
    const contracts = await this.prisma.contract.findMany({
      where: {
        ...(query.contractId !== undefined ? { id: query.contractId } : {}),
        status: { in: ['ACTIVE', 'CLOSED'] },
        project: {
          ownerOrgId: auth.organizationId,
          ownerAccess: { some: { userId: auth.userId } },
        },
      },
      select: { id: true, number: true, contractorOrgId: true },
    });
    if (query.contractId !== undefined && contracts.length === 0) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    if (contracts.length === 0) {
      return [];
    }
    const contractNumberById = new Map(
      contracts.map((contract) => [contract.id, contract.number] as const),
    );
    const contractorOrgIds = [...new Set(contracts.map((contract) => contract.contractorOrgId))];
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        organizationId: { in: contractorOrgIds },
        action: { in: [...OWNER_ACTIVITY_ACTIONS] },
        OR: contracts.map((contract) => ({
          metadata: { path: ['contractId'], equals: contract.id },
        })),
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const items: PortalActivityItem[] = [];
    for (const row of rows) {
      const contractId = metadataContractId(row.metadata);
      if (contractId === null) {
        continue;
      }
      const contractNumber = contractNumberById.get(contractId);
      if (!contractNumber) {
        continue;
      }
      items.push({
        id: row.id.toString(),
        occurredAt: row.occurredAt,
        action: row.action,
        summary: row.summary,
        entityType: row.entityType,
        entityId: row.entityId,
        contractId,
        contractNumber,
      });
    }
    return items;
  }
}
