import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { snapshotSha256 } from './canonical-json';

type SnapshotRecord = Record<string, unknown>;

const PAGE_MARGIN = 40;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
const FIXED_PDF_DATE = new Date('2000-01-01T00:00:00.000Z');

const DOCUMENT_TITLES: Record<string, string> = {
  PAYMENT_APPLICATION: 'PENGAJUAN PEMBAYARAN',
  PAYMENT_CERTIFICATE: 'SERTIFIKAT PEMBAYARAN',
  INVOICE: 'INVOICE',
  RETENTION_RELEASE_CERTIFICATE: 'SERTIFIKAT PELEPASAN RETENSI',
  RETENTION_RELEASE_INVOICE: 'INVOICE PELEPASAN RETENSI',
  CHANGE_ORDER: 'ADDENDUM / CHANGE ORDER',
};

export function buildVerifyUrl(webUrl: string, verificationCode: string): string {
  return `${webUrl.replace(/\/+$/, '')}/verify/${verificationCode}`;
}

export function documentTitle(documentType: string): string {
  return DOCUMENT_TITLES[documentType] ?? documentType;
}

export function formatIdr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  const negative = amount < 0;
  const digits = Math.trunc(Math.abs(amount)).toString();
  let grouped = '';
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) {
      grouped += '.';
    }
    grouped += digits[index];
  }
  return `${negative ? '-' : ''}Rp ${grouped}`;
}

export function formatQty(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    return '—';
  }
  return value;
}

function asRecord(value: unknown): SnapshotRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as SnapshotRecord)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  return String(value);
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function partyLine(org: SnapshotRecord): string {
  const parts = [text(org.name)];
  if (typeof org.address === 'string' && org.address.length > 0) {
    parts.push(org.address);
  }
  if (typeof org.taxId === 'string' && org.taxId.length > 0) {
    parts.push(`NPWP ${org.taxId}`);
  }
  return parts.join(' · ');
}

interface TableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function drawHeader(
  doc: PDFKit.PDFDocument,
  snapshot: SnapshotRecord,
  hash: string,
  verifyUrl: string,
): void {
  doc.font('Helvetica-Bold').fontSize(16).text('SITUPAY', PAGE_MARGIN, PAGE_MARGIN);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#555555')
    .text('Dokumen komersial konstruksi — dibuat digital', PAGE_MARGIN, PAGE_MARGIN + 20);

  const title = documentTitle(text(snapshot.documentType));
  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor('#000000')
    .text(title, PAGE_MARGIN, PAGE_MARGIN + 44, { width: CONTENT_WIDTH, align: 'right' });
  doc
    .font('Helvetica')
    .fontSize(10)
    .text(
      `${text(snapshot.documentNumber)} · revisi ${text(snapshot.revision)}`,
      PAGE_MARGIN,
      PAGE_MARGIN + 64,
      { width: CONTENT_WIDTH, align: 'right' },
    );

  const contract = asRecord(snapshot.contract);
  const project = asRecord(snapshot.project);
  const contractor = asRecord(snapshot.contractorOrg);
  const owner = asRecord(snapshot.ownerOrg);

  let y = PAGE_MARGIN + 92;
  doc.fontSize(9).fillColor('#000000');
  doc.font('Helvetica-Bold').text('Kontrak', PAGE_MARGIN, y);
  doc
    .font('Helvetica')
    .text(`${text(contract.number)} — ${text(contract.title)}`, PAGE_MARGIN + 70, y, {
      width: CONTENT_WIDTH - 70,
    });
  y += 14;
  doc.font('Helvetica-Bold').text('Proyek', PAGE_MARGIN, y);
  doc
    .font('Helvetica')
    .text(
      `${text(project.code)} — ${text(project.name)}${
        typeof project.location === 'string' && project.location.length > 0
          ? ` · ${project.location}`
          : ''
      }`,
      PAGE_MARGIN + 70,
      y,
      { width: CONTENT_WIDTH - 70 },
    );
  y += 14;
  doc.font('Helvetica-Bold').text('Kontraktor', PAGE_MARGIN, y);
  doc.font('Helvetica').text(partyLine(contractor), PAGE_MARGIN + 70, y, {
    width: CONTENT_WIDTH - 70,
  });
  y += 14;
  doc.font('Helvetica-Bold').text('Owner', PAGE_MARGIN, y);
  doc.font('Helvetica').text(partyLine(owner), PAGE_MARGIN + 70, y, {
    width: CONTENT_WIDTH - 70,
  });
  y += 18;
  doc
    .fontSize(7)
    .fillColor('#555555')
    .text(`Verifikasi: ${verifyUrl} · SHA-256 snapshot: ${hash}`, PAGE_MARGIN, y, {
      width: CONTENT_WIDTH,
    });
  doc
    .moveTo(PAGE_MARGIN, y + 16)
    .lineTo(PAGE_WIDTH - PAGE_MARGIN, y + 16)
    .strokeColor('#999999')
    .stroke();
  doc.fillColor('#000000');
  doc.y = y + 26;
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > PAGE_HEIGHT - PAGE_MARGIN - 30) {
    doc.addPage();
  }
}

