import { Injectable } from '@nestjs/common';
import type { HandoverEvent, HandoverKind, HandoverStatus, Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreateHandoverEventDto, HandoverOwnerDecisionDto } from './dto/handover-events.dto';

export interface HandoverEventView {
  id: string;
  contractId: string;
  kind: HandoverKind;
  eventDate: string;
  note: string | null;
  status: HandoverStatus;
  createdByUserId: string | null;
  createdAt: Date;
  confirmedByUserId: string | null;
  confirmedAt: Date | null;
  rejectionComment: string | null;
}

function parseDateOnly(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw ApiError.validation('Tanggal tidak valid', [{ field, reason: 'invalid_date' }]);
  }
  return date;
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class HandoverEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(auth: AuthContext, contractId: string): Promise<HandoverEventView[]> {
    const contract = await this.prisma.contract.findFirst({
      where: this.contractVisibilityWhere(auth, contractId),
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const events = await this.prisma.handoverEvent.findMany({
      where: { contractId: contract.id },
      orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
    });
    return events.map((event) => this.toView(event));
  }

  async create(
    auth: AuthContext,
    contractId: string,
    dto: CreateHandoverEventDto,
  ): Promise<HandoverEventView> {
    const eventDate = parseDateOnly(dto.eventDate, 'eventDate');
    const note = dto.note?.trim() ?? '';
    const storedNote = note.length > 0 ? note : null;

    const eventId = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
        select: { id: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const contract = await tx.contract.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { project: { select: { name: true } } },
      });
      if (contract.status !== 'ACTIVE') {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          `Event PHO/FHO hanya dapat dicatat pada kontrak ACTIVE (status ${contract.status})`,
        );
      }
      const existing = await tx.handoverEvent.findFirst({
        where: { contractId: contract.id, kind: dto.kind, status: { not: 'REJECTED' } },
        select: { id: true, status: true },
      });
      if (existing) {
        if (existing.status === 'CONFIRMED') {
          throw ApiError.conflict(
            'HANDOVER_ALREADY_CONFIRMED',
            `Event ${dto.kind} sudah dikonfirmasi owner`,
            [{ field: 'kind', reason: 'already_confirmed' }],
          );
        }
        throw ApiError.conflict(
          'HANDOVER_PENDING_EXISTS',
          `Masih ada event ${dto.kind} yang menunggu konfirmasi owner`,
          [{ field: 'kind', reason: 'pending_exists' }],
        );
      }
      if (dto.kind === 'FHO') {
        const pho = await tx.handoverEvent.findFirst({
          where: { contractId: contract.id, kind: 'PHO', status: { not: 'REJECTED' } },
          orderBy: { createdAt: 'desc' },
        });
        if (!pho) {
          throw ApiError.conflict(
            'HANDOVER_SEQUENCE_INVALID',
            'FHO tidak dapat dicatat sebelum PHO tercatat',
            [{ field: 'kind', reason: 'pho_required' }],
          );
        }
        if (eventDate.getTime() < pho.eventDate.getTime()) {
          throw ApiError.conflict(
            'HANDOVER_SEQUENCE_INVALID',
            'Tanggal FHO tidak boleh lebih awal dari tanggal PHO',
            [
              {
                field: 'eventDate',
                reason: 'fho_before_pho',
                phoEventDate: toDateOnly(pho.eventDate),
              },
            ],
          );
        }
      }
      const event = await tx.handoverEvent.create({
        data: {
          contractId: contract.id,
          kind: dto.kind,
          eventDate,
          note: storedNote,
          status: 'PENDING_OWNER',
          createdByUserId: auth.userId,
        },
      });
      await this.audit.record({
        auth,
        organizationId: contract.contractorOrgId,
        entityType: 'HandoverEvent',
        entityId: event.id,
        action: 'handover_event.created',
        summary: `Event ${dto.kind} ${toDateOnly(eventDate)} dicatat`,
        metadata: {
          contractId: contract.id,
          kind: dto.kind,
          eventDate: toDateOnly(eventDate),
          note: storedNote,
        },
        client: tx,
      });
      await this.notifications.notifyOwner(tx, contract.id, {
        type: 'HANDOVER_PENDING_OWNER',
        title: `Event ${dto.kind} menunggu konfirmasi owner`,
        body: `Event ${dto.kind} tanggal ${toDateOnly(eventDate)} untuk proyek ${contract.project.name} menunggu konfirmasi owner.`,
        entityType: 'HandoverEvent',
        entityId: event.id,
      });
      return event.id;
    });
    const event = await this.prisma.handoverEvent.findUniqueOrThrow({ where: { id: eventId } });
    return this.toView(event);
  }

  async ownerDecision(
    auth: AuthContext,
    eventId: string,
    dto: HandoverOwnerDecisionDto,
  ): Promise<HandoverEventView> {
    const comment = dto.comment?.trim() ?? '';
    if (dto.decision === 'REJECT' && comment.length === 0) {
      throw ApiError.validation('Komentar wajib diisi untuk REJECT', [
        { field: 'comment', reason: 'required_for_reject' },
      ]);
    }
    const storedComment = comment.length > 0 ? comment : null;

    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.handoverEvent.findFirst({
        where: {
          id: eventId,
          contract: {
            status: { in: ['ACTIVE', 'CLOSED'] },
            project: {
              ownerOrgId: auth.organizationId,
              ownerAccess: { some: { userId: auth.userId } },
            },
          },
        },
        select: { id: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Event PHO/FHO tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM contracts WHERE id = ${candidate.contractId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM handover_events WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const event = await tx.handoverEvent.findUniqueOrThrow({
        where: { id: candidate.id },
        include: {
          contract: { include: { project: { select: { name: true } } } },
        },
      });
      if (event.status === 'CONFIRMED') {
        throw ApiError.conflict(
          'HANDOVER_ALREADY_CONFIRMED',
          `Event ${event.kind} sudah dikonfirmasi owner`,
          [{ field: 'status', reason: 'already_confirmed' }],
        );
      }
      if (event.status === 'REJECTED') {
        throw ApiError.conflict(
          'HANDOVER_STATE_CONFLICT',
          `Event ${event.kind} sudah ditolak dan tidak dapat diputuskan ulang`,
          [{ field: 'status', reason: 'already_rejected' }],
        );
      }
      const now = new Date();
      if (dto.decision === 'APPROVE') {
        if (event.kind === 'FHO') {
          const pho = await tx.handoverEvent.findFirst({
            where: { contractId: event.contractId, kind: 'PHO', status: 'CONFIRMED' },
            orderBy: { createdAt: 'desc' },
          });
          if (!pho) {
            throw ApiError.conflict(
              'HANDOVER_SEQUENCE_INVALID',
              'FHO belum dapat dikonfirmasi sebelum PHO dikonfirmasi owner',
              [{ field: 'kind', reason: 'pho_not_confirmed' }],
            );
          }
          if (event.eventDate.getTime() < pho.eventDate.getTime()) {
            throw ApiError.conflict(
              'HANDOVER_SEQUENCE_INVALID',
              'Tanggal FHO tidak boleh lebih awal dari tanggal PHO',
              [
                {
                  field: 'eventDate',
                  reason: 'fho_before_pho',
                  phoEventDate: toDateOnly(pho.eventDate),
                },
              ],
            );
          }
        }
        await tx.handoverEvent.update({
          where: { id: event.id },
          data: {
            status: 'CONFIRMED',
            confirmedByUserId: auth.userId,
            confirmedAt: now,
          },
        });
        await this.audit.record({
          auth,
          organizationId: event.contract.contractorOrgId,
          entityType: 'HandoverEvent',
          entityId: event.id,
          action: 'handover_event.owner_confirmed',
          summary: `Owner mengonfirmasi event ${event.kind} ${toDateOnly(event.eventDate)}`,
          metadata: {
            contractId: event.contractId,
            kind: event.kind,
            eventDate: toDateOnly(event.eventDate),
            comment: storedComment,
          },
          client: tx,
        });
        await this.notifications.notifyContractor(tx, event.contractId, {
          type: 'HANDOVER_CONFIRMED',
          title: `Owner mengonfirmasi event ${event.kind}`,
          body: `Event ${event.kind} tanggal ${toDateOnly(event.eventDate)} proyek ${event.contract.project.name} dikonfirmasi owner.`,
          entityType: 'HandoverEvent',
          entityId: event.id,
        });
        return;
      }
      await tx.handoverEvent.update({
        where: { id: event.id },
        data: {
          status: 'REJECTED',
          rejectionComment: storedComment,
        },
      });
      await this.audit.record({
        auth,
        organizationId: event.contract.contractorOrgId,
        entityType: 'HandoverEvent',
        entityId: event.id,
        action: 'handover_event.owner_rejected',
        summary: `Owner menolak event ${event.kind} ${toDateOnly(event.eventDate)}`,
        metadata: {
          contractId: event.contractId,
          kind: event.kind,
          eventDate: toDateOnly(event.eventDate),
          comment: storedComment,
        },
        client: tx,
      });
      await this.notifications.notifyContractor(tx, event.contractId, {
        type: 'HANDOVER_REJECTED',
        title: `Owner menolak event ${event.kind}`,
        body: `Event ${event.kind} tanggal ${toDateOnly(event.eventDate)} proyek ${event.contract.project.name} ditolak owner.`,
        entityType: 'HandoverEvent',
        entityId: event.id,
      });
    });
    const event = await this.prisma.handoverEvent.findUniqueOrThrow({ where: { id: eventId } });
    return this.toView(event);
  }

  private contractVisibilityWhere(
    auth: AuthContext,
    contractId: string,
  ): Prisma.ContractWhereInput {
    if (auth.organizationType === 'OWNER') {
      return {
        id: contractId,
        status: { in: ['ACTIVE', 'CLOSED'] },
        project: {
          ownerOrgId: auth.organizationId,
          ownerAccess: { some: { userId: auth.userId } },
        },
      };
    }
    return { id: contractId, contractorOrgId: auth.organizationId };
  }

  private toView(event: HandoverEvent): HandoverEventView {
    return {
      id: event.id,
      contractId: event.contractId,
      kind: event.kind,
      eventDate: toDateOnly(event.eventDate),
      note: event.note,
      status: event.status,
      createdByUserId: event.createdByUserId,
      createdAt: event.createdAt,
      confirmedByUserId: event.confirmedByUserId,
      confirmedAt: event.confirmedAt,
      rejectionComment: event.rejectionComment,
    };
  }
}
