import { createHash } from 'node:crypto';
import { snapshotSha256 } from '../../src/modules/documents/canonical-json';
import {
  buildVerifyUrl,
  documentTitle,
  formatIdr,
  renderDocumentPdf,
} from '../../src/modules/documents/pdf-renderer';

const baseContract = {
  id: 'contract-1',
  number: 'KTR-001',
  title: 'Kontrak Uji',
};

const baseSnapshot = {
  snapshotVersion: 1,
  documentType: 'PAYMENT_CERTIFICATE',
  documentNumber: 'PC-KTR-001-1',
  revision: 1,
  contract: baseContract,
  project: { code: 'PRJ-001', name: 'Proyek Uji', location: 'Bandung' },
  contractorOrg: { name: 'PT Kontraktor', address: 'Jl. Kontraktor', taxId: '01.111' },
  ownerOrg: { name: 'PT Owner', address: 'Jl. Owner', taxId: '02.222' },
  certificate: {
    kind: 'PROGRESS',
    certificateNo: 'PC-KTR-001-1',
    invoiceNo: 'INV-KTR-001-1',
    issueDate: '2026-12-31',
    dueDate: '2027-01-30',
    contractVersionNo: 0,
    applicationNumber: 'PA-KTR-001-1',
    applicationRevisionNo: 1,
  },
  lines: [
    {
      code: '1.1',
      description: 'Galian tanah',
      unit: 'm3',
      measurementMode: 'QUANTITY',
      previousCertified: { qty: '0', bp: null, value: 0 },
      certified: { qty: '60', bp: null, value: 600_000_000 },
      currentValue: 600_000_000,
      note: null,
    },
    {
      code: '2.1',
      description: 'Pengurangan lingkup',
      unit: 'ls',
      measurementMode: 'WEIGHT',
      previousCertified: { qty: null, bp: 0, value: 0 },
      certified: { qty: null, bp: 3000, value: -30_000_000 },
      currentValue: -30_000_000,
      note: 'Sesuai opname',
    },
  ],
  adjustments: [
    {
      category: 'PENALTY',
      description: 'Denda keterlambatan lima hari',
      amount: -5_000_000,
      affectsInvoiceDpp: false,
    },
  ],
  summary: {
    currentWorkValue: 570_000_000,
    advanceRecovery: 114_000_000,
    retentionWithheld: 28_500_000,
    adjustmentsInDpp: 0,
    invoiceDpp: 427_500_000,
    ppnAmount: 47_025_000,
    ppnChargedToOwner: 47_025_000,
    pphDeducted: 11_328_750,
    adjustmentsPostTax: -5_000_000,
    netPayable: 458_196_250,
  },
  taxRuleSet: { code: 'ID_2026_V1', name: 'Indonesia 2026' },
  actors: {
    approvals: [
      {
        stepNo: 1,
        role: 'PROJECT_MANAGER',
        status: 'APPROVED',
        actor: { name: 'PM Uji' },
        decidedAt: '2026-12-30T10:00:00.000Z',
      },
      {
        stepNo: 2,
        role: 'FINANCE_AR',
        status: 'APPROVED',
        actor: { name: 'Finance Uji' },
        decidedAt: '2026-12-30T11:00:00.000Z',
      },
    ],
    certifiedBy: { name: 'Owner Reviewer' },
    certifiedAt: '2026-12-31T02:00:00.000Z',
    issuedBy: null,
    issuedAt: '2026-12-31T02:00:00.000Z',
  },
};

const options = { verificationCode: 'ABCDEFGHJK123456', webUrl: 'http://localhost:3000' };

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

