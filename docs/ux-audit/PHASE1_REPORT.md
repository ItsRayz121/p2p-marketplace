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

---

# Ticket 2: mobile market tables (`/markets`)

Files: `frontend/src/components/markets/MarketsTable.tsx`, `frontend/src/lib/marketsMeta.ts` (new, pure helpers), `frontend/src/lib/api.ts` (one signature: `marketsApi.getOverview` now accepts an optional `signal`), tests `frontend/tests/ui/marketsMeta.test.ts` and `marketsTable.test.tsx`.
No price, volume or change calculation, backend contract, polling cadence, wallet or transaction logic was touched. Default row order is the server order.

## What changed
- Search is labelled and has a 44px clear button (focus returns to the field). Filters All / Tokens / Gas with counts. Sort by total volume, last price (PKR) or 24h change, with a direction toggle; default order is untouched.
- Filtering uses the API's explicit `kind` field only. Decision for the owner: USDT is grouped under Tokens (it is a tradable token); Gas rows are the Gas Fee native tokens.
- Sorting is stable; missing or invalid values (null, non-numeric, negative volume, non-finite) always sort last in both directions. 24h change sorts on RupChain's own change only; the global-reference fallback shown in some cells is a different method and is not sorted on.
- Mobile card: labelled "Buy avg / Sell avg" aligned right, "Price: <source>" (trades, listings, external market price), larger (11px) provenance labels, and one activity line: "Total vol PKR 9.2M · 38 trades · Last trade 2 h ago". Volume and trade count are all-time totals and are labelled "Total". Missing parts are omitted, never invented. Gas rows say "Price updated x min ago" (their timestamp is a price update, not a trade). Zero-trade tokens say "No completed trades yet".
- Freshness: "Price snapshot HH:MM (x min ago)" is the server snapshot time; "last checked HH:MM" appears only after a successful re-check by this page. A failed poll keeps the last rows, shows "Couldn't refresh...", and does not touch either time. Over 5 minutes old (re-evaluated every 30s) shows "These prices may be out of date."
- Announcements: the warning region changes only when the state changes; the result count is announced once after typing pauses; time ticks and polls never touch a live region.

## Bugs found and fixed along the way
1. **Hydration mismatch (confirmed in the original).** The baseline logged "Hydration failed because the server rendered text didn't match the client" at 4 of 9 widths (viewer in New York, server in Karachi), because the cached server render formatted "Updated HH:MM" in the server timezone. Clock-dependent text is now rendered only after mount: 0 hydration errors at all widths.
2. **Poll could report success from cache.** `apiRequest` serves `/markets/overview` from a stale-while-revalidate cache (20s TTL, up to 100s stale) and swallows background errors, so a poll could "succeed" while the network was down and wrongly reset "last checked". Polls now pass an `AbortSignal`, which forces a real request (same cadence), and in-flight polls abort on unmount. The calculator endpoint is not in that cache, so Ticket 1 is unaffected.
3. **Contrast.** New text initially reused `text-text-muted` (2.5:1 on white) and added axe nodes. New and enlarged labels use `text-text-secondary` instead (axe contrast nodes at 390px: 40 before, 29 after).

## Test results
| Check | Result |
| --- | --- |
| New unit/component tests (47 incl. calculator) | 47 of 47 pass |
| `tsc --noEmit`, ESLint on changed files | pass |
| Chrome behaviour suite, mock backend, controlled clock | 42 of 42 pass |
| Full UI suite, idle machine (after Ticket 2) | 33 files, 485 passed, 14 skipped, 0 failed |

Browser suite covers: default order, URL unchanged, hydration with a different viewer timezone, search by name and symbol, clear, filters, filter+search, empty state and clear-all, sort in both directions with missing values last, sort+filter, card honesty for USDT, gas, invalid values, zero trades, all-null rows and huge numbers, snapshot time, failed poll, recovery, malformed response, stale-by-itself with healthy polls (older snapshot not adopted), live-region silence, one settled announcement, 44px targets, reduced motion, keyboard operation.

## Before and after (same harness and mock data, Chrome only)
| 320 to 1920px (9 widths) | Before | After |
| --- | --- | --- |
| Page or card horizontal overflow | none | none |
| Hydration page errors | 4 of 9 widths | 0 |
| Controls under 44px below 640px | 1 (search, 36px) | 0 |
| Controls from 640px up | 36px | 36px (desktop sizing kept) |
| Desktop column positions (1440px) | baseline | identical |
| Average card height | 148 / 68 px (phone / desktop) | 149 / 69 px |
| List starts at (390px) | 321px | 455px (new search/filter/sort/freshness block) |
| axe violations | 1 rule (color-contrast, 40 nodes) | same rule, 29 nodes, none from new text |
| Focus ring on tab stops | present | present |

Screenshots (not committed): `<scratchpad>/e2e/shots/markets-before|markets-after/<width>.png`; scripts in `<scratchpad>/e2e/`.

