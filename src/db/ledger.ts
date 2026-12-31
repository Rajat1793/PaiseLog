import { insertRows, parseMonefy, previewRows, type MonefyImportOptions } from '../importers/monefyImporter.ts';
import { inTransaction, RollbackError, type LedgerConnection } from './connection.ts';
import { migrate } from './migrations.ts';
import {
  feeYear, monthWithin, validateWaiverGoal, waiverProgress, type WaiverGoal, type WaiverProgress,
} from '../services/waiverService.ts';
import { validateAmount, validateDate } from './validation.ts';

export type FlowType = 'expense' | 'income' | 'transfer';
export const spendNatures = ['fixed', 'variable', 'one_off'] as const;
export const scopes = ['self', 'household', 'family_gift', 'travel'] as const;
export type SpendNature = typeof spendNatures[number];
export type Scope = typeof scopes[number];
export type NatureBucket = SpendNature | 'untagged';
export const natureBuckets: readonly NatureBucket[] = [...spendNatures, 'untagged'];
export const MAX_ACCOUNT_NAME_LENGTH = 40;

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

export interface DateRange {
  from?: string;
  through?: string;
}

export interface SpendBreakdown {
  totalPaise: number;
  categories: { category: string; totalPaise: number }[];
  months: { month: string; totalPaise: number }[];
}

export interface ReviewQuery {
  minAmountPaise?: number;
  limit?: number;
  offset?: number;
}

export interface Classification {
  spendNature: SpendNature;
  scope?: Scope | null;
  /** Moves only this expense to another account, such as a card for a flat Monefy import. */
  accountId?: string;
}

const transactionColumns = `id, flow_type AS flowType, occurred_on AS occurredOn, amount_paise AS amountPaise,
  account_id AS accountId, destination_account_id AS destinationAccountId, category_std AS category,
  note, spend_nature AS spendNature, scope, billing_cycle AS billingCycle`;

const untaggedExpense = "flow_type = 'expense' AND spend_nature IS NULL";

function checkPage(limit: number, offset: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('Expected a ledger limit between 1 and 500 and a non-negative integer offset.');
  }
}

function safeTotal(text: string): number {
  const total = Number(text);
  if (!Number.isSafeInteger(total)) throw new Error('Expense total exceeds the safe integer range.');
  return total;
}

function natureCondition(natures: readonly NatureBucket[]) {
  const unique = [...new Set(natures)];
  if (unique.length === 0 || unique.some((nature) => !natureBuckets.includes(nature))) {
    throw new Error('Select at least one valid spend nature.');
  }
  const tagged = unique.filter((nature) => nature !== 'untagged');
  const parts = [
    ...(tagged.length ? [`spend_nature IN (${tagged.map(() => '?').join(', ')})`] : []),
    ...(unique.includes('untagged') ? ['spend_nature IS NULL'] : []),
  ];
  return { sql: `(${parts.join(' OR ')})`, params: tagged };
}

