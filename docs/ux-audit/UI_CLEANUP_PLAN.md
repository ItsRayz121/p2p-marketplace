# UI cleanup plan: less visible text, phone-first layout

Started 2026-12-13. Covers the public site, the logged-in app and the admin panel.
Audit: 154 routes at 375, 768 and 1440 px, logged in (super admin) and logged out.

## Goals
1. Less visible text, nothing lost. Explanations move behind icons:
   - `?` what a setting or section does
   - `i` facts (counts, limits, notes, formats, raw config key names)
   - amber `!` a problem next to the setting it affects: what is wrong, how to fix it, and a **Noted** button that hides it until the condition changes (remembered per browser)
   - Each setting keeps a clear label and at most one short line.
2. Organised, phone-first layout: no sideways scroll at 375 px, tables become cards on narrow screens, related settings grouped, long pages in collapsible sections, small number inputs side by side, equal-size buttons, keyboard never covers the focused input.

Rules: UI-only changes keep the same payloads and API calls. Marketing pages (home, about, fees, levels, help) keep their copy visible. Admin dashboard and the 2FA banner stay as they are.

## Shared components (built first, used everywhere)
| Component | Purpose |
|---|---|
| `Hint` (`ui/Hint.tsx`) | `?`, `i`, `!` icon buttons with a tap-to-open popover; `!` has fix text and a Noted button |
| `SettingRow` | label + optional one line + hint + control |
| `FieldGrid` | small inputs side by side (2 per row on phones, 3 to 4 on desktop) |
| `Section` | one accessible collapsible section (`aria-expanded`) replacing per-page copies |
| `ResponsiveTable` | one column list: cards below the breakpoint, a real table above it (admin: cards below 1024 px) |
| `PageHeader` | title + hint + actions; actions drop under the title on phones |
| `ScrollTabs` | tab bars that show a fade when there is more to scroll |
| `ButtonRow` | equal-width buttons |
| Keyboard fix | viewport `interactiveWidget: resizes-content` + scroll the focused field into view |

## Phases (each: build, tests, Playwright at 375/768/1440, then commit and push to main)
| # | Area | Status |
|---|---|---|
| 1 | Shared components, keyboard fix, audit bugs below | done |
| 2 | User app: dashboard, marketplace, trade, orders, wallet, my ads, settings, referral, notifications, KYC, tracker | done |
| 3 | CTM user pages + light pass on public pages | done |
| 4 | Admin shell, page headers, analytics | done |
| 5 | Admin queues: KYC, disputes, appeals, trades, transactions, ad review, ratings, users, user detail | done |
| 6 | Admin gas and finance: gas ops, payment orders, treasury, reconciliation, chains, promotions and codes, affiliates, referrals | done |
| 7 | Admin settings pages: config, settings, logos, announcements, blog editor, tasks, makers, airdrop | done |

## Bugs found in the audit (Phase 1)
- Promotions page renders 675 px wide on a 375 px phone (`sr-only` table in `components/admin/charts/TrendBars.tsx`)
- Referral code overflows its card and hides the Copy button (`app/(platform)/referral/page.tsx`)
- Gas Wallet Activity filters overflow even at 1440 px
- Marketplace "Buy USDT" button cut off at 768 px
- Raw status values shown (`payment_verified`, `created`) in admin
- "1 buy listings" plural (admin CTM / USDT ads)
- `/points` logged out shows "Something went wrong"
- `/account/restricted` logged out spins forever
- Not-found shown as "Something went wrong" (message thread, channel, admin gas wallet)
- Admin config sections not announced to screen readers

## Text to move behind icons (worst first)
Admin config (42 paragraphs, 24 full-width number inputs, raw flag names, inline warning emoji), Promotions, Gas Chains, Platform Revenue, Promo Giveaways, Logos, Announcements and Share & Earn (help under every field), Treasury warnings, Deposits "detection health" box, Free Gas warning box, Makers (box repeats the OFF chip), Notifications, intros with raw flag names on Affiliates / Promo Codes / Free-Gas Codes / Referrals, user Tracker, Referral, KYC, Wallet, Settings.