function drawSectionTitle(doc: PDFKit.PDFDocument, title: string): void {
  ensureSpace(doc, 22);
  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#000000').text(title);
  doc.moveDown(0.2);
}

function drawKeyValueRows(doc: PDFKit.PDFDocument, rows: [string, string][], columns = 2): void {
  const columnWidth = CONTENT_WIDTH / columns;
  doc.fontSize(8.5);
  for (let index = 0; index < rows.length; index += columns) {
    ensureSpace(doc, 14);
    const y = doc.y;
    for (let col = 0; col < columns; col += 1) {
      const row = rows[index + col];
      if (!row) {
        continue;
      }
      const x = PAGE_MARGIN + col * columnWidth;
      doc
        .font('Helvetica')
        .fillColor('#555555')
        .text(`${row[0]}: `, x, y, {
          width: columnWidth - 8,
          continued: false,
        });
      doc
        .font('Helvetica-Bold')
        .fillColor('#000000')
        .text(row[1], x, y + 10, {
          width: columnWidth - 8,
        });
    }
    doc.y = y + 24;
  }
}

function drawTable(doc: PDFKit.PDFDocument, columns: TableColumn[], rows: string[][]): void {
  const fontSize = 7.5;
  const rowPadding = 3;
  const drawHeaderRow = () => {
    const y = doc.y;
    let x = PAGE_MARGIN;
    doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#000000');
    for (const column of columns) {
      doc.text(column.label, x + 2, y + rowPadding, {
        width: column.width - 4,
        align: column.align ?? 'left',
      });
      x += column.width;
    }
    const nextY = y + 16;
    doc
      .moveTo(PAGE_MARGIN, nextY)
      .lineTo(PAGE_WIDTH - PAGE_MARGIN, nextY)
      .strokeColor('#999999')
      .stroke();
    doc.y = nextY + 2;
  };
  ensureSpace(doc, 40);
  drawHeaderRow();
  doc.font('Helvetica').fontSize(fontSize);
  for (const row of rows) {
    const rowHeight = 15;
    if (doc.y + rowHeight > PAGE_HEIGHT - PAGE_MARGIN - 30) {
      doc.addPage();
      drawHeaderRow();
      doc.font('Helvetica').fontSize(fontSize);
    }
    const y = doc.y;
    let x = PAGE_MARGIN;
    columns.forEach((column, index) => {
      doc.fillColor('#000000').text(row[index] ?? '', x + 2, y + rowPadding, {
        width: column.width - 4,
        align: column.align ?? 'left',
        lineBreak: false,
      });
      x += column.width;
    });
    doc.y = y + rowHeight;
  }
  doc.moveDown(0.5);
}

function drawActors(doc: PDFKit.PDFDocument, actors: SnapshotRecord): void {
  const approvals = asArray(actors.approvals);
  const rows: [string, string][] = [];
  for (const entry of approvals) {
    const step = asRecord(entry);
    const actor = asRecord(step.actor);
    rows.push([
      `${text(step.role)} (langkah ${text(step.stepNo)} — ${text(step.status)})`,
      `${text(actor.name)}${typeof step.decidedAt === 'string' ? ` · ${step.decidedAt.slice(0, 10)}` : ''}`,
    ]);
  }
  const certifiedBy = asRecord(actors.certifiedBy);
  if (certifiedBy.name !== undefined) {
    rows.push([
      'Disertifikasi oleh',
      `${text(certifiedBy.name)}${
        typeof actors.certifiedAt === 'string' ? ` · ${actors.certifiedAt.slice(0, 10)}` : ''
      }`,
    ]);
  }
  const issuedBy = asRecord(actors.issuedBy);
  if (issuedBy.name !== undefined) {
    rows.push([
      'Diterbitkan oleh',
      `${text(issuedBy.name)}${
        typeof actors.issuedAt === 'string' ? ` · ${actors.issuedAt.slice(0, 10)}` : ''
      }`,
    ]);
  }
  const ownerDecidedBy = asRecord(actors.ownerDecidedBy);
  if (ownerDecidedBy.name !== undefined) {
    rows.push([
      'Disetujui owner',
      `${text(ownerDecidedBy.name)}${
        typeof actors.ownerDecidedAt === 'string' ? ` · ${actors.ownerDecidedAt.slice(0, 10)}` : ''
      }`,
    ]);
  }
  if (rows.length === 0) {
    return;
  }
  drawSectionTitle(doc, 'Aktor & persetujuan');
  drawKeyValueRows(doc, rows, 1);
}

