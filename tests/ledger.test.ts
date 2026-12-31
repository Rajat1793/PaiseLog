import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { LedgerConnection } from '../src/db/connection.ts';
import { createLedger, type TransactionInput } from '../src/db/ledger.ts';
import { SCHEMA_VERSION } from '../src/db/migrations.ts';

function connect(t: TestContext, path = ':memory:') {
  const sqlite = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  t.after(() => sqlite.close());
  const db: LedgerConnection = {
    async execAsync(sql) { sqlite.exec(sql); },
    async runAsync(sql, params) {
      const result = sqlite.prepare(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async getAllAsync<T>(sql: string, params: (string | number | null)[]) {
      return sqlite.prepare(sql).all(...params) as T[];
    },
  };
  return { db, sqlite };
}

const expense = {
  flowType: 'expense', occurredOn: '2026-12-24', amountPaise: 12_345,
  accountId: 'credit-1', category: 'Food',
} as const satisfies TransactionInput;
const header = 'date,account,category,amount,currency,converted amount,currency,description';
const makeRow = (note: string, amount = '-10.29', date = '24/12/2026', currency = 'INR') =>
  `${date},Cash,Food,${amount},${currency},10.29,INR,${note}`;
const csv = (...rows: string[]) => `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;

test('initializes and reopens a persistent database without reseeding or losing data', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'paisalog-test-'));
  const path = join(directory, 'paisalog.sqlite');
  await t.test('first open', async (step) => {
    const { db } = connect(step, path);
    const ledger = await createLedger(db);
    assert.equal((await ledger.listAccounts()).length, 7);
    await ledger.addTransaction(expense);
  });
  try {
    await t.test('reopen', async (step) => {
      const { db, sqlite } = connect(step, path);
      const ledger = await createLedger(db);
      assert.equal((await ledger.listAccounts()).length, 7);
      assert.equal(await ledger.expenseTotal(), expense.amountPaise);
      assert.equal(sqlite.prepare('SELECT version FROM schema_meta').get()?.version, SCHEMA_VERSION);
      sqlite.exec('UPDATE schema_meta SET version = 99');
      await assert.rejects(createLedger(db), /unsupported.*99/i);
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM transactions').get()?.count, 1);
    });
  } finally {
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test('filters the ledger and counts a card repayment only as a transfer', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  const [purchaseId, repaymentId] = await Promise.all([
    ledger.addTransaction(expense),
    ledger.addTransaction({
      flowType: 'transfer', occurredOn: '2026-12-24', amountPaise: 25_000,
      accountId: 'debit-1', destinationAccountId: 'credit-1',
    }),
    ledger.addTransaction({
      flowType: 'income', occurredOn: '2026-11-30', amountPaise: 70_000,
      accountId: 'debit-1', category: 'Salary',
    }),
  ]);
  assert.equal(await ledger.expenseTotal(), 12_345);
  assert.equal(await ledger.expenseTotal({ accountId: 'debit-1' }), 0);
  for (const accountId of ['credit-1', 'debit-1']) {
    const [payment, ...rest] = await ledger.listTransactions({ accountId, flowType: 'transfer' });
    assert.deepEqual([payment.id, payment.accountId, payment.destinationAccountId, rest.length],
      [repaymentId, 'debit-1', 'credit-1', 0]);
  }
  const dateRange = { from: '2026-12-24', through: '2026-12-24' };
  assert.deepEqual((await ledger.listTransactions({ ...dateRange, accountId: 'credit-1', category: 'Food' }))
    .map(({ id }) => id), [purchaseId]);
  assert.deepEqual((await ledger.listTransactions({ ...dateRange, limit: 1, offset: 1 }))
    .map(({ id }) => id), [purchaseId]);
  await ledger.addTransaction(expense);
  assert.deepEqual(await ledger.listCategories(), ['Food', 'Salary']);
});

test('rejects invalid accounts, self transfers, dates, amounts, and unsafe totals', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  await assert.rejects(ledger.addTransaction({ ...expense, accountId: 'missing' }), /foreign key/i);
  await assert.rejects(ledger.addTransaction({
    flowType: 'transfer', occurredOn: expense.occurredOn, amountPaise: 100,
    accountId: 'cash', destinationAccountId: 'cash',
  }), /check constraint/i);
  await assert.rejects(ledger.addTransaction({ ...expense, occurredOn: '2026-02-29' }), /valid date/i);
  await assert.rejects(ledger.addTransaction({ ...expense, amountPaise: 1.5 }), /integer/i);
  await assert.rejects(ledger.listTransactions({ from: '2026-03-01', through: '2026-02-28' }), /start date/i);
  await assert.rejects(ledger.listTransactions({ limit: 501 }), /limit/i);
  assert.deepEqual(await ledger.listTransactions(), []);
  await ledger.addTransaction({ ...expense, amountPaise: Number.MAX_SAFE_INTEGER });
  assert.equal(await ledger.expenseTotal(), Number.MAX_SAFE_INTEGER);
  await ledger.addTransaction({ ...expense, amountPaise: 1 });
  await assert.rejects(ledger.expenseTotal(), /safe integer range/i);
});

test('previews and imports 2,548 rows, preserving identical purchases and skipping all on re-import', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  const note = 'Lunch, "family"\r\n  follow-up';
  const special = makeRow(`"${note.replaceAll('"', '""')}"`);
  const rows = [special, special, ...Array.from({ length: 2546 }, (_, index) => makeRow(`Purchase ${index}`))];
  await ledger.addTransaction({ ...expense, accountId: 'cash', amountPaise: 1029, note });
  assert.deepEqual(await ledger.previewMonefy(csv(...rows)), { total: 2548, newRows: 2548, duplicates: 0 });
  assert.equal((await ledger.listTransactions()).length, 1);
  const [initial, repeated] = await Promise.all([
    ledger.importMonefy(csv(...rows)),
    ledger.importMonefy(csv(...rows.toReversed())),
  ]);
  assert.deepEqual(initial, { total: 2548, inserted: 2548, duplicates: 0 });
  assert.deepEqual(repeated, { total: 2548, inserted: 0, duplicates: 2548 });
  assert.equal(await ledger.expenseTotal(), 2549 * 1029);
  const earliest = await ledger.listTransactions({ offset: 2546 });
  assert.deepEqual(earliest.map((row) => row.note), [note, note, note]);
  const expanded = csv(...rows, special);
  assert.deepEqual(await ledger.previewMonefy(expanded), { total: 2549, newRows: 1, duplicates: 2548 });
});

