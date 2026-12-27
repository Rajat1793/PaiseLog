import type { FlowType } from '../db/ledger.ts';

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
