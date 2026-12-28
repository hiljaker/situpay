import { Injectable } from '@nestjs/common';
import type { AllocationDirection, PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { ApiError, type ErrorDetail } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../identity/auth.types';
import type {
  CreatePaymentAllocationsDto,
  CreatePaymentDto,
  ReverseAllocationDto,
} from './dto/payments.dto';

export interface PaymentAllocationView {
  id: string;
  paymentId: string;
  certificateId: string;
  certificateNo: string;
  invoiceNo: string | null;
  direction: AllocationDirection;
  amount: number;
  reversesAllocationId: string | null;
  reversalReason: string | null;
  allocatedByUserId: string | null;
  allocatedAt: Date;
}

export interface PaymentView {
  id: string;
  contractId: string;
  amount: number;
  paidAt: string;
  reference: string;
  method: PaymentMethod;
  note: string | null;
  status: PaymentStatus;
  recordedByUserId: string | null;
  createdAt: Date;
  allocatedAmount: number;
  unallocatedCredit: number;
  allocations: PaymentAllocationView[];
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

function parseDateOnly(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw ApiError.validation('Tanggal tidak valid', [{ field, reason: 'invalid_date' }]);
  }
  return date;
}

function signedAmount(allocation: { direction: AllocationDirection; amount: bigint }): bigint {
  return allocation.direction === 'ALLOCATE' ? allocation.amount : -allocation.amount;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(auth: AuthContext, contractId: string): Promise<PaymentView[]> {
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, contractorOrgId: auth.organizationId },
      select: { id: true },
    });
    if (!contract) {
      throw ApiError.notFound('Kontrak tidak ditemukan');
    }
    const payments = await this.prisma.payment.findMany({
      where: { contractId: contract.id },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
      include: {
        allocations: {
          orderBy: [{ allocatedAt: 'asc' }, { id: 'asc' }],
          include: { certificate: { select: { certificateNo: true, invoiceNo: true } } },
        },
      },
    });
    return payments.map((payment) => this.toView(payment));
  }

  async get(auth: AuthContext, paymentId: string): Promise<PaymentView> {
    return this.viewById(auth, paymentId);
  }

  async create(auth: AuthContext, contractId: string, dto: CreatePaymentDto): Promise<PaymentView> {
    const paidAt = parseDateOnly(dto.paidAt, 'paidAt');
    const reference = dto.reference.trim();
    if (reference.length === 0) {
      throw ApiError.validation('Referensi pembayaran wajib diisi', [
        { field: 'reference', reason: 'required' },
      ]);
    }
    const note = dto.note?.trim() ?? '';
    const storedNote = note.length > 0 ? note : null;
    const paymentId = await this.prisma.$transaction(async (tx) => {
      const contract = await tx.contract.findFirst({
        where: { id: contractId, contractorOrgId: auth.organizationId },
        select: {
          id: true,
          status: true,
          contractorOrgId: true,
          number: true,
          project: { select: { name: true } },
        },
      });
      if (!contract) {
        throw ApiError.notFound('Kontrak tidak ditemukan');
      }
      if (contract.status !== 'ACTIVE' && contract.status !== 'CLOSED') {
        throw ApiError.conflict(
          'CONTRACT_STATE_CONFLICT',
          `Pembayaran hanya dapat dicatat pada kontrak ACTIVE/CLOSED (status ${contract.status})`,
        );
      }
      const payment = await tx.payment.create({
        data: {
          contractId: contract.id,
          amount: BigInt(dto.amount),
          paidAt,
          reference,
          method: dto.method,
          note: storedNote,
          status: 'ACTIVE',
          recordedByUserId: auth.userId,
        },
      });
      await this.audit.record({
        auth,
        organizationId: contract.contractorOrgId,
        entityType: 'Payment',
        entityId: payment.id,
        action: 'payment.recorded',
        summary: `Pembayaran ${reference} sebesar ${dto.amount} dicatat`,
        metadata: {
          contractId: contract.id,
          amount: dto.amount.toString(),
          paidAt: dto.paidAt,
          reference,
          method: dto.method,
          note: storedNote,
        },
        client: tx,
      });
      await this.notifications.notifyContractor(tx, contract.id, {
        type: 'PAYMENT_RECORDED',
        title: `Pembayaran ${reference} dicatat`,
        body: `Pembayaran untuk kontrak ${contract.number} proyek ${contract.project.name} telah dicatat.`,
        entityType: 'Payment',
        entityId: payment.id,
      });
      return payment.id;
    });
    return this.viewById(auth, paymentId);
  }

  async allocate(
    auth: AuthContext,
    paymentId: string,
    dto: CreatePaymentAllocationsDto,
  ): Promise<PaymentView> {
    const uniqueCertificates = new Set(dto.allocations.map((entry) => entry.certificateId));
    if (uniqueCertificates.size !== dto.allocations.length) {
      throw ApiError.validation('Sertifikat duplikat dalam satu permintaan alokasi', [
        { field: 'allocations', reason: 'duplicate_certificate' },
      ]);
    }
    const totalRequested = dto.allocations.reduce((sum, entry) => sum + BigInt(entry.amount), 0n);
    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.payment.findFirst({
        where: {
          id: paymentId,
          contract: { contractorOrgId: auth.organizationId },
        },
        select: { id: true, contractId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Pembayaran tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM payments WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { contract: { select: { contractorOrgId: true } } },
      });
      if (payment.status !== 'ACTIVE') {
        throw ApiError.conflict('PAYMENT_VOID', 'Pembayaran sudah di-void', [
          { field: 'paymentId', reason: 'payment_void' },
        ]);
      }
      const paymentAllocations = await tx.paymentAllocation.findMany({
        where: { paymentId: payment.id },
        select: { direction: true, amount: true },
      });
      const paymentAllocated = paymentAllocations.reduce(
        (sum, allocation) => sum + signedAmount(allocation),
        0n,
      );
      const paymentAvailable =
        payment.amount > paymentAllocated ? payment.amount - paymentAllocated : 0n;
      if (totalRequested > paymentAvailable) {
        throw ApiError.conflict(
          'OVER_ALLOCATION',
          'Total alokasi melebihi sisa pembayaran yang belum dialokasikan',
          [
            {
              field: 'allocations',
              reason: 'exceeds_payment_amount',
              available: toMoney(paymentAvailable),
              requested: totalRequested.toString(),
            },
          ],
        );
      }

      const sortedRequests = [...dto.allocations].sort((a, b) =>
        a.certificateId.localeCompare(b.certificateId),
      );
      for (const allocation of sortedRequests) {
        await tx.$queryRaw`
          SELECT id FROM payment_certificates WHERE id = ${allocation.certificateId}::uuid FOR UPDATE
        `;
      }
      const certificateIds = sortedRequests.map((entry) => entry.certificateId);
      const certificates = await tx.paymentCertificate.findMany({
        where: { id: { in: certificateIds } },
        select: {
          id: true,
          contractId: true,
          certificateNo: true,
          netPayable: true,
        },
      });
      const certificateById = new Map(
        certificates.map((certificate) => [certificate.id, certificate] as const),
      );
      for (const request of dto.allocations) {
        const certificate = certificateById.get(request.certificateId);
        if (!certificate || certificate.contractId !== payment.contractId) {
          throw ApiError.notFound('Sertifikat tidak ditemukan');
        }
      }
      const existingAllocations = await tx.paymentAllocation.findMany({
        where: { certificateId: { in: certificateIds } },
        select: { certificateId: true, direction: true, amount: true },
      });
      const allocatedByCertificate = new Map<string, bigint>();
      for (const allocation of existingAllocations) {
        allocatedByCertificate.set(
          allocation.certificateId,
          (allocatedByCertificate.get(allocation.certificateId) ?? 0n) + signedAmount(allocation),
        );
      }
      const details: ErrorDetail[] = [];
      dto.allocations.forEach((request, index) => {
        const certificate = certificateById.get(request.certificateId);
        if (!certificate) {
          return;
        }
        const alreadyAllocated = allocatedByCertificate.get(certificate.id) ?? 0n;
        const outstanding =
          certificate.netPayable > alreadyAllocated
            ? certificate.netPayable - alreadyAllocated
            : 0n;
        const requested = BigInt(request.amount);
        if (requested > outstanding) {
          details.push({
            field: `allocations[${index}].amount`,
            reason: 'exceeds_certificate_outstanding',
            certificateId: certificate.id,
            certificateNo: certificate.certificateNo,
            outstanding: toMoney(outstanding),
            requested: request.amount.toString(),
          });
        }
      });
      if (details.length > 0) {
        throw ApiError.conflict(
          'OVER_ALLOCATION',
          'Total alokasi melebihi outstanding sertifikat',
          details,
        );
      }
      await tx.paymentAllocation.createMany({
        data: dto.allocations.map((entry) => ({
          paymentId: payment.id,
          certificateId: entry.certificateId,
          direction: 'ALLOCATE' as const,
          amount: BigInt(entry.amount),
          allocatedByUserId: auth.userId,
        })),
      });
      const unallocatedCredit = paymentAvailable - totalRequested;
      await this.audit.record({
        auth,
        organizationId: payment.contract.contractorOrgId,
        entityType: 'Payment',
        entityId: payment.id,
        action: 'payment.allocated',
        summary: `Alokasi pembayaran ${payment.reference} sebesar ${totalRequested.toString()}`,
        metadata: {
          contractId: payment.contractId,
          totalAmount: totalRequested.toString(),
          unallocatedCredit: unallocatedCredit.toString(),
          allocations: dto.allocations.map((entry) => ({
            certificateId: entry.certificateId,
            certificateNo: certificateById.get(entry.certificateId)?.certificateNo ?? null,
            amount: entry.amount.toString(),
          })),
        },
        client: tx,
      });
    });
    return this.viewById(auth, paymentId);
  }

  async voidPayment(auth: AuthContext, paymentId: string): Promise<PaymentView> {
    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.payment.findFirst({
        where: {
          id: paymentId,
          contract: { contractorOrgId: auth.organizationId },
        },
        select: { id: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Pembayaran tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM payments WHERE id = ${candidate.id}::uuid FOR UPDATE
      `;
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: candidate.id },
        include: {
          allocations: { select: { direction: true, amount: true } },
          contract: { select: { contractorOrgId: true } },
        },
      });
      if (payment.status === 'VOID') {
        throw ApiError.conflict('PAYMENT_ALREADY_VOID', 'Pembayaran sudah di-void', [
          { field: 'status', reason: 'already_void' },
        ]);
      }
      const activeAllocated = payment.allocations.reduce(
        (sum, allocation) => sum + signedAmount(allocation),
        0n,
      );
      if (activeAllocated > 0n) {
        throw ApiError.conflict(
          'PAYMENT_HAS_ALLOCATIONS',
          'Pembayaran masih memiliki alokasi aktif',
          [
            {
              field: 'status',
              reason: 'has_active_allocations',
              allocatedAmount: toMoney(activeAllocated),
            },
          ],
        );
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'VOID' },
      });
      await this.audit.record({
        auth,
        organizationId: payment.contract.contractorOrgId,
        entityType: 'Payment',
        entityId: payment.id,
        action: 'payment.voided',
        summary: `Pembayaran ${payment.reference} di-void`,
        metadata: {
          contractId: payment.contractId,
          amount: payment.amount.toString(),
          reference: payment.reference,
        },
        client: tx,
      });
    });
    return this.viewById(auth, paymentId);
  }

  async reverseAllocation(
    auth: AuthContext,
    allocationId: string,
    dto: ReverseAllocationDto,
  ): Promise<PaymentView> {
    const reason = dto.reason.trim();
    if (reason.length === 0) {
      throw ApiError.validation('Alasan reversal wajib diisi', [
        { field: 'reason', reason: 'required' },
      ]);
    }
    await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.paymentAllocation.findFirst({
        where: {
          id: allocationId,
          payment: { contract: { contractorOrgId: auth.organizationId } },
        },
        select: { id: true, paymentId: true, certificateId: true },
      });
      if (!candidate) {
        throw ApiError.notFound('Alokasi pembayaran tidak ditemukan');
      }
      await tx.$queryRaw`
        SELECT id FROM payments WHERE id = ${candidate.paymentId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT id FROM payment_certificates WHERE id = ${candidate.certificateId}::uuid FOR UPDATE
      `;
      const allocation = await tx.paymentAllocation.findUniqueOrThrow({
        where: { id: candidate.id },
        include: {
          payment: {
            include: { contract: { select: { contractorOrgId: true } } },
          },
          certificate: { select: { certificateNo: true } },
        },
      });
      if (allocation.direction !== 'ALLOCATE') {
        throw ApiError.conflict(
          'ALLOCATION_NOT_REVERSIBLE',
          'Hanya alokasi ALLOCATE yang dapat di-reverse',
          [{ field: 'direction', reason: 'not_reversible' }],
        );
      }
      if (allocation.payment.status !== 'ACTIVE') {
        throw ApiError.conflict('PAYMENT_VOID', 'Pembayaran sudah di-void', [
          { field: 'paymentId', reason: 'payment_void' },
        ]);
      }
      const existingReversal = await tx.paymentAllocation.findFirst({
        where: { reversesAllocationId: allocation.id },
        select: { id: true },
      });
      if (existingReversal) {
        throw ApiError.conflict(
          'ALLOCATION_ALREADY_REVERSED',
          'Alokasi ini sudah pernah di-reverse',
          [{ field: 'allocationId', reason: 'already_reversed' }],
        );
      }
      const reversal = await tx.paymentAllocation.create({
        data: {
          paymentId: allocation.paymentId,
          certificateId: allocation.certificateId,
          direction: 'REVERSE',
          amount: allocation.amount,
          reversesAllocationId: allocation.id,
          reversalReason: reason,
          allocatedByUserId: auth.userId,
        },
      });
      await this.audit.record({
        auth,
        organizationId: allocation.payment.contract.contractorOrgId,
        entityType: 'PaymentAllocation',
        entityId: reversal.id,
        action: 'payment_allocation.reversed',
        summary: `Alokasi pembayaran ${allocation.payment.reference} ke ${allocation.certificate.certificateNo} di-reverse`,
        metadata: {
          contractId: allocation.payment.contractId,
          paymentId: allocation.paymentId,
          originalAllocationId: allocation.id,
          certificateId: allocation.certificateId,
          certificateNo: allocation.certificate.certificateNo,
          amount: allocation.amount.toString(),
          reason,
        },
        client: tx,
      });
    });
    const candidate = await this.prisma.paymentAllocation.findUniqueOrThrow({
      where: { id: allocationId },
      select: { paymentId: true },
    });
    return this.viewById(auth, candidate.paymentId);
  }

  private async viewById(auth: AuthContext, paymentId: string): Promise<PaymentView> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        contract: { contractorOrgId: auth.organizationId },
      },
      include: {
        allocations: {
          orderBy: [{ allocatedAt: 'asc' }, { id: 'asc' }],
          include: { certificate: { select: { certificateNo: true, invoiceNo: true } } },
        },
      },
    });
    if (!payment) {
      throw ApiError.notFound('Pembayaran tidak ditemukan');
    }
    return this.toView(payment);
  }

  private toView(
    payment: Prisma.PaymentGetPayload<{
      include: {
        allocations: {
          include: { certificate: { select: { certificateNo: true; invoiceNo: true } } };
        };
      };
    }>,
  ): PaymentView {
    const allocated = payment.allocations.reduce(
      (sum, allocation) => sum + signedAmount(allocation),
      0n,
    );
    const activeAllocated = allocated > 0n ? allocated : 0n;
    const unallocatedCredit =
      payment.status === 'ACTIVE' && payment.amount > activeAllocated
        ? payment.amount - activeAllocated
        : 0n;
    return {
      id: payment.id,
      contractId: payment.contractId,
      amount: toMoney(payment.amount),
      paidAt: payment.paidAt.toISOString().slice(0, 10),
      reference: payment.reference,
      method: payment.method,
      note: payment.note,
      status: payment.status,
      recordedByUserId: payment.recordedByUserId,
      createdAt: payment.createdAt,
      allocatedAmount: toMoney(activeAllocated),
      unallocatedCredit: toMoney(unallocatedCredit),
      allocations: payment.allocations.map((allocation) => ({
        id: allocation.id,
        paymentId: allocation.paymentId,
        certificateId: allocation.certificateId,
        certificateNo: allocation.certificate.certificateNo,
        invoiceNo: allocation.certificate.invoiceNo,
        direction: allocation.direction,
        amount: toMoney(allocation.amount),
        reversesAllocationId: allocation.reversesAllocationId,
        reversalReason: allocation.reversalReason,
        allocatedByUserId: allocation.allocatedByUserId,
        allocatedAt: allocation.allocatedAt,
      })),
    };
  }
}
