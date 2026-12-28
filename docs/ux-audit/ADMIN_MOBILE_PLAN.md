# Admin panel: compact mobile layout (requested 2026-12-28)

**Status: DONE 2026-12-28. All 7 phases built, checked and pushed, then cross-checked together.**
Tick a box only after it is checked in a browser. To resume: read this file, do the first unticked item.
`S12` = screenshot 12 of 84, kept outside git in
`~/.claude/projects/c--Users-o-b-Documents-Projects-RupChain/admin-mobile-screens/`.

## Goal
On a phone each record takes 2 lines (3 at most), looks like a tidy table, and shows no explanatory text
until the `?` is tapped. Phones come first. Desktop changes only where they clearly help.

## House rules (apply to every item, and to admin pages not in a screenshot)
- R1 Explanations go in a `?` beside the title or label. No loose help text. Real warnings keep one short visible line.
- R2 A list row is 2 lines: name + status + action on line 1, labelled values on line 2. 3 lines only if it cannot fit.
- R3 Names, trade IDs, order refs and tx hashes are links. No separate "Full profile" and no email under a clickable name.
- R4 Badges, dates, codes and IDs never wrap. Long lists show the first value and the rest in `?`.
- R5 EVM/TRON addresses show in full on one line with a copy icon. 64-character Aptos/SUI addresses and tx hashes would
  need about 8px text on a phone, so they are shortened in the middle, with copy and tap-to-see-all.
- R6 Sections with no data or not enough data start collapsed.
- R7 Date fields use one shared component: visible border, "From"/"To" text when empty, never overlapping.
- R8 Buttons, tabs and filters in a row are equal width. No sideways scrolling.
- R9 User photo (or initial) next to the name wherever a user is shown.
- R10 No raw JSON, database IDs or snake_case on screen.

## Phase 1: shared parts
- [x] 1.1 `DateField` / date range (R7). iPhones draw an empty date input as a blank box wider than its column; 20+ places use one.
      Replace in: trades, transactions, wallet activity, payment orders, platform revenue, gas analytics, insights,
      task review, promo/free codes, giveaways, moderation, portfolio, community giveaways (S7 S21 S40 S48 S49 S64 S74)
- [x] 1.2 Two-line record row, replacing the 3-column card in `.admin-tables` page by page
- [x] 1.3 Compact label/value line, address/hash line with copy (R5), user chip with photo (R9)
- [x] 1.4 Collapse-when-empty using `Section` (R6)

## Phase 2: gas and money
- [x] 2.1 Gas orders list: 2 lines (S21 S64)
- [x] 2.2 Gas order detail: one line per field; chain, price, method on one line; "Delivery" + "Destination" become one
      "Destination" field; from wallet and payment tx on one line with copy (S32 S39)
- [x] 2.3 Expired order: title + `?` + Mark payment received + Cancel on compact lines (S39)
- [x] 2.4 Cancel order: explanation in `?`; pick a ready-made reason, or "Add another reason" for free text (S38)
- [x] 2.5 Wallet activity: type + time on line 1; coin/chain logo + amount; From, To, Tx as table lines; equal filters (S48 S56)
- [x] 2.6 Transactions in/out: 2 lines, user linked (S33)
- [x] 2.7 Payout wallets: name + `?` + Add/Change button; input appears only after tapping; address below; "Not set" as an
      alert icon with short text (S27)
- [x] 2.8 Withdraw from hot wallet: "Nothing available" in `?` beside the title (S27)
- [x] 2.9 Withdrawal history: network + amount, then tx + to with copy; no "(BEP20)" wrap (S34)
- [x] 2.10 Daily fees: collapsed when empty, text in `?`. Fee history: token/network/search on row 1, two equal dates on row 2,
      records in 2 lines (S40)
- [x] 2.11 Profitability: dates and Refresh no longer overlap; "-$8.67" instead of "$-8.67" (S74)
- [x] 2.12 Hot wallets: shorter paused banner, equal buttons, badges do not wrap (S13)
- [x] 2.13 RPC connectivity: status, block, latency, delivery on one line (S31)
- [x] 2.14 Token diagnostics: intro in `?`; each token a small table; "inactive/hidden" said once, not three times (S22)
- [x] 2.15 Gas chains: compact cards; official Bitcoin logo instead of "BI" (S28)
- [x] 2.16 Deposit chains: all details in 2 lines with equal small boxes, Tokens/Disable beside the name (S9)
- [x] 2.17 Add blockchain: templates all on one line; every bracketed note in `?`, including "Also add to Gas section" (S6 S17)
- [x] 2.18 Free gas delivery: warning text in `?`, one short "Sends real funds" line stays because it spends money (S10)

