import { parse } from 'csv-parse/browser/esm/sync';
import type { LedgerConnection } from '../db/connection.ts';
import { CASH_ACCOUNT_ID } from '../db/seedCards.ts';
import { calendarDate, validateAmount, validateDate } from '../db/validation.ts';

export interface MonefyImportOptions {
  dateOrder?: 'DMY' | 'MDY';
  delimiter?: ',' | ';';
}

export interface ImportReport {
  total: number;
  duplicates: number;
}

interface ImportRow {
  date: string;
  amount: number;
  category: string;
  note: string;
  key: string;
  occurrence: number;
}

function importDate(value: string, order: NonNullable<MonefyImportOptions['dateOrder']>): string {
  const legacy = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(value);
  if (!legacy) {
    validateDate(value);
    return value;
  }
  const first = Number(legacy[1]);
  const second = Number(legacy[3]);
  const date = calendarDate(Number(legacy[4]), order === 'DMY' ? second : first, order === 'DMY' ? first : second);
  if (!date) throw new Error(`Invalid calendar date for ${order} date order.`);
  return date;
}

function inferDateOrder(dates: string[]): 'DMY' | 'MDY' {
  let detected: 'DMY' | 'MDY' | undefined;
  let ambiguousRow: number | undefined;
  for (const [index, date] of dates.entries()) {
    const legacy = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(date);
    if (!legacy) continue;
    const first = Number(legacy[1]);
    const second = Number(legacy[3]);
    const order = first > 12 && second <= 12 ? 'DMY' : second > 12 && first <= 12 ? 'MDY' : undefined;
    if (order) {
      if (detected && order !== detected) throw new Error(`Monefy record ${index + 2}: mixed date orders.`);
      detected = order;
    } else if (first !== second && first <= 12 && second <= 12) {
      ambiguousRow ??= index + 2;
    }
  }
  if (!detected && ambiguousRow !== undefined) {
    throw new Error(`Monefy record ${ambiguousRow}: ambiguous dates; specify DMY or MDY.`);
  }
  return detected ?? 'DMY';
}

function normalize(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parseMonefy(csv: string, options: MonefyImportOptions): ImportRow[] {
  if (csv.length > 10 * 1024 * 1024) throw new Error('Monefy CSV exceeds the text limit of 10,485,760 UTF-16 code units.');
  const { dateOrder, delimiter = ',' } = options;
  if (dateOrder !== undefined && dateOrder !== 'DMY' && dateOrder !== 'MDY') {
    throw new Error('Monefy date order must be DMY or MDY.');
  }
  if (delimiter !== ',' && delimiter !== ';') throw new Error('Monefy delimiter must be a comma or semicolon.');

  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, delimiter });
  } catch (error) {
    throw new Error('Malformed Monefy CSV. Check the delimiter, quoting, and column counts.', { cause: error });
  }
  const [header, ...records] = rows;
  if (!header || records.length === 0) throw new Error('Monefy CSV contains no transactions.');
  if (records.length > 50_000) throw new Error('Monefy CSV exceeds the 50,000 transaction limit.');
  const names = header.map(normalize);
  const column = (name: string): number => {
    const index = names.indexOf(name);
    if (index === -1) throw new Error(`Missing Monefy CSV column: ${name}.`);
    if (index !== names.lastIndexOf(name) && name !== 'currency') {
      throw new Error(`Duplicate Monefy CSV column: ${name}.`);
    }
    return index;
  };
  const dateIndex = column('date');
  const accountIndex = column('account');
  const categoryIndex = column('category');
  const amountIndex = column('amount');
  const currencyIndex = column('currency');
  const descriptionIndex = column('description');
  const dates = records.map((record) => record[dateIndex].trim());
  const order = dateOrder ?? inferDateOrder(dates);
  const occurrences = new Map<string, number>();
  let sign: string | undefined;
  return records.map((record, index) => {
    try {
      const date = importDate(dates[index], order);
      if (normalize(record[accountIndex]) !== CASH_ACCOUNT_ID) throw new Error('Expected the legacy Cash account.');
      if (normalize(record[currencyIndex]) !== 'inr') throw new Error('Expected INR currency.');
      const category = record[categoryIndex].trim();
      if (!category || ['income', 'transfer'].includes(normalize(category))) {
        throw new Error('Expected a legacy expense category.');
      }
      const amountParts = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.(\d{1,2}))?$/
        .exec(record[amountIndex].trim());
      if (!amountParts) throw new Error('Expected a rupee amount with valid comma grouping and up to two decimal places.');
      const currentSign = amountParts[1] === '-' ? '-' : '+';
      if (sign && currentSign !== sign) throw new Error('Mixed amount signs are unsupported in an expense-only import.');
      sign = currentSign;
      const amount = Number(`${amountParts[2].replaceAll(',', '')}${(amountParts[3] ?? '').padEnd(2, '0')}`);
      validateAmount(amount);
      const note = record[descriptionIndex];
      const key = JSON.stringify([date, CASH_ACCOUNT_ID, amount, category.normalize('NFC'),
        note.normalize('NFC').replace(/\r\n?/g, '\n')]);
      const occurrence = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, occurrence);
      return { date, amount, category, note, key, occurrence };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(`Monefy record ${index + 2}: ${error.message}`, { cause: error });
    }
  });
}

export async function previewRows(db: LedgerConnection, rows: ImportRow[]): Promise<ImportReport & { newRows: number }> {
  let duplicates = 0;
  for (let index = 0; index < rows.length; index += 100) {
    const batch = rows.slice(index, index + 100);
    const [result] = await db.getAllAsync<{ count: number }>(
      `WITH incoming(import_key, import_occurrence) AS (VALUES ${batch.map(() => '(?, ?)').join(', ')})
       SELECT COUNT(*) AS count FROM incoming JOIN transactions USING (import_key, import_occurrence)`,
      batch.flatMap(({ key, occurrence }) => [key, occurrence]),
    );
    duplicates += result.count;
  }
  return { total: rows.length, duplicates, newRows: rows.length - duplicates };
}

export async function insertRows(db: LedgerConnection, rows: ImportRow[]): Promise<ImportReport & { inserted: number }> {
  let inserted = 0;
  for (let index = 0; index < rows.length; index += 100) {
    const batch = rows.slice(index, index + 100);
    const result = await db.runAsync(
      `INSERT INTO transactions
        (flow_type, occurred_on, amount_paise, account_id, category_std, note, import_key, import_occurrence)
       VALUES ${batch.map(() => "('expense', ?, ?, ?, ?, ?, ?, ?)").join(', ')}
       ON CONFLICT (import_key, import_occurrence) DO NOTHING`,
      batch.flatMap(({ date, amount, category, note, key, occurrence }) =>
        [date, amount, CASH_ACCOUNT_ID, category, note, key, occurrence]),
    );
    inserted += result.changes;
  }
  return { total: rows.length, duplicates: rows.length - inserted, inserted };
}
