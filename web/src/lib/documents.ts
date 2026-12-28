export type DocumentType =
  | 'PAYMENT_APPLICATION'
  | 'PAYMENT_CERTIFICATE'
  | 'INVOICE'
  | 'RETENTION_RELEASE_CERTIFICATE'
  | 'RETENTION_RELEASE_INVOICE'
  | 'CHANGE_ORDER';

export type DocumentStatus = 'PENDING' | 'READY' | 'FAILED';

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  PAYMENT_APPLICATION: 'Pengajuan pembayaran',
  PAYMENT_CERTIFICATE: 'Sertifikat pembayaran',
  INVOICE: 'Invoice',
  RETENTION_RELEASE_CERTIFICATE: 'Sertifikat pelepasan retensi',
  RETENTION_RELEASE_INVOICE: 'Invoice pelepasan retensi',
  CHANGE_ORDER: 'Addendum / change order',
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  PENDING: 'Menunggu render',
  READY: 'Siap',
  FAILED: 'Gagal',
};

export function documentTypeLabel(type: string): string {
  if (type in DOCUMENT_TYPE_LABELS) {
    return DOCUMENT_TYPE_LABELS[type as DocumentType];
  }
  return type;
}

export function documentStatusLabel(status: string): string {
  if (status === 'PENDING' || status === 'READY' || status === 'FAILED') {
    return DOCUMENT_STATUS_LABELS[status];
  }
  return status;
}