## Phase 3: trades, markets, disputes
- [x] 3.1 USDT trades: "buyer -> seller", coin, amount, status, date in 2-3 lines; full trade ID (S7 S49)
- [x] 3.2 CTM trades: same layout, View on line 1 (S52)
- [x] 3.3 CTM marketplace: Buy/Sell halves match the selects below; listing in 2 lines, created date beside the token; first payment
      method + `?` for the rest (S29 S35)
- [x] 3.4 USDT marketplace: same equal tabs, light tidy only, owner is mostly happy with it (S42)
- [x] 3.5 Disputes: five filters on an equal 3-column grid with search in the last cell(s); case number links to the case; reviewer
      takes the View spot; reason/messages/duration in `?`; status on one line; Opened + Resolved compact (S57 S65)
- [x] 3.6 Trade detail: cancel reason short on one line + `?`; chat shows names, not IDs (S75)
- [x] 3.7 CTM tokens: name, listing, Edit, Delist on line 1; status, risk, trades on line 2 (S50)
- [x] 3.8 Token requests: description as a clean paragraph; small table with author (link, no email), date, website icon,
      evidence icon; better request form on the user side (S41 S51)
- [x] 3.9 Maker applications: all help lines in `?` (S36 S43)
- [x] 3.10 Ad review: compact; "Pay with" shows a raw ID, show the method name (S30 S82)

## Phase 4: people
- [x] 4.1 Users list: photo everywhere, values exactly under their labels, 2 lines (S55)
- [x] 4.2 User header: name + flag + last seen; email; role/KYC/merchant/level, 3 lines. Joined/IP/country/ref in 2 lines (S70)
- [x] 4.3 Moderation: Suspend, Ban, Review, Reset trust in one row; hold and feature-limit text in `?` (S80 S81)
- [x] 4.4 User disputes tab: one line each, full trade ID linked (S76)
- [x] 4.5 User notifications tab: 2 lines, tap for the full text (S78)
- [x] 4.6 KYC queue: 2 lines, status on one line (S47)
- [x] 4.7 Scammer list + linked accounts: no email line, reason/since in `?` (S37 S46 S63)
- [x] 4.8 Audit log: 2 lines, readable action names, no email (S73)
- [x] 4.9 Admin notifications: one title line + one short line, category and date beside the title, same height as Go; tap for
      full text (S60 S61 S71 S72)
- [x] 4.10 Referred users: no email, trades moved up, 2 lines (S68)
- [x] 4.11 Top inviters: 2 lines: name, KYC, invited, Chain / code (S1)
- [x] 4.12 Referral branch: both help texts in one `?` beside "Top-level inviters" (S3)
- [x] 4.13 Affiliate applications: name opens the profile, no email or "Full profile"; code small; margin/min discount/links as a
      small table (S4 S5)
- [x] 4.14 Affiliates roster: code and caps each on one line (S25)
- [x] 4.15 Affiliate performance: definitions in `?`; 2 lines, 3 at most; hide the meaningless "24400%" sign-up rate (S19)
- [x] 4.16 Affiliate detail: order ref on one line + copy; history as readable text ("Telegram verified"), not JSON (S2)
- [x] 4.17 Payouts: one short line + `?` (S8)
- [x] 4.18 Program settings: 4 tiers as a 2x2 grid; tier text and fraud hold in one line + `?` (S12)

## Phase 5: promotions, content, settings, dashboards
- [x] 5.1 Programs: small equal boxes, funding text in `?` (S53 S67)
- [x] 5.2 Campaign contribution, Best and lowest: text in `?`, collapsed when data is short (S44 S66 S67)
- [x] 5.3 Promo codes: code + copy + status + offer ("50% first, then 10%") on top; rest in 3-4 lines; no repeated code (S11)
- [x] 5.4 Giveaways: Draw winners at the top right; Copy all addresses on the counts line (S15 S20)
- [x] 5.5 Blog: "What people search for" + `?` + Find topics on one line (S24)
- [x] 5.6 Token drafts result: "15 articles updated" + expandable tidy list (S23)
- [x] 5.7 Logos: logo, type, slug, Edit, Delete on one line; help in `?` (S58 S69)
- [x] 5.8 Security: Change password and Two-factor collapsed by default, text in `?` (S59)
- [x] 5.9 Connections: account name + unlink icon + plus icon; email behind a plus icon (S54, with 6.4)
- [x] 5.10 Dashboard: status and "last updated" in `?` beside the greeting; gas wallet activity in 2 lines (S77 S79).
      Period buttons stay beside "At a glance", because they change only those cards
- [x] 5.11 Analytics: refresh icon beside 12 Months; subtitle in `?`; trade volume as boxes, two per row (S83 S84)
- [x] 5.12 Listing interest: collapse empty boxes (S14, no request, R6 only)
- [x] 5.13 User home card: greeting, KYC and level on one line, volume and daily limit moved up (S26)

