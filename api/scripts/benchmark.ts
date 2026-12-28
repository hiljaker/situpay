import { performance } from 'node:perf_hooks';
import { computeProgressCertificate } from '../src/domain/billing-engine';
import { PRIVATE_DEFAULT_POLICY } from '../src/domain/policy';
import { TAX_RULE_SET_SEED_2026, type TaxRuleSet } from '../src/domain/tax';
import { renderDocumentPdf } from '../src/modules/documents/pdf-renderer';

interface Stats {
  runs: number;
  minMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

function stats(times: number[]): Stats {
  const sorted = [...times].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    runs: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(3)),
    meanMs: Number((total / Math.max(1, sorted.length)).toFixed(3)),
    p50Ms: Number(percentile(sorted, 50).toFixed(3)),
    p95Ms: Number(percentile(sorted, 95).toFixed(3)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

function benchmarkEngine(itemCount = 5_000, runs = 50): { stats: Stats; netPayable: string } {
  const taxRuleSet: TaxRuleSet = { id: 'benchmark-tax', ...TAX_RULE_SET_SEED_2026 };
  const amountPerItem = 100_000_000n;
  const contractSum = BigInt(itemCount) * amountPerItem;
  const certifiedLines = Array.from({ length: itemCount }, (_, index) => ({
    itemId: `item-${index + 1}`,
    previousCertifiedCumValue: 0n,
    certifiedCumValue: amountPerItem,
  }));
  const input = {
    contractSum,
    policy: PRIVATE_DEFAULT_POLICY,
    certifiedLines,
    ledger: {
      advanceAmount: (contractSum * 20n) / 100n,
      advanceRecoveredTotal: 0n,
      retentionWithheldTotal: 0n,
      retentionCapBasisContractSum: contractSum,
    },
    adjustments: [],
    taxRuleSet,
  };
  let netPayable = 0n;
  for (let warmup = 0; warmup < 5; warmup += 1) {
    netPayable = computeProgressCertificate(input).netPayable;
  }
  const times: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const start = performance.now();
    const result = computeProgressCertificate(input);
    times.push(performance.now() - start);
    netPayable = result.netPayable;
  }
  return { stats: stats(times), netPayable: netPayable.toString() };
}

async function benchmarkPdf(lineCount = 500, runs = 5) {
  const lines = Array.from({ length: lineCount }, (_, index) => ({
    code: `1.${index + 1}`,
    description: `Item pekerjaan nomor ${index + 1} — deskripsi sintetis untuk benchmark PDF`,
    category: 'Pekerjaan struktur',
    unit: 'm3',
    measurementMode: 'QUANTITY',
    previousCertified: { qty: '0', bp: null, value: 0 },
    certified: { qty: '10', bp: null, value: 1_000_000 },
    currentValue: 1_000_000,
    note: index % 25 === 0 ? 'Catatan opname sintetis' : null,
  }));
  const snapshot = {
    snapshotVersion: 1,
    documentType: 'PAYMENT_CERTIFICATE',
    documentNumber: 'PC-BENCHMARK-1',
    revision: 1,
    contract: { id: 'contract-bench', number: 'KTR-BENCH', title: 'Kontrak Benchmark' },
    project: { code: 'PRJ-BENCH', name: 'Proyek Benchmark', location: 'Jakarta' },
    contractorOrg: { name: 'PT Benchmark', address: 'Jl. Benchmark', taxId: '01.000' },
    ownerOrg: { name: 'PT Owner Benchmark', address: 'Jl. Owner', taxId: '02.000' },
    certificate: {
      kind: 'PROGRESS',
      certificateNo: 'PC-BENCHMARK-1',
      invoiceNo: 'INV-BENCHMARK-1',
      issueDate: '2026-12-31',
      dueDate: '2027-01-30',
      contractVersionNo: 0,
      applicationNumber: 'PA-BENCHMARK-1',
      applicationRevisionNo: 1,
    },
    lines,
    adjustments: [],
    summary: {
      currentWorkValue: lineCount * 1_000_000,
      advanceRecovery: 0,
      retentionWithheld: 0,
      adjustmentsInDpp: 0,
      invoiceDpp: lineCount * 1_000_000,
      ppnAmount: 11_000_000,
      ppnChargedToOwner: 11_000_000,
      pphDeducted: 2_650_000,
      adjustmentsPostTax: 0,
      netPayable: lineCount * 1_000_000 + 11_000_000 - 2_650_000,
    },
    taxRuleSet: { code: 'ID_2026_V1', name: 'Indonesia 2026' },
    actors: { approvals: [], certifiedBy: { name: 'Benchmark PM' }, issuedBy: null },
  };
  const options = {
    verificationCode: 'BENCHMARK0000001',
    webUrl: 'http://localhost:3000',
  };
  let pdf = await renderDocumentPdf(snapshot, options);
  const times: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const start = performance.now();
    pdf = await renderDocumentPdf(snapshot, options);
    times.push(performance.now() - start);
  }
  return {
    lineCount,
    stats: stats(times),
    sizeBytes: pdf.length,
    sizeKb: Number((pdf.length / 1024).toFixed(1)),
  };
}

async function main(): Promise<void> {
  const engine = benchmarkEngine();
  const pdf = await benchmarkPdf();
  const report = {
    timestamp: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    engine: {
      itemCount: 5_000,
      targetMs: 50,
      ...engine,
      passesTarget: engine.stats.p95Ms < 50,
    },
    pdf: {
      targetMs: 2_000,
      targetMaxBytes: 2 * 1024 * 1024,
      ...pdf,
      passesTarget: pdf.stats.p95Ms <= 2_000 && pdf.sizeBytes <= 2 * 1024 * 1024,
    },
  };
  console.log(JSON.stringify(report, null, 2));
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