function checkClassification({ spendNature, scope }: Classification) {
  if (!spendNatures.includes(spendNature)) throw new Error('Select fixed, variable, or one-off.');
  if (scope != null && !scopes.includes(scope)) throw new Error('Select a valid scope.');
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

  async function sumExpenses(filters: Omit<LedgerFilters, 'flowType'>, natures?: readonly NatureBucket[]) {
    const { where, params } = filterTransactions({ ...filters, flowType: 'expense' });
    const nature = natures ? natureCondition(natures) : undefined;
    const [row] = await db.getAllAsync<{ total: string }>(
      `SELECT CAST(COALESCE(SUM(amount_paise), 0) AS TEXT) AS total FROM transactions ${where}
       ${nature ? `AND ${nature.sql}` : ''}`,
      [...params, ...(nature?.params ?? [])],
    );
    return safeTotal(row.total);
  }

  async function requireAccount(accountId: string) {
    const [account] = await db.getAllAsync<Pick<Account, 'kind'>>('SELECT kind FROM accounts WHERE id = ?', [accountId]);
    if (!account) throw new Error('Unknown account.');
    return account;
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
        checkPage(limit, offset);
        const { where, params } = filterTransactions(filters);
        return db.getAllAsync<Transaction>(
          `SELECT ${transactionColumns} FROM transactions ${where}
           ORDER BY occurred_on DESC, id DESC LIMIT ? OFFSET ?`,
          [...params, limit, offset],
        );
      });
    },

    expenseTotal(filters: Omit<LedgerFilters, 'flowType'> = {}): Promise<number> {
      return enqueue(() => sumExpenses(filters));
    },

    renameAccount(accountId: string, name: string): Promise<void> {
      return enqueue(async () => {
        const trimmed = name.trim();
        if (!trimmed || trimmed.length > MAX_ACCOUNT_NAME_LENGTH) {
          throw new Error(`Enter an account name of 1 to ${MAX_ACCOUNT_NAME_LENGTH} characters.`);
        }
        const { changes } = await db.runAsync('UPDATE accounts SET name = ? WHERE id = ?', [trimmed, accountId]);
        if (changes !== 1) throw new Error('Unknown account.');
      });
    },

    listWaiverGoals: () => enqueue(() => db.getAllAsync<WaiverGoal>(
      `SELECT account_id AS accountId, annual_target_paise AS annualTargetPaise,
        year_start_month AS yearStartMonth, year_start_day AS yearStartDay
       FROM waiver_goals ORDER BY account_id`,
      [],
    )),

    setWaiverGoal(goal: WaiverGoal): Promise<void> {
      return enqueue(async () => {
        validateWaiverGoal(goal);
        if ((await requireAccount(goal.accountId)).kind !== 'credit') {
          throw new Error('Waiver goals are only available for credit cards.');
        }
        await db.runAsync(
          `INSERT INTO waiver_goals (account_id, annual_target_paise, year_start_month, year_start_day)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET annual_target_paise = excluded.annual_target_paise,
             year_start_month = excluded.year_start_month, year_start_day = excluded.year_start_day`,
          [goal.accountId, goal.annualTargetPaise, goal.yearStartMonth, goal.yearStartDay],
        );
      });
    },

    removeWaiverGoal(accountId: string): Promise<void> {
      return enqueue(async () => {
        await db.runAsync('DELETE FROM waiver_goals WHERE account_id = ?', [accountId]);
      });
    },

    waiverProgress(today: string): Promise<WaiverProgress[]> {
      return enqueue(() => inTransaction(db, 'read', async () => {
        validateDate(today);
        const goals = await db.getAllAsync<WaiverGoal>(
          `SELECT account_id AS accountId, annual_target_paise AS annualTargetPaise,
            year_start_month AS yearStartMonth, year_start_day AS yearStartDay
           FROM waiver_goals ORDER BY account_id`,
          [],
        );
        const progress: WaiverProgress[] = [];
        for (const goal of goals) {
          const year = feeYear(today, goal.yearStartMonth, goal.yearStartDay);
          const month = monthWithin(today, year);
          const spent = await sumExpenses({ accountId: goal.accountId, from: year.start, through: year.end });
          const monthSpent = await sumExpenses({ accountId: goal.accountId, from: month.start, through: month.end });
          progress.push(waiverProgress(goal, today, spent, monthSpent));
        }
        return progress;
      }));
    },

    spendByNature(range: DateRange = {}): Promise<Record<NatureBucket, number>> {
      return enqueue(async () => {
        const { where, params } = filterTransactions({ ...range, flowType: 'expense' });
        const rows = await db.getAllAsync<{ nature: NatureBucket; total: string }>(
          `SELECT COALESCE(spend_nature, 'untagged') AS nature, CAST(SUM(amount_paise) AS TEXT) AS total
           FROM transactions ${where} GROUP BY 1`,
          params,
        );
        const totals: Record<NatureBucket, number> = { fixed: 0, variable: 0, one_off: 0, untagged: 0 };
        for (const { nature, total } of rows) totals[nature] = safeTotal(total);
        return totals;
      });
    },

    spendBreakdown(range: DateRange, natures: readonly NatureBucket[]): Promise<SpendBreakdown> {
      return enqueue(() => inTransaction(db, 'read', async () => {
        const { where, params } = filterTransactions({ ...range, flowType: 'expense' });
        const nature = natureCondition(natures);
        const condition = `${where} AND ${nature.sql}`;
        const bind = [...params, ...nature.params];
        const categories = await db.getAllAsync<{ category: string; total: string }>(
          `SELECT category_std AS category, CAST(SUM(amount_paise) AS TEXT) AS total
           FROM transactions ${condition} GROUP BY category_std ORDER BY SUM(amount_paise) DESC, category_std`,
          bind,
        );
        const months = await db.getAllAsync<{ month: string; total: string }>(
          `SELECT substr(occurred_on, 1, 7) AS month, CAST(SUM(amount_paise) AS TEXT) AS total
           FROM transactions ${condition} GROUP BY month ORDER BY month`,
          bind,
        );
        return {
          totalPaise: await sumExpenses(range, natures),
          categories: categories.map(({ category, total }) => ({ category, totalPaise: safeTotal(total) })),
          months: months.map(({ month, total }) => ({ month, totalPaise: safeTotal(total) })),
        };
      }));
    },

    reviewQueue({ minAmountPaise = 0, limit = 20, offset = 0 }: ReviewQuery = {}) {
      return enqueue(() => inTransaction(db, 'read', async () => {
        checkPage(limit, offset);
        if (!Number.isSafeInteger(minAmountPaise) || minAmountPaise < 0) {
          throw new Error('Expected a non-negative review threshold in paise.');
        }
        const [{ count }] = await db.getAllAsync<{ count: number }>(
          `SELECT COUNT(*) AS count FROM transactions WHERE ${untaggedExpense} AND amount_paise >= ?`,
          [minAmountPaise],
        );
        const items = await db.getAllAsync<Transaction>(
          `SELECT ${transactionColumns} FROM transactions WHERE ${untaggedExpense} AND amount_paise >= ?
           ORDER BY amount_paise DESC, occurred_on DESC, id DESC LIMIT ? OFFSET ?`,
          [minAmountPaise, limit, offset],
        );
        return { total: count, items };
      }));
    },

    countUntagged(category: string): Promise<number> {
      return enqueue(async () => {
        const [{ count }] = await db.getAllAsync<{ count: number }>(
          `SELECT COUNT(*) AS count FROM transactions WHERE ${untaggedExpense} AND category_std = ?`,
          [category],
        );
        return count;
      });
    },

    /** Tags one expense; with `applyToCategory`, also tags (but does not move) other untagged expenses in its category. Returns rows updated. */
    classifyExpense(id: number, classification: Classification, { applyToCategory = false } = {}): Promise<number> {
      return enqueue(() => inTransaction(db, 'write', async () => {
        checkClassification(classification);
        const [row] = await db.getAllAsync<{ flowType: FlowType; category: string | null }>(
          'SELECT flow_type AS flowType, category_std AS category FROM transactions WHERE id = ?',
          [id],
        );
        if (!row || row.flowType !== 'expense') throw new Error('Only existing expenses can be classified.');
        const values = [classification.spendNature, classification.scope ?? null];
        if (classification.accountId !== undefined) await requireAccount(classification.accountId);
        await db.runAsync(
          'UPDATE transactions SET spend_nature = ?, scope = ?, account_id = COALESCE(?, account_id) WHERE id = ?',
          [...values, classification.accountId ?? null, id],
        );
        if (!applyToCategory) return 1;
        const { changes } = await db.runAsync(
          `UPDATE transactions SET spend_nature = ?, scope = ?
           WHERE ${untaggedExpense} AND category_std = ? AND id <> ?`,
          [...values, row.category, id],
        );
        return 1 + changes;
      }));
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
