/**
 * Airdrop / points earning engine (Phase 1).
 *
 * Users earn NON-TRANSFERABLE loyalty points for platform activity. Points are
 * share-of-a-fixed-pool per season (see schema comment on AirdropSeason), so the
 * point RATES here only decide *relative* share — they can never over-issue token.
 *
 * Everything is inert unless the flag `airdrop_enabled` is ON. Every award is
 * idempotent on `eventKey`, so the overlapping poller / webhook / reconciliation
 * paths that finalise trades and gas orders can never double-award.
 *
 * Two award surfaces:
 *  - awardTradePointsTx(tx, …) runs INSIDE the trade-completion transaction, right
 *    next to incrementTradeStreak. That transaction is already CAS-guarded to run
 *    exactly once, so a duplicate eventKey there is impossible; the unique index is
 *    pure defence-in-depth.
 *  - awardGasPointsForDelivery(order) runs at the TOP LEVEL from the gas job (which
 *    retries), so it opens its own transaction and swallows the unique-violation as
 *    an idempotent no-op.
 */
import { randomBytes } from 'crypto'
import { db } from '../lib/prisma'
import { Prisma } from '@prisma/client'
import { isFlagEnabled, FLAGS, getNumberConfig, getBoolConfig } from './platformFlags.service'
import { logger } from '../lib/logger'
import { AppError } from '../lib/errors'
import { notify } from '../lib/notify'
import { getRankPointsMultiplier } from './rankPerks.service'
import type { GasFeeOrder, AirdropSource } from '@prisma/client'

type Tx = Prisma.TransactionClient
type TradeType = 'usdt' | 'ctm'

// ── Config keys (all admin-tunable via PATCH /admin/config; safe defaults) ──────
const CFG = {
  pkrPerPoint: 'airdrop_pkr_per_point',            // PKR of volume per 1 point
  minTradePkr: 'airdrop_min_trade_pkr',            // trades below this earn nothing
  dailyTradeCap: 'airdrop_daily_trade_points_cap', // max trade-source points/user/day
  decayStep: 'airdrop_counterparty_decay_step',    // wash-decay: -step per prior trade w/ same pair
  decayMin: 'airdrop_counterparty_min_factor',     // decay floor
  gasPerOrder: 'airdrop_gas_points_per_order',
  gasMinUsd: 'airdrop_gas_min_order_usd',
  gasDailyCap: 'airdrop_gas_daily_cap',
  referralPct: 'airdrop_referral_pct',             // referrer earns this % of referred user's points
  requireKyc: 'airdrop_require_kyc',               // only KYC'd users earn ("true"/"false")
  targetUsers: 'airdrop_target_users',             // milestone denominator for the progress bar
  // ── Streak (Phase 3) ──
  checkinPoints: 'airdrop_checkin_points',                 // points for a daily check-in
  repairCost: 'airdrop_streak_repair_cost',               // points to restore a broken streak
  repairWindowDays: 'airdrop_streak_repair_window_days',   // days after a break you may repair
  repairMax: 'airdrop_streak_repair_max',                  // repairs allowed per season
  freezeMax: 'airdrop_streak_freeze_max',                  // max banked freeze tokens
  freezeEarnEvery: 'airdrop_streak_freeze_earn_every',     // earn 1 freeze every N streak days
  // ── Levels (Phase 4) ──
  levelDiscountCap: 'airdrop_level_discount_cap',          // hard ceiling on level fee discount %
  // ── Points → USDT redemption ──
  redeemRate: 'airdrop_usdt_redeem_rate',                       // points per 1 USDT
  redeemMinPoints: 'airdrop_usdt_redeem_min_points',            // smallest redeemable amount
  redeemMonthlyBudgetUsdt: 'airdrop_usdt_redeem_monthly_budget_usdt', // platform-wide pool, resets monthly
  redeemUserMonthlyCapUsdt: 'airdrop_usdt_redeem_user_cap_usdt',      // per-user ceiling, resets monthly
  redeemMinAccountAgeDays: 'airdrop_usdt_redeem_min_account_age_days',
} as const

const DEF = {
  pkrPerPoint: 1000,
  minTradePkr: 1000,
  dailyTradeCap: 300,
  decayStep: 0.2,
  decayMin: 0.2,
  gasPerOrder: 1,
  gasMinUsd: 2,
  gasDailyCap: 10,
  referralPct: 10,
  requireKyc: true,
  targetUsers: 1_000_000,
  checkinPoints: 1,
  repairCost: 500,
  repairWindowDays: 3,
  repairMax: 2,
  freezeMax: 3,
  freezeEarnEvery: 30,
  levelDiscountCap: 50,
  redeemRate: 750,
  redeemMinPoints: 1000,
  redeemMonthlyBudgetUsdt: 200,
  redeemUserMonthlyCapUsdt: 20,
  redeemMinAccountAgeDays: 30,
}

// JSON-array config keys (admin-tunable tier tables; fall back to the defaults).
const CFG_STREAK_TIERS = 'airdrop_streak_multiplier_tiers'
const CFG_LEVEL_TIERS = 'airdrop_level_tiers'

export interface StreakTier { min: number; mult: number }

// Streak multiplier PLATEAUS at 2.0× (day 366) so late joiners stay viable.
const DEFAULT_STREAK_TIERS: StreakTier[] = [
  { min: 366, mult: 2.0 },
  { min: 101, mult: 1.75 },
  { min: 31, mult: 1.5 },
  { min: 8, mult: 1.25 },
  { min: 0, mult: 1.0 },
]

async function getRawConfig(key: string): Promise<string | undefined> {
  const row = await db.platformConfig.findUnique({ where: { key } })
  return row?.value
}

/** Parse a JSON-array config value into a validated, ordered tier list; fall back
 *  to `fallback` on any missing/invalid/empty value so a bad admin edit is inert. */
function parseTiersJson<T>(raw: string | undefined, fallback: T[], validate: (o: unknown) => T | null): T[] {
  if (!raw) return fallback
  try {
    const arr: unknown = JSON.parse(raw)
    if (!Array.isArray(arr)) return fallback
    const out: T[] = []
    for (const o of arr) { const v = validate(o); if (v) out.push(v) }
    return out.length ? out : fallback
  } catch { return fallback }
}

async function loadStreakTiers(): Promise<StreakTier[]> {
  const tiers = parseTiersJson<StreakTier>(await getRawConfig(CFG_STREAK_TIERS), DEFAULT_STREAK_TIERS, (o) => {
    const r = o as Record<string, unknown>
    const min = Number(r?.min), mult = Number(r?.mult)
    if (!Number.isFinite(min) || min < 0 || !Number.isFinite(mult) || mult <= 0) return null
    return { min, mult }
  })
  return [...tiers].sort((a, b) => b.min - a.min) // high → low
}