function drawAdjustments(doc: PDFKit.PDFDocument, adjustments: unknown[]): void {
  if (adjustments.length === 0) {
    return;
  }
  drawSectionTitle(doc, 'Adjustment');
  drawTable(
    doc,
    [
      { label: 'Kategori', width: 70 },
      { label: 'Deskripsi', width: 280 },
      { label: 'Amount', width: 110, align: 'right' },
      { label: 'Masuk DPP', width: CONTENT_WIDTH - 460 },
    ],
    adjustments.map((entry) => {
      const adjustment = asRecord(entry);
      return [
        text(adjustment.category),
        text(adjustment.description),
        formatIdr(num(adjustment.amount)),
        adjustment.affectsInvoiceDpp === true ? 'Ya' : 'Tidak',
      ];
    }),
  );
}

function drawSummary(doc: PDFKit.PDFDocument, summary: SnapshotRecord): void {
  const rows: [string, string][] = [
    ['Nilai pekerjaan periode', formatIdr(num(summary.currentWorkValue))],
    ['Pemulihan DP', formatIdr(num(summary.advanceRecovery))],
    ['Retensi ditahan', formatIdr(num(summary.retentionWithheld))],
    ['Adjustment DPP', formatIdr(num(summary.adjustmentsInDpp))],
    ['Invoice DPP', formatIdr(num(summary.invoiceDpp))],
    ['PPN', formatIdr(num(summary.ppnAmount))],
    ['PPN ditagihkan ke owner', formatIdr(num(summary.ppnChargedToOwner))],
    ['PPh dipotong', formatIdr(num(summary.pphDeducted))],
    ['Adjustment post-tax', formatIdr(num(summary.adjustmentsPostTax))],
    ['Net payable', formatIdr(num(summary.netPayable))],
  ];
  drawSectionTitle(doc, 'Ringkasan perhitungan');
  drawKeyValueRows(doc, rows, 2);
}

function drawPaymentApplicationBody(doc: PDFKit.PDFDocument, snapshot: SnapshotRecord): void {
  const period = asRecord(snapshot.period);
  const application = asRecord(snapshot.application);
  const contractVersion = asRecord(snapshot.contractVersion);
  const measurement = asRecord(snapshot.measurement);
  const submittedBy = asRecord(application.submittedBy);
  drawSectionTitle(doc, 'Informasi pengajuan');
  drawKeyValueRows(
    doc,
    [
      ['Periode', `${text(period.sequence)}. ${text(period.label)}`],
      ['Cutoff', text(period.cutoffDate)],
      ['Versi SOV', `v${text(contractVersion.versionNo)}`],
      ['Nilai kontrak versi', formatIdr(num(contractVersion.contractSum))],
      ['Revisi pengukuran', text(measurement.revisionNo)],
      ['Status', text(application.status)],
      [
        'Disubmit',
        typeof application.submittedAt === 'string' ? application.submittedAt.slice(0, 10) : '—',
      ],
      ['Disubmit oleh', text(submittedBy.name)],
      ['Catatan revisi', text(application.changeReason)],
    ],
    3,
  );
  drawSectionTitle(doc, 'Baris klaim kumulatif');
  const lines = asArray(snapshot.lines).map((entry) => {
    const line = asRecord(entry);
    const claimed = asRecord(line.claimed);
    const previous = asRecord(line.previousCertified);
    const progress =
      line.measurementMode === 'QUANTITY'
        ? `${formatQty(previous.qty)} → ${formatQty(claimed.qty)}`
        : `${text(previous.bp)} → ${text(claimed.bp)} bp`;
    return [
      text(line.code),
      text(line.description),
      text(line.unit),
      progress,
      formatIdr(num(claimed.value)),
      formatIdr(num(line.currentClaimValue)),
    ];
  });
  drawTable(
    doc,
    [
      { label: 'Kode', width: 50 },
      { label: 'Uraian', width: 185 },
      { label: 'Satuan', width: 45 },
      { label: 'Prev → Klaim', width: 100 },
      { label: 'Nilai kumulatif', width: 95, align: 'right' },
      { label: 'Nilai periode', width: CONTENT_WIDTH - 475, align: 'right' },
    ],
    lines,
  );
  drawAdjustments(doc, asArray(snapshot.adjustments));
  const totals = asRecord(snapshot.totals);
  drawSectionTitle(doc, 'Ringkasan klaim');
  drawKeyValueRows(
    doc,
    [
      ['Klaim kumulatif', formatIdr(num(totals.claimedCumValue))],
      ['Prev certified', formatIdr(num(totals.prevCertifiedCumValue))],
      ['Klaim periode ini', formatIdr(num(totals.claimedCurrentValue))],
    ],
    3,
  );
  drawActors(doc, asRecord(snapshot.actors));
}

