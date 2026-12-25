# Paisalog

Paisalog is an Android-first personal expense tracker built with Expo and React Native. The current milestone implements the local SQLite ledger only. The Android entry point initializes the database but has no screens yet. There is no server, account sign-in, or automatic backup.

## Verify locally

```sh
npm ci
npm run typecheck
npm test
npm run build:android-bundle
```

The integration tests run the production schema, queries, and importer against Node's built-in SQLite using synthetic data. `npm run android` builds and launches the native app with an Android SDK and device or emulator; the bundle check does not replace a native smoke test.

## Ledger

Call `openLedger()` from [`src/db/client.ts`](./src/db/client.ts). It opens the app-private database and applies migrations before exposing account lookup, transaction creation, filtered listing, expense totals, and import preview/commit. New ledgers seed generic account labels, not personal account details. Dates are local calendar days (`YYYY-MM-DD`), amounts are positive integer paise, and a transfer has one source and one distinct destination. A transfer appears in both account filters but never in expense totals. Existing spend-nature, scope, and billing-cycle fields can be captured manually; no rules or card analytics run yet.

## Historical Monefy import

Use `previewMonefy(csv, options)` before `importMonefy(csv, options)`. Preview reports total, new, and duplicate rows without writing; import reports actual inserted and duplicate counts and rolls back on failure. Keep the original export private and retain it until backup and restore are available.

- Accepts expense-only exports for the legacy Cash account in INR. Required headers are `date`, `account`, `category`, `amount`, `currency`, and `description`; converted-amount columns are ignored. In exports with two `currency` headers, the first is the original currency.
- Dates may be ISO or use legacy day/month/year or month/day/year formats. The importer infers the legacy order when unambiguous; otherwise pass `dateOrder: 'DMY'` or `'MDY'`. For semicolon-separated CSV, pass `delimiter: ';'`.
- Rupee amounts accept ungrouped digits or valid Indian/Western comma grouping, with up to two decimal places and a consistent sign throughout the export. Notes are stored verbatim. Category aliases and spend tags are not inferred.
- Import complete snapshots. The occurrence number preserves identical purchases within a snapshot, but separate partial files cannot reliably distinguish a repeat import from a new identical purchase. Manually entered rows are not considered import duplicates.