async function loadLevelTiers(): Promise<LevelTier[]> {
  const tiers = parseTiersJson<LevelTier>(await getRawConfig(CFG_LEVEL_TIERS), LEVEL_TIERS, (o) => {
    const r = o as Record<string, unknown>
    const name = (typeof r?.name === 'string' ? r.name : '').trim()
    const min = Number(r?.min), discountPct = Number(r?.discountPct)
    if (!name || !Number.isFinite(min) || min < 0 || !Number.isFinite(discountPct) || discountPct < 0) return null
    return { key: name.toLowerCase(), name, min, discountPct }
  })
  return [...tiers].sort((a, b) => b.min - a.min) // high → low
}

/** Multiplier for a streak count from an ordered (high→low) tier table. */
export function streakMultiplierFrom(count: number, tiers: StreakTier[]): number {
  for (const t of tiers) if (count >= t.min) return t.mult
  return 1.0
}

export interface AirdropConfig {
  pkrPerPoint: number
  minTradePkr: number
  dailyTradeCap: number
  decayStep: number
  decayMin: number
  gasPerOrder: number
  gasMinUsd: number
  gasDailyCap: number
  referralPct: number
  requireKyc: boolean
  targetUsers: number
  checkinPoints: number
  repairCost: number
  repairWindowDays: number
  repairMax: number
  freezeMax: number
  freezeEarnEvery: number
  levelDiscountCap: number
  streakTiers: StreakTier[]
  levelTiers: LevelTier[]
  redeemRate: number
  redeemMinPoints: number
  redeemMonthlyBudgetUsdt: number
  redeemUserMonthlyCapUsdt: number
  redeemMinAccountAgeDays: number
}

// Short in-memory TTL cache so hot paths (every trade completion / gas order)
// don't fire ~19 PlatformConfig reads. Matches the flag cache window, so an admin
// edit propagates within ~15s.
const CFG_TTL_MS = 15_000
let cfgCache: { value: AirdropConfig; expires: number } | null = null

/** Drop the airdrop config cache (tests / immediate propagation after an edit). */
export function clearAirdropConfigCache(): void { cfgCache = null }

export async function loadAirdropConfig(): Promise<AirdropConfig> {
  const now = Date.now()
  if (cfgCache && cfgCache.expires > now) return cfgCache.value
  const [
    pkrPerPoint, minTradePkr, dailyTradeCap, decayStep, decayMin,
    gasPerOrder, gasMinUsd, gasDailyCap, referralPct, targetUsers, requireKyc,
    checkinPoints, repairCost, repairWindowDays, repairMax, freezeMax, freezeEarnEvery,
    levelDiscountCap, streakTiers, levelTiers,
    redeemRate, redeemMinPoints, redeemMonthlyBudgetUsdt, redeemUserMonthlyCapUsdt, redeemMinAccountAgeDays,
  ] = await Promise.all([
    getNumberConfig(CFG.pkrPerPoint, DEF.pkrPerPoint),
    getNumberConfig(CFG.minTradePkr, DEF.minTradePkr),
    getNumberConfig(CFG.dailyTradeCap, DEF.dailyTradeCap),
    getNumberConfig(CFG.decayStep, DEF.decayStep),
    getNumberConfig(CFG.decayMin, DEF.decayMin),
    getNumberConfig(CFG.gasPerOrder, DEF.gasPerOrder),
    getNumberConfig(CFG.gasMinUsd, DEF.gasMinUsd),
    getNumberConfig(CFG.gasDailyCap, DEF.gasDailyCap),
    getNumberConfig(CFG.referralPct, DEF.referralPct),
    getNumberConfig(CFG.targetUsers, DEF.targetUsers),
    getBoolConfig(CFG.requireKyc, DEF.requireKyc),
    getNumberConfig(CFG.checkinPoints, DEF.checkinPoints),
    getNumberConfig(CFG.repairCost, DEF.repairCost),
    getNumberConfig(CFG.repairWindowDays, DEF.repairWindowDays),
    getNumberConfig(CFG.repairMax, DEF.repairMax),
    getNumberConfig(CFG.freezeMax, DEF.freezeMax),
    getNumberConfig(CFG.freezeEarnEvery, DEF.freezeEarnEvery),
    getNumberConfig(CFG.levelDiscountCap, DEF.levelDiscountCap),
    loadStreakTiers(),
    loadLevelTiers(),
    getNumberConfig(CFG.redeemRate, DEF.redeemRate),
    getNumberConfig(CFG.redeemMinPoints, DEF.redeemMinPoints),
    getNumberConfig(CFG.redeemMonthlyBudgetUsdt, DEF.redeemMonthlyBudgetUsdt),
    getNumberConfig(CFG.redeemUserMonthlyCapUsdt, DEF.redeemUserMonthlyCapUsdt),
    getNumberConfig(CFG.redeemMinAccountAgeDays, DEF.redeemMinAccountAgeDays),
  ])
  const value: AirdropConfig = {
    pkrPerPoint, minTradePkr, dailyTradeCap, decayStep, decayMin, gasPerOrder, gasMinUsd, gasDailyCap,
    referralPct, requireKyc, targetUsers,
    checkinPoints, repairCost, repairWindowDays, repairMax, freezeMax, freezeEarnEvery,
    levelDiscountCap, streakTiers, levelTiers,
    redeemRate, redeemMinPoints, redeemMonthlyBudgetUsdt, redeemUserMonthlyCapUsdt, redeemMinAccountAgeDays,
  }
  cfgCache = { value, expires: now + CFG_TTL_MS }
  return value
}

// ── Levels — cumulative lifetime points unlock a fee discount. Levels are PERKS,
//    separate from the streak multiplier, so the two never compound into a runaway.
//    Discount is CAPPED at 50% (airdrop_level_discount_cap) to protect revenue. ──
export interface LevelTier {
  key: string
  name: string
  min: number
  discountPct: number
}

export const LEVEL_TIERS: LevelTier[] = [
  { key: 'diamond',  name: 'Diamond',  min: 5_000, discountPct: 20 },
  { key: 'platinum', name: 'Platinum', min: 2_000, discountPct: 15 },
  { key: 'gold',     name: 'Gold',     min: 500,   discountPct: 10 },
  { key: 'silver',   name: 'Silver',   min: 100,   discountPct: 5 },
  { key: 'bronze',   name: 'Bronze',   min: 0,     discountPct: 0 },
]

export interface UserLevel {
  level: string
  levelName: string
  discountPct: number
  cumulativePoints: number
  nextLevel: string | null
  pointsToNext: number | null
}

