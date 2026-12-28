'use client';

import { useParams } from 'next/navigation';
import { ContractViewer } from '@/components/contract-viewer';

export default function ContractDetailPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  return <ContractViewer contractId={contractId} variant="contractor" />;
}
