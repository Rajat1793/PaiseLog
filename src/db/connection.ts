type BindValue = string | number | null;

export interface LedgerConnection {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: BindValue[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getAllAsync<T>(sql: string, params: BindValue[]): Promise<T[]>;
}

export class RollbackError extends AggregateError {}

export async function inTransaction<T>(
  db: LedgerConnection,
  mode: 'read' | 'write',
  work: () => Promise<T>,
): Promise<T> {
  await db.execAsync(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = await work();
    await db.execAsync('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.execAsync('ROLLBACK');
    } catch (rollbackError) {
      throw new RollbackError([error, rollbackError], 'Could not roll back the ledger transaction.');
    }
    throw error;
  }
}
