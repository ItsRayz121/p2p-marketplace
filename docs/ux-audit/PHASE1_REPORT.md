# UX pack, Phase 1 report

Branch: `ux/rupchain-ux-pack-phase1` (local only: not pushed, not deployed). Pack source: `03_RupChain/` (not committed).

## Repo facts (verified in source)
- npm workspaces monorepo: `frontend` (Next.js 15.5, React 18, Tailwind, Radix) and `backend` (Fastify, Prisma, BullMQ/Redis).
- Auto-deploy from `main`: Railway (backend), Vercel (frontend). There is no `.github/workflows`, Playwright, or Lighthouse CI in the repo.
- In dev the frontend calls same-origin `/api/v1/*` (Next rewrites to the backend), so browser mocks must intercept `/api/v1/`.

## Ticket 1: market calculator clarity
Files: `frontend/src/app/_components/home/RateCalculator.tsx`, `frontend/src/lib/rateFreshness.ts`, `frontend/tests/ui/rateCalculator.test.tsx`.
No rate, fee or math logic, endpoint, or dependency was changed.

### What changed
- Shows "Rates as of HH:MM (x min ago)" from the server `updatedAt`; "Rate time unavailable" when missing or invalid; a future timestamp reads "just now".
- After 5 minutes (re-evaluated every 30s, no refetch) or after a failed refresh: amber "may be out of date" warning; the status dot is static (the old pulsing dot implied "live").
- Manual Refresh keeps the last snapshot and the typed amount. A failed refresh keeps the last values, announces the failure, and leaves the "as of" time unchanged.
- Only the newest request may update state (older, slower responses are ignored).
- Accessibility: labels tied to inputs (fixes 2 critical axe `select-name` violations), `aria-pressed` and group names on toggles, estimates announced once after the user pauses typing (not per keystroke), `role=alert` on errors, `aria-busy` on loading, Refresh uses `aria-disabled` so focus is not lost, visible focus rings.
- Phones (below 640px): every control in the calculator is at least 44x44. From 640px up, sizes are unchanged from before (smallest 24px high).

### Test results
| Check | Result |
| --- | --- |
| `tsc --noEmit` (frontend) | pass |
| ESLint on changed files | pass |
| `tests/ui/rateCalculator.test.tsx` | 13 of 13 pass (API mocked) |
| Browser behaviour suite, Chrome, mocked API, controlled clock | 19 of 19 pass |
| axe-core (wcag2a/2aa/21a/21aa) on all 3 tabs at 320, 390, 768, 1440 | 0 violations (baseline: 2 critical `select-name`) |

Browser behaviour covered: timestamp formatting in Asia/Karachi and America/New_York; stale warning appears by itself with zero extra requests; invalid, missing and future timestamps; refresh preserves input; failed refresh keeps values and time; rapid clicks send one request; 30s ticks cause 0 live-region mutations; no running animations under `prefers-reduced-motion`.

### Before and after (same harness, same mocked data, Chrome only)
The "before" run used the exact file from base commit 825b2a5b, swapped in temporarily on the home page (reverted, not committed).

| Widths 320, 375, 390, 430, 768, 1024, 1440, 1920 | Before | After |
| --- | --- | --- |
| Calculator horizontal overflow | none | none |
| axe violations | 2 critical (`select-name`) at every width tested | 0 |
| Controls under 44px on phones | 8 (smallest 24px high) | 0 |
| First tab button focus ring | missing | present |
| Page JS errors | 0 | 0 |

Trade-off: the calculator is about 104px taller on a 390px phone (409px to 513px) because of the timestamp row and larger tap targets.

Screenshots (not committed): `<scratchpad>/e2e/shots/{before,after}/<width>-<tab>.png`; scripts `evidence.mjs` and `behavior.mjs` in `<scratchpad>/e2e/`.

### Pre-existing issue found (not changed)
Whole-page horizontal overflow at 320 and 375px on the home page exists on the base commit too; it does not come from the calculator.

### Remaining Ticket 1 limitations
- Staleness uses the server `updatedAt` against the device clock. A device clock more than 5 minutes ahead would show the stale warning permanently, even right after Refresh. A fix needs a trusted server time (for example the response `Date` header), which the API layer does not expose today.
- 640px and wider keeps desktop control sizes (at least 24px), so touch tablets such as 768px portrait have targets under 44px.
- Chrome only. Firefox and WebKit not run (not approved to install). No Lighthouse or Core Web Vitals measured.
- Browser tests ran against mocked API data in a dev build; no real backend was used, and the rate values were not compared with live data.
- The Playwright and axe tests live outside the repo (scratch folder); they are not yet part of the project or CI.
- No screen reader was used; announcements were verified through DOM roles and mutation counts only.

## Existing UI test failures (investigated)
The first full run showed 5 failures in 2 files.
- `miniAppBridge.test.tsx` (4 tests): reproduces on the clean base commit. Cause: the test mocked `@/lib/telegram` without `isStaffRole`, which the Mini App page now imports. A test-harness bug, fixed in the test only (mock now keeps the real helpers); no production code changed. 4 of 4 pass.
- `portfolioEdit.test.tsx` (1 test): passes 16 of 16 on the clean base and again on this branch when run alone. It failed only during a full run under heavy CPU load (a concurrent run), so it looks timing-sensitive, not a confirmed race. It has not been proven flake-free.
- The full suite was not re-run end to end after these changes, so it is not claimed to be green.

## Rollback
Revert the commits on this branch or delete the branch. Frontend-only; no schema, API or config change.
