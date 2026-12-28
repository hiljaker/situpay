import { describe, expect, it } from 'vitest';
import { queryKeys } from './query-keys';

describe('query keys factory', () => {
  it('scopes child keys under prefixes used for invalidation', () => {
    expect(
      queryKeys.paymentApplications.list('c1', { status: 'OWNER_REVIEW' }).slice(0, 2),
    ).toEqual(queryKeys.paymentApplications.listPrefix('c1'));
    expect(queryKeys.paymentApplications.preview('a1', '2026-01-01T00:00:00Z').slice(0, 2)).toEqual(
      queryKeys.paymentApplications.previewPrefix('a1'),
    );
    expect(queryKeys.contracts.versionSov('c1', 2).slice(0, 2)).toEqual(
      queryKeys.contracts.versionSovPrefix('c1'),
    );
    expect(queryKeys.portal.pendingAddenda('p1,p2').slice(0, 1)).toEqual([
      ...queryKeys.portal.pendingAddendaAll(),
    ]);
    expect(queryKeys.portal.pendingApplications('p1,p2').slice(0, 1)).toEqual([
      ...queryKeys.portal.pendingApplicationsAll(),
    ]);
    expect(queryKeys.portal.pendingHandovers('p1,p2').slice(0, 1)).toEqual([
      ...queryKeys.portal.pendingHandoversAll(),
    ]);
  });

  it('keeps key shapes stable', () => {
    expect(queryKeys.me()).toEqual(['me']);
    expect(queryKeys.dashboard()).toEqual(['dashboard']);
    expect(queryKeys.contracts.detail('c1')).toEqual(['contract', 'c1']);
    expect(queryKeys.contracts.advanceLedger('c1')).toEqual(['advance-ledger', 'c1']);
    expect(queryKeys.contracts.retentionLedger('c1')).toEqual(['retention-ledger', 'c1']);
    expect(queryKeys.contracts.payments('c1')).toEqual(['payments', 'c1']);
    expect(queryKeys.contracts.receivables('c1', '')).toEqual(['receivables', 'c1', '']);
    expect(queryKeys.contracts.arAging('c1', '2026-12-31')).toEqual([
      'ar-aging',
      'c1',
      '2026-12-31',
    ]);
    expect(queryKeys.contracts.position('c1', '2026-12-31').slice(0, 2)).toEqual([
      ...queryKeys.contracts.positionPrefix('c1'),
    ]);
    expect(queryKeys.contracts.handoverEvents('c1')).toEqual(['handover-events', 'c1']);
    expect(queryKeys.periods.measurements('p1')).toEqual(['measurements', 'p1']);
    expect(queryKeys.approvals.pending()).toEqual(['approvals', 'pending']);
    expect(queryKeys.verify.detail('ABCD1234')).toEqual(['verify', 'ABCD1234']);
    expect(queryKeys.notifications.list()).toEqual(['notifications']);
    expect(queryKeys.portal.activity('contract-1')).toEqual(['portal-activity', 'contract-1']);
    expect(queryKeys.contracts.billingSummary('contract-1')).toEqual([
      'billing-summary',
      'contract-1',
    ]);
    expect(queryKeys.documents.list('PaymentCertificate', 'cert-1')).toEqual([
      'documents',
      'PaymentCertificate',
      'cert-1',
    ]);
  });
});
