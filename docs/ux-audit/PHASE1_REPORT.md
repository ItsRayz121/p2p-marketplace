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
| New tests (25 in 2 files; 55 with the Ticket 1 and 2 tests) | all pass |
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

---

# Ticket 4 and follow-on work: live-update discipline and remaining UX fixes

All work is local on `ux/rupchain-ux-pack-phase1`; nothing is pushed, merged or deployed. No backend, prisma, wallet, gas, fee or env file was changed (verified from the cumulative diff).

## Ticket 4: live-update discipline (`/marketplace`)
Files: `frontend/src/app/(platform)/marketplace/page.tsx`, `frontend/src/lib/listLive.ts`, `frontend/src/components/marketplace/ListingsLiveStatus.tsx`, test `frontend/tests/ui/listLive.test.tsx`.
- **Bug, error never cleared:** `setError(null)` was never called, so after one failed fetch (including the window-focus refetch) the whole list was replaced by an error screen and stayed that way after recovery.
- **Bug, rows lost:** polls, focus refetches and the banner Retry replaced the list with page 1 while the page counter stayed ahead, so rows added by "Load more" vanished and the next "Load more" skipped results. They now keep the extra rows.
- A failed poll no longer toasts every 30 seconds. A persistent banner appears instead (offline / failed / stale after 90 s), with Retry. Only the fixed sentence is in a polite live region, so ticks never re-announce.
- "Checked N min ago" is rendered only after mount (the page is server-rendered), and is a client check time, never labelled "updated" or "live".
- A response for a previous filter is ignored; if a refresh fails on a different filter, no old rows are shown as current.
- A 700 ms muted highlight appears only on rows whose price or available amount really changed (not on new rows); it is static under reduced motion.
- Browser check (Chrome, mocked API, fake timers): 26 of 26. The original page failed the same script (poll collapsed 25 rows to 20, no freshness, no highlight).

## Other fixes
| Area | Fix | Commit |
| --- | --- | --- |
| Header overflow | Marketing header no longer overflows at 320 and 375 px (scroll width equals viewport at every tested width); 44 px phone targets | `61cedaba` |
| Contrast | Silver, Gold, Diamond chips, avatar initials, default Badge, offer labels; marketplace rows and online-status text (all new pairs at least 5:1, computed) | `cc1c3cd9`, `3cc8ba38` |
| KYC page | Removed an invented "Avg Review Time ~8 Hours" (no data source); the "PKR 200,000" Level 2 limit now comes from the admin config and is omitted if unavailable | `95b5d092` |
| Orders | Same never-clearing error bug; failed "Load more" keeps orders; desktop rows reachable by keyboard; `aria-pressed` and 44 px phone targets | `f8b92f46` |
| Marketplace filters | Two selects had no accessible name (axe critical); min/max inputs were labelled PKR but the backend compares them with the ads' USDT limits, so they now say USDT | `29c09ed8` |
| Interactions | 160 ms offer-card hover/focus feedback, 180 ms tab transition, both off under reduced motion | `a4326699`, `acbbba31` |
| Test harness | Intermittent timeouts: 20 s test timeout, 5 s `waitFor` ceiling, one spare core | `c86ca72b` |

## Test-suite instability: root cause
Failures hit a different test in each full run and passed alone. At the time, several Playwright runs from other projects (Veterinary Medicine, qa-starter, a Firefox probe) were active on the same 4-core machine. The 5 s default test timeout and Testing Library's 1 s `waitFor` default were too tight under that load. Harness-only change, no production code. After it, the previously failing files passed under the same load and the final full run was green; one green full run is not proof the suite can never flake.

