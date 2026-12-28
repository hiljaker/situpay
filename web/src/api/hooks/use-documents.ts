import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { DocumentStatus, DocumentType } from '@/lib/documents';
import { queryKeys } from '../query-keys';

export type DocumentEntityType = 'PaymentApplication' | 'PaymentCertificate' | 'ChangeOrder';

export interface DocumentView {
  id: string;
  contractId: string;
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  previousRevisionDocumentId: string | null;
  revisionReason: string | null;
  reissuedByUserId: string | null;
  entityType: string;
  entityId: string;
  status: DocumentStatus;
  verificationCode: string;
  verifyUrl: string;
  downloadUrl: string;
  snapshotSha256: string;
  pdfSha256: string | null;
  sizeBytes: number | null;
  errorMessage: string | null;
  createdAt: string;
  readyAt: string | null;
}

export function useDocuments(
  entityType: DocumentEntityType,
  entityId: string,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.documents.list(entityType, entityId),
    queryFn: () =>
      apiFetch<DocumentView[]>(
        `/api/v1/documents?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`,
      ),
    enabled: (options?.enabled ?? true) && entityId.length > 0,
    retry: false,
  });
}