/** Cumulative lifetime points = net total across all of a user's season accounts. */
async function cumulativePoints(userId: string): Promise<number> {
  const [agg, spent] = await Promise.all([
    db.airdropAccount.aggregate({ where: { userId }, _sum: { totalPoints: true } }),
    db.pointsPerk.aggregate({ where: { userId }, _sum: { pointsSpent: true } }),
  ])
  // Lifetime = current balance + points spent in the shop, so buying rewards never drops a level.
  return Math.max(0, Number(agg._sum.totalPoints ?? 0) + Number(spent._sum.pointsSpent ?? 0))
}

function tierFor(points: number, cap: number, tiers: LevelTier[]): { tier: LevelTier; next: LevelTier | null } {
  // `tiers` is high→low; the first whose min we meet is our level.
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]!
    if (points >= t.min) {
      const next = i > 0 ? tiers[i - 1]! : null
      return { tier: { ...t, discountPct: Math.min(t.discountPct, cap) }, next }
    }
  }
  const last = tiers[tiers.length - 1]!
  return { tier: last, next: tiers[tiers.length - 2] ?? null }
}

export async function getUserLevel(userId: string): Promise<UserLevel> {
  const cfg = await loadAirdropConfig()
  const points = await cumulativePoints(userId)
  const { tier, next } = tierFor(points, cfg.levelDiscountCap, cfg.levelTiers)
  return {
    level: tier.key,
    levelName: tier.name,
    discountPct: tier.discountPct,
    cumulativePoints: points,
    nextLevel: next?.name ?? null,
    pointsToNext: next ? Math.max(0, next.min - points) : null,
  }
}

/**
 * The fee-discount % a user's level currently grants. Returns 0 unless BOTH
 * airdrop_enabled AND airdrop_levels_enabled are ON — so points can accrue for
 * weeks before any live fee is touched. Capped at airdrop_level_discount_cap.
 */
export async function getAirdropFeeDiscountPct(userId: string | null): Promise<number> {
  if (!userId) return 0
  if (!(await isAirdropEnabled())) return 0
  if (!(await isFlagEnabled(FLAGS.AIRDROP_LEVELS, true))) return 0
  const { discountPct } = await getUserLevel(userId)
  return discountPct
}

/**
 * Margin-only discount for a gas order from the buyer's airdrop level. Mirrors the
 * affiliate/promo flooring: the discount is `levelPct% × margin`, but never more
 * than the margin left after any promo/affiliate discount already applied — so it
 * can never push the user below the base gas cost. Returns 0 when levels are off.
 */
export async function airdropLevelOrderDiscount(
  userId: string | null,
  marginUsdt: number,
  alreadyDiscountedUsdt: number,
): Promise<{ discountUsdt: number }> {
  const pct = await getAirdropFeeDiscountPct(userId)
  if (pct <= 0) return { discountUsdt: 0 }
  const room = Math.max(0, marginUsdt - alreadyDiscountedUsdt)
  if (room <= 0) return { discountUsdt: 0 }
  const raw = Math.round((pct / 100) * marginUsdt * 100) / 100
  return { discountUsdt: Math.min(raw, Math.round(room * 100) / 100) }
}

/** RupChain Points are live for everyone by default; set airdrop_enabled=false to switch them off. */
export function isAirdropEnabled(): Promise<boolean> {
  return isFlagEnabled(FLAGS.AIRDROP, true)
}

/** Comma-separated emails that see the airdrop before it is live for everyone. */
export const AIRDROP_TEST_EMAILS_KEY = 'airdrop_test_emails'
const DEFAULT_AIRDROP_TEST_EMAILS = 'fazalelahi057@gmail.com'

/**
 * Per-user view of the airdrop switch: live for everyone when `airdrop_enabled` is ON,
 * otherwise live only for the allowlisted test accounts. Used by every user-facing airdrop
 * action (status, check-in, repair, reset, redeem). Fee discounts (levels) and the USDT
 * redeem payout keep their own global flags, so a test account never moves real money
 * unless those are switched on too.
 */
export async function isAirdropEnabledFor(userId: string): Promise<boolean> {
  if (await isAirdropEnabled()) return true
  const row = await db.platformConfig.findUnique({ where: { key: AIRDROP_TEST_EMAILS_KEY } })
  const raw = row?.value?.trim() || DEFAULT_AIRDROP_TEST_EMAILS
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  if (!user) return false
  return raw.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean).includes(user.email.toLowerCase())
}

/**
 * Whether point ACCRUAL should run right now. Deliberately decoupled from the
 * user-facing `airdrop_enabled` flag: points accrue SILENTLY in the background
 * (no UI, no announcement) so a later reveal already reflects real history.
 * Accrual runs when EITHER the airdrop is live OR the silent-accrual flag is on;
 * that flag defaults ON because accrual only appends to the ledger and never
 * touches funds, fees, or UI. Set `airdrop_accrual_enabled=false` to stop it.
 */
export async function isAirdropAccruing(): Promise<boolean> {
  if (await isAirdropEnabled()) return true
  return isFlagEnabled(FLAGS.AIRDROP_ACCRUAL, true)
}

// ── Small helpers ───────────────────────────────────────────────────────────
function dec(n: number | Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(Number(n).toFixed(4))
}
function canonicalPair(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}
function startOfUtcDay(): Date {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}
function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
}

async function resolveActiveSeasonId(client: Tx | typeof db): Promise<string | null> {
  const s = await client.airdropSeason.findFirst({
    where: { status: 'active' },
    orderBy: { index: 'desc' },
    select: { id: true },
  })
  return s?.id ?? null
}

/** Shared eligibility rule ("has completed at least basic KYC") so every caller
 *  — including ones that already have the level in hand from a wider select —
 *  agrees on exactly one definition instead of re-deriving it inline. */
function kycLevelOk(level: string | null | undefined): boolean {
  return !!level && level !== 'none'
}

async function isKycOk(client: Tx | typeof db, userId: string): Promise<boolean> {
  const u = await client.user.findUnique({ where: { id: userId }, select: { kycLevel: true } })
  return kycLevelOk(u?.kycLevel)
}

