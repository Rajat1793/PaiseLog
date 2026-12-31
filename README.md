# Paisalog

Paisalog is an Android-first personal expense tracker built with Expo and React Native. Version 0.2.0 adds card fee-waiver tracking, spend-nature insights, and a review queue on top of the local SQLite ledger, quick entry, and Monefy import. There is no server, account sign-in, or automatic backup.

## Use the app

- **Add:** Enter an amount, tap a category preset or type a category, and save. Expenses default to Cash and today's date, and can optionally be tagged Fixed, Variable, or One-off. Choose **Income** to record incoming money or **Transfer** to move money between two different accounts.
- **Ledger:** Browse newest-first, load older entries, or filter by flow, account, category, and inclusive date range. Expense totals use the active filters but never include transfers or income.
- **Insights:** See each card's fee-waiver progress for its current fee year: amount spent, amount still needed, the monthly pace required, whether you are ahead of or behind schedule, and this month against a twelfth of the target. Below that, spending for a chosen period is split into Fixed, Variable, One-off, and Untagged, with a month-by-month chart and top categories. Turn One-off off to see your underlying spending without spikes.
- **Review:** Tag untagged expenses, largest first; the default view shows expenses of ₹5,000 or more. Choose a spend nature, optionally a scope, and the card actually used. Monefy imports are all recorded as Cash, so moving them to the right card makes the waiver figures accurate. You can apply the nature and scope (not the card) to every other untagged expense in the same category.
- **Cards:** Rename the generic accounts to your own card names, which are stored only on the device, and set a credit card's annual spend target and fee-year start (DD-MM). Only expenses on that card count toward the target; bill payments and other transfers do not, and refunds are not subtracted.
- **Import:** Choose a Monefy CSV with the Android file picker, preview the new and duplicate counts, then confirm. The CSV is read on-device; nothing is uploaded. Changing the date order or delimiter requires a new preview.

## Verify locally

```sh
npm ci
npm run typecheck
npm test
npm run build:android-bundle
```

The tests use synthetic data to check form validation and run the production schema, queries, and importer against Node's built-in SQLite. `npm run android` builds and launches the native app with an Android SDK and device or emulator; the bundle check does not replace a native smoke test.

## Install a CI preview on Android

The **Android CI** workflow runs tests on pull requests. After the one-time signing setup below, pushes to `main` build a standalone APK with the JavaScript bundle embedded. You can also run **Actions → Android CI → Run workflow** and select `main`.

1. Open the successful run and download the `paisalog-preview-…` artifact (available for 30 days). Sign in to GitHub if prompted.
2. Unzip it and open `paisalog-preview.apk` on an ARM64 Android phone running Android 7.0 or later. If prompted, allow your file manager or browser to install unknown apps.
3. Install future previews over the existing **Paisalog Preview** app to keep its local ledger. Preview uses the separate `app.paisalog.preview` package, so it can coexist with the regular app. It does not share the regular app's data.

### One-time preview signing setup

From a Bash shell in this repository, with Java's `keytool`, `gh` authenticated, and permission to set Actions secrets, run the following **once**. The debug-format key is for previews only; keep a secure copy outside the repository. Replacing it breaks in-place updates for existing preview installations.

```sh
(
  set -eu
  mkdir -m 700 "$HOME/.paisalog-preview-signing"
  key="$HOME/.paisalog-preview-signing/preview.keystore"
  umask 077
  keytool -genkeypair -keystore "$key" -storetype JKS \
    -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Paisalog Preview"
  base64 < "$key" | tr -d '\n' | gh secret set PREVIEW_KEYSTORE_BASE64
)
```

The preview APK needs no Expo account. To build a preview in Expo's cloud instead, run `npx eas-cli@latest build --platform android --profile preview` after the EAS setup below, then install it from the link EAS prints.

## Release to Google Play

Expo project `@rajat17/paisalog` is linked, and `EXPO_TOKEN` is set. Releases are built in the cloud and uploaded to Play Console by hand.

For each new version:

1. Raise `version` in `app.json` and `package.json` (for example `0.2.0` → `0.2.1`), commit, and push to `main`.
2. Tag the release and push the tag: `git tag v0.2.1 && git push origin v0.2.1`. The tag must match `version`, or the workflow stops.
3. Open **Actions → Play Release** and wait for the run, which usually takes 10 to 40 minutes. EAS signs the bundle and increments `versionCode` automatically. You never edit `versionCode` for Play.
4. In the run summary, open the **AAB** link and download the `.aab`. All builds are also listed at <https://expo.dev/accounts/rajat17/projects/paisalog/builds>.
5. In [Play Console](https://play.google.com/console), open Paisalog → **Test and release → Testing → Internal testing → Create new release**. Upload the `.aab`, add release notes, then **Next → Save → Send for review / Roll out**.
6. Testers on the internal track get the update from the Play Store. Promote it to closed, open, or production testing when ready.

You can also start a build without a tag from **Actions → Play Release → Run workflow**. Leave **submit** cleared for a manual upload. To automate uploads later, add a Google Play service-account key as the `PLAY_SERVICE_ACCOUNT_JSON` secret and tick **submit**. [`eas.json`](./eas.json) then sends the bundle to the internal track as a draft.

## Ledger

Call `openLedger()` from [`src/db/client.ts`](./src/db/client.ts). It opens the app-private database and applies migrations before exposing account and category lookup, transaction creation, filtered listing, expense totals, and import preview/commit. New ledgers seed generic account labels, not personal account details. Dates are local calendar days (`YYYY-MM-DD`), amounts are positive integer paise, and a transfer has one source and one distinct destination. A transfer appears in both account filters but never in expense totals. Expenses carry an optional spend nature (`fixed`, `variable`, `one_off`) and scope; untagged expenses feed the review queue. Migration 2 adds per-card waiver goals, used by `waiverProgress(today)`. `spendByNature` and `spendBreakdown` power Insights. General transaction editing, auto-tagging rules, and backup/restore are not in this release.

## Historical Monefy import

Use `previewMonefy(csv, options)` before `importMonefy(csv, options)`. Preview reports total, new, and duplicate rows without writing; import reports actual inserted and duplicate counts and rolls back on failure. The Android picker accepts `.csv` files up to 10 MiB. Keep the original export private and retain it until backup and restore are available.

- Accepts expense-only exports for the legacy Cash account in INR. Required headers are `date`, `account`, `category`, `amount`, `currency`, and `description`; converted-amount columns are ignored. In exports with two `currency` headers, the first is the original currency.
- Dates may be ISO or use legacy day/month/year or month/day/year formats. The importer infers the legacy order when unambiguous; otherwise pass `dateOrder: 'DMY'` or `'MDY'`. For semicolon-separated CSV, pass `delimiter: ';'`.
- Rupee amounts accept ungrouped digits or valid Indian/Western comma grouping, with up to two decimal places and a consistent sign throughout the export. Notes are stored verbatim. Category aliases and spend tags are not inferred.
- Import complete snapshots. The occurrence number preserves identical purchases within a snapshot, but separate partial files cannot reliably distinguish a repeat import from a new identical purchase. Manually entered rows are not considered import duplicates.
