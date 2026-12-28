import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { DocumentType } from '@/lib/documents';
import { queryKeys } from '../query-keys';

export interface PublicVerification {
  status: 'VALID';
  documentType: DocumentType;
  documentNumber: string;
  revision: number;
  projectName: string;
  contractorOrgName: string;
  ownerOrgName: string | null;
  issuedAt: string;
  snapshotSha256: string;
  pdfSha256: string;
}

export function useVerifyDocument(code: string) {
  return useQuery({
    queryKey: queryKeys.verify.detail(code),
    queryFn: () => apiFetch<PublicVerification>(`/api/v1/verify/${encodeURIComponent(code)}`),
    enabled: code.length > 0,
    retry: false,
  });
}
