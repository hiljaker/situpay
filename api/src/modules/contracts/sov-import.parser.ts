import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { quantityTimesRateToRupiah } from '../../domain/money';

export type ImportLocale = 'id' | 'en';

export interface ParsedSovRow {
  rowNumber: number;
  code: string;
  description: string;
  category: string | null;
  measurementMode: 'QUANTITY' | 'WEIGHT';
  unit: string | null;
  quantity: string | null;
  unitRate: string | null;
  amount: bigint;
  sortOrder: number;
}

export interface ImportIssue {
  rowNumber: number;
  field?: string;
  code: string;
  message: string;
}

export interface ParsedSovImport {
  totalRows: number;
  rows: ParsedSovRow[];
  errors: ImportIssue[];
  totalAmount: bigint;
}

export const MAX_IMPORT_ROWS = 5_000;

const HEADER_ALIASES: Record<string, string> = {
  code: 'code',
  kode: 'code',
  description: 'description',
  uraian: 'description',
  category: 'category',
  kategori: 'category',
  measurementmode: 'measurementMode',
  mode: 'measurementMode',
  modepengukuran: 'measurementMode',
  unit: 'unit',
  satuan: 'unit',
  quantity: 'quantity',
  qty: 'quantity',
  volume: 'quantity',
  unitrate: 'unitRate',
  hargasatuan: 'unitRate',
  amount: 'amount',
  nilaimount: 'amount',
  sortorder: 'sortOrder',
  urutan: 'sortOrder',
};

type RawCell = string | number | null | undefined;

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]/g, '');
}

function cellToString(value: RawCell): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return value.trim();
}

function parseLocalizedNumber(raw: string, locale: ImportLocale): string | null {
  const value = raw.trim();
  if (value.length === 0) {
    return null;
  }
  if (locale === 'id') {
    if (!/^-?[\d.]+(,\d+)?$/.test(value)) {
      return null;
    }
    return value.replaceAll('.', '').replace(',', '.');
  }
  if (!/^-?[\d,]+(\.\d+)?$/.test(value)) {
    return null;
  }
  return value.replaceAll(',', '');
}

function parseIntegerAmount(raw: string, locale: ImportLocale): bigint | null {
  const normalized = parseLocalizedNumber(raw, locale);
  if (normalized === null || !/^-?\d+$/.test(normalized)) {
    return null;
  }
  try {
    return BigInt(normalized);
  } catch {
    return null;
  }
}

function detectDelimiter(headerLine: string): string {
  const semicolons = (headerLine.match(/;/g) ?? []).length;
  const commas = (headerLine.match(/,/g) ?? []).length;
  return semicolons > commas ? ';' : ',';
}

function toRecordsFromCsv(buffer: Buffer): string[][] {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const records = parseCsv(text, {
    delimiter,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  }) as unknown[][];
  return records.map((record) =>
    record.map((cell) => (cell === null || cell === undefined ? '' : String(cell))),
  );
}

async function toRecordsFromXlsx(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return [];
  }
  const records: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    const count = row.cellCount;
    for (let index = 1; index <= count; index += 1) {
      const cell = row.getCell(index);
      const raw = cell.value;
      if (raw === null || raw === undefined) {
        values.push('');
      } else if (typeof raw === 'object') {
        const candidate = raw as {
          result?: unknown;
          text?: unknown;
          richText?: { text: string }[];
        };
        if (candidate.result !== undefined) {
          values.push(cellToString(candidate.result as RawCell));
        } else if (Array.isArray(candidate.richText)) {
          values.push(
            candidate.richText
              .map((part) => part.text)
              .join('')
              .trim(),
          );
        } else if (typeof candidate.text === 'string') {
          values.push(candidate.text.trim());
        } else {
          values.push('');
        }
      } else {
        values.push(cellToString(raw as RawCell));
      }
    }
    records.push(values);
  });
  return records;
}

