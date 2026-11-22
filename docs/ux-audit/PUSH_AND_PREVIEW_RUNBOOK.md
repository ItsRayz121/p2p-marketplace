# Pushing the UX branch safely: owner runbook

Branch: `ux/rupchain-ux-pack-phase1` (local only, nothing pushed). Repository: `ItsRayz121/p2p-marketplace`.

## What was found (read-only checks, 2026-11-22)

| Item | Finding |
| --- | --- |
| Push identity | `gh` and the git credential manager both resolve to GitHub user `ItsRayz11`. GitHub reports `push: false` for that user on this repository and rejects a push with 403. |
| Vercel | Pushing a branch creates a Preview deployment (Vercel Preview deployments for earlier feature branches exist). The Vercel CLI on this PC is logged in to a different team, so RupChain's project settings could not be inspected. |
| Preview API target | The frontend reads the backend only from `NEXT_PUBLIC_API_URL` (browser) and `BACKEND_ORIGIN_URL` (server rendering). Whether Preview sets these to production (`api.rupchain.com` or the Railway URL) could not be read. |
| Railway | The backend service tracks branch `main` only (`rootDirectory /backend`), so a branch push does not deploy it. Whether Railway PR environments are enabled could not be read. |
| CI | The repository had no GitHub Actions workflows. `.github/workflows/ci.yml` is added in this branch. |

## What the branch now does about Preview

`frontend/scripts/preview-isolation.mjs`, called first from `frontend/next.config.mjs`: on a Vercel build with
`VERCEL_ENV=preview`, `NEXT_PUBLIC_API_URL` and `BACKEND_ORIGIN_URL` are replaced with
`https://preview-api-disabled.invalid` (a reserved TLD that never resolves) and the analytics key is cleared. A preview
renders, every API call fails closed, and nothing can reach the live API, wallets, gas payments or admin routes.
Production and local builds are unchanged. A Preview-mode build given live-looking values contained zero traces of them.

Limits of the guard: it depends on Vercel exposing `VERCEL_ENV` to the build (project setting "Automatically expose
System Environment Variables", on by default), and it only protects builds of this code. It does not protect other
branches or older deployments.

## Actions that need you

1. **Write access.** Do one of: (a) GitHub, Settings, Collaborators, add `ItsRayz11` with Write access (only if that
   account is yours); or (b) push the branch from the account that owns the repository
   (`git push -u origin ux/rupchain-ux-pack-phase1`); or (c) run `gh auth login` as the repository owner on this PC.
   Do not push to `main`.
2. **Vercel project settings** (team `itsrayz121s-projects`, project `p2p-marketplace`):
   - Environment Variables: make sure no Preview-scoped variable holds a production secret. `NEXT_PUBLIC_API_URL` and
     `BACKEND_ORIGIN_URL` can stay (the guard overrides them) or be un-scoped from Preview.
   - Environment Variables: confirm "Automatically expose System Environment Variables" is on.
   - Deployment Protection: enable Vercel Authentication for Preview deployments so previews are not public.
   - Do not set `ALLOW_PREVIEW_LIVE_API` unless you deliberately want previews to use a live backend.
3. **After the first preview builds**, open it and confirm in the browser network tab that API calls go to
   `preview-api-disabled.invalid` and nowhere else.
4. **Railway**: confirm PR environments are off for the backend service.
5. **After CI runs once**, add it as a required check on `main` (Settings, Branches). It currently runs on pull
   requests to `main` and on pushes to `main`.
6. **Open the pull request as a draft**, review, then merge only when you are satisfied. Merging to `main` deploys to
   production through the existing Vercel and Railway integrations.

## Known limits of the CI gate

- Browser tests run Chromium only, against a production build with a mocked API and a synthetic localhost backend.
  They cover `/`, `/markets` and `/marketplace`. Other pages are not covered by axe.
- The workflow has not been executed on GitHub (nothing was pushed). Its commands were run locally; YAML validity and
  `npm ci` against the lockfile were checked, but GitHub-specific behaviour (runner image, `playwright install
  --with-deps`) is unproven until the first run.
- Backend tests are not part of this workflow (they need a database).