## Remaining limitations (recorded, not fixed here)
- Whole-page horizontal overflow at 320 and 375px on the home page (base commit; not on `/markets`).
- Calculator and markets controls keep desktop sizes from 640px, so touch tablets have targets under 44px.
- Device clock skew: staleness compares the server timestamp with the device clock (a device more than 5 minutes ahead would show the stale warning even right after a good check). Needs a trusted server time such as the response `Date` header.
- Browser coverage is Chrome only, with mocked data; Firefox, WebKit, Lighthouse, real devices and screen readers were not run. Desktop cards do not show the new volume/activity line (mobile only).
- `text-text-muted` (`#94a3b8`) fails WCAG AA contrast sitewide (2.5:1); 29 existing nodes on `/markets` still do. Needs a design-token decision.
- Page copy on `/markets` and in its metadata says "Live" and "Real-time" and "updated continuously"; given the freshness states above, the owner may want that wording softened (copy not changed).
- Dev-only: the app's CSP blocks a `localhost:3001/api/v1/logos` call in dev; not investigated.
- Test instability: in two earlier full runs under CPU load, 6 and 5 tests timed out at the 5s default (different files each time: customToken, formServerContract, guestTracker, portfolioPhase3, portfolioEdit). With a 60s timeout 5 of 6 passed. `guestTracker` "encrypted backup" passed and failed on identical code (it waits 1s on a slow key derivation). The final full run on an idle machine was green, so the suite is timing-sensitive on this machine, not proven flake-free.
- `miniAppBridge` (4 tests) was a stale mock on the base commit; fixed in `be9c1112`, passes.
- Nothing was pushed, merged or deployed.

## Rollback
Revert the Ticket 2 commit (frontend only; no schema, API contract or config change).

---

# Ticket 3: offer comparison cards (home "Top Offers")

Files: `frontend/src/app/_components/home/TopAdsSection.tsx` (USDT card and community-token card), `frontend/src/lib/offerMeta.ts` (new, pure helpers), tests `frontend/tests/ui/offerMeta.test.ts` and `topAdsSection.test.tsx`.
No price, fee, order or wallet logic, backend contract, or fetch behaviour was changed. The marketplace list (`/marketplace`) was not touched (it already shows these fields).

## What changed
- **Accuracy bug fixed:** the USDT card labelled the ad's min/max as "Limit: PKR 10 – 5,000". The backend validates these in USDT (`ad.bid.service.ts`: "Minimum order is X USDT"), so the card now says "10 – 5,000 USDT". Community-token limits really are PKR and stay PKR.
- Available quantity added to both cards ("Available:" when the trader sells, "Wanted:" when the trader buys).
- Unambiguous direction: "Trader sells" / "Trader buys" badge (was "Selling"/"Buying"), CTA is the visitor's action ("Buy USDT" / "Sell USDT"), green/blue accent matching the marketplace list.
- CTAs link to the specific offer (`/marketplace/listings/<id>`, `/ctm/listings/<id>`) instead of the generic list. The CTA has an accessible name with trader and price.
- Honest states: Sold out, Trader offline, Trader unavailable (maker bond) replace the CTA with a non-link label, same precedence as the marketplace list. Missing or invalid price/limits are omitted ("Price unavailable"), never shown as NaN.
- Trust: a trader with no trades shows "New trader" instead of a red "0%". Stats get a spoken summary.
- Numbers use the en-US locale so the server render and the browser agree.
- Accessibility: completion % and direction badge use AA-contrast colours; section tabs have `aria-pressed`; phone controls at least 44px (desktop sizes unchanged from 640px).
- Long trader names no longer stretch the card past the viewport (`min-w-0`; this also removed page overflow at 390 and 430px in the test data).
- No spread figure was added: ads carry no reference price, and one must not be invented.

## Test results
| Check | Result |
| --- | --- |
| `tsc --noEmit`, ESLint on changed files | pass |
| New tests (helpers 17, cards 8; 55 with Ticket 1 and 2 tests) | all pass |
| Full UI suite | 2 runs, each had 1 to 2 timeouts in different files (portfolio, guestTracker); both files pass 33 of 33 alone. Same load-induced timing issue as before; not a regression |
| Chrome, mocked backend (SSR and client), viewer in en-PK / Asia/Karachi | 0 hydration errors, 0 page errors, 0 card overflow at 9 widths |

## Before and after (same harness, same mock data, Chrome only)
| | Before | After |
| --- | --- | --- |
| Controls under 44px below 640px | 8 | 0 |
| axe colour-contrast nodes in the section (390px, USDT tab) | 28 | 5 (all shared components: "Gold" badge, avatar initials) |
| Limit unit shown for USDT ads | PKR (wrong) | USDT |
| Card height at 390px | 216 | 242 (new "Available" line) |
| Page overflow at 390 and 430px with a very long trader name | yes | no |

Screenshots (not committed): `<scratchpad>/e2e/shots/offers-before|offers-after/<width>-<tab>.png`.

## Remaining limitations
- Page overflow at 320 and 375px comes from the site header (344px), not these cards; unchanged.
- Shared `BadgeChip` ("Gold") and avatar initials still fail AA contrast; they are shared components used sitewide, not changed here.
- Desktop (640px and up) keeps the existing control sizes (about 38px), so touch tablets still have targets under 44px.
- Chrome only, mocked data, no screen reader, no Lighthouse. The marketplace list page was not changed or re-tested.

## Rollback
Revert the Ticket 3 commit (frontend only).