export async function parseSovFile(
  buffer: Buffer,
  kind: 'csv' | 'xlsx',
  locale: ImportLocale,
  existingCodes: string[] = [],
): Promise<ParsedSovImport> {
  const records = kind === 'csv' ? toRecordsFromCsv(buffer) : await toRecordsFromXlsx(buffer);
  if (records.length === 0) {
    throw new Error('IMPORT_EMPTY_FILE');
  }
  const headerRow = (records[0] ?? []).map((cell) => cell.toString());
  const columns = new Map<string, number>();
  headerRow.forEach((rawHeader, index) => {
    const canonical = HEADER_ALIASES[normalizeHeader(rawHeader)];
    if (canonical && !columns.has(canonical)) {
      columns.set(canonical, index);
    }
  });
  const required = ['code', 'description', 'measurementMode'];
  const missing = required.filter((column) => !columns.has(column));
  if (missing.length > 0) {
    throw new Error(`IMPORT_MISSING_COLUMNS:${missing.join(',')}`);
  }

  const dataRows = records.slice(1).filter((row) => row.some((cell) => cell.trim().length > 0));
  if (dataRows.length > MAX_IMPORT_ROWS) {
    throw new Error('IMPORT_TOO_MANY_ROWS');
  }

  const existing = new Set(existingCodes);
  const seenCodes = new Set<string>();
  const rows: ParsedSovRow[] = [];
  const errors: ImportIssue[] = [];
  let totalAmount = 0n;

  const get = (record: string[], column: string): string => {
    const index = columns.get(column);
    if (index === undefined) {
      return '';
    }
    return (record[index] ?? '').trim();
  };

  dataRows.forEach((record, index) => {
    const rowNumber = index + 2;
    const rowErrors: ImportIssue[] = [];
    const push = (field: string, code: string, message: string) =>
      rowErrors.push({ rowNumber, field, code, message });

    const code = get(record, 'code');
    const description = get(record, 'description');
    const modeRaw = get(record, 'measurementMode').toUpperCase();
    const category = get(record, 'category') || null;
    const unit = get(record, 'unit') || null;
    const quantityRaw = get(record, 'quantity');
    const unitRateRaw = get(record, 'unitRate');
    const amountRaw = get(record, 'amount');
    const sortOrderRaw = get(record, 'sortOrder');

    if (!code || code.length > 64)
      push('code', 'SOV_ITEM_INVALID', 'Kode wajib diisi (maks. 64 karakter)');
    if (!description || description.length > 500) {
      push('description', 'SOV_ITEM_INVALID', 'Uraian wajib diisi (maks. 500 karakter)');
    }
    if (code) {
      if (seenCodes.has(code)) {
        push('code', 'SOV_CODE_CONFLICT', 'Kode duplikat di dalam file');
      } else if (existing.has(code)) {
        push('code', 'SOV_CODE_CONFLICT', 'Kode sudah dipakai pada kontrak ini');
      }
      seenCodes.add(code);
    }
    if (modeRaw !== 'QUANTITY' && modeRaw !== 'WEIGHT') {
      push('measurementMode', 'SOV_ITEM_INVALID', 'measurement_mode harus QUANTITY atau WEIGHT');
    }

    let sortOrder = 0;
    if (sortOrderRaw.length > 0) {
      const parsedSort = Number(sortOrderRaw);
      if (!Number.isInteger(parsedSort) || parsedSort < 0 || parsedSort > 100_000) {
        push('sortOrder', 'SOV_ITEM_INVALID', 'sort_order harus bilangan bulat 0..100000');
      } else {
        sortOrder = parsedSort;
      }
    }

    let amount: bigint | null = null;
    let quantity: string | null = null;
    let unitRate: string | null = null;

    if (modeRaw === 'QUANTITY') {
      const normalizedQty = quantityRaw ? parseLocalizedNumber(quantityRaw, locale) : null;
      const normalizedRate = unitRateRaw ? parseLocalizedNumber(unitRateRaw, locale) : null;
      if (normalizedQty === null || !/^\d+(\.\d{1,4})?$/.test(normalizedQty)) {
        push('quantity', 'SOV_ITEM_INVALID', 'quantity wajib diisi, non-negatif, maks. 4 desimal');
      } else {
        quantity = normalizedQty;
      }
      if (normalizedRate === null || !/^\d+(\.\d{1,2})?$/.test(normalizedRate)) {
        push('unitRate', 'SOV_ITEM_INVALID', 'unit_rate wajib diisi, non-negatif, maks. 2 desimal');
      } else {
        unitRate = normalizedRate;
      }
      if (quantity !== null && unitRate !== null) {
        const computed = quantityTimesRateToRupiah(quantity, unitRate);
        if (computed <= 0n) {
          push('amount', 'SOV_ITEM_INVALID', 'Nilai item QUANTITY harus lebih dari 0');
        } else if (amountRaw.length > 0) {
          const provided = parseIntegerAmount(amountRaw, locale);
          if (provided === null || provided !== computed) {
            push('amount', 'SOV_ITEM_INVALID', 'amount tidak sama dengan quantity × unit_rate');
          } else {
            amount = computed;
          }
        } else {
          amount = computed;
        }
      }
    } else if (modeRaw === 'WEIGHT') {
      if (quantityRaw || unitRateRaw) {
        push('quantity', 'SOV_ITEM_INVALID', 'Item WEIGHT tidak boleh memiliki quantity/unit_rate');
      }
      const provided = amountRaw ? parseIntegerAmount(amountRaw, locale) : null;
      if (provided === null || provided === 0n) {
        push('amount', 'SOV_ITEM_INVALID', 'amount wajib diisi, bilangan bulat rupiah, tidak nol');
      } else {
        amount = provided;
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      return;
    }
    if (amount === null) {
      errors.push({
        rowNumber,
        field: 'amount',
        code: 'SOV_ITEM_INVALID',
        message: 'amount tidak valid',
      });
      return;
    }

    totalAmount += amount;
    rows.push({
      rowNumber,
      code,
      description,
      category,
      measurementMode: modeRaw as 'QUANTITY' | 'WEIGHT',
      unit,
      quantity,
      unitRate,
      amount,
      sortOrder,
    });
  });

  return { totalRows: dataRows.length, rows, errors, totalAmount };
}
