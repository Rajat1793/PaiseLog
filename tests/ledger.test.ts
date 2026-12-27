import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { LedgerConnection } from '../src/db/connection.ts';
import { createLedger, type TransactionInput } from '../src/db/ledger.ts';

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
      assert.equal(sqlite.prepare('SELECT version FROM schema_meta').get()?.version, 1);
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
