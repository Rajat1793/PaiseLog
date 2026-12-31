import type { FlowType, LedgerFilters, SpendNature, TransactionInput } from '../db/ledger.ts';
import { calendarDate, validateAmount, validateDate } from '../db/validation.ts';

export interface EntryDraft {
  amount: string;
  occurredOn: string;
  accountId: string;
  destinationAccountId: string;
  category: string;
  note: string;
  flowType: FlowType;
  spendNature?: SpendNature | '';
}

export function parseRupees(text: string): number {
  const amount = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!amount) throw new Error('Enter a rupee amount with up to two decimal places, such as 25.50.');
  const paise = Number(`${amount[1]}${(amount[2] ?? '').padEnd(2, '0')}`);
  validateAmount(paise);
  return paise;
}

export function buildTransaction(draft: EntryDraft): TransactionInput {
  const amountPaise = parseRupees(draft.amount);
  const occurredOn = draft.occurredOn.trim();
  validateDate(occurredOn);
  if (!draft.accountId) throw new Error('Select an account.');
  const { accountId, note } = draft;
  const common = { accountId, occurredOn, amountPaise, note };
  if (draft.flowType === 'transfer') {
    const { destinationAccountId } = draft;
    if (!destinationAccountId || destinationAccountId === accountId) {
      throw new Error('Select a different destination account.');
    }
    return { ...common, flowType: 'transfer', destinationAccountId };
  }
  const category = draft.category.trim();
  if (!category) throw new Error('Enter a category or choose a preset.');
  return {
    ...common, flowType: draft.flowType, category,
    ...(draft.flowType === 'expense' && draft.spendNature ? { spendNature: draft.spendNature } : {}),
  };
}

export function appliedFilters(draft: LedgerFilters): LedgerFilters {
  const from = draft.from?.trim() || undefined;
  const through = draft.through?.trim() || undefined;
  if (from) validateDate(from);
  if (through) validateDate(through);
  if (from && through && from > through) throw new Error('The start date must be on or before the end date.');
  return { ...draft, from, through };
}

export function parseDayMonth(text: string): { day: number; month: number } {
  const match = /^(\d{1,2})[-/](\d{1,2})$/.exec(text.trim());
  const day = Number(match?.[1]);
  const month = Number(match?.[2]);
  if (!match || !calendarDate(2000, month, day)) throw new Error('Enter the fee-year start as DD-MM, such as 01-04.');
  return { day, month };
}