function drawCertificateBody(doc: PDFKit.PDFDocument, snapshot: SnapshotRecord): void {
  const certificate = asRecord(snapshot.certificate);
  const summary = asRecord(snapshot.summary);
  const taxRuleSet = asRecord(snapshot.taxRuleSet);
  const isRelease = text(certificate.kind) === 'RETENTION_RELEASE';
  drawSectionTitle(doc, 'Informasi dokumen');
  const infoRows: [string, string][] = [
    ['Sertifikat', text(certificate.certificateNo)],
    ['Invoice', text(certificate.invoiceNo)],
    ['Tanggal terbit', text(certificate.issueDate)],
    ['Jatuh tempo', text(certificate.dueDate)],
    ['Versi kontrak', `v${text(certificate.contractVersionNo)}`],
    ['Rule set pajak', text(taxRuleSet.code)],
  ];
  if (isRelease) {
    infoRows.push(['Milestone', text(certificate.releaseMilestone)]);
  } else {
    infoRows.push(
      [
        'Pengajuan',
        `${text(certificate.applicationNumber)} (revisi ${text(certificate.applicationRevisionNo)})`,
      ],
      ['PPN', `${text(certificate.ppnRateBp ?? summary.ppnRateBp)} bp`],
      [
        'PPh',
        `${text(certificate.pphRateBp ?? summary.pphRateBp)} bp (${text(certificate.pphCategory ?? summary.pphCategory)})`,
      ],
    );
  }
  drawKeyValueRows(doc, infoRows, 3);
  if (isRelease) {
    const retention = asRecord(snapshot.retention);
    const event = asRecord(snapshot.event);
    drawSectionTitle(doc, 'Pelepasan retensi');
    drawKeyValueRows(
      doc,
      [
        ['Milestone', text(certificate.releaseMilestone)],
        ['Tanggal event', text(event.eventDate)],
        ['Retensi ditahan total', formatIdr(num(retention.withheldTotal))],
        ['Sudah dilepas sebelumnya', formatIdr(num(retention.releasedBefore))],
        ['Saldo sebelum', formatIdr(num(retention.heldBalanceBefore))],
        ['Jumlah dilepas', formatIdr(num(retention.releaseAmount))],
        ['Saldo sesudah', formatIdr(num(retention.heldBalanceAfter))],
      ],
      3,
    );
  } else {
    drawSectionTitle(doc, 'Baris tersertifikasi');
    const lines = asArray(snapshot.lines).map((entry) => {
      const line = asRecord(entry);
      const certified = asRecord(line.certified);
      const previous = asRecord(line.previousCertified);
      const progress =
        line.measurementMode === 'QUANTITY'
          ? `${formatQty(previous.qty)} → ${formatQty(certified.qty)}`
          : `${text(previous.bp)} → ${text(certified.bp)} bp`;
      return [
        text(line.code),
        text(line.description),
        text(line.unit),
        progress,
        formatIdr(num(certified.value)),
        formatIdr(num(line.currentValue)),
        text(line.note),
      ];
    });
    drawTable(
      doc,
      [
        { label: 'Kode', width: 45 },
        { label: 'Uraian', width: 150 },
        { label: 'Satuan', width: 40 },
        { label: 'Prev → Sertifikasi', width: 95 },
        { label: 'Nilai kumulatif', width: 85, align: 'right' },
        { label: 'Nilai periode', width: 85, align: 'right' },
        { label: 'Catatan', width: CONTENT_WIDTH - 500 },
      ],
      lines,
    );
    drawAdjustments(doc, asArray(snapshot.adjustments));
  }
  drawSummary(doc, summary);
  drawActors(doc, asRecord(snapshot.actors));
}

