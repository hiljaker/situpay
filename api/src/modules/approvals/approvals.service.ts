import { Injectable } from '@nestjs/common';
import type {
  ApprovalEntityType,
  ApprovalRequest,
  ApprovalStatus,
  ApprovalStep,
  ApprovalStepRole,
  ApprovalStepStatus,
  Prisma,
} from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import { ApprovalHandlersRegistry } from './approval-handlers.registry';
import type { ApprovalEntitySummary } from './approval-handlers.registry';
import type { DecideApprovalDto, ListApprovalsQueryDto } from './dto/approvals.dto';

export interface ApprovalStepView {
  id: string;
  stepNo: number;
  requiredRole: ApprovalStepRole;
  status: ApprovalStepStatus;
  decidedByUserId: string | null;
  decidedAt: Date | null;
  comment: string | null;
}

export interface ApprovalRequestView {
  id: string;
  organizationId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  status: ApprovalStatus;
  currentStepNo: number;
  revisionNo: number;
  createdAt: Date;
  closedAt: Date | null;
  steps: ApprovalStepView[];
  entity: ApprovalEntitySummary | null;
}

const APPROVAL_STEPS: readonly { stepNo: number; requiredRole: ApprovalStepRole }[] = [
  { stepNo: 1, requiredRole: 'PROJECT_MANAGER' },
  { stepNo: 2, requiredRole: 'FINANCE_AR' },
];

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly registry: ApprovalHandlersRegistry,
  ) {}

  /** Creates a new internal approval cycle (revisionNo = previous + 1) starting at step 1. */
  async requestApproval(
    input: {
      organizationId: string;
      entityType: ApprovalEntityType;
      entityId: string;
    },
    client?: Prisma.TransactionClient,
  ): Promise<ApprovalRequestView> {
    this.registry.get(input.entityType);
    const executor = client ?? this.prisma;
    const open = await executor.approvalRequest.findFirst({
      where: {
        organizationId: input.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
        status: 'IN_PROGRESS',
      },
      select: { id: true },
    });
    if (open) {
      throw ApiError.conflict(
        'APPROVAL_IN_PROGRESS',
        'Entity ini masih memiliki approval internal yang berjalan',
      );
    }
    const latest = await executor.approvalRequest.findFirst({
      where: { entityType: input.entityType, entityId: input.entityId },
      orderBy: { revisionNo: 'desc' },
      select: { revisionNo: true },
    });
    const revisionNo = (latest?.revisionNo ?? 0) + 1;
    const created = await executor.approvalRequest.create({
      data: {
        organizationId: input.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
        status: 'IN_PROGRESS',
        currentStepNo: 1,
        revisionNo,
        steps: {
          create: APPROVAL_STEPS.map((step) => ({
            stepNo: step.stepNo,
            requiredRole: step.requiredRole,
            status: 'PENDING' as const,
          })),
        },
      },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    return this.toView(created, null);
  }

  async list(auth: AuthContext, query: ListApprovalsQueryDto): Promise<ApprovalRequestView[]> {
    const mode = query.status ?? 'pending';
    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(mode === 'pending' ? { status: 'IN_PROGRESS' } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    const filtered =
      mode === 'pending'
        ? requests.filter((request) => {
            if (request.status !== 'IN_PROGRESS') {
              return false;
            }
            const current = request.steps.find((step) => step.stepNo === request.currentStepNo);
            if (!current || current.status !== 'PENDING') {
              return false;
            }
            if (!auth.roles.includes(current.requiredRole)) {
              return false;
            }
            // Four-eyes: don't offer a step already prepared by the same actor.
            return !request.steps.some(
              (step) => step.stepNo < request.currentStepNo && step.decidedByUserId === auth.userId,
            );
          })
        : requests;
    return Promise.all(filtered.map((request) => this.enrich(request)));
  }

  async get(auth: AuthContext, requestId: string): Promise<ApprovalRequestView> {
    const request = await this.prisma.approvalRequest.findFirst({
      where: { id: requestId, organizationId: auth.organizationId },
      include: { steps: { orderBy: { stepNo: 'asc' } } },
    });
    if (!request) {
      throw ApiError.notFound('Approval request tidak ditemukan');
    }
    return this.enrich(request);
  }

  async decide(
    auth: AuthContext,
    requestId: string,
    stepNo: number,
    dto: DecideApprovalDto,
  ): Promise<ApprovalRequestView> {
    const comment = dto.comment?.trim() ?? '';
    if (dto.decision !== 'APPROVE' && comment.length === 0) {
      throw ApiError.validation('Komentar wajib diisi untuk REQUEST_CHANGES atau REJECT', [
        { field: 'comment', reason: 'required_for_decision' },
      ]);
    }

    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM approval_requests
        WHERE id = ${requestId}::uuid AND organization_id = ${auth.organizationId}::uuid
        FOR UPDATE
      `;
      if (locked.length === 0) {
        throw ApiError.notFound('Approval request tidak ditemukan');
      }
      const request = await tx.approvalRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: { steps: { orderBy: { stepNo: 'asc' } } },
      });
      if (request.status !== 'IN_PROGRESS' || request.currentStepNo !== stepNo) {
        throw this.staleError(request.currentStepNo, request.status);
      }
      const step = request.steps.find((entry) => entry.stepNo === stepNo);
      if (!step || step.status !== 'PENDING') {
        throw this.staleError(request.currentStepNo, request.status);
      }
      if (!auth.roles.includes(step.requiredRole)) {
        throw ApiError.forbidden(
          'FORBIDDEN_ROLE',
          `Langkah ${stepNo} membutuhkan role ${step.requiredRole}`,
        );
      }
      const previous = request.steps.find((entry) => entry.stepNo === stepNo - 1);
      if (previous?.decidedByUserId === auth.userId) {
        throw ApiError.conflict(
          'FOUR_EYES_VIOLATION',
          'Four-eyes: aktor yang sama tidak boleh memutuskan dua langkah berurutan',
          [{ field: 'stepNo', reason: 'four_eyes_violation', previousStepNo: stepNo - 1 }],
        );
      }

      const now = new Date();
      const stepStatus: ApprovalStepStatus =
        dto.decision === 'APPROVE'
          ? 'APPROVED'
          : dto.decision === 'REQUEST_CHANGES'
            ? 'CHANGES_REQUESTED'
            : 'REJECTED';
      const storedComment = comment.length > 0 ? comment : null;

      await tx.approvalStep.update({
        where: { id: step.id },
        data: {
          status: stepStatus,
          decidedByUserId: auth.userId,
          decidedAt: now,
          comment: storedComment,
        },
      });

      const hasNextStep = request.steps.some((entry) => entry.stepNo === stepNo + 1);
      let finalStatus: ApprovalStatus = 'IN_PROGRESS';
      if (dto.decision === 'APPROVE' && hasNextStep) {
        await tx.approvalRequest.update({
          where: { id: request.id },
          data: { currentStepNo: stepNo + 1 },
        });
      } else if (dto.decision === 'APPROVE') {
        finalStatus = 'APPROVED';
        await tx.approvalRequest.update({
          where: { id: request.id },
          data: { status: 'APPROVED', closedAt: now },
        });
      } else {
        finalStatus = dto.decision === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'REJECTED';
        await tx.approvalRequest.update({
          where: { id: request.id },
          data: { status: finalStatus, closedAt: now },
        });
        await tx.approvalStep.updateMany({
          where: {
            requestId: request.id,
            stepNo: { gt: stepNo },
            status: 'PENDING',
          },
          data: { status: 'SKIPPED' },
        });
      }

      const handler = this.registry.get(request.entityType);
      const context = {
        auth,
        request: {
          id: request.id,
          organizationId: request.organizationId,
          entityType: request.entityType,
          entityId: request.entityId,
          revisionNo: request.revisionNo,
        },
        stepNo,
        comment: storedComment,
        client: tx,
      };
      if (finalStatus === 'APPROVED') {
        await handler.onApproved(context);
      } else if (finalStatus === 'CHANGES_REQUESTED') {
        await handler.onChangesRequested(context);
      } else if (finalStatus === 'REJECTED') {
        await handler.onRejected(context);
      }

      await this.audit.record({
        auth,
        entityType: 'ApprovalRequest',
        entityId: request.id,
        action: 'approval.step_decided',
        summary: `Langkah ${stepNo} (${step.requiredRole}) addendum/pengajuan diputuskan: ${dto.decision}`,
        metadata: {
          requestId: request.id,
          entityType: request.entityType,
          entityId: request.entityId,
          entityRevisionNo: request.revisionNo,
          stepNo,
          requiredRole: step.requiredRole,
          decision: dto.decision,
          comment: storedComment,
          requestStatus: finalStatus,
        },
        client: tx,
      });
    });

    return this.get(auth, requestId);
  }

  private staleError(currentStepNo: number, status: ApprovalStatus): ApiError {
    return ApiError.conflict(
      'APPROVAL_STALE',
      'Approval sudah berubah atau sudah diputuskan; muat ulang data',
      [{ field: 'stepNo', reason: 'stale', currentStepNo, status }],
    );
  }

  private async enrich(request: ApprovalRequestWithSteps): Promise<ApprovalRequestView> {
    const handler = this.registry.find(request.entityType);
    let entity: ApprovalEntitySummary | null = null;
    if (handler) {
      entity = await handler.describeEntity({
        entityId: request.entityId,
        organizationId: request.organizationId,
      });
    }
    return this.toView(request, entity);
  }

  private toView(
    request: ApprovalRequestWithSteps,
    entity: ApprovalEntitySummary | null,
  ): ApprovalRequestView {
    return {
      id: request.id,
      organizationId: request.organizationId,
      entityType: request.entityType,
      entityId: request.entityId,
      status: request.status,
      currentStepNo: request.currentStepNo,
      revisionNo: request.revisionNo,
      createdAt: request.createdAt,
      closedAt: request.closedAt,
      steps: request.steps.map((step: ApprovalStep) => ({
        id: step.id,
        stepNo: step.stepNo,
        requiredRole: step.requiredRole,
        status: step.status,
        decidedByUserId: step.decidedByUserId,
        decidedAt: step.decidedAt,
        comment: step.comment,
      })),
      entity,
    };
  }
}

type ApprovalRequestWithSteps = ApprovalRequest & { steps: ApprovalStep[] };
