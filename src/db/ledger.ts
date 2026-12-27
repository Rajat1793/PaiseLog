import { insertRows, parseMonefy, previewRows, type MonefyImportOptions } from '../importers/monefyImporter.ts';
import { inTransaction, RollbackError, type LedgerConnection } from './connection.ts';
import { migrate } from './migrations.ts';
import { validateAmount, validateDate } from './validation.ts';

export type FlowType = 'expense' | 'income' | 'transfer';
type SpendNature = 'fixed' | 'variable' | 'one_off';
type Scope = 'self' | 'household' | 'family_gift' | 'travel';

export type TransactionInput = {
  occurredOn: string;
  amountPaise: number;
  accountId: string;
  note?: string;
  spendNature?: SpendNature;
  scope?: Scope;
  billingCycle?: string;
} & (
  | { flowType: 'expense' | 'income'; category: string; destinationAccountId?: never }
  | { flowType: 'transfer'; destinationAccountId: string; category?: never }
);

export interface Transaction {
  id: number;
  flowType: FlowType;
  occurredOn: string;
  amountPaise: number;
  accountId: string;
  destinationAccountId: string | null;
  category: string | null;
  note: string;
  spendNature: SpendNature | null;
  scope: Scope | null;
  billingCycle: string | null;
}

export interface Account {
  id: string;
  name: string;
  kind: 'credit' | 'debit' | 'upi' | 'cash';
}

export interface LedgerFilters {
  flowType?: FlowType;
  accountId?: string;
  category?: string;
  from?: string;
  through?: string;
}

interface LedgerQuery extends LedgerFilters {
  limit?: number;
  offset?: number;
}

function filterTransactions({ flowType, accountId, category, from, through }: LedgerFilters) {
  const conditions: string[] = [];
  const params: string[] = [];
  if (from !== undefined) validateDate(from);
  if (through !== undefined) validateDate(through);
  if (from !== undefined && through !== undefined && from > through) {
    throw new Error('Ledger start date must be on or before the end date.');
  }
  for (const [value, condition] of [
    [flowType, 'flow_type = ?'],
    [category, 'category_std = ?'],
    [from, 'occurred_on >= ?'],
    [through, 'occurred_on <= ?'],
  ] as const) {
    if (value === undefined) continue;
    conditions.push(condition);
    params.push(value);
  }
  if (accountId !== undefined) {
    conditions.push('(account_id = ? OR destination_account_id = ?)');
    params.push(accountId, accountId);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
}

export type Ledger = Awaited<ReturnType<typeof createLedger>>;

export async function createLedger(db: LedgerConnection) {
  await migrate(db);
  let pending: Promise<void> = Promise.resolve();
  let failure: RollbackError | undefined;

  // Keep every operation on the same foreign-key-enabled connection, outside other operations' transactions.
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = pending.then(() => {
      if (failure) throw failure;
      return work();
    });
    pending = result.then(
      () => undefined,
      (error: unknown) => {
        if (error instanceof RollbackError) failure = error;
      },
    );
    return result;
  }

  return {
    listAccounts: () => enqueue(() => db.getAllAsync<Account>('SELECT id, name, kind FROM accounts ORDER BY name', [])),

    listCategories: () => enqueue(async () => {
      const rows = await db.getAllAsync<{ category: string }>(
        `SELECT DISTINCT category_std AS category FROM transactions
         WHERE category_std IS NOT NULL ORDER BY category_std COLLATE NOCASE, category_std`,
        [],
      );
      return rows.map(({ category }) => category);
    }),

    addTransaction(input: TransactionInput): Promise<number> {
      return enqueue(async () => {
        validateDate(input.occurredOn);
        validateAmount(input.amountPaise);
        const result = await db.runAsync(
          `INSERT INTO transactions
            (flow_type, occurred_on, amount_paise, account_id, destination_account_id,
             category_std, note, spend_nature, scope, billing_cycle)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.flowType, input.occurredOn, input.amountPaise, input.accountId,
            input.destinationAccountId ?? null, input.category?.trim() ?? null, input.note ?? '',
            input.spendNature ?? null, input.scope ?? null, input.billingCycle ?? null,
          ],
        );
        return result.lastInsertRowId;
      });
    },

    listTransactions({ limit = 100, offset = 0, ...filters }: LedgerQuery = {}): Promise<Transaction[]> {
      return enqueue(() => {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(offset) || offset < 0) {
          throw new Error('Expected a ledger limit between 1 and 500 and a non-negative integer offset.');
        }
        const { where, params } = filterTransactions(filters);
        return db.getAllAsync<Transaction>(
          `SELECT id, flow_type AS flowType, occurred_on AS occurredOn, amount_paise AS amountPaise,
            account_id AS accountId, destination_account_id AS destinationAccountId, category_std AS category,
            note, spend_nature AS spendNature, scope, billing_cycle AS billingCycle
           FROM transactions ${where} ORDER BY occurred_on DESC, id DESC LIMIT ? OFFSET ?`,
          [...params, limit, offset],
        );
      });
    },

    expenseTotal(filters: Omit<LedgerFilters, 'flowType'> = {}): Promise<number> {
      return enqueue(async () => {
        const { where, params } = filterTransactions({ ...filters, flowType: 'expense' });
        const [row] = await db.getAllAsync<{ total: string }>(
          `SELECT CAST(COALESCE(SUM(amount_paise), 0) AS TEXT) AS total FROM transactions ${where}`,
          params,
        );
        const total = Number(row.total);
        if (!Number.isSafeInteger(total)) throw new Error('Expense total exceeds the safe integer range.');
        return total;
      });
    },

    async previewMonefy(csv: string, options: MonefyImportOptions = {}) {
      const rows = parseMonefy(csv, options);
      return enqueue(() => inTransaction(db, 'read', () => previewRows(db, rows)));
    },

    async importMonefy(csv: string, options: MonefyImportOptions = {}) {
      const rows = parseMonefy(csv, options);
      return enqueue(() => inTransaction(db, 'write', () => insertRows(db, rows)));
    },
  };
}
