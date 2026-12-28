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
import { DocumentsService } from '../documents/documents.service';

@Injectable()
export class PaymentApplicationApprovalHandler implements ApprovalDomainHandler, OnModuleInit {
  readonly entityType = 'PAYMENT_APPLICATION' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly registry: ApprovalHandlersRegistry,
    private readonly documents: DocumentsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async onApproved(context: ApprovalDecisionContext): Promise<void> {
    const application = await this.requireInReview(context);
    const now = new Date();
    await context.client.paymentApplication.update({
      where: { id: application.id },
      data: { status: 'OWNER_REVIEW', updatedAt: now },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'PaymentApplication',
      entityId: application.id,
      action: 'payment_application.internal_approved',
      summary: `Pengajuan ${application.number} lolos approval internal dan menunggu review owner`,
      metadata: {
        contractId: application.contractId,
        periodId: application.periodId,
        revisionNo: application.currentRevisionNo,
        approvalRequestId: context.request.id,
        approvalRevisionNo: context.request.revisionNo,
      },
      client: context.client,
    });
    await this.documents.createPaymentApplicationDocument(context.client, application.id);
  }

  async onChangesRequested(context: ApprovalDecisionContext): Promise<void> {
    const application = await this.requireInReview(context);
    const now = new Date();
    await context.client.paymentApplication.update({
      where: { id: application.id },
      data: { status: 'CHANGES_REQUESTED', updatedAt: now },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'PaymentApplication',
      entityId: application.id,
      action: 'payment_application.changes_requested',
      summary: `Approval internal meminta perubahan pengajuan ${application.number}`,
      metadata: {
        contractId: application.contractId,
        periodId: application.periodId,
        revisionNo: application.currentRevisionNo,
        approvalRequestId: context.request.id,
        stepNo: context.stepNo,
        comment: context.comment,
      },
      client: context.client,
    });
  }

  async onRejected(context: ApprovalDecisionContext): Promise<void> {
    const application = await this.requireInReview(context);
    const now = new Date();
    await context.client.paymentApplication.update({
      where: { id: application.id },
      data: { status: 'REJECTED', updatedAt: now },
    });
    await this.audit.record({
      auth: context.auth,
      entityType: 'PaymentApplication',
      entityId: application.id,
      action: 'payment_application.rejected',
      summary: `Pengajuan ${application.number} ditolak pada approval internal`,
      metadata: {
        contractId: application.contractId,
        periodId: application.periodId,
        revisionNo: application.currentRevisionNo,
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
    const application = await this.prisma.paymentApplication.findFirst({
      where: {
        id: input.entityId,
        contract: { contractorOrgId: input.organizationId },
      },
      include: {
        period: { select: { label: true } },
        contract: { select: { id: true, number: true } },
      },
    });
    if (!application) {
      return null;
    }
    let claimedTotal = 0n;
    if (application.currentRevisionId) {
      const lines = await this.prisma.applicationLine.findMany({
        where: { revisionId: application.currentRevisionId },
        select: { claimedCumValue: true },
      });
      claimedTotal = lines.reduce((sum, line) => sum + line.claimedCumValue, 0n);
    }
    const isSafe =
      claimedTotal <= BigInt(Number.MAX_SAFE_INTEGER) &&
      claimedTotal >= BigInt(Number.MIN_SAFE_INTEGER);
    return {
      label: `Pengajuan ${application.number}`,
      title: `${application.period.label} · revisi ${application.currentRevisionNo}`,
      contractId: application.contract.id,
      contractNumber: application.contract.number,
      amount: isSafe ? Number(claimedTotal) : null,
    };
  }

  private async requireInReview(context: ApprovalDecisionContext) {
    const application = await context.client.paymentApplication.findFirst({
      where: {
        id: context.request.entityId,
        contract: { contractorOrgId: context.request.organizationId },
      },
    });
    if (!application) {
      throw ApiError.notFound('Pengajuan pembayaran tidak ditemukan');
    }
    if (application.status !== 'INTERNAL_REVIEW') {
      throw ApiError.conflict(
        'APPLICATION_STATE_CONFLICT',
        `Pengajuan berstatus ${application.status} tidak dapat ditransisikan oleh approval internal`,
      );
    }
    return application;
  }
}
