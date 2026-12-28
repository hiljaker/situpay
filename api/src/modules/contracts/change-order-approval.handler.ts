import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ApprovalHandlersRegistry } from '../approvals/approval-handlers.registry';
import type {
  ApprovalDecisionContext,
  ApprovalDomainHandler,
  ApprovalEntitySummary,
} from '../approvals/approval-handlers.registry';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class ChangeOrderApprovalHandler implements ApprovalDomainHandler, OnModuleInit {
  readonly entityType = 'CHANGE_ORDER' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly registry: ApprovalHandlersRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async onApproved(context: ApprovalDecisionContext): Promise<void> {
    const order = await this.requireInReview(context);
    await context.client.changeOrder.update({
      where: { id: order.id },
      data: { status: 'OWNER_REVIEW' },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'ChangeOrder',
      entityId: order.id,
      action: 'change_order.internal_approved',
      summary: `Addendum ${order.number} lolos approval internal dan menunggu keputusan owner`,
      metadata: {
        contractId: order.contractId,
        approvalRequestId: context.request.id,
        approvalRevisionNo: context.request.revisionNo,
      },
      client: context.client,
    });
  }

  async onChangesRequested(context: ApprovalDecisionContext): Promise<void> {
    const order = await this.requireInReview(context);
    await context.client.changeOrder.update({
      where: { id: order.id },
      data: { status: 'CHANGES_REQUESTED' },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'ChangeOrder',
      entityId: order.id,
      action: 'change_order.changes_requested',
      summary: `Approval internal meminta perubahan addendum ${order.number}`,
      metadata: {
        contractId: order.contractId,
        approvalRequestId: context.request.id,
        stepNo: context.stepNo,
        comment: context.comment,
      },
      client: context.client,
    });
  }

  async onRejected(context: ApprovalDecisionContext): Promise<void> {
    const order = await this.requireInReview(context);
    await context.client.changeOrder.update({
      where: { id: order.id },
      data: { status: 'REJECTED', rejectedAt: new Date() },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'ChangeOrder',
      entityId: order.id,
      action: 'change_order.rejected',
      summary: `Addendum ${order.number} ditolak pada approval internal`,
      metadata: {
        contractId: order.contractId,
        approvalRequestId: context.request.id,
        stepNo: context.stepNo,
        comment: context.comment,
      },
      client: context.client,
    });
  }

  async describeEntity(input: {
    entityId: string;
    organizationId: string;
  }): Promise<ApprovalEntitySummary | null> {
    const order = await this.prisma.changeOrder.findFirst({
      where: {
        id: input.entityId,
        contract: { contractorOrgId: input.organizationId },
      },
      include: {
        lines: { select: { amount: true } },
        contract: { select: { id: true, number: true } },
      },
    });
    if (!order) {
      return null;
    }
    const total = order.lines.reduce((sum, line) => sum + line.amount, 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
      return {
        label: `Addendum ${order.number}`,
        title: order.title,
        contractId: order.contract.id,
        contractNumber: order.contract.number,
        amount: null,
      };
    }
    return {
      label: `Addendum ${order.number}`,
      title: order.title,
      contractId: order.contract.id,
      contractNumber: order.contract.number,
      amount: Number(total),
    };
  }

  private async requireInReview(context: ApprovalDecisionContext) {
    const order = await context.client.changeOrder.findFirst({
      where: {
        id: context.request.entityId,
        contract: { contractorOrgId: context.request.organizationId },
      },
    });
    if (!order) {
      throw ApiError.notFound('Addendum tidak ditemukan');
    }
    if (order.status !== 'INTERNAL_REVIEW') {
      throw ApiError.conflict(
        'CHANGE_ORDER_NOT_IN_REVIEW',
        `Addendum berstatus ${order.status} tidak dapat ditransisikan oleh approval internal`,
      );
    }
    return order;
  }
}