function startOfUtcDayOf(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

/** Make sure a zero-row account exists so streak fields can be updated before the
 *  first point award. */
async function ensureAccount(tx: Tx, userId: string, seasonId: string): Promise<void> {
  await tx.airdropAccount.upsert({
    where: { userId_seasonId: { userId, seasonId } },
    create: { userId, seasonId, totalPoints: new Prisma.Decimal(0) },
    update: {},
  })
}

/**
 * Record that the user was active today and advance their streak. Returns the
 * streak multiplier to apply to points earned by this same action. Idempotent per
 * UTC day — a second qualifying action the same day returns the multiplier without
 * advancing again, so trading + gas + check-in on one day counts once.
 *
 * Grace model: consecutive day → +1. Skipped exactly one day → a banked freeze (if
 * any) covers it and the streak advances, else auto-grace HOLDS the streak (no
 * break). Skipped two or more days → the streak breaks (recording the pre-break
 * value so it can be repaired) and restarts at 1.
 */
async function applyStreakTouch(tx: Tx, userId: string, seasonId: string, cfg: AirdropConfig): Promise<number> {
  await ensureAccount(tx, userId, seasonId)
  const acc = await tx.airdropAccount.findUniqueOrThrow({
    where: { userId_seasonId: { userId, seasonId } },
    select: { streakCount: true, longestStreak: true, lastActiveDay: true, freezes: true, streakBrokenAt: true, preBreakStreak: true },
  })
  const today = startOfUtcDay()
  const last = acc.lastActiveDay ? startOfUtcDayOf(acc.lastActiveDay) : null
  if (last && last.getTime() === today.getTime()) return streakMultiplierFrom(acc.streakCount, cfg.streakTiers) // already active today

  let streakCount = acc.streakCount
  let freezes = acc.freezes
  let preBreakStreak = acc.preBreakStreak
  let streakBrokenAt = acc.streakBrokenAt
  let advanced = false // did the streak count actually increase this touch?

  const gap = last ? Math.round((today.getTime() - last.getTime()) / 86_400_000) : null
  if (gap === null || streakCount === 0) {
    streakCount = 1; advanced = true
  } else if (gap === 1) {
    streakCount += 1; advanced = true
  } else if (gap === 2) {
    if (freezes > 0) { freezes -= 1; streakCount += 1; advanced = true } // freeze covers the single missed day
    // else auto-grace: hold — no advance, no break
  } else {
    // Two or more missed days → break, remember the pre-break value for repair.
    preBreakStreak = streakCount
    streakBrokenAt = new Date()
    streakCount = 1; advanced = true
  }

  // Earn a freeze every N streak days — ONLY when the streak actually advanced, so
  // sitting on a multiple (e.g. hold days) can't re-mint freezes each active day.
  if (advanced && cfg.freezeEarnEvery > 0 && streakCount > 0 && streakCount % cfg.freezeEarnEvery === 0 && freezes < cfg.freezeMax) {
    freezes += 1
  }
  const longestStreak = Math.max(acc.longestStreak, streakCount)

  await tx.airdropAccount.update({
    where: { userId_seasonId: { userId, seasonId } },
    data: { streakCount, longestStreak, freezes, preBreakStreak, streakBrokenAt, lastActiveDay: today },
  })
  return streakMultiplierFrom(streakCount, cfg.streakTiers)
}

/**
 * Write one ledger row + keep the cached per-season total in sync. Assumes the
 * caller guarantees eventKey uniqueness (inside an already-once-only tx). Throws
 * P2002 on a genuine duplicate — callers on retryable paths must catch it.
 */
async function writeLedger(
  tx: Tx,
  a: { userId: string; seasonId: string; source: AirdropSource; points: number; eventKey: string; pairKey?: string | null; metadata?: Prisma.InputJsonValue },
): Promise<void> {
  const points = dec(a.points)
  await tx.airdropLedger.create({
    data: {
      userId: a.userId,
      seasonId: a.seasonId,
      source: a.source,
      points,
      eventKey: a.eventKey,
      pairKey: a.pairKey ?? null,
      metadata: a.metadata ?? {},
    },
  })
  await tx.airdropAccount.upsert({
    where: { userId_seasonId: { userId: a.userId, seasonId: a.seasonId } },
    create: { userId: a.userId, seasonId: a.seasonId, totalPoints: points },
    update: { totalPoints: { increment: points } },
  })
}

/** Credit points for a completed platform task (source 'social'). Runs inside the caller's
 *  transaction; `eventKey` (unique) makes a second award for the same claim impossible. */
export async function awardTaskPointsTx(
  tx: Tx,
  a: { userId: string; points: number; eventKey: string; metadata?: Prisma.InputJsonValue },
): Promise<void> {
  if (!(await isAirdropAccruing())) throw new AppError('POINTS_OFF', 'Points are not live right now.', 400)
  const seasonId = await resolveActiveSeasonId(tx)
  if (!seasonId) throw new AppError('POINTS_OFF', 'No active points season.', 400)
  await writeLedger(tx, { userId: a.userId, seasonId, source: 'social', points: a.points, eventKey: a.eventKey, ...(a.metadata ? { metadata: a.metadata } : {}) })
}

/** Wash-trade decay: the Nth trade with the same counterparty this season pays
 *  max(min, 1 − step·N) of full rate. Kills back-and-forth farming between two
 *  accounts while leaving genuine repeat partners mostly intact early on. */
async function counterpartyDecay(tx: Tx, userId: string, seasonId: string, pairKey: string, cfg: AirdropConfig): Promise<number> {
  const prior = await tx.airdropLedger.count({
    where: { userId, seasonId, pairKey, source: { in: ['usdt_trade', 'ctm_trade'] } },
  })
  return Math.max(cfg.decayMin, 1 - cfg.decayStep * prior)
}

/** Clamp `pts` so the user's trade-source points today can't exceed the daily cap. */
async function clampDailyTrade(tx: Tx, userId: string, seasonId: string, pts: number, cap: number): Promise<number> {
  if (cap <= 0) return pts // 0 = no cap
  const agg = await tx.airdropLedger.aggregate({
    where: { userId, seasonId, source: { in: ['usdt_trade', 'ctm_trade'] }, createdAt: { gte: startOfUtcDay() } },
    _sum: { points: true },
  })
  const used = Number(agg._sum.points ?? 0)
  return Math.max(0, Math.min(pts, cap - used))
}

/** Referrer earns `referralPct` % of the points their referred user just earned.
 *  Idempotent: keyed off the source award's eventKey so it can never double. */
async function awardReferralOverride(
  tx: Tx,
  a: { earnerUserId: string; basePoints: number; seasonId: string; sourceEventKey: string; cfg: AirdropConfig },
): Promise<void> {
  if (a.cfg.referralPct <= 0 || a.basePoints <= 0) return
  const u = await tx.user.findUnique({ where: { id: a.earnerUserId }, select: { referredById: true } })
  const referrerId = u?.referredById
  if (!referrerId || referrerId === a.earnerUserId) return
  if (a.cfg.requireKyc && !(await isKycOk(tx, referrerId))) return
  const pts = a.basePoints * (a.cfg.referralPct / 100)
  if (pts <= 0) return
  await writeLedger(tx, {
    userId: referrerId,
    seasonId: a.seasonId,
    source: 'referral',
    points: pts,
    eventKey: `referral:${a.sourceEventKey}`,
    metadata: { referredId: a.earnerUserId, sourceEventKey: a.sourceEventKey },
  })
}

// ── Public: trade points (called INSIDE the completion tx) ──────────────────────
/**
 * Award points to both sides of a freshly-completed trade. MUST be called inside
 * the same transaction that flips the trade to its terminal completed state (that
 * CAS guarantees once-only, so eventKeys never collide here). No-op unless the flag
 * is ON and an active season exists.
 */
export async function awardTradePointsTx(
  tx: Tx,
  opts: { tradeType: TradeType; tradeId: string; buyerId: string; sellerId: string; fiatAmountPKR: Prisma.Decimal | number },
): Promise<void> {
  if (!(await isAirdropAccruing())) return
  if (opts.buyerId === opts.sellerId) return
  const seasonId = await resolveActiveSeasonId(tx)
  if (!seasonId) return

  const cfg = await loadAirdropConfig()
  const pkr = Number(opts.fiatAmountPKR)
  if (!Number.isFinite(pkr) || pkr < cfg.minTradePkr) return

  const pairKey = canonicalPair(opts.buyerId, opts.sellerId)
  const source: AirdropSource = opts.tradeType === 'usdt' ? 'usdt_trade' : 'ctm_trade'
  const roles: Array<[string, 'buyer' | 'seller']> = [[opts.buyerId, 'buyer'], [opts.sellerId, 'seller']]

  for (const [userId, role] of roles) {
    if (cfg.requireKyc && !(await isKycOk(tx, userId))) continue
    const streakMult = await applyStreakTouch(tx, userId, seasonId, cfg)
    // Rank bonus (Gold+) is additive-on-top and still subject to the daily cap below.
    const rankMult = await getRankPointsMultiplier(userId)
    const mult = streakMult * rankMult
    const base = pkr / cfg.pkrPerPoint
    const decayed = base * (await counterpartyDecay(tx, userId, seasonId, pairKey, cfg)) * mult
    const pts = await clampDailyTrade(tx, userId, seasonId, decayed, cfg.dailyTradeCap)
    if (pts <= 0) continue
    const eventKey = `${source}:${opts.tradeId}:${role}`
    await writeLedger(tx, { userId, seasonId, source, points: pts, eventKey, pairKey, metadata: { tradeId: opts.tradeId, role, pkr, streakMult, rankMult } })
    await awardReferralOverride(tx, { earnerUserId: userId, basePoints: pts, seasonId, sourceEventKey: eventKey, cfg })
  }
}

// ── Public: gas points (called at TOP LEVEL from the gas job) ───────────────────
/**
 * Award a flat point per delivered paid gas order (best-effort, idempotent). Opens
 * its own transaction; a duplicate eventKey (retried delivery finalisation) rolls
 * the tx back and is swallowed as a no-op.
 */
export async function awardGasPointsForDelivery(order: GasFeeOrder): Promise<void> {
  try {
    if (!(await isAirdropAccruing())) return
    if (!order.userId) return
    const userId = order.userId
    const cfg = await loadAirdropConfig()
    const usd = Number(order.gasAmountUSD ?? 0)
    if (cfg.gasMinUsd > 0 && usd < cfg.gasMinUsd) return

    await db.$transaction(async (tx) => {
      const seasonId = await resolveActiveSeasonId(tx)
      if (!seasonId) return
      if (cfg.requireKyc && !(await isKycOk(tx, userId))) return

      const streakMult = await applyStreakTouch(tx, userId, seasonId, cfg)
      const rankMult = await getRankPointsMultiplier(userId)
      const gasBase = cfg.gasPerOrder * streakMult * rankMult
      // Daily cap on gas points.
      const agg = await tx.airdropLedger.aggregate({
        where: { userId, seasonId, source: 'gas_order', createdAt: { gte: startOfUtcDay() } },
        _sum: { points: true },
      })
      const used = Number(agg._sum.points ?? 0)
      const pts = cfg.gasDailyCap > 0 ? Math.max(0, Math.min(gasBase, cfg.gasDailyCap - used)) : gasBase
      if (pts <= 0) return

      const eventKey = `gas_order:${order.id}`
      await writeLedger(tx, { userId, seasonId, source: 'gas_order', points: pts, eventKey, metadata: { orderRef: order.orderRef, usd, streakMult, rankMult } })
      await awardReferralOverride(tx, { earnerUserId: userId, basePoints: pts, seasonId, sourceEventKey: eventKey, cfg })
    })
  } catch (e) {
    if (!isUniqueViolation(e)) logger.warn({ err: e, orderId: order.id }, 'airdrop gas award failed')
  }
}

// ── Public: clawback (reversal on dispute-loss / admin reversal) ────────────────
/**
 * Reverse points awarded for a trade by writing offsetting negative rows.
 * Idempotent — an existing clawback is skipped, so calling twice is safe. No-op if
 * the flag is off or no points were ever awarded (the common case: the trade was
 * disputed before it ever completed).
 *
 * When `onlyUserId` is given (e.g. the party who LOST a dispute), only that user's
 * direct award AND the referral override earned on that user's activity are clawed
 * — the winner keeps their legitimately-earned points. Omit it to reverse the whole
 * trade (both sides).
 */
export async function clawbackTradePoints(
  tradeType: TradeType,
  tradeId: string,
  reason: string,
  onlyUserId?: string,
): Promise<void> {
  try {
    if (!(await isAirdropAccruing())) return
    const source: AirdropSource = tradeType === 'usdt' ? 'usdt_trade' : 'ctm_trade'
    const prefix = `${source}:${tradeId}`
    await db.$transaction(async (tx) => {
      const rows = await tx.airdropLedger.findMany({
        where: {
          OR: [{ eventKey: { startsWith: prefix } }, { eventKey: { startsWith: `referral:${prefix}` } }],
          points: { gt: 0 },
        },
      })
      for (const r of rows) {
        if (onlyUserId) {
          // Direct trade award → matches when the row's user is the target. Referral
          // override → the earner is the referrer, so match on the referred user in
          // metadata instead.
          const referredId = (r.metadata as { referredId?: string } | null)?.referredId
          const relevant = r.source === 'referral' ? referredId === onlyUserId : r.userId === onlyUserId
          if (!relevant) continue
        }
        const clawKey = `clawback:${r.eventKey}`
        const exists = await tx.airdropLedger.findUnique({ where: { eventKey: clawKey }, select: { id: true } })
        if (exists) continue
        await tx.airdropLedger.create({
          data: { userId: r.userId, seasonId: r.seasonId, source: 'clawback', points: r.points.negated(), eventKey: clawKey, pairKey: r.pairKey, metadata: { reason, of: r.eventKey } },
        })
        await tx.airdropAccount.update({
          where: { userId_seasonId: { userId: r.userId, seasonId: r.seasonId } },
          data: { totalPoints: { decrement: r.points } },
        })
      }
    })
  } catch (e) {
    logger.warn({ err: e, tradeId }, 'airdrop clawback failed')
  }
}

// ── Public: daily check-in ──────────────────────────────────────────────────
export interface CheckinResult {
  streak: number
  multiplier: number
  alreadyToday: boolean
  pointsAwarded: number
}

export async function dailyCheckin(userId: string): Promise<CheckinResult> {
  if (!(await isAirdropEnabledFor(userId))) throw new AppError('AIRDROP_OFF', 'The airdrop is not live yet.', 400)
  const cfg = await loadAirdropConfig()
  return db.$transaction(async (tx) => {
    const seasonId = await resolveActiveSeasonId(tx)
    if (!seasonId) throw new AppError('AIRDROP_OFF', 'No active airdrop season.', 400)
    if (cfg.requireKyc && !(await isKycOk(tx, userId))) {
      throw new AppError('KYC_REQUIRED', 'Complete identity verification (KYC) to earn airdrop points.', 403)
    }
    const dayStr = startOfUtcDay().toISOString().slice(0, 10)
    const eventKey = `checkin:${userId}:${dayStr}`
    const existing = await tx.airdropLedger.findUnique({ where: { eventKey }, select: { id: true } })

    const mult = await applyStreakTouch(tx, userId, seasonId, cfg)
    let pointsAwarded = 0
    if (!existing && cfg.checkinPoints > 0) {
      pointsAwarded = cfg.checkinPoints
      await writeLedger(tx, { userId, seasonId, source: 'checkin', points: pointsAwarded, eventKey, metadata: { day: dayStr } })
    }
    const acc = await tx.airdropAccount.findUniqueOrThrow({ where: { userId_seasonId: { userId, seasonId } }, select: { streakCount: true } })
    return { streak: acc.streakCount, multiplier: mult, alreadyToday: !!existing, pointsAwarded }
  })
}

// ── Public: repair a broken streak (spend points) ───────────────────────────
export async function repairStreak(userId: string): Promise<{ restored: number; cost: number }> {
  if (!(await isAirdropEnabledFor(userId))) throw new AppError('AIRDROP_OFF', 'The airdrop is not live yet.', 400)
  const cfg = await loadAirdropConfig()
  return db.$transaction(async (tx) => {
    const seasonId = await resolveActiveSeasonId(tx)
    if (!seasonId) throw new AppError('AIRDROP_OFF', 'No active airdrop season.', 400)
    const acc = await tx.airdropAccount.findUnique({
      where: { userId_seasonId: { userId, seasonId } },
      select: { streakCount: true, preBreakStreak: true, streakBrokenAt: true, repairsUsed: true, totalPoints: true, longestStreak: true },
    })
    if (!acc || !acc.streakBrokenAt) throw new AppError('NO_BROKEN_STREAK', 'There is no broken streak to repair.', 400)
    if (Date.now() - acc.streakBrokenAt.getTime() > cfg.repairWindowDays * 86_400_000) {
      throw new AppError('REPAIR_WINDOW_CLOSED', `The repair window (${cfg.repairWindowDays} days) has closed.`, 400)
    }
    if (acc.repairsUsed >= cfg.repairMax) throw new AppError('REPAIR_LIMIT', `You've used all ${cfg.repairMax} repairs this season.`, 400)
    if (acc.preBreakStreak <= acc.streakCount) throw new AppError('NOTHING_TO_RESTORE', 'Your current streak is already at or above the pre-break value.', 400)
    if (Number(acc.totalPoints) < cfg.repairCost) {
      throw new AppError('INSUFFICIENT_POINTS', `You need ${cfg.repairCost} points to repair your streak.`, 400)
    }
    const eventKey = `repair:${userId}:${Date.now()}`
    await writeLedger(tx, { userId, seasonId, source: 'admin_adjust', points: -cfg.repairCost, eventKey, metadata: { reason: 'streak_repair' } })
    await tx.airdropAccount.update({
      where: { userId_seasonId: { userId, seasonId } },
      data: {
        streakCount: acc.preBreakStreak,
        longestStreak: Math.max(acc.longestStreak, acc.preBreakStreak),
        streakBrokenAt: null,
        repairsUsed: acc.repairsUsed + 1,
        lastActiveDay: startOfUtcDay(),
      },
    })
    return { restored: acc.preBreakStreak, cost: cfg.repairCost }
  })
}

// ── Public: voluntary reset to zero ─────────────────────────────────────────
export async function resetStreak(userId: string): Promise<void> {
  if (!(await isAirdropEnabledFor(userId))) throw new AppError('AIRDROP_OFF', 'The airdrop is not live yet.', 400)
  const seasonId = await resolveActiveSeasonId(db)
  if (!seasonId) return
  await db.airdropAccount.updateMany({
    where: { userId, seasonId },
    data: { streakCount: 0, preBreakStreak: 0, streakBrokenAt: null, lastActiveDay: null },
  })
}

// ── Public: read model for the Airdrop tab ──────────────────────────────────────
export interface AirdropStreak {
  count: number
  longest: number
  multiplier: number
  freezes: number
  brokenAt: string | null
  preBreakStreak: number
  canRepair: boolean
  repairCost: number
  repairsLeft: number
  checkedInToday: boolean
}

export interface AirdropStatus {
  enabled: boolean
  season: { index: number; name: string } | null
  totalPoints: number
  breakdown: { source: string; points: number }[]
  milestone: { current: number; target: number }
  streak: AirdropStreak | null
  level: UserLevel | null
  levelsLive: boolean // whether the level discount is actually applied to fees yet
}

export async function getAirdropStatus(userId: string): Promise<AirdropStatus> {
  const enabled = await isAirdropEnabledFor(userId)
  const season = await db.airdropSeason.findFirst({ where: { status: 'active' }, orderBy: { index: 'desc' } })
  if (!enabled || !season) {
    const target = await getNumberConfig(CFG.targetUsers, DEF.targetUsers)
    return { enabled, season: season ? { index: season.index, name: season.name } : null, totalPoints: 0, breakdown: [], milestone: { current: 0, target }, streak: null, level: null, levelsLive: false }
  }

  const cfg = await loadAirdropConfig()
  const dayStr = startOfUtcDay().toISOString().slice(0, 10)
  const [account, grouped, userCount, checkin, level, levelsLive] = await Promise.all([
    db.airdropAccount.findUnique({
      where: { userId_seasonId: { userId, seasonId: season.id } },
      select: { totalPoints: true, streakCount: true, longestStreak: true, freezes: true, streakBrokenAt: true, preBreakStreak: true, repairsUsed: true },
    }),
    db.airdropLedger.groupBy({ by: ['source'], where: { userId, seasonId: season.id }, _sum: { points: true } }),
    db.user.count(),
    db.airdropLedger.findUnique({ where: { eventKey: `checkin:${userId}:${dayStr}` }, select: { id: true } }),
    getUserLevel(userId),
    isFlagEnabled(FLAGS.AIRDROP_LEVELS, true),
  ])

  const breakdown = grouped
    .map((g) => ({ source: g.source as string, points: Number(g._sum.points ?? 0) }))
    .filter((b) => b.points !== 0)
    .sort((a, b) => b.points - a.points)

  const streakCount = account?.streakCount ?? 0
  const withinWindow = account?.streakBrokenAt
    ? Date.now() - account.streakBrokenAt.getTime() <= cfg.repairWindowDays * 86_400_000
    : false
  const repairsLeft = Math.max(0, cfg.repairMax - (account?.repairsUsed ?? 0))
  const streak: AirdropStreak = {
    count: streakCount,
    longest: account?.longestStreak ?? 0,
    multiplier: streakMultiplierFrom(streakCount, cfg.streakTiers),
    freezes: account?.freezes ?? 0,
    brokenAt: account?.streakBrokenAt ? account.streakBrokenAt.toISOString() : null,
    preBreakStreak: account?.preBreakStreak ?? 0,
    canRepair: withinWindow && repairsLeft > 0 && (account?.preBreakStreak ?? 0) > streakCount && Number(account?.totalPoints ?? 0) >= cfg.repairCost,
    repairCost: cfg.repairCost,
    repairsLeft,
    checkedInToday: !!checkin,
  }

  return {
    enabled: true,
    season: { index: season.index, name: season.name },
    totalPoints: Number(account?.totalPoints ?? 0),
    breakdown,
    milestone: { current: userCount, target: cfg.targetUsers },
    streak,
    level,
    levelsLive,
  }
}

export interface AirdropLedgerEntry {
  id: string
  source: string
  points: number
  createdAt: Date
  metadata: unknown
}

export async function getAirdropLedger(userId: string, limit = 50): Promise<AirdropLedgerEntry[]> {
  const season = await db.airdropSeason.findFirst({ where: { status: 'active' }, orderBy: { index: 'desc' }, select: { id: true } })
  if (!season) return []
  const rows = await db.airdropLedger.findMany({
    where: { userId, seasonId: season.id },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 100),
    select: { id: true, source: true, points: true, createdAt: true, metadata: true },
  })
  return rows.map((r) => ({ id: r.id, source: r.source as string, points: Number(r.points), createdAt: r.createdAt, metadata: r.metadata }))
}

