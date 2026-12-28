import { describe, expect, it } from 'vitest';
import { portalActivityHref, portalActivityLabel } from './portal';

describe('portal helpers', () => {
  it('maps known activity actions to Indonesian labels and falls back to raw action', () => {
    expect(portalActivityLabel('certificate.issued')).toBe('Sertifikat diterbitkan');
    expect(portalActivityLabel('unknown.action')).toBe('unknown.action');
  });

  it('builds owner portal links per entity type', () => {
    const base = {
      action: 'certificate.issued',
      contractId: 'c-1',
    };
    expect(portalActivityHref({ ...base, entityType: 'PaymentApplication', entityId: 'a-1' })).toBe(
      '/portal/contracts/c-1/payment-applications/a-1',
    );
    expect(
      portalActivityHref({ ...base, entityType: 'PaymentCertificate', entityId: 'cert-1' }),
    ).toBe('/portal/contracts/c-1/certificates/cert-1');
    expect(portalActivityHref({ ...base, entityType: 'ChangeOrder', entityId: 'co-1' })).toBe(
      '/portal/contracts/c-1/change-orders/co-1',
    );
    expect(portalActivityHref({ ...base, entityType: 'HandoverEvent', entityId: 'ev-1' })).toBe(
      '/portal/contracts/c-1/handover-events',
    );
    expect(portalActivityHref({ ...base, entityType: 'Payment', entityId: 'pay-1' })).toBe(
      '/portal/contracts/c-1',
    );
    expect(portalActivityHref({ ...base, entityType: 'Unknown', entityId: 'x' })).toBeNull();
  });
});
