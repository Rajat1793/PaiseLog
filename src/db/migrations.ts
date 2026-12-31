import { inTransaction, type LedgerConnection } from './connection.ts';
import { defaultAccounts } from './seedCards.ts';

const migrations = [
  async (db: LedgerConnection) => {
    await db.execAsync(`
      CREATE TABLE schema_meta (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        version INTEGER NOT NULL CHECK (version >= 0)
      ) STRICT;

      CREATE TABLE accounts (
        id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        kind TEXT NOT NULL CHECK (kind IN ('credit', 'debit', 'upi', 'cash'))
      ) STRICT;

      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY,
        flow_type TEXT NOT NULL CHECK (flow_type IN ('expense', 'income', 'transfer')),
        occurred_on TEXT NOT NULL CHECK (
          occurred_on BETWEEN '0001-01-01' AND '9999-12-31'
          AND date(occurred_on, '+0 days') IS occurred_on
        ),
        amount_paise INTEGER NOT NULL CHECK (amount_paise BETWEEN 1 AND 9007199254740991),
        account_id TEXT NOT NULL REFERENCES accounts(id),
        destination_account_id TEXT REFERENCES accounts(id),
        category_std TEXT,
        note TEXT NOT NULL DEFAULT '',
        spend_nature TEXT CHECK (spend_nature IN ('fixed', 'variable', 'one_off')),
        scope TEXT CHECK (scope IN ('self', 'household', 'family_gift', 'travel')),
        billing_cycle TEXT,
        import_key TEXT,
        import_occurrence INTEGER,
        CHECK (
          (flow_type = 'transfer'
            AND destination_account_id IS NOT NULL
            AND destination_account_id <> account_id
            AND category_std IS NULL)
          OR (flow_type IN ('expense', 'income')
            AND destination_account_id IS NULL
            AND category_std IS NOT NULL AND length(trim(category_std)) > 0)
        ),
        CHECK (
          (import_key IS NULL AND import_occurrence IS NULL)
          OR (import_key IS NOT NULL AND import_occurrence IS NOT NULL
            AND import_occurrence > 0 AND flow_type = 'expense')
        ),
        UNIQUE (import_key, import_occurrence)
      ) STRICT;

      CREATE INDEX transactions_date_idx ON transactions(occurred_on DESC, id DESC);
      CREATE INDEX transactions_account_idx ON transactions(account_id, occurred_on DESC, id DESC);
      CREATE INDEX transactions_destination_idx
        ON transactions(destination_account_id, occurred_on DESC, id DESC)
        WHERE destination_account_id IS NOT NULL;

      CREATE TABLE rules (
        id INTEGER PRIMARY KEY,
        match_kind TEXT NOT NULL CHECK (match_kind IN ('contains', 'exact')),
        note_pattern TEXT NOT NULL CHECK (length(trim(note_pattern)) > 0),
        category_std TEXT NOT NULL CHECK (length(trim(category_std)) > 0)
      ) STRICT;
    `);
    for (const account of defaultAccounts) {
      await db.runAsync('INSERT INTO accounts (id, name, kind) VALUES (?, ?, ?)', [...account]);
    }
    await db.runAsync('INSERT INTO schema_meta (singleton, version) VALUES (1, 0)', []);
  },
  async (db: LedgerConnection) => {
    await db.execAsync(`
      CREATE TABLE waiver_goals (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        annual_target_paise INTEGER NOT NULL CHECK (annual_target_paise BETWEEN 1 AND 1000000000000),
        year_start_month INTEGER NOT NULL CHECK (year_start_month BETWEEN 1 AND 12),
        year_start_day INTEGER NOT NULL CHECK (year_start_day BETWEEN 1 AND 31)
      ) STRICT;

      CREATE INDEX transactions_review_idx ON transactions(amount_paise DESC, occurred_on DESC, id DESC)
        WHERE flow_type = 'expense' AND spend_nature IS NULL;
    `);
  },
];

export const SCHEMA_VERSION = migrations.length;

export async function migrate(db: LedgerConnection): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON');
  const [settings] = await db.getAllAsync<{ foreign_keys: number }>('PRAGMA foreign_keys', []);
  if (settings?.foreign_keys !== 1) throw new Error('SQLite foreign key enforcement is unavailable.');

  await inTransaction(db, 'write', async () => {
    const [meta] = await db.getAllAsync(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_meta'",
      [],
    );
    const [state] = meta
      ? await db.getAllAsync<{ version: number }>('SELECT version FROM schema_meta WHERE singleton = 1', [])
      : [];
    if (meta && !state) throw new Error('Paisalog ledger has no schema version.');
    const version = state?.version ?? 0;
    if (!Number.isInteger(version) || version < 0 || version > migrations.length || (meta && version === 0)) {
      throw new Error(`Unsupported Paisalog ledger schema version: ${version}.`);
    }
    for (let index = version; index < migrations.length; index++) {
      await migrations[index](db);
      await db.runAsync('UPDATE schema_meta SET version = ? WHERE singleton = 1', [index + 1]);
    }
  });
}