## Phase 6: new behaviour (backend)
- [x] 6.1 **X post checks: twitterapi.io closed for good on 2026-12-19** (its API answers 410). RupChain supports only that one.
      Add a provider picker with a separately encrypted key each and the existing Test connection. Candidates from the Twitter
      Automation project: official X API, SocialData, GetXAPI, TwitterAPIs, TweetAPI, TwexAPI. That project only reads timelines
      and has tried none with a live key. RupChain needs post by id, profile bio and "does A follow B": list only providers whose
      docs cover those, and mark anything not tested live. Help text in `?` (S18)
- [x] 6.2 Unusual addresses: detect repeated patterns, zero/burn addresses and our own wallets, in the gas form and on the server;
      show a flag to admins on the order and in the scammer list. 0xcdcd... passes today because only the shape is checked (S32)
- [x] 6.3 Automatic "Verified on-chain": check once, save the result, show a badge, warn on mismatch or lookalike (poisoning)
      addresses. Today it is a manual button for EVM chains only. No checks on every page view, and none through Alchemy
      (monthly quota already used up) (S48 S56)
- [x] 6.4 More than one Telegram for admin alerts (one per account today). Needs a table, confirmation in the bot, unlink (S54)
- [x] 6.5 "RupChain Official" in Messages, as a fourth announcement channel. One stored copy read by everyone, not one row per
      user (S62)
- [x] 6.6 Delivery hash guard: refuse our own wallet address as a tx hash. Order GF-20261213-3AB833916F92 has the Aptos hot wallet
      address saved as its delivery hash, which is why reconciliation reports it repeatedly (S60). The owner must supply the real hash
- [x] 6.7 One-click Announce for tasks, giveaways and promo codes, linked from their admin pages
- [x] 6.8 Security gaps still open from the gas hack

## Phase 7: final sweep
- [x] 7.1 Apply R1-R10 to admin pages without a screenshot
- [x] 7.2 Desktop: only changes that clearly help
- [x] 7.3 Every admin page at 375, 768, 1440 px, light and dark; check on an iPhone for date fields
- [x] 7.4 Go through S1-S84 one by one against the result

Every phase: typecheck, lint, tests, build, browser check, then update this file.

## Already done
- S16 S45 "Enter the amount as a plain number" on the record form: fixed and pushed in 496585f2, after those screenshots.

## Owner's decisions (2026-12-28)
1. Unusual addresses: block obvious fakes, warn on doubtful ones, and alert admins too.
2. Extra Telegram accounts: full admin access (sign-in as well as alerts). Linking one must need the password and 2FA.
3. Email: both icons, one to replace it and one to add another.
4. Official inbox: chosen per announcement, read-only or replies allowed.
5. New: one-click "Announce" for ready-made things (tasks, giveaways, promo codes), prefilled, to any channel (item 6.7).
6. Work through all 7 phases without asking; after each: check, fix, commit, push to main. Then one in-depth check of
   everything, commit, push. Also close the security gaps left from the December 2026 gas hack (item 6.8).

## Log
- 2026-12-28 Plan written.
- 2026-12-28 Phases 1 and 2 done. Shared parts: `table.rec` (globals.css), `DateField`/`DateRange`, `AddressText`, `Facts`, `UserChip`.
- 2026-12-28 Phase 3 done: trades, marketplaces, disputes, tokens, makers, ad review. Payment methods and chat senders now show names from the API. Also closed a gap: links users send in could be `javascript:` links; `backend/src/lib/httpUrl.ts` now allows http(s) only.
- 2026-12-28 Phase 4 done: users, profile, moderation, KYC, scammer list, audit log, notifications, referrals, affiliates. `lib/describeDetails.ts` turns saved admin-action details into readable text; use it instead of printing JSON.
- 2026-12-28 Phase 5 done: dashboard, promotions, promo codes, giveaways, blog, logos, settings, analytics, listing interest, user home card. The plus icon in 5.9 comes with 6.4, when a second Telegram can really be linked.
- 2026-12-28 Phase 6 done: new X lookup services (a new key is needed), fake and lookalike address checks, saved blockchain check on wallet activity, extra Telegram accounts and alert emails, RupChain Official inbox, one-click Announce, delivery hash guard, protected payment settings. No X service was tried with a live key.
- 2026-12-28 Phase 7 done: every admin page opened at 375, 768 and 1440 px, light and dark, plus 40 tabs and forms in Safari's engine at iPhone 13 size. The date fields were checked there too, but not on a real iPhone. Pages without a screenshot now follow R1-R10. Fixed at tablet width: airdrop, promo codes, logos.
- 2026-12-28 Final cross-check: every API path the app calls was compared with the backend routes, user pages were opened again, all tests ran. Fixed: the "Go home" button on the 404 page was invisible, and removing an alert email was not in the audit log. Not tested live: a Telegram link through the bot, the emailed code, and any X lookup service.