## Layout problems (worst first)
- Tables scrolling sideways on phones: Disputes, CTM Disputes, Audit Log, Payment Orders, Instant Buy, Flagged, Gas Chains, Chains, Logos, CTM Tokens/Trades, Analytics Top Traders; 19 admin tables still scroll at 768 px
- Squeezed headers (intro one word per line): Exchange Accounts, Promo Codes, Free-Gas Codes, Gas Referrals, Reconciliation, Support, Tasks, CTM Featured Tokens, My Listings
- Tab/filter bars scrolling without a cue: user detail (1071 px), notifications filters, marketing sub-nav (7 pages), affiliates, tasks, referrals, KYC, appeals, gas requests
- Cut off: appeals cards, blog Edit/Delete, support "Merge duplicates", transactions user filter, gas chain inputs, logos input, platform revenue wallet field
- Truncated text with no way to read it: dashboard notifications, ratings, announcements, giveaway links, marketplace trader names

## Progress log
- 2026-12-13: audit done, plan approved.
- 2026-12-13: Phase 1 landed. Shared components in `frontend/src/components/ui/` (Hint, PageHeader, Section, SettingRow + FieldGrid + ButtonRow, ResponsiveTable, ScrollTabs), `humanize()` in `lib/fmt.ts`, keyboard fix (`lib/keepFocusVisible.ts` + viewport). All audit bugs above fixed; admin config sections now use `Section`. Remaining raw statuses not caught by the sweep (CTM trades, gas overview, review inbox) get fixed with their pages in phases 5 and 6.
- 2026-12-13: Phase 2 landed. Wallet, settings, active hours, referral, affiliate, giveaways, push, KYC and tracker explanations moved behind ?, i and ! icons (tracker privacy promises stay visible on purpose; trade-room safety warnings stay visible on purpose). My Ads shows cards below 1024 px; portfolio transaction history and earlier-entries tables are cards on phones. KYC Level 2 card shows the configured daily limit instead of a fixed PKR 200,000. Full names, emails and addresses that truncate now show in full on hover/long-press. Left for later: TokenDetail entries table (inline edit history rows) and Excluded trades table (select-all header) still scroll inside their own box on phones.
- 2026-12-13: Phase 3 landed. CTM user pages already met the rules (no hidden-text candidates, no sideways scroll at any width; verified 10 CTM pages and 7 public pages at 375/768/1440). Levels "Rank perks" table (30 px too wide on phones) is now cards on phones. Marketing copy left visible as agreed.
- 2026-12-13: Phase 4 landed. 47 admin page headers use the shared PageHeader: 27 long intros (including raw feature-switch names) moved behind a ? icon, 20 short or live lines (counts, status) kept as the one subtitle. Admin dashboard and 2FA banner untouched as agreed. Tab bars on Promotions, Affiliates, Tasks, Settings and User detail use ScrollTabs (edge fade, active tab scrolled into view).
- 2026-12-13: Phase 5 landed. Every admin table (all phases) now restacks into labelled cards below 1024 px through `.admin-tables` CSS + `AdminTableLabels` (labels copied from column headers; markup and handlers unchanged; opt out with `data-no-stack`). Admin dropdowns can no longer push past the screen. Appeals card header and Support header buttons wrap on phones. Transactions summary note moved behind an i icon. Verification now also measures the admin scroll column: 222 admin page/width checks, all pass after these fixes.
- 2026-12-13: Phase 6 landed. Platform Revenue: three explanation blocks and the "How it works" box folded into ? / i icons. Platform Wallet: Notes panel into the header i icon; legacy wallet mode is an amber ! with the fix and "Noted". Gas Chains and Promotions section notes behind ? icons. Free Gas real-funds warning kept visible on purpose (shown right before a money-moving action).
- 2026-12-13: Phase 7 landed. Config: every field explanation, 17 switch descriptions (with their raw setting names) and 6 section intros are behind ? icons; the four "moves real money" warnings are amber ! icons with a short amber line kept visible; 22 number inputs sit side by side in grids (2 per row on phones). 79 config hints verified to open at 375/768/1440. Makers: the box repeating the OFF chip became an i icon. Logos and Share & Earn settings help moved behind icons.
- 2026-12-13: Follow-ups closed. TokenDetail entries and Excluded trades now show labelled cards below 1024 px (the wallet column is too narrow for their 7 to 9 columns even at 768). Excluded trades on phones: select-all is a labelled checkbox above the cards; each card keeps its own checkbox and Record button. Earlier-entries table mutes quantity and amount of voided rows again. Config: two FieldGrids were nested inside a second 2-column grid and squeezed to a quarter width; fixed. Gas chains non-EVM panel says which coin to fund again. Gas wallet page shows Not found only for a 404, not for a permission error. Verified at 375/768/1440: no page or in-box sideways scroll, Remove/Record/select still work.