// ── Public: points → USDT redemption ────────────────────────────────────────
// Real USDT leaves the platform here (unlike the TGE token-pool share, which can
// never over-issue), so redemption is double-capped by AirdropRedemptionBudget:
// a platform-wide monthly pool AND a per-user monthly ceiling, both reserved via
// the exact same guarded conditional-increment (never an aggregate-then-write
// race). See FLAGS.AIRDROP_USDT_REDEEM.

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7) // UTC "YYYY-MM"
}

/**
 * Atomically reserve `amount` USDT against a monthly budget scoped to either
 * "global" or "user:<userId>". The upsert seeds a zero row on first use; the
 * guarded updateMany only succeeds when the scope's already-used total leaves
 * enough headroom under `capUsdt` — since usedUsdt can never be negative, a
 * `capUsdt` smaller than `amount` naturally matches zero rows. Caller must run
 * this inside a transaction so a later failure (e.g. insufficient points) rolls
 * the reservation back along with everything else.
 */
async function reserveMonthlyRedeemBudget(tx: Tx, scope: string, monthKey: string, amount: number, capUsdt: number): Promise<boolean> {
  await tx.airdropRedemptionBudget.upsert({
    where: { scope_monthKey: { scope, monthKey } },
    create: { scope, monthKey, usedUsdt: new Prisma.Decimal(0) },
    update: {},
  })
  const threshold = new Prisma.Decimal(capUsdt).minus(amount)
  const res = await tx.airdropRedemptionBudget.updateMany({
    where: { scope, monthKey, usedUsdt: { lte: threshold } },
    data: { usedUsdt: { increment: amount } },
  })
  return res.count === 1
}

