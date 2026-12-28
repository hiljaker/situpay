export type CertificateKind = 'PROGRESS' | 'RETENTION_RELEASE';
export type CertificatePaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
export type CertificateDocumentStatus = 'PENDING' | 'READY' | 'FAILED';

export const CERTIFICATE_KIND_LABELS: Record<CertificateKind, string> = {
  PROGRESS: 'Sertifikat progres',
  RETENTION_RELEASE: 'Pelepasan retensi',
};

export const PAYMENT_STATUS_LABELS: Record<CertificatePaymentStatus, string> = {
  UNPAID: 'Belum dibayar',
  PARTIALLY_PAID: 'Dibayar sebagian',
  PAID: 'Lunas',
};

export const DOCUMENT_STATUS_LABELS: Record<CertificateDocumentStatus, string> = {
  PENDING: 'Menunggu render',
  READY: 'Siap',
  FAILED: 'Gagal',
};

export function documentStatusLabel(status: string): string {
  if (status === 'PENDING' || status === 'READY' || status === 'FAILED') {
    return DOCUMENT_STATUS_LABELS[status];
  }
  return status;
}

export interface CertificateSummary {
  id: string;
  certificateNo: string;
  invoiceNo: string | null;
  issueDate: string;
  dueDate: string | null;
  netPayable: number;
}

export interface CertificateLine {
  id: string;
  sovItemId: string;
  code: string;
  description: string;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  prevCertifiedCumQty: string | null;
  prevCertifiedCumBp: number | null;
  prevCertifiedCumValue: number;
  certifiedCumQty: string | null;
  certifiedCumBp: number | null;
  certifiedCumValue: number;
  currentValue: number;
  note: string | null;
}

export interface CertificateAdjustment {
  category: 'CORRECTION' | 'PENALTY' | 'OTHER';
  description: string;
  amount: number;
  affectsInvoiceDpp: boolean;
  referenceCertificateId: string | null;
  metadata: unknown;
}

export interface CertificateDocument {
  id: string;
  documentType: string;
  documentNumber: string;
  revision: number;
  status: string;
  verificationCode: string;
  createdAt: string;
  readyAt: string | null;
  downloadUrl: string;
}

export interface Certificate {
  id: string;
  contractId: string;
  contractVersionId: string | null;
  contractVersionNo: number | null;
  periodId: string | null;
  applicationId: string | null;
  applicationRevisionId: string | null;
  previousCertificateId: string | null;
  kind: CertificateKind;
  releaseMilestone: 'PHO' | 'FHO' | null;
  releaseAmount: number | null;
  certificateNo: string;
  invoiceNo: string | null;
  issueDate: string;
  dueDate: string | null;
  certifiedByUserId: string | null;
  issuedByUserId: string | null;
  paymentStatus: CertificatePaymentStatus;
  paidAmount: number;
  outstanding: number;
  netPayable: number;
  currentWorkValue: number;
  advanceRecovery: number;
  retentionWithheld: number;
  retentionCapBasisContractSum: number | null;
  retentionCapAmount: number | null;
  adjustmentsInDpp: number;
  invoiceDpp: number;
  ppnBase: number;
  ppnRateBp: number | null;
  ppnDppFactorNum: number | null;
  ppnDppFactorDen: number | null;
  ppnAmount: number;
  pphCategory: string | null;
  pphRateBp: number | null;
  pphBase: number;
  pphAmount: number;
  ppnChargedToOwner: number;
  pphDeducted: number;
  adjustmentsPostTax: number;
  taxRuleSet: { id: string; code: string; name: string } | null;
  lines: CertificateLine[];
  adjustments: CertificateAdjustment[];
  documents: CertificateDocument[];
}
