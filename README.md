# Paisalog

Paisalog is an Android-first personal expense tracker built with Expo and React Native. Version 0.1.1 adds Android screens for the local SQLite ledger, quick entry, and Monefy import. There is no server, account sign-in, or automatic backup.

## Use the app

- **Add:** Enter an amount, tap a category preset or type a category, and save. Expenses default to Cash and today's date. Choose **Income** to record incoming money or **Transfer** to move money between two different accounts.
- **Ledger:** Browse newest-first, load older entries, or filter by flow, account, category, and inclusive date range. Expense totals use the active filters but never include transfers or income.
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

The **Play Release** workflow builds a signed Android App Bundle (`.aab`) for `app.paisalog` on EAS Build. EAS manages the upload key and increments `versionCode` automatically. The workflow then submits the bundle to the Google Play **internal** testing track as a draft. It runs when you push a `v*` tag that matches `version` in `app.json` (for example `git tag v0.1.1 && git push origin v0.1.1`). You can also run **Actions → Play Release → Run workflow** and clear **submit** to build only.

### One-time EAS and Play setup

1. Link the Expo project: run `npx eas-cli@latest login`, then `npx eas-cli@latest init`, and commit the `owner` and `extra.eas.projectId` it adds to `app.json`. If it can't edit the config automatically, copy the values it prints into the `expo` object in `app.json`.
2. Create an access token at **expo.dev → Account settings → Access tokens**, then run `gh secret set EXPO_TOKEN`.
3. Run **Actions → Play Release → Run workflow** with **submit** cleared. Download the `.aab` from the EAS link in the run summary.
4. In Google Play Console, create the app with package `app.paisalog`, enroll in Play App Signing, and upload that `.aab` to **Testing → Internal testing** by hand. Google Play only accepts API uploads after the first manual upload.
5. In Google Cloud, create a service account for the Play project, create a JSON key, and enable the Google Play Android Developer API. Then in Play Console, under **Users and permissions**, invite the service account email with release permissions for Paisalog.
6. Store the key as a secret, then delete the local copy: `gh secret set PLAY_SERVICE_ACCOUNT_JSON < key.json`.

Later tags build and submit automatically. If `PLAY_SERVICE_ACCOUNT_JSON` is missing, the workflow builds the bundle and skips submission. Submissions stay drafts until you roll them out in Play Console. After the app's first review, change `releaseStatus` in [`eas.json`](./eas.json) to `completed` to publish to internal testers automatically.

## Ledger

Call `openLedger()` from [`src/db/client.ts`](./src/db/client.ts). It opens the app-private database and applies migrations before exposing account and category lookup, transaction creation, filtered listing, expense totals, and import preview/commit. New ledgers seed generic account labels, not personal account details. Dates are local calendar days (`YYYY-MM-DD`), amounts are positive integer paise, and a transfer has one source and one distinct destination. A transfer appears in both account filters but never in expense totals. The data layer accepts spend-nature, scope, and billing-cycle fields, but the UI does not capture them yet. Card analytics, transaction editing, and backup/restore are not in this release.

## Historical Monefy import

Use `previewMonefy(csv, options)` before `importMonefy(csv, options)`. Preview reports total, new, and duplicate rows without writing; import reports actual inserted and duplicate counts and rolls back on failure. The Android picker accepts `.csv` files up to 10 MiB. Keep the original export private and retain it until backup and restore are available.

- Accepts expense-only exports for the legacy Cash account in INR. Required headers are `date`, `account`, `category`, `amount`, `currency`, and `description`; converted-amount columns are ignored. In exports with two `currency` headers, the first is the original currency.
- Dates may be ISO or use legacy day/month/year or month/day/year formats. The importer infers the legacy order when unambiguous; otherwise pass `dateOrder: 'DMY'` or `'MDY'`. For semicolon-separated CSV, pass `delimiter: ';'`.
- Rupee amounts accept ungrouped digits or valid Indian/Western comma grouping, with up to two decimal places and a consistent sign throughout the export. Notes are stored verbatim. Category aliases and spend tags are not inferred.
- Import complete snapshots. The occurrence number preserves identical purchases within a snapshot, but separate partial files cannot reliably distinguish a repeat import from a new identical purchase. Manually entered rows are not considered import duplicates.
