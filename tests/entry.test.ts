import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRupees } from '../src/ui/display.ts';
import { appliedFilters, buildTransaction, parseDayMonth, type EntryDraft } from '../src/ui/entry.ts';
import { fillMonths, insightPeriods } from '../src/ui/periods.ts';

const draft: EntryDraft = {
  amount: '12.09', occurredOn: '2026-12-27', accountId: 'cash',
  destinationAccountId: 'credit-1', category: ' Food ', note: '', flowType: 'expense',
};

test('converts decimal input to exact paise and rejects unsafe or over-precise amounts', () => {
  assert.deepEqual(buildTransaction(draft), {
    flowType: 'expense', occurredOn: '2026-12-27', amountPaise: 1209, accountId: 'cash', category: 'Food', note: '',
  });
  for (const amount of ['1.001', '1e3', '90071992547409.92', '0']) {
    assert.throws(() => buildTransaction({ ...draft, amount }), /rupee|paise/);
  }
  assert.equal(formatRupees(Number.MAX_SAFE_INTEGER), '\u20B99,00,71,99,25,47,409.91');
});

test('prepares income and transfers without leaking stale form fields into the transaction', () => {
  const income = buildTransaction({ ...draft, flowType: 'income', category: 'Salary' });
  assert.equal(income.category, 'Salary');
  assert.equal('destinationAccountId' in income, false);
  const transfer = buildTransaction({ ...draft, flowType: 'transfer' });
  assert.equal(transfer.destinationAccountId, 'credit-1');
  assert.equal('category' in transfer, false);
  assert.throws(() => buildTransaction({ ...draft, flowType: 'transfer', destinationAccountId: 'cash' }),
    /different destination/);
});

test('leaves blank dates open-ended and rejects invalid or reversed filter ranges', () => {
  assert.deepEqual(appliedFilters({ from: ' ', through: '2026-12-27', flowType: 'transfer' }),
    { from: undefined, through: '2026-12-27', flowType: 'transfer' });
  assert.throws(() => appliedFilters({ from: '2026-12-28', through: '2026-12-27' }), /start date/);
  assert.throws(() => appliedFilters({ through: '2026-02-29' }), /valid date/);
});

test('tags quick-add expenses only when a spend nature is chosen', () => {
  assert.equal(buildTransaction({ ...draft, spendNature: 'fixed' }).spendNature, 'fixed');
  assert.equal('spendNature' in buildTransaction({ ...draft, spendNature: '' }), false);
  assert.equal('spendNature' in buildTransaction({ ...draft, flowType: 'income', spendNature: 'fixed' }), false);
});

test('parses fee-year start dates and builds month-aligned insight periods across year boundaries', () => {
  assert.deepEqual(parseDayMonth(' 1-4 '), { day: 1, month: 4 });
  assert.deepEqual(parseDayMonth('29/02'), { day: 29, month: 2 });
  for (const value of ['31-04', '00-01', '1-13', '2026-04-01']) assert.throws(() => parseDayMonth(value), /DD-MM/);
  const periods = Object.fromEntries(insightPeriods('2026-02-14').map(({ id, from, through }) => [id, [from, through]]));
  assert.deepEqual(periods, {
    month: ['2026-02-01', '2026-02-28'],
    'last-month': ['2026-01-01', '2026-01-31'],
    quarter: ['2025-12-01', '2026-02-28'],
    year: ['2026-01-01', '2026-12-31'],
    twelve: ['2025-03-01', '2026-02-28'],
    all: [undefined, undefined],
  });
  assert.deepEqual(fillMonths([{ month: '2026-01', totalPaise: 5 }], '2025-12-01', '2026-02-28'), [
    { month: '2025-12', totalPaise: 0 }, { month: '2026-01', totalPaise: 5 }, { month: '2026-02', totalPaise: 0 },
  ]);
});