test('rejects ambiguous or invalid CSV data before any write and accepts explicit locale settings', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  await assert.rejects(ledger.importMonefy(csv(makeRow('First'), makeRow('Bad', '-3.001'))), /record 3.*decimal/i);
  await assert.rejects(ledger.importMonefy(csv(makeRow('First'), makeRow('Bad', '3.00'))), /mixed amount signs/i);
  await assert.rejects(ledger.importMonefy(csv(makeRow('Bad', '-1', '2026-12-24', 'USD'))), /INR currency/i);
  await assert.rejects(ledger.importMonefy(csv(makeRow('"Unclosed'))), /malformed/i);
  await assert.rejects(ledger.importMonefy(csv(makeRow('Ambiguous', '1', '04/03/2026'))), /specify DMY or MDY/i);
  assert.deepEqual(await ledger.listTransactions(), []);
  const semicolon = [
    'date;account;category;amount;currency;description',
    '04/03/2026;Cash;Food;0.01;INR;note',
  ].join('\n');
  await ledger.importMonefy(semicolon, { dateOrder: 'MDY', delimiter: ';' });
  const [row] = await ledger.listTransactions();
  assert.deepEqual([row.occurredOn, row.amountPaise], ['2026-04-03', 1]);
});

test('rolls back every batch when a later batch fails without affecting queued writes', async (t) => {
  const { db, sqlite } = connect(t);
  const ledger = await createLedger(db);
  sqlite.exec(`CREATE TRIGGER fail_test_import BEFORE INSERT ON transactions
    WHEN NEW.note = 'fail' BEGIN SELECT RAISE(ABORT, 'test import failure'); END;`);
  const rows = csv(...Array.from({ length: 100 }, (_, index) => makeRow(`Purchase ${index}`)), makeRow('fail'));
  const failed = assert.rejects(ledger.importMonefy(rows), /test import failure/);
  const saved = ledger.addTransaction(expense);
  await Promise.all([failed, saved]);
  assert.equal((await ledger.listTransactions()).length, 1);
  assert.equal(await ledger.expenseTotal(), expense.amountPaise);
  assert.deepEqual(await ledger.previewMonefy(rows), { total: 101, newRows: 101, duplicates: 0 });
});

