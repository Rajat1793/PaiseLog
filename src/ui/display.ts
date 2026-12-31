import type { FlowType, NatureBucket, Scope } from '../db/ledger.ts';

export const flowLabels: Record<FlowType, string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
};

const wholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function formatRupees(paise: number): string {
  const fraction = paise % 100;
  return `\u20B9${wholeRupees.format((paise - fraction) / 100)}.${String(fraction).padStart(2, '0')}`;
}

export function localDate(date: Date): string {
  const pad = (number: number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const natureLabels: Record<NatureBucket, string> = {
  fixed: 'Fixed',
  variable: 'Variable',
  one_off: 'One-off',
  untagged: 'Untagged',
};

export const scopeLabels: Record<Scope, string> = {
  self: 'Self',
  household: 'Household',
  family_gift: 'Family / gift',
  travel: 'Travel',
};

export function formatWholeRupees(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}\u20B9${wholeRupees.format(Math.round(Math.abs(paise) / 100))}`;
}