## Final audit results
| Check | Result |
| --- | --- |
| Full UI suite | 38 files, 531 passed, 14 skipped, 0 failed |
| The 14 skipped | All in `portfolioMigration.test.tsx`, deliberately `describe.skip` since commit `c63d3615` (backup-import dialog hidden, unreachable from the UI); not a live workflow |
| `tsc --noEmit` | pass |
| Production build (`next build`, dummy API hosts, no real backend contacted) | succeeds, 132 of 132 pages, 103 kB shared first-load JS; `/marketplace` 154 kB, `/markets` 141 kB, `/orders` 141 kB, `/kyc` 150 kB |
| Chrome 157, Firefox 159, WebKit 27, production build, mocked API: `/`, `/markets`, `/marketplace` at 320, 375, 390, 430, 768, 1024, 1440, 1920 (+390 with reduced motion) | no horizontal overflow, no hydration or page errors, correct content, no running animations under reduced motion, no focus stop without a ring (Chrome keyboard run) |
| axe, Chrome | marketplace `select-name` fixed (2 to 0); marketplace contrast 201 to 101 nodes at 390 px before the last contrast commit; home 37 and markets 5 contrast nodes remain (shared `text-text-muted`) |
| Last contrast commit (`3cc8ba38`) | verified by colour-ratio calculation and typecheck, NOT by a fresh browser run (the production build and audit were made one commit earlier) |

## Remaining unresolved
- Sitewide `text-text-muted` (`#94a3b8`, 2.5:1) still fails AA wherever used outside the files fixed above (home sections, markets rows, footer, navbar). Needs a design-token decision.
- Marketplace min/max filter semantics: the labels now say USDT, but the filter compares them with ad order limits (an ad is kept if its minimum is at most the typed minimum). Converting PKR to USDT would be a contract/financial-logic change and was not done.
- Touch tablets (640 to 1023 px) keep desktop control sizes (about 38 px).
- Shared Footer social icons (32 px), platform Navbar logo/theme/Register (32 to 40 px) are below 44 px; footer links are about 20 px high.
- The marketing header has no mobile menu (its nav links are `hidden md:flex`), so guests on phones cannot reach Marketplace, Community Tokens, Gas or Community from the header. Not built: it is new navigation, not a fix.
- Gas flow copy states "usually 30 to 60 minutes" review times and the KYC page promises "priority customer support" and "featured trader eligibility": operator or product claims that cannot be verified from code. Owner should confirm. The gas flow itself was deliberately not touched.
- Production backend latency, real data and real devices were not tested; all browser runs used mocked data. Safari (real), screen readers and Lighthouse were not run.
- Dev-only: the app CSP blocks `http://localhost:3001/api/v1/logos` in development.
- Backlog items not implemented: "Gas fee estimation UX" (real payments; hard rule against double delivery), "Dispute and receipt discoverability" beyond the orders list fixes (workflow-adjacent, needs owner direction), "Secure finance release QA" (backend and security test work needing a database).
- Device-clock skew and the missing trusted server time remain as recorded in Ticket 1.

## Rollback
Each commit is independent and frontend only; revert individually, or delete the branch.

---

# Round 3: contrast tokens, mobile menu, unsupported claims, verification

Local only on `ux/rupchain-ux-pack-phase1` (21 commits since `825b2a5b`; an earlier note said 18, the correct count was 16 at that point). Nothing pushed, merged or deployed. Only frontend and docs files changed.

