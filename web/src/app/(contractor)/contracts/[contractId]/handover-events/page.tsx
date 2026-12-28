'use client';

import { useParams } from 'next/navigation';
import { HandoverEvents } from '@/components/handover-events';

export default function ContractHandoverEventsPage() {
  const params = useParams<{ contractId: string }>();
  const contractId = Array.isArray(params.contractId)
    ? (params.contractId[0] ?? '')
    : params.contractId;
  return <HandoverEvents contractId={contractId} variant="contractor" />;
}
