# Run and demonstrate BeeTip

Use connected BeeTip with two separate confirmed accounts to demonstrate the marketplace and realtime chat. The browser-local demo is also available for a single-device rehearsal.

## Connected booth walkthrough

1. Open [BeeTip](https://beetip-campus.vercel.app) in two separate browser profiles and sign in as Nadia Demo and Rizky Demo. The booth laptop's Windows account keeps the credentials in `%LOCALAPPDATA%\BeeTip\booth-credentials.json`. Keep the two sessions open so visitors can start with a listing. Use an inbox you control if showing **Daftar** or **Lupa kata sandi**. The booth accounts use synthetic addresses and are provisioned with confirmed email.
2. As Nadia, open **Buat Listing** and publish a **Butuh titip** listing. Use a future WIB cutoff, delivery window, shopping budget, service fee, and sample destination.
3. As Rizky, open the listing and select **Ambil titipan**. Nadia finds it under **Pesanan** → **Titipan Saya**. Rizky finds it under **Saya Ambil**. For a **Jasa titip** listing, the customer starts the same flow with **Pesan titipan**.
4. As Nadia, select **Simulasikan pembayaran**. Rizky can start recording purchases when the order updates automatically. Open **Chat** and exchange a message in both directions.
5. As Rizky, record purchased items, complete shopping, and select **Mulai pengantaran**. Nadia checks the items and shows her handover code. Rizky enters the code to confirm delivery. Nadia then lands on the rating screen.

Every new connected order uses simulated checkout. Only its customer can confirm it. Retries keep one confirmation and create zero funding or transfer records. Use sample data.

To prepare another pair, register or provision two confirmed synthetic accounts and verify both can sign in. Keep any shared booth credentials in the operator's private storage.

The [handover rehearsal](connected-handover.md#verification) verifies the simulation through the SQL and connected-browser harnesses, including an interrupted response, purchase and handover, and zero financial rows. Hosted setup and rollout steps are in the [Vercel runbook](vercel-deployment.md#booth-deployment).

The 20 November hosted rehearsal verified that two separate browser sessions could publish and take a request, exchange messages that survived reload, reuse a private sample receipt from an earlier listing, and confirm delivery with a backup code. A separate temporary account confirmed and replaced its password using generated Auth links. The 18 November [onboarding record](public-onboarding.md) covers actual email delivery. See [BTP-21](https://github.com/BeeTip/beetip/issues/23) for deployment and rehearsal evidence.

After [PR #51](https://github.com/BeeTip/beetip/pull/51), hosted schema read-back showed all 37 migrations through `20261121015951` and both incident-pause triggers enabled with the pause inactive. Separate booth sessions at 390 px could read a shared order with private, uncached responses. An anonymous session was denied. Public smoke passed after migration. The 50-member load rehearsal, camera fallback and accessibility checks ran on the isolated candidate.

## Start the full synthetic demo

From the repository root in PowerShell, use Node.js 24.22.1 and the pinned pnpm version:

```powershell
rtk pnpm install --frozen-lockfile
$env:BEETIP_MODE = 'demo'
rtk pnpm dev
```

Open `http://127.0.0.1:3107`. Follow the [README walkthrough](../README.md#demo-walkthrough) using Nadia, Rizky and the two administrators. The persona selector, local records and transfers are synthetic. For a short demo, start with seeded order `BTP-001` and finish when the ledger shows Rp70,000 received, Rp65,000 paid out and Rp5,000 refunded. For a full demo, start from a listing and follow the order through funding, shopping, handover and reconciliation.

Check `node --version` before running the checks below. On Windows, if another Node version is first on `PATH`, run commands under the CI version without changing your system installation. For example, `rtk proxy npm exec --yes --package=node@24.22.1 -- pnpm test`.

To rehearse the same demo from a production build, keep `BEETIP_MODE=demo` set and use `rtk pnpm build` followed by `rtk pnpm --filter @beetip/web start`.

Stop the server before switching modes and rebuild before starting in the new mode. Clear the shell override with `Remove-Item Env:BEETIP_MODE`. To reset only the demo fixtures, use **Reset data lokal** in the demo interface.

## Start the connected application

Follow [development setup](development.md) to configure the ignored `apps/web/.env.local` from `.env.example`. All four settings are required: `BEETIP_MODE=connected`, the exact `APP_ORIGIN`, the dedicated development project's Supabase URL and its publishable key. User requests do not need a service credential. Apply and verify the repository migrations in order against the dedicated development database before running the corresponding feature.

You can also rehearse against a disposable Supabase stack with Docker and the Supabase CLI. In a fresh directory, copy `supabase/config.toml`, `supabase/migrations`, `supabase/functions` and `supabase/templates` under `supabase/`. Give the copy a unique `project_id`, choose free ports and set the Auth site URL and callback URLs to match the local app origin below. Set `enabled = false` under `[db.seed]` in the copy because this walkthrough creates its own synthetic records. Run `rtk proxy supabase start --workdir $stack`, where `$stack` is the absolute path to the fresh directory. Read the API URL and publishable key with `rtk proxy supabase status --workdir $stack` and set them as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` before building. Set the stack's server-only secret as `BEETIP_RECEIPT_STORAGE_SECRET` for sample receipts, `BEETIP_CASE_STORAGE_SECRET` for case attachments, and `BEETIP_AFFILIATION_STORAGE_SECRET` for [affiliation evidence](private-evidence.md#verification-and-operating-gates). Stop the copy with `rtk proxy supabase stop --workdir $stack` when finished.

```powershell
$env:BEETIP_MODE = 'connected'
$env:APP_ORIGIN = 'http://127.0.0.1:3108'
rtk pnpm build
rtk pnpm --filter @beetip/web exec next start --hostname 127.0.0.1 --port 3108
```

Use `http://127.0.0.1:3108`. This runs the production build locally. It does not deploy the application. Keep `APP_ORIGIN` identical when starting the server and when running session tests; an incorrect origin correctly blocks mutations. The ordinary development command uses port 3107 instead.

Missing connected configuration shows an unavailable state. It does not fall back to demo personas. Vercel Production rejects demo mode.

With the connected server running, verify anonymous browsing, private response headers and callback handling from a second PowerShell terminal:

```powershell
$env:BEETIP_STAGING_URL = 'http://127.0.0.1:3108'
$env:BEETIP_STAGING_ALLOW_LOCAL = '1'
$env:BEETIP_STAGING_EXPOSURE = 'public'
rtk pnpm test:staging
```

This loopback smoke check requires an available catalog on the configured Supabase stack. An empty catalog is valid. It also verifies that anonymous requests to the support, orders and notification APIs are denied and receive private, uncached responses. Use the walkthrough below to verify authenticated actions.

The disposable stack's local mail inbox captures signup and recovery messages. After installing Chromium for Playwright, verify that both links work in a fresh browser session and that a password reset replaces the previous password.

```powershell
$env:BEETIP_TEST_LOCAL_STACK = $stack
$env:BEETIP_TEST_URL = 'http://127.0.0.1:3108'
rtk proxy node scripts/test-local-auth-email.mjs
```

Set `$stack` in the terminal running the test. The test creates a synthetic account in that stack. Use the [staging Auth procedure](staging.md) to verify external delivery on a deployed candidate.

## Connected walkthrough

Use separate browser profiles for two confirmed synthetic accounts. Use dedicated synthetic accounts for customer, provider and operator actions. Start with the anonymous smoke test before adding fixtures so a failure can be traced to configuration or migrations.

1. Browse `/` without signing in. The public board must exclude private destination and owner fields. An empty board should explain that there are no listings and keep filters and creation discoverable.
2. Publish **Butuh titip** from the customer account and select **Ambil titipan** from the provider account. Also publish **Jasa titip** from the provider account and select **Pesan titipan** as the customer.
3. Open **Pesanan** → **Titipan Saya** as the customer and **Pesanan** → **Saya Ambil** as the provider. Check the order link from a signed-out profile and confirm it resumes after sign-in. Check that an unrelated account is denied. Use the top-bar bell to find the new order notification.
4. Open **Chat** from the navigation or order detail. Both participants should see the other participant's name. Exchange messages without reloading. Disconnect one account, send from the other, then reconnect to recover the missed messages. Use the [private-chat acceptance guide](connected-chat.md) for retry and logout checks.
5. As the customer, select **Simulasikan pembayaran**. Keep the order open in the provider session and confirm that shopping controls become available automatically. An unpaid reservation can still [expire](connected-expiry.md).
6. As the provider, use **Laporkan masalah barang** for one unpurchased item and propose a replacement with a higher unit price or remove the item. As the customer, review the new total on the separate screen and choose whether to approve the change.
7. As the provider, record the quantities and prices under **Progres belanja** and select **Selesaikan belanja**. Check purchased counts in the customer session as they update. Start delivery.
8. As the customer, inspect the goods and generate a handover code. As the provider, scan the QR or enter the code. The customer opens the rating screen automatically once handover is confirmed. The rating and optional feedback are private. Use the [connected handover guide](connected-handover.md) for device checks.
9. Try cancellation on a separate order using **Ajukan pembatalan**. Use **Akun** → **Akun dan bantuan** for general support. Follow the [private support walkthrough](connected-support.md) for support staff actions.

## UX acceptance for each slice

Keep the familiar marketplace sequence: browse, understand terms, confirm once, see status, then take the next available action. Preserve the existing Indonesian interface and use explicit IDR amounts and WIB times. Review these behaviors with the feature's actual rendered flow:

| Situation | Expected experience |
| --- | --- |
| Order opened on mobile | The order status, amounts and next available action are easy to find together. Secondary details stay accessible without competing with the primary action. |
| Loading or empty history | A visible status or empty state, with navigation still available. |
| Failed fetch | A clear error and retry control without displaying another account's cached data. |
| Slow or uncertain mutation | A pending state that prevents duplicate submission; retry reuses the original identity and payload. |
| Stale terms or exhausted capacity | A conflict message requiring a refreshed review before acceptance. |
| Proposed order change | Both parties can distinguish the original order, proposed terms and current approved total. |
| Offline message | Preserve the in-memory attempt and explain whether it is pending, failed or committed. |
| Expired reservation | Use server-derived status and show the recovery action; do not imply a verified payment. |
| Simulated checkout | Show the amount, label it as simulated, and show the new order status immediately after confirmation. |
| Shared receipt | Show the provider which customer's order is open and how much of each receipt line remains. Show the customer their own item charges, discount and unavailable quantities. |
| Cancellation or dispute | Show the case status, distinguish a proposal from an approved decision, and keep order history available. |
| Logout, account change or suspension | Clear private data and stop protected reads and sends. |
| Narrow viewport or keyboard use | Readable content, reachable controls and focus, labeled fields, no horizontal overflow. |

For a usability rehearsal, ask a tester on their own phone to find an order, explain its status and the amount due, and advance it without coaching. Repeat with a failed or interrupted action. Record where they hesitate, what they believe happened, and whether they can recover. For handover, try both camera scanning and manual code entry on Android and iOS. Browser emulation covers layout and keyboard behavior. Record physical-device and uncoached results separately.

For order history, use an account with at least 21 orders. Open **Pesanan**, choose a role, then select **Muat lebih banyak**, then use **Coba lagi** after a failed load to check that BeeTip returns to the same page. Check that **Jelajahi titipan** takes the user back to the marketplace.

## Repeat validation

Stop the development server on port 3107 before the demo browser suite. Do not run builds or fixture cleanup concurrently against the same application output or shared database.

```powershell
rtk pnpm lint
rtk pnpm typecheck
rtk pnpm test
rtk proxy node --test scripts/check-staging.test.mjs scripts/check-connected-build.test.mjs
rtk proxy node scripts/notification-registry.mjs
rtk pnpm audit --prod --audit-level high
rtk pnpm test:e2e
```

The demo browser suite builds and runs its own production server. CI checks that connected production fails closed without project credentials. On both connected builds, `rtk proxy node scripts/check-connected-build.mjs` verifies that the compiled simulated checkout handler is present and that retired payment paths and their subpaths are absent. For the complete connected demo, build and start the app with the disposable stack, set `BEETIP_TEST_LOCAL_STACK` to the stack directory and `BEETIP_TEST_URL` to the matching app origin, then run `rtk proxy node scripts/test-connected-demo.mjs`. The harness uses separate signed-in sessions for publishing, direct ordering, checkout, realtime chat, purchase, handover, and rating. For affiliation uploads, run the [private evidence rehearsal](private-evidence.md#verification-and-operating-gates).

The same rehearsal provisions 50 confirmed synthetic members and runs three bursts of 20 simultaneous chat sends across 10 active orders. It requires a chat acknowledgment p95 of at most 2 seconds, checks all 60 messages in order through the authenticated history API, and verifies their durable in-app notifications. Loopback timing measures the connected application and database on the runner. Hosted load and physical camera checks have separate acceptance criteria.

For BTP-19, use the [moderation and ratings rehearsal](btp19-moderation-ratings.md#verification) to verify staff MFA, listing decisions, and private rating behavior in separate connected sessions.

For the isolated database checks, point `BEETIP_LOCAL_DATABASE_URL` at a disposable loopback PostgreSQL 18 instance whose test user can create databases and roles. The database job in [CI](../.github/workflows/ci.yml) lists the current commands. These checks apply fresh migrations and run role and concurrency assertions with local platform stubs. Use the connected acceptance procedures to verify real Supabase Auth, Storage, Realtime and Cron behavior where applicable.

The `fresh-supabase` job in [CI](../.github/workflows/ci.yml) also starts a disposable Supabase database. It checks that every migration applied, public tables have row-level security, the affiliation upload grant is scoped, notification rules match the TypeScript registry, and generated database types match the checked-in schema. Record both database jobs in the release evidence.

Follow the [local recovery rehearsal](btp23-local-recovery.md) to verify that a backup restores both the database and a private receipt on a second disposable stack.

## Release boundary

The current release target is a synthetic demo. Use synthetic listings, order details, receipts, and affiliation documents on both the local and hosted demo. Every new connected order uses one-click simulated checkout. Migration `20261121004000` removes executable funding, transfer, and reconciliation commands while preserving any historical records. It converts active unpaid orders only when no funding record exists, retaining their original reservation deadline.

Record the source commit, last migration, target environment and validation results together before promoting a candidate. Use the following evidence for each target.

| Target | Evidence to record |
| --- | --- |
| Synthetic demo | Production build starts with `BEETIP_MODE=demo`, and the browser suite and selected walkthrough pass with synthetic personas. |
| Connected rehearsal | Migrations apply in order, the production build starts with the correct origin, and separate confirmed test accounts complete the implemented journey. Verify authorized staff actions separately with a scoped MFA account. |
| Connected production startup | CI starts the compiled app with identity configuration empty and verifies the [unavailable screens and blocked demo routes](btp21-production-startup.md). |
| Deployment | Verify the deployed revision, target database schema, callback origin and configuration, then rerun the target environment's smoke and session checks. |
| Real-data pilot | Apply the [pilot operating policy](pilot-operating-policy.md). Before collecting real evidence, rehearse retention and account-data controls, name operators, and verify the exact candidate's staging, device and hosted recovery results. |

The [manual-payment pilot](https://github.com/BeeTip/beetip/issues/26) was closed as not planned. Any future paid pilot would need a separate release and acceptance for settlement.

Before hosting the demo, verify the exact candidate with separate sessions and the [deployment runbook](vercel-deployment.md). Record [release checks](https://github.com/BeeTip/beetip/issues/23), [recovery checks](https://github.com/BeeTip/beetip/issues/25), and [Auth email](public-onboarding.md) results for the target environment.