test('imports comma-grouped rupee amounts as exact paise and rejects incorrect grouping', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  await assert.rejects(ledger.importMonefy(csv(makeRow('Bad grouping', '"-1,23"'))), /valid comma grouping/i);
  const grouped = csv(makeRow('Thousands', '"-1,234.05"'), makeRow('Lakhs', '"-12,34,567.09"'));
  assert.equal((await ledger.importMonefy(grouped)).inserted, 2);
  assert.equal(await ledger.expenseTotal(), 123_405 + 123_456_709);
  assert.equal((await ledger.previewMonefy(csv(makeRow('Thousands', '-1234.05')))).duplicates, 1);
});

test('upgrades a version 1 ledger in place without losing transactions', async (t) => {
  const { db, sqlite } = connect(t);
  const first = await createLedger(db);
  await first.addTransaction(expense);
  sqlite.exec('DROP INDEX transactions_review_idx; DROP TABLE waiver_goals; UPDATE schema_meta SET version = 1;');
  const ledger = await createLedger(db);
  assert.equal(sqlite.prepare('SELECT version FROM schema_meta').get()?.version, 2);
  assert.equal(await ledger.expenseTotal(), expense.amountPaise);
  await ledger.setWaiverGoal({ accountId: 'credit-1', annualTargetPaise: 100, yearStartMonth: 1, yearStartDay: 1 });
  assert.equal((await ledger.listWaiverGoals()).length, 1);
});

test('renames accounts and tracks a card waiver from expenses only within the fee year', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  await ledger.renameAccount('credit-1', '  Everyday card ');
  assert.equal((await ledger.listAccounts()).find(({ id }) => id === 'credit-1')?.name, 'Everyday card');
  await assert.rejects(ledger.renameAccount('credit-1', ' '), /1 to 40/);
  await assert.rejects(ledger.renameAccount('missing', 'Card'), /unknown account/i);

  const goal = { accountId: 'credit-1', annualTargetPaise: 20_000_000, yearStartMonth: 4, yearStartDay: 1 };
  await assert.rejects(ledger.setWaiverGoal({ ...goal, accountId: 'debit-1' }), /credit cards/);
  await assert.rejects(ledger.setWaiverGoal({ ...goal, yearStartMonth: 2, yearStartDay: 30 }), /fee-year start/);
  await assert.rejects(ledger.setWaiverGoal({ ...goal, annualTargetPaise: 0 }), /annual spend target/);
  await ledger.setWaiverGoal({ ...goal, annualTargetPaise: 1 });
  await ledger.setWaiverGoal(goal);
  assert.deepEqual((await ledger.listWaiverGoals()).map((row) => ({ ...row })), [goal]);

  const card = { ...expense, accountId: 'credit-1' };
  await Promise.all([
    ledger.addTransaction({ ...card, occurredOn: '2026-03-31', amountPaise: 900_000 }),
    ledger.addTransaction({ ...card, occurredOn: '2026-04-01', amountPaise: 5_000_000 }),
    ledger.addTransaction({ ...card, occurredOn: '2026-12-05', amountPaise: 1_000_000 }),
    ledger.addTransaction({ ...card, accountId: 'credit-2', amountPaise: 700_000 }),
    ledger.addTransaction({ flowType: 'transfer', occurredOn: '2026-12-10', amountPaise: 3_000_000,
      accountId: 'debit-1', destinationAccountId: 'credit-1' }),
    ledger.addTransaction({ flowType: 'income', occurredOn: '2026-12-11', amountPaise: 400_000,
      accountId: 'credit-1', category: 'Refund' }),
  ]);
  const [progress, ...others] = await ledger.waiverProgress('2026-12-31');
  assert.equal(others.length, 0);
  assert.deepEqual(
    [progress.start, progress.end, progress.spentPaise, progress.remainingPaise, progress.monthSpentPaise, progress.daysLeft],
    ['2026-04-01', '2027-03-31', 6_000_000, 14_000_000, 1_000_000, 90],
  );
  assert.equal(progress.status, 'behind');
  await ledger.removeWaiverGoal('credit-1');
  assert.deepEqual(await ledger.waiverProgress('2026-12-31'), []);
});