describe('document PDF rendering & snapshot hashing', () => {
  it('computes canonical snapshot hashes independent of key order', () => {
    const first = snapshotSha256({ b: 1, a: { y: 2, x: 1 }, list: [{ d: 4, c: 3 }] });
    const second = snapshotSha256({ list: [{ c: 3, d: 4 }], a: { x: 1, y: 2 }, b: 1 });
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it('formats nominal and verification URL deterministically', () => {
    expect(formatIdr(1_234_567)).toBe('Rp 1.234.567');
    expect(formatIdr(-9_000_000)).toBe('-Rp 9.000.000');
    expect(formatIdr(0)).toBe('Rp 0');
    expect(formatIdr(null)).toBe('—');
    expect(buildVerifyUrl('http://localhost:3000/', 'ABC123')).toBe(
      'http://localhost:3000/verify/ABC123',
    );
    expect(documentTitle('PAYMENT_APPLICATION')).toBe('PENGAJUAN PEMBAYARAN');
    expect(documentTitle('CHANGE_ORDER')).toBe('ADDENDUM / CHANGE ORDER');
  });

  it('renders the same snapshot deterministically with consistent PDF hash', async () => {
    const first = await renderDocumentPdf(baseSnapshot, options);
    const second = await renderDocumentPdf(baseSnapshot, options);
    expect(first.subarray(0, 5).toString()).toBe('%PDF-');
    expect(sha256(first)).toBe(sha256(second));
    expect(first.equals(second)).toBe(true);
    expect(first.length).toBeGreaterThan(1000);

    const otherCode = await renderDocumentPdf(baseSnapshot, {
      ...options,
      verificationCode: 'ZZZZZZZZZZ123456',
    });
    expect(sha256(otherCode)).not.toBe(sha256(first));
  });

  it('renders 100 line items across pages deterministically', async () => {
    const lines = Array.from({ length: 100 }, (_, index) => ({
      code: `1.${index + 1}`,
      description: `Item pekerjaan nomor ${index + 1}`,
      unit: 'm3',
      measurementMode: 'QUANTITY',
      previousCertified: { qty: '0', bp: null, value: 0 },
      certified: { qty: '10', bp: null, value: 1_000_000 },
      currentValue: 1_000_000,
      note: index % 10 === 0 ? 'Catatan opname' : null,
    }));
    const snapshot = {
      ...baseSnapshot,
      lines,
      summary: { ...baseSnapshot.summary, currentWorkValue: 100_000_000, netPayable: 99_000_000 },
    };
    const first = await renderDocumentPdf(snapshot, options);
    const second = await renderDocumentPdf(snapshot, options);
    expect(sha256(first)).toBe(sha256(second));
    const single = await renderDocumentPdf(baseSnapshot, options);
    expect(first.length).toBeGreaterThan(single.length);
  });

  it('renders all six document types without error', async () => {
    const applicationSnapshot = {
      ...baseSnapshot,
      documentType: 'PAYMENT_APPLICATION',
      documentNumber: 'PA-KTR-001-1',
      period: {
        sequence: 1,
        label: 'Termin 1',
        cutoffDate: '2026-01-31',
      },
      application: {
        status: 'OWNER_REVIEW',
        changeReason: 'Revisi volume',
        submittedAt: '2026-01-31T10:00:00.000Z',
        submittedBy: { name: 'QS Uji' },
      },
      contractVersion: { versionNo: 0, contractSum: 1_000_000_000 },
      measurement: { revisionNo: 1 },
      lines: [
        {
          code: '1.1',
          description: 'Galian',
          unit: 'm3',
          measurementMode: 'QUANTITY',
          previousCertified: { qty: '0', bp: null, value: 0 },
          claimed: { qty: '60', bp: null, value: 600_000_000 },
          currentClaimValue: 600_000_000,
        },
      ],
      totals: {
        claimedCumValue: 600_000_000,
        prevCertifiedCumValue: 0,
        claimedCurrentValue: 600_000_000,
      },
    };
    const releaseSnapshot = {
      ...baseSnapshot,
      documentType: 'RETENTION_RELEASE_CERTIFICATE',
      documentNumber: 'PC-KTR-001-2',
      certificate: {
        kind: 'RETENTION_RELEASE',
        certificateNo: 'PC-KTR-001-2',
        invoiceNo: 'INV-KTR-001-2',
        issueDate: '2027-01-15',
        dueDate: '2027-02-14',
        contractVersionNo: 0,
        releaseMilestone: 'PHO',
      },
      retention: {
        withheldTotal: 50_000_000,
        releasedBefore: 0,
        heldBalanceBefore: 50_000_000,
        releaseAmount: 25_000_000,
        heldBalanceAfter: 25_000_000,
      },
      event: { eventDate: '2027-01-10' },
    };
    const changeOrderSnapshot = {
      ...baseSnapshot,
      documentType: 'CHANGE_ORDER',
      documentNumber: 'CO-KTR-001-1',
      changeOrder: {
        number: 'CO-KTR-001-1',
        title: 'Tambah pekerjaan',
        reason: 'Kebutuhan lapangan',
        effectiveDate: '2027-02-01',
      },
      contractVersion: {
        previousVersionNo: 0,
        previousContractSum: 1_000_000_000,
        newVersionNo: 1,
        newContractSum: 1_050_000_000,
      },
      lines: [
        {
          code: '1.2',
          description: 'Tambahan',
          measurementMode: 'QUANTITY',
          unit: 'ls',
          quantity: '5',
          unitRate: '10000000',
          amount: 50_000_000,
        },
      ],
    };
    const snapshots = [
      applicationSnapshot,
      baseSnapshot,
      { ...baseSnapshot, documentType: 'INVOICE' },
      releaseSnapshot,
      { ...releaseSnapshot, documentType: 'RETENTION_RELEASE_INVOICE' },
      changeOrderSnapshot,
    ];
    for (const snapshot of snapshots) {
      const pdf = await renderDocumentPdf(snapshot, options);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(1000);
    }
  });
});
