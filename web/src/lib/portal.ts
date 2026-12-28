export const PORTAL_ACTIVITY_LABELS: Record<string, string> = {
  'payment_application.internal_approved': 'Pengajuan disubmit ke owner',
  'payment_application.owner_certified': 'Pengajuan disertifikasi owner',
  'payment_application.owner_changes_requested': 'Perubahan diminta owner (pengajuan)',
  'payment_application.owner_rejected': 'Pengajuan ditolak owner',
  'certificate.issued': 'Sertifikat diterbitkan',
  'change_order.internal_approved': 'Addendum disubmit ke owner',
  'change_order.owner_changes_requested': 'Perubahan diminta owner (addendum)',
  'change_order.owner_rejected': 'Addendum ditolak owner',
  'change_order.approved': 'Addendum disetujui owner',
  'handover_event.created': 'Event PHO/FHO dicatat',
  'handover_event.owner_confirmed': 'Event PHO/FHO dikonfirmasi owner',
  'handover_event.owner_rejected': 'Event PHO/FHO ditolak owner',
  'payment.recorded': 'Pembayaran dicatat',
  'payment.allocated': 'Pembayaran dialokasikan',
  'payment.voided': 'Pembayaran di-void',
  'payment_allocation.reversed': 'Alokasi pembayaran di-reverse',
  'contract.closed': 'Kontrak ditutup',
};

export function portalActivityLabel(action: string): string {
  return PORTAL_ACTIVITY_LABELS[action] ?? action;
}

export interface PortalActivityTarget {
  action: string;
  entityType: string;
  entityId: string;
  contractId: string;
}

export function portalActivityHref(item: PortalActivityTarget): string | null {
  const base = `/portal/contracts/${item.contractId}`;
  switch (item.entityType) {
    case 'PaymentApplication':
      return `${base}/payment-applications/${item.entityId}`;
    case 'PaymentCertificate':
      return `${base}/certificates/${item.entityId}`;
    case 'ChangeOrder':
      return `${base}/change-orders/${item.entityId}`;
    case 'HandoverEvent':
      return `${base}/handover-events`;
    case 'Payment':
    case 'PaymentAllocation':
    case 'Contract':
      return base;
    default:
      return null;
  }
}
