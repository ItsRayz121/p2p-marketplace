# How to revert

## 2026-12-28 — Error monitoring (Sentry) wired up properly

**What changed:** new `backend/src/lib/errorReporting.ts`. It reports unexpected route errors,
database errors, background jobs that failed for good, failing sweeps, startup failures and
crashes. With no `SENTRY_DSN` it is off and the SDK is never loaded.

- Only approved fields are sent: error type, scrubbed message, stack trace, route pattern or job
  name, release. No users, requests, headers, bodies or variables.
- Same error at most once per 30 minutes, 100 reports a day in total (per server start).
- A crash still stops the server so Railway restarts it, as before.

**Turn it off with no code change:** remove `SENTRY_DSN` from the `P2P Market Place` service.

**Symptom that would mean it broke:** log line `Error monitoring could not start` (the server
keeps running), or no `Error monitoring (Sentry) enabled` line after the key is set.

**Revert:** `git revert <this commit>` and push to `main`. No data or money is affected.

## 2026-12-22 — Real USD/PKR rate (keyless source) and no more silent 278.5

**What changed:** `EXCHANGERATE_API_KEY` was never set on Railway, so every USD/PKR fetch got
`403 invalid-key`, and the old code silently used the hardcoded **278.5** (and cached it as
real, with no alert). Real rate on 2026-12-22 was ~276.55, so every PKR price was ~0.7% high.
New `backend/src/jobs/usdPkrRate.ts`:

- With no key it uses the provider's free keyless endpoint `open.er-api.com` (with a key set,
  the keyed v6 API). Fetched **at most once an hour** (marker `rate:USD_PKR:fresh`).
- Any HTTP error, non-success body or missing/out-of-range PKR is a failure → last real cached
  rate (15-min retry backoff; admin alert if it is older than 6 h or never confirmed), else
  hardcoded 278.5 with an alert. Alerts at most once per 6 h. 278.5 is never cached as real.
- Footer shows "Rates By Exchange Rate API" (required by the keyless endpoint's terms).

**Effect on money:** all PKR prices (coin rates, `rate_USDT_PKR` used by CTM trades and
portfolio, gas fees) move to the real rate, about **0.7% lower** on 2026-12-22.

**Symptom that would mean it broke:** logs show `USD/PKR fetch failed`, or the admin alert
"USD/PKR Rate: Fetch Failing" / "Using Hardcoded Fallback".

**Switch source with no code change:** set `EXCHANGERATE_API_KEY` on the `P2P Market Place`
service to use the keyed API; remove it to go back to keyless.

**Revert:** `git revert <this commit>` and push to `main`. That brings back the silent 278.5
(prices ~0.7% high again).

**Know before reverting:** trades, orders and gas payments priced in between used the real
rate; a revert does not reprice them.

## 2026-12-22 — Rate updater writes its DB rate copies in one transaction

**What changed:** `backend/src/jobs/rateUpdater.job.ts` (runs every 5 min) now saves the
~14 `rate_<COIN>_PKR` rows in `PlatformConfig` with one `db.$transaction([...])` instead of
`Promise.all` of separate upserts. Same rows, same values, same `updatedAt`. It now uses one
pooled connection and one commit instead of up to all 8 (`connection_limit=8`).

**Symptom that would mean it broke:** logs show `Rate update failed` every 5 min with a
transaction / pooler error, and an admin notification "Rate Updater Failed 3 Times".
Live prices still come from Redis for up to an hour, so trades keep their rates for a while.

**Revert:** `git revert <this commit>` and push to `main` (Railway redeploys in a few minutes).
No kill switch: this is a plain code change with no data or schema impact.

**Know before reverting:** nothing to undo. No data was changed; a revert only goes back to
separate upserts.

## 2026-12-19 — Production database moved from Railway Postgres to Supabase

**What changed:** the `P2P Market Place` service's `DATABASE_URL` and
`DIRECT_DATABASE_URL` now point at the Supabase project `rupchain` (Singapore,
`ap-southeast-1`; its connection string is kept outside the repo), via the Supavisor pooler:

- `DATABASE_URL` → transaction pooler `:6543`, `pgbouncer=true&connection_limit=8&pool_timeout=20&sslmode=require`
- `DIRECT_DATABASE_URL` → session pooler `:5432`, `sslmode=require&connection_limit=2` (used by `prisma migrate deploy`)

No application code changed. The old database `rupchain_prod` on the Railway
`Postgres` service was left in place, **read-only** (`default_transaction_read_only = on`),
as a fallback.

**Revert (about 5 minutes: start the old database, swap variables, one redeploy):**

0. **Start the old database first.** The Railway `Postgres` service has been stopped since
   2026-12-21 to save memory (its volume, and so the data, was kept). In Railway → `Postgres` →
   Deployments → latest deployment → ⋮ → **Redeploy**. Wait until it shows Online and its logs
   say `database system is ready to accept connections`. Do not change or detach the volume.
1. Stop money activity first: stop the app deployment (Railway dashboard → service → Stop,
   or `railway api 'mutation { deploymentStop(id: "<id>") }'`). Workers run inside the app.
2. Unfreeze the old database (Railway `Postgres` service):
   `ALTER DATABASE rupchain_prod RESET default_transaction_read_only;`
3. Point both variables back at it (values built from the `Postgres` service's own
   `PGUSER`/`PGPASSWORD`):
   `postgresql://<PGUSER>:<PGPASSWORD>@postgres.railway.internal:5432/rupchain_prod`
   Set with `railway variable set --stdin <KEY> --service "P2P Market Place" --skip-deploys`.
4. `railway redeploy --service "P2P Market Place" -y`

**Know before reverting:**

- **Data written after the switch exists only on Supabase.** Reverting without first
  copying it back loses every trade, order, deposit record, login and message since
  2026-12-19 15:11 UTC. Copy it back the same way it came over (pg_dump from Supabase →
  the Railway database) before step 3 if the switch has been live for more than a few minutes.
- Payouts already sent and deposits already credited on-chain are **not undone** by a revert.
- This fallback disappears once the Railway `Postgres` service is deleted (planned after
  2–3 clean days). After that, restore comes from the daily backup workflow
  (`.github/workflows/db-backup.yml`) instead.
