'use client';

import { useParams } from 'next/navigation';
import { CertificateList } from '@/components/certificate-list';

export default function OwnerContractCertificatesPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  return <CertificateList contractId={contractId} variant="owner" />;
}