export interface RedeemQuote {
  enabled: boolean
  ratePointsPerUsdt: number
  minPoints: number
  availablePoints: number
  monthlyBudgetUsdt: number
  monthlyBudgetRemainingUsdt: number
  userMonthlyCapUsdt: number
  userMonthlyRemainingUsdt: number
  kycOk: boolean
  accountAgeOk: boolean
  minAccountAgeDays: number
}

/** Read model for the redemption card on the Airdrop tab. */
export async function getRedeemQuote(userId: string): Promise<RedeemQuote> {
  const [airdropOn, redeemFlag, cfg, seasonId] = await Promise.all([
    isAirdropEnabledFor(userId),
    isFlagEnabled(FLAGS.AIRDROP_USDT_REDEEM),
    loadAirdropConfig(),
    resolveActiveSeasonId(db),
  ])
  const monthKey = currentMonthKey()
  const [account, user, globalBudget, userBudget] = await Promise.all([
    seasonId ? db.airdropAccount.findUnique({ where: { userId_seasonId: { userId, seasonId } }, select: { totalPoints: true } }) : Promise.resolve(null),
    db.user.findUnique({ where: { id: userId }, select: { kycLevel: true, createdAt: true } }),
    db.airdropRedemptionBudget.findUnique({ where: { scope_monthKey: { scope: 'global', monthKey } }, select: { usedUsdt: true } }),
    db.airdropRedemptionBudget.findUnique({ where: { scope_monthKey: { scope: `user:${userId}`, monthKey } }, select: { usedUsdt: true } }),
  ])
  const accountAgeDays = user ? Math.floor((Date.now() - user.createdAt.getTime()) / 86_400_000) : 0

  return {
    enabled: airdropOn && redeemFlag && !!seasonId,
    ratePointsPerUsdt: cfg.redeemRate,
    minPoints: cfg.redeemMinPoints,
    availablePoints: Number(account?.totalPoints ?? 0),
    monthlyBudgetUsdt: cfg.redeemMonthlyBudgetUsdt,
    monthlyBudgetRemainingUsdt: Math.max(0, round2(cfg.redeemMonthlyBudgetUsdt - Number(globalBudget?.usedUsdt ?? 0))),
    userMonthlyCapUsdt: cfg.redeemUserMonthlyCapUsdt,
    userMonthlyRemainingUsdt: Math.max(0, round2(cfg.redeemUserMonthlyCapUsdt - Number(userBudget?.usedUsdt ?? 0))),
    kycOk: kycLevelOk(user?.kycLevel),
    accountAgeOk: accountAgeDays >= cfg.redeemMinAccountAgeDays,
    minAccountAgeDays: cfg.redeemMinAccountAgeDays,
  }
}