test('separates fixed, variable, one-off, and untagged spending so spikes can be excluded', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  await Promise.all([
    ledger.addTransaction({ ...expense, occurredOn: '2026-07-01', category: 'Rent', amountPaise: 2_000_000, spendNature: 'fixed' }),
    ledger.addTransaction({ ...expense, occurredOn: '2026-08-01', category: 'Rent', amountPaise: 2_000_000, spendNature: 'fixed' }),
    ledger.addTransaction({ ...expense, occurredOn: '2026-08-15', category: 'Laptop', amountPaise: 9_000_000, spendNature: 'one_off' }),
    ledger.addTransaction({ ...expense, occurredOn: '2026-08-20', category: 'Food', amountPaise: 50_000, spendNature: 'variable' }),
    ledger.addTransaction({ ...expense, occurredOn: '2026-08-21', category: 'Food', amountPaise: 10_000 }),
    ledger.addTransaction({ flowType: 'transfer', occurredOn: '2026-08-22', amountPaise: 5_000_000,
      accountId: 'debit-1', destinationAccountId: 'credit-1' }),
    ledger.addTransaction({ ...expense, occurredOn: '2025-12-31', category: 'Old', amountPaise: 77 }),
  ]);
  const range = { from: '2026-01-01', through: '2026-12-31' };
  assert.deepEqual(await ledger.spendByNature(range),
    { fixed: 4_000_000, variable: 50_000, one_off: 9_000_000, untagged: 10_000 });
  const withoutSpikes = await ledger.spendBreakdown(range, ['fixed', 'variable', 'untagged']);
  assert.equal(withoutSpikes.totalPaise, 4_060_000);
  assert.deepEqual(withoutSpikes.months, [
    { month: '2026-07', totalPaise: 2_000_000 }, { month: '2026-08', totalPaise: 2_060_000 },
  ]);
  assert.deepEqual(withoutSpikes.categories.map(({ category }) => category), ['Rent', 'Food']);
  assert.deepEqual((await ledger.spendBreakdown(range, ['one_off'])).categories,
    [{ category: 'Laptop', totalPaise: 9_000_000 }]);
  await assert.rejects(ledger.spendBreakdown(range, []), /at least one/);
});

test('queues untagged expenses by value and classifies one entry or a whole category', async (t) => {
  const { db } = connect(t);
  const ledger = await createLedger(db);
  const [, rentId, , , incomeId] = await Promise.all([
    ledger.addTransaction({ ...expense, category: 'Rent', amountPaise: 2_000_000, occurredOn: '2026-11-01' }),
    ledger.addTransaction({ ...expense, category: 'Rent', amountPaise: 2_000_000, occurredOn: '2026-12-01' }),
    ledger.addTransaction({ ...expense, category: 'Food', amountPaise: 30_000 }),
    ledger.addTransaction({ ...expense, category: 'Rent', amountPaise: 100, spendNature: 'variable' }),
    ledger.addTransaction({ flowType: 'income', occurredOn: '2026-12-01', amountPaise: 1, accountId: 'cash', category: 'Pay' }),
  ]);
  const high = await ledger.reviewQueue({ minAmountPaise: 500_000 });
  assert.equal(high.total, 2);
  assert.equal(high.items[0].id, rentId);
  assert.equal((await ledger.reviewQueue()).total, 3);
  assert.equal(await ledger.countUntagged('Rent'), 2);

  assert.equal(await ledger.classifyExpense(rentId, { spendNature: 'fixed', scope: 'household' }, { applyToCategory: true }), 2);
  assert.deepEqual((await ledger.reviewQueue()).items.map(({ category }) => category), ['Food']);
  const rents = await ledger.listTransactions({ category: 'Rent' });
  assert.deepEqual(rents.map(({ spendNature, scope }) => `${spendNature}/${scope}`),
    ['variable/null', 'fixed/household', 'fixed/household']);
  const [food] = (await ledger.reviewQueue()).items;
  await assert.rejects(ledger.classifyExpense(food.id, { spendNature: 'variable', accountId: 'missing' }), /unknown account/i);
  await ledger.classifyExpense(food.id, { spendNature: 'variable', accountId: 'credit-2' });
  assert.equal(await ledger.expenseTotal({ accountId: 'credit-2' }), 30_000);
  await assert.rejects(ledger.classifyExpense(incomeId, { spendNature: 'fixed' }), /only existing expenses/i);
  await assert.rejects(ledger.classifyExpense(rentId, { spendNature: 'monthly' as never }), /fixed, variable/);
});
