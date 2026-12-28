import { Injectable } from '@nestjs/common';
import type { ApprovalEntityType, Prisma } from '@prisma/client';
import type { AuthContext } from '../identity/auth.types';

export interface ApprovalDecisionContext {
  auth: AuthContext;
  request: {
    id: string;
    organizationId: string;
    entityType: ApprovalEntityType;
    entityId: string;
    revisionNo: number;
  };
  stepNo: number;
  comment: string | null;
  client: Prisma.TransactionClient;
}

export interface ApprovalEntitySummary {
  label: string;
  title: string;
  contractId: string | null;
  contractNumber: string | null;
  amount: number | null;
}

export interface ApprovalDomainHandler {
  readonly entityType: ApprovalEntityType;
  onApproved(context: ApprovalDecisionContext): Promise<void>;
  onChangesRequested(context: ApprovalDecisionContext): Promise<void>;
  onRejected(context: ApprovalDecisionContext): Promise<void>;
  describeEntity(input: {
    entityId: string;
    organizationId: string;
  }): Promise<ApprovalEntitySummary | null>;
}

@Injectable()
export class ApprovalHandlersRegistry {
  private readonly handlers = new Map<ApprovalEntityType, ApprovalDomainHandler>();

  register(handler: ApprovalDomainHandler): void {
    this.handlers.set(handler.entityType, handler);
  }

  find(entityType: ApprovalEntityType): ApprovalDomainHandler | undefined {
    return this.handlers.get(entityType);
  }

  get(entityType: ApprovalEntityType): ApprovalDomainHandler {
    const handler = this.handlers.get(entityType);
    if (!handler) {
      throw new Error(`Handler approval untuk ${entityType} belum terdaftar`);
    }
    return handler;
  }
}
