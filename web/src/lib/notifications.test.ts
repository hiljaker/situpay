import { describe, expect, it } from 'vitest';
import { notificationHref } from './notifications';

describe('notificationHref', () => {
  const base = { entityType: 'PaymentApplication', entityId: 'app-1', contractId: 'c-1' };

  it('maps contractor routes', () => {
    expect(notificationHref(base, 'contractor')).toBe('/contracts/c-1/payment-applications/app-1');
    expect(
      notificationHref({ entityType: 'Payment', entityId: 'p-1', contractId: 'c-1' }, 'contractor'),
    ).toBe('/contracts/c-1/payments');
    expect(
      notificationHref(
        { entityType: 'HandoverEvent', entityId: 'h-1', contractId: 'c-1' },
        'contractor',
      ),
    ).toBe('/contracts/c-1/handover-events');
  });

  it('maps owner routes under /portal and falls back safely', () => {
    expect(notificationHref(base, 'owner')).toBe(
      '/portal/contracts/c-1/payment-applications/app-1',
    );
    expect(
      notificationHref(
        { entityType: 'PaymentCertificate', entityId: 'cert-1', contractId: 'c-1' },
        'owner',
      ),
    ).toBe('/portal/contracts/c-1/certificates/cert-1');
    expect(
      notificationHref({ entityType: 'ChangeOrder', entityId: 'co-1', contractId: 'c-1' }, 'owner'),
    ).toBe('/portal/contracts/c-1/change-orders/co-1');
    expect(
      notificationHref({ entityType: 'Payment', entityId: 'p-1', contractId: 'c-1' }, 'owner'),
    ).toBe('/portal/contracts/c-1');
    expect(notificationHref({ ...base, contractId: null }, 'owner')).toBeNull();
  });
});
