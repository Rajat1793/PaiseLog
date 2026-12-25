import { openDatabaseAsync } from 'expo-sqlite';
import { createLedger, type Ledger } from './ledger.ts';

let opening: Promise<Ledger> | undefined;

export function openLedger(): Promise<Ledger> {
  opening ??= openDatabaseAsync('paisalog.sqlite', { useNewConnection: true })
    .then(async (db) => {
      try {
        return await createLedger(db);
      } catch (error) {
        try {
          await db.closeAsync();
        } catch (closeError) {
          throw new AggregateError([error, closeError], 'Could not initialize or close the local ledger.');
        }
        throw error;
      }
    })
    .catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  return opening;
}