## What changed
| Area | Change | Commit |
| --- | --- | --- |
| Shared muted text | `--color-text-muted` light #94a3b8 (2.5:1) to #5d6d84; dark #64748b (3.1:1) to #a3b2c5; dark secondary raised to #cbd5e1 so muted stays dimmer. Every text token is at least 4.5:1 on canvas, surface and surface-alt in both themes. Test recomputes ratios from globals.css | b75ee3d3 |
| Rendered failures the calculation missed | Mobile marketplace Buy/Sell buttons were still green-600 (3.29:1); navbar active link 4.48:1 light, 2.58:1 dark | b75ee3d3 |
| Status text | text-primary/success/warning/danger remapped per theme (fills and buttons unchanged); levels, home and tier shades moved to AA | 564ef89e |
| Mobile menu | Disclosure menu under 768px, existing four routes only; aria-expanded/controls, Escape returns focus, focus enters first link, outside press, tab-out and navigation close it, aria-current, 44px targets, 200ms opacity/translate, off under reduced motion; Log In moves into the menu under 420px. Auth untouched | 754e19e6, 564ef89e, cb275281 |
| Unsupported claims | Removed priority support, featured-trader eligibility, faster badge progression, trust-score boost, 1-2 day KYC review, 30-60 min gas review, hard-coded daily limits on the KYC page, "all traders are verified", and "instant" wording for manually reviewed PKR gas orders (copy and SEO metadata). Guard test lists the phrases | b0197963 |

## Verification (production build with dummy API hosts, mocked /api/v1, no real backend contacted)
| Check | Result |
| --- | --- |
| Rendered axe color-contrast, light and dark, 9 public pages at 390 and 1440 (Chrome) | 528 violating nodes before, 0 after. Firefox 0, WebKit 0 (WebKit on 8 pages at 390) |
| axe not decidable (gradients, star/emoji glyphs, bottom-nav overlap) | counted separately, NOT passes: up to 37 nodes per page (avatar gradients, rating glyphs) |
| Matrix: /, /markets, /marketplace at 320, 360, 375, 390, 430, 768, 1024, 1440, 1920 and 390 reduced motion | Chrome 157, Firefox 159, WebKit 27: 30 cases each, no overflow, hydration or page errors, correct content, no animation under reduced motion |
| axe, all WCAG A/AA rules, Chrome, 390 and 1440 | 0 violations on the three pages |
| Keyboard, marketplace | every tab stop has a visible focus ring |
| Mobile menu, 9 widths x 3 browsers (about 140 checks per browser) | all pass after two real bugs were fixed (see below) |
| Marketplace live-update script on the production build | 26 of 26 |

## Bugs the browser found that unit tests and calculations did not
- Header overflowed at 390px once the menu button was added (Log In and the button did not fit). Log In now lives in the menu under 420px.
- Focus did not move into the opened menu: the panel is hidden for its first frame (a visibility transition, and with the global reduced-motion rule). Visibility now changes instantly on open and focus is retried for up to ten frames.
- Marketplace row buttons were still failing contrast although an earlier commit claimed to fix them; found only by the rendered run.

## Test-run notes
- During this round the machine sat at 100% CPU from other projects (Lighthouse, Playwright). Several browser runs failed on timeouts and stalled frames, including a screenshot that never completed; they passed with 150 s timeouts. These were load effects, not page defects. An intermittent "two header buttons on /blog" appeared only at DOMContentLoaded under load; the fully loaded page has exactly one (consistent with Next streaming templates, not proven).
- The claims-guard test initially re-read the whole source tree per case and timed out once under load; it now reads once (77 ms).
- Lint: 19 errors, all react/no-unescaped-entities or no-explicit-any in files and lines this work did not touch.

## Phase 7 (GitHub review and staging): NOT executed, blocked on verification
- No GitHub Actions workflows exist in the repo, so there is no CI to run.
- The gh login on this PC (ItsRayz11) has READ permission only on ItsRayz121/p2p-marketplace, so a draft PR cannot be created from it.
- The Vercel CLI here is logged in to a different team that contains unrelated projects; RupChain's Vercel project (itsrayz121s-projects) is not reachable, so what a Preview deployment would use for NEXT_PUBLIC_API_URL and secrets cannot be inspected. Vercel creates previews for pushed branches by default, and the production API is api.rupchain.com, so isolation cannot be confirmed.
- Railway: the backend service tracks only main (checked read-only), so a branch push would not deploy it.
- Pushable diff scan: 45 files, only frontend/ and docs/, no env, key or database files, no secret-like strings; 03_RupChain stays untracked.
