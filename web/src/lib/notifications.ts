export type NotificationVariant = 'contractor' | 'owner';

export interface NotificationLinkTarget {
  entityType: string;
  entityId: string;
  contractId: string | null;
}

export function notificationHref(
  notification: NotificationLinkTarget,
  variant: NotificationVariant,
): string | null {
  if (!notification.contractId) {
    return null;
  }
  const base =
    variant === 'owner'
      ? `/portal/contracts/${notification.contractId}`
      : `/contracts/${notification.contractId}`;
  switch (notification.entityType) {
    case 'PaymentApplication':
      return `${base}/payment-applications/${notification.entityId}`;
    case 'PaymentCertificate':
      return `${base}/certificates/${notification.entityId}`;
    case 'ChangeOrder':
      return `${base}/change-orders/${notification.entityId}`;
    case 'HandoverEvent':
      return `${base}/handover-events`;
    case 'Payment':
      return variant === 'owner' ? base : `${base}/payments`;
    default:
      return base;
  }
}