function drawChangeOrderBody(doc: PDFKit.PDFDocument, snapshot: SnapshotRecord): void {
  const order = asRecord(snapshot.changeOrder);
  const version = asRecord(snapshot.contractVersion);
  drawSectionTitle(doc, 'Informasi addendum');
  drawKeyValueRows(
    doc,
    [
      ['Nomor', text(order.number)],
      ['Judul', text(order.title)],
      ['Efektif', text(order.effectiveDate)],
      ['Nilai kontrak sebelum', formatIdr(num(version.previousContractSum))],
      ['Nilai kontrak sesudah', formatIdr(num(version.newContractSum))],
      ['Versi kontrak', `v${text(version.previousVersionNo)} → v${text(version.newVersionNo)}`],
    ],
    3,
  );
  const reason = text(order.reason);
  doc.font('Helvetica-Bold').fontSize(9).text('Alasan perubahan');
  doc.font('Helvetica').fontSize(8.5).text(reason, { width: CONTENT_WIDTH });
  doc.moveDown(0.5);
  drawSectionTitle(doc, 'Baris addendum');
  const lines = asArray(snapshot.lines).map((entry) => {
    const line = asRecord(entry);
    return [
      text(line.code),
      text(line.description),
      text(line.measurementMode),
      text(line.unit),
      `${formatQty(line.quantity)} × ${text(line.unitRate)}`,
      formatIdr(num(line.amount)),
    ];
  });
  drawTable(
    doc,
    [
      { label: 'Kode', width: 50 },
      { label: 'Uraian', width: 185 },
      { label: 'Mode', width: 55 },
      { label: 'Satuan', width: 45 },
      { label: 'Qty × Harga', width: 120 },
      { label: 'Amount', width: CONTENT_WIDTH - 455, align: 'right' },
    ],
    lines,
  );
  drawActors(doc, asRecord(snapshot.actors));
}

function drawFooter(doc: PDFKit.PDFDocument, hash: string, verifyUrl: string): void {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor('#555555')
      .text(
        `Dokumen dibuat digital — verifikasi di ${verifyUrl} · SHA-256 ${hash} · Halaman ${index + 1}/${range.count}`,
        PAGE_MARGIN,
        PAGE_HEIGHT - PAGE_MARGIN,
        { width: CONTENT_WIDTH, align: 'center', lineBreak: false },
      );
  }
}

export interface RenderPdfOptions {
  verificationCode: string;
  webUrl: string;
  /** Deterministic render (default true); set false only for debugging. */
  deterministic?: boolean;
}

export async function renderDocumentPdf(
  snapshot: SnapshotRecord,
  options: RenderPdfOptions,
): Promise<Buffer> {
  const verifyUrl = buildVerifyUrl(options.webUrl, options.verificationCode);
  const hash = snapshotSha256(snapshot);
  const qrPng = await QRCode.toBuffer(verifyUrl, {
    type: 'png',
    margin: 1,
    width: 128,
    errorCorrectionLevel: 'M',
  });
  const deterministic = options.deterministic ?? true;
  const doc = new PDFDocument({
    size: 'A4',
    margin: PAGE_MARGIN,
    bufferPages: true,
    compress: true,
    info: deterministic
      ? {
          Producer: 'Situpay',
          Creator: 'Situpay Document Renderer',
          Title: `${text(snapshot.documentType)} ${text(snapshot.documentNumber)} r${text(snapshot.revision)}`,
          Author: 'Situpay',
          CreationDate: FIXED_PDF_DATE,
          ModDate: FIXED_PDF_DATE,
        }
      : undefined,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  drawHeader(doc, snapshot, hash, verifyUrl);
  const documentType = text(snapshot.documentType);
  if (documentType === 'PAYMENT_APPLICATION') {
    drawPaymentApplicationBody(doc, snapshot);
  } else if (
    documentType === 'PAYMENT_CERTIFICATE' ||
    documentType === 'INVOICE' ||
    documentType === 'RETENTION_RELEASE_CERTIFICATE' ||
    documentType === 'RETENTION_RELEASE_INVOICE'
  ) {
    drawCertificateBody(doc, snapshot);
  } else if (documentType === 'CHANGE_ORDER') {
    drawChangeOrderBody(doc, snapshot);
  }
  ensureSpace(doc, 110);
  doc.moveDown(0.5);
  const qrY = doc.y;
  doc.image(qrPng, PAGE_MARGIN, qrY, { width: 72 });
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#000000')
    .text(
      `Pindai QR atau kunjungi halaman verifikasi publik: ${verifyUrl}. ` +
        'Keaslian dokumen diverifikasi dengan mencocokkan SHA-256 snapshot dan hash file PDF.',
      PAGE_MARGIN + 84,
      qrY + 4,
      { width: CONTENT_WIDTH - 84 },
    );
  drawFooter(doc, hash, verifyUrl);
  doc.end();
  return finished;
}