export interface RedeemResult {
  pointsBurned: number
  usdtAmount: number
  newBalanceUsdt: number
}

/**
 * Burn `pointsToRedeem` points into a real USDT credit on the user's internal
 * wallet balance. Rounds DOWN to the nearest cent, then re-derives the exact
 * points that pays for that rounded amount — any fractional remainder stays in
 * the user's point balance rather than being burned for nothing.
 *
 * Guards, in order: flags ON, KYC'd, account old enough, monthly budget (global
 * then per-user) reserved, and finally a CAS-guarded points decrement so a
 * double-submit can never spend the same points twice. All of it — budget
 * reservation, point burn, ledger row, audit row, and the wallet credit — runs
 * inside one transaction, so a failure at any step leaves nothing partially
 * applied.
 */
export async function redeemPointsForUsdt(userId: string, pointsToRedeem: number): Promise<RedeemResult> {
  if (!(await isAirdropEnabledFor(userId))) throw new AppError('AIRDROP_OFF', 'The airdrop is not live yet.', 400)
  if (!(await isFlagEnabled(FLAGS.AIRDROP_USDT_REDEEM))) {
    throw new AppError('REDEEM_DISABLED', 'Points redemption is not available right now.', 400)
  }
  if (!Number.isFinite(pointsToRedeem) || pointsToRedeem <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Enter a valid number of points.', 400)
  }

  const cfg = await loadAirdropConfig()
  if (pointsToRedeem < cfg.redeemMinPoints) {
    throw new AppError('REDEEM_MIN_POINTS', `You need at least ${cfg.redeemMinPoints} points to redeem.`, 400)
  }

  const user = await db.user.findUnique({ where: { id: userId }, select: { kycLevel: true, createdAt: true } })
  if (!user || !kycLevelOk(user.kycLevel)) {
    throw new AppError('KYC_REQUIRED', 'Complete identity verification (KYC) to redeem points for USDT.', 403)
  }
  const accountAgeDays = Math.floor((Date.now() - user.createdAt.getTime()) / 86_400_000)
  if (accountAgeDays < cfg.redeemMinAccountAgeDays) {
    throw new AppError('ACCOUNT_TOO_NEW', `Your account must be at least ${cfg.redeemMinAccountAgeDays} days old to redeem points.`, 400)
  }

  const usdtAmount = Math.floor((pointsToRedeem / cfg.redeemRate) * 100) / 100
  if (usdtAmount <= 0) {
    throw new AppError('REDEEM_MIN_POINTS', `You need at least ${cfg.redeemMinPoints} points to redeem.`, 400)
  }
  // Re-derive the points that actually pay for the rounded USDT amount, so no
  // point is burned without a matching cent of value credited.
  const actualPointsBurned = Math.round(usdtAmount * cfg.redeemRate * 10_000) / 10_000
  const monthKey = currentMonthKey()

  const result = await db.$transaction(async (tx) => {
    const seasonId = await resolveActiveSeasonId(tx)
    if (!seasonId) throw new AppError('AIRDROP_OFF', 'No active airdrop season.', 400)

    const globalOk = await reserveMonthlyRedeemBudget(tx, 'global', monthKey, usdtAmount, cfg.redeemMonthlyBudgetUsdt)
    if (!globalOk) {
      throw new AppError('REDEEM_BUDGET_EXHAUSTED', "This month's redemption pool is fully claimed — please try again next month.", 400)
    }
    const userOk = await reserveMonthlyRedeemBudget(tx, `user:${userId}`, monthKey, usdtAmount, cfg.redeemUserMonthlyCapUsdt)
    if (!userOk) {
      throw new AppError('REDEEM_USER_CAP', `You've reached your redemption limit of $${cfg.redeemUserMonthlyCapUsdt.toFixed(2)} for this month.`, 400)
    }

    const pointsBurnedDec = dec(actualPointsBurned)
    // Guarded conditional decrement — the account's totalPoints only drops when
    // it's still enough to cover the burn, so a concurrent double-submit can
    // never take the same points twice (the second attempt's count is 0).
    const flip = await tx.airdropAccount.updateMany({
      where: { userId, seasonId, totalPoints: { gte: pointsBurnedDec } },
      data: { totalPoints: { decrement: pointsBurnedDec } },
    })
    if (flip.count !== 1) throw new AppError('INSUFFICIENT_POINTS', 'You do not have enough points for this redemption.', 400)

    // Random suffix (not just Date.now()) — two redemptions by the same user in
    // the same millisecond must never collide on this globally-unique column.
    const eventKey = `redeem:${userId}:${Date.now()}:${randomBytes(4).toString('hex')}`
    await tx.airdropLedger.create({
      data: {
        userId, seasonId, source: 'redeem', points: pointsBurnedDec.negated(), eventKey,
        metadata: { usdtAmount, rate: cfg.redeemRate },
      },
    })
    await tx.airdropRedemption.create({
      data: { userId, seasonId, pointsBurned: pointsBurnedDec, usdtAmount: new Prisma.Decimal(usdtAmount), monthKey },
    })

    // Credit the user's internal USDT balance — reuses the wallet/withdrawal
    // rails everything else on the platform already relies on, instead of a new
    // payout path (same pattern as withdrawReferralEarnings in gas.referral.ts).
    const existingUsdt = await tx.wallet.findFirst({ where: { userId, coin: 'USDT' }, select: { network: true } })
    const network = existingUsdt?.network ?? 'BEP20'
    const amountDec = new Prisma.Decimal(usdtAmount)
    const wallet = await tx.wallet.upsert({
      where: { userId_coin_network: { userId, coin: 'USDT', network } },
      create: { userId, coin: 'USDT', network, balance: amountDec, lockedBalance: new Prisma.Decimal(0) },
      update: { balance: { increment: amountDec } },
    })
    await tx.transaction.create({
      data: {
        walletId: wallet.id,
        type: 'airdrop_redeem',
        amount: amountDec,
        fee: new Prisma.Decimal(0),
        status: 'completed',
        metadata: { source: 'airdrop_redeem', pointsBurned: actualPointsBurned, rate: cfg.redeemRate },
      },
    })

    return { pointsBurned: actualPointsBurned, usdtAmount, newBalanceUsdt: Number(wallet.balance) }
  })

  logger.info({ userId, ...result }, 'airdrop points redeemed for USDT')
  notify(
    userId,
    'airdrop_redeem',
    'Points redeemed 🎉',
    `You redeemed ${result.pointsBurned} points for $${result.usdtAmount.toFixed(2)} USDT, credited to your wallet balance.`,
    { pointsBurned: result.pointsBurned, usdtAmount: result.usdtAmount },
    undefined,
    '/airdrop',
  )
  return result
}
