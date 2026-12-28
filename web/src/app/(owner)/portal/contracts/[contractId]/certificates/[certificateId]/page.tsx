'use client';

import { useParams } from 'next/navigation';
import { CertificateDetail } from '@/components/certificate-detail';

export default function OwnerContractCertificateDetailPage() {
  const params = useParams<{ contractId: string; certificateId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  const certificateId = Array.isArray(params.certificateId)
    ? (params.certificateId[0] ?? '')
    : params.certificateId;
  return (
    <CertificateDetail contractId={contractId} certificateId={certificateId} variant="owner" />
  );
}
