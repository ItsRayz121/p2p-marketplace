/**
 * X post verification for Share & Earn.
 *
 * Read-only: the provider (see xProviders.ts) only looks a public post up by id. Nothing
 * here posts, likes or follows on anyone's behalf, and no X credentials are ever handled.
 *
 * A check can never approve a reward by itself unless an admin switched on auto-approve. It
 * either finds a concrete, user-fixable problem (changes_required), passes (queued for approval
 * with a green summary), or comes back inconclusive (provider down / data missing) and stays in
 * manual review. A provider error is never treated as a failed post.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { db } from '../prisma'
import { redis } from '../redis'
import { env } from '../env'
import { logger } from '../logger'
import { AppError } from '../errors'
import { createAdminNotif } from '../../services/adminNotification.service'
import { DEFAULT_X_PROVIDER, X_PROVIDERS, X_PROVIDER_IDS, isXProviderId, type XPost, type XProvider, type XProviderId } from './xProviders'

export { parseTweet } from './xProviders'

const X_VERIFY_ENABLED_KEY = 'x_verify_enabled'            // default OFF until an admin sets it up
export const X_VERIFY_AUTO_APPROVE_KEY = 'x_verify_auto_approve'  // default OFF
const X_PROVIDER_ID_KEY = 'x_provider_id'
/** One key per provider, AES-256-GCM, never returned to the browser. Switching provider keeps the other keys. */
const providerKeyConfig = (id: XProviderId) => `x_provider_key_enc_${id}`
const X_VERIFY_DAILY_BUDGET_KEY = 'x_verify_daily_budget'  // max provider lookups per UTC day
const X_VERIFY_LOW_BALANCE_KEY = 'x_verify_low_balance_usd' // alert admins below this many US dollars
const X_VERIFY_LAST_ERROR_KEY = 'x_verify_last_error'
const X_VERIFY_LAST_BALANCE_KEY = 'x_verify_last_balance_usd'
const DEFAULT_LOW_BALANCE_USD = 1

const MAX_ATTEMPTS_PER_REWARD = 4
/** A post may be a little late relative to the offer window (clock skew, slow posting). */
const WINDOW_GRACE_MS = 10 * 60_000

// ── Secret handling ──────────────────────────────────────────────────────────

function masterKey(): Buffer | null {
  return env.WALLET_MASTER_KEY ? Buffer.from(env.WALLET_MASTER_KEY, 'hex') : null
}

export function encryptSecret(plain: string): string {
  const key = masterKey()
  if (!key) throw new AppError('SERVICE_UNAVAILABLE', 'Secret storage is not configured on the server', 503)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')
}

export function decryptSecret(blob: string): string | null {
  const key = masterKey()
  if (!key) return null
  try {
    const buf = Buffer.from(blob, 'base64')
    const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
    d.setAuthTag(buf.subarray(12, 28))
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')
  } catch {
    return null
  }
}

async function readConfig(key: string): Promise<string | null> {
  const row = await db.platformConfig.findUnique({ where: { key } })
  const v = row?.value?.trim()
  return v ? v : null
}

export async function writeConfig(key: string, value: string): Promise<void> {
  await db.platformConfig.upsert({ where: { key }, update: { value }, create: { key, value } })
}

async function activeProviderId(): Promise<XProviderId> {
  const id = await readConfig(X_PROVIDER_ID_KEY)
  return isXProviderId(id) ? id : DEFAULT_X_PROVIDER
}

async function getApiKey(id: XProviderId): Promise<string | null> {
  const enc = await readConfig(providerKeyConfig(id))
  return enc ? decryptSecret(enc) : null
}

async function buildProvider(): Promise<{ api: XProvider; id: XProviderId } | null> {
  const id = await activeProviderId()
  const key = await getApiKey(id)
  return key ? { api: X_PROVIDERS[id].make(key), id } : null
}

// ── X follow tasks (Platform Tasks) ──────────────────────────────────────────

const RESERVED_X_PATHS = new Set(['home', 'i', 'intent', 'share', 'search', 'hashtag', 'settings', 'explore', 'messages', 'notifications', 'compose', 'login', 'signup'])
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/

/** `https://x.com/RupChain` → `RupChain`. Null for anything that is not a bare profile link. */
export function parseXProfileHandle(url: string | null | undefined): string | null {
  const m = /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/i.exec((url ?? '').trim())
  return m && m[1] && !RESERVED_X_PATHS.has(m[1].toLowerCase()) ? m[1] : null
}

/** What a member typed (`@name`, `name` or a profile link) → a bare handle, or null if invalid. */
export function normaliseXHandle(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim()
  const fromUrl = parseXProfileHandle(raw)
  const h = (fromUrl ?? raw.replace(/^@/, '')).trim()
  return X_HANDLE_RE.test(h) ? h : null
}

/**
 * Per-member code the member puts in their X bio. A follow alone proves nothing (follower lists are
 * public, so anyone could type another follower's handle); the code proves they own the account.
 * Stateless: derived from the user id, so there is nothing to store or expire.
 */
export function xOwnershipCode(userId: string): string {
  return `RC-${createHmac('sha256', env.JWT_SECRET).update(`x-task-owner:${userId}`).digest('hex').slice(0, 8).toUpperCase()}`
}

export type XTaskCheck = 'ok' | 'not_following' | 'code_missing' | 'not_found' | 'unavailable'

/** Spend `n` provider lookups from today's shared budget. False when the day's budget is used up. */
async function takeLookups(n: number): Promise<boolean> {
  const raw = Number((await readConfig(X_VERIFY_DAILY_BUDGET_KEY)) ?? '200')
  const cap = Number.isFinite(raw) && raw > 0 ? raw : 200
  const key = `xtask:lookups:${new Date().toISOString().slice(0, 10)}`
  const used = await redis.incrby(key, n)
  if (used === n) await redis.expire(key, 2 * 86_400)
  if (used > cap) {
    await recordError('Daily verification budget reached; X follow tasks cannot be checked until tomorrow.')
    return false
  }
  return true
}

/** Whether a provider key is saved (used to refuse publishing an X task that could never verify). */
export async function hasXProviderKey(): Promise<boolean> {
  return !!(await getApiKey(await activeProviderId()))
}

/**
 * Checks (1) the account exists and its bio carries the member's code, then (2) that it follows
 * `target`. A provider failure is `unavailable`, never "not following".
 */
export async function checkXFollowTask(handle: string, target: string, userId: string): Promise<XTaskCheck> {
  const built = await buildProvider()
  if (!built) return 'unavailable'
  const provider = built.api
  try {
    if (!(await takeLookups(X_PROVIDERS[built.id].followLookups))) return 'unavailable'
    const bio = await provider.getProfileBio(handle)
    if (bio === null) return 'not_found'
    if (!bio.toUpperCase().includes(xOwnershipCode(userId))) return 'code_missing'
    const following = await provider.isFollowing(handle, target)
    if (following === null) {
      await recordError('The provider did not return follow data.')
      return 'unavailable'
    }
    await recordError(null)
    return following ? 'ok' : 'not_following'
  } catch (err) {
    logger.warn({ err }, 'x follow task check failed')
    await recordError(err instanceof Error ? err.message : 'Provider error')
    return 'unavailable'
  }
}

// ── Pure checks (unit-testable) ──────────────────────────────────────────────

export interface CheckInput {
  post: XPost
  orderRef: string
  handle: string | null
  windowStart: Date
  windowEnd: Date
}

export interface CheckResult {
  outcome: 'passed' | 'failed' | 'inconclusive'
  /** Problems the user can fix by editing or reposting. */
  issues: string[]
  /** Things we could not verify (shown to admins only). */
  unknown: string[]
}

export function checkPost(i: CheckInput): CheckResult {
  const issues: string[] = []
  const unknown: string[] = []
  const text = i.post.text

  if (i.post.isRetweet) issues.push('Post your own message, not a repost.')
  if (i.post.isReply) issues.push('Post it as a new post, not a reply.')

  if (i.handle) {
    const re = new RegExp(`(^|[^A-Za-z0-9_])@${i.handle.replace(/[^A-Za-z0-9_]/g, '')}(?![A-Za-z0-9_])`, 'i')
    if (!re.test(text)) issues.push(`Mention @${i.handle} in the post.`)
  }
  if (!/(^|\s)#rupchain\b/i.test(text)) issues.push('Include the #RupChain hashtag.')
  if (!/(^|\s)#ad\b/i.test(text)) issues.push('Keep the #ad disclosure in the post.')

  if (i.post.urls === null) {
    unknown.push('Could not read link details from the provider.')
  } else if (!i.post.urls.some((u) => u.includes(`/s/${i.orderRef}`))) {
    issues.push('Keep the link to your order from the suggested post.')
  }

  if (!i.post.createdAt) {
    unknown.push('Could not read when the post was published.')
  } else {
    const t = i.post.createdAt.getTime()
    if (t < i.windowStart.getTime()) issues.push('The post must be published after your order was delivered.')
    else if (t > i.windowEnd.getTime() + WINDOW_GRACE_MS) issues.push('The post was published after the offer ended.')
  }
  if (!i.post.authorHandle) unknown.push('Could not read the post author.')

  if (issues.length) return { outcome: 'failed', issues, unknown }
  if (unknown.length) return { outcome: 'inconclusive', issues, unknown }
  return { outcome: 'passed', issues, unknown }
}

// ── Orchestration ────────────────────────────────────────────────────────────

async function usageToday(): Promise<number> {
  const start = new Date()
  start.setUTCHours(0, 0, 0, 0)
  return db.gasShareReward.count({ where: { verifyCheckedAt: { gte: start } } })
}

async function recordError(msg: string | null): Promise<void> {
  await writeConfig(X_VERIFY_LAST_ERROR_KEY, msg ? `${new Date().toISOString()} ${msg}` : '').catch(() => {})
}

export interface VerifyOutcome {
  ran: boolean
  outcome?: CheckResult['outcome']
  reason?: string
}

/**
 * Look the submitted post up and record the result. Safe to call repeatedly: attempts are capped
 * per reward and per day, and an atomic counter claim stops two requests from both spending credits.
 */
export async function verifyShareReward(rewardId: string, opts: { force?: boolean } = {}): Promise<VerifyOutcome> {
  const enabled = (await readConfig(X_VERIFY_ENABLED_KEY)) === 'true'
  if (!enabled) return { ran: false, reason: 'Automatic verification is off.' }
  const provider = (await buildProvider())?.api
  if (!provider) return { ran: false, reason: 'No provider API key is configured.' }

  const budget = Number((await readConfig(X_VERIFY_DAILY_BUDGET_KEY)) ?? '200')
  if ((await usageToday()) >= (Number.isFinite(budget) ? budget : 200)) {
    await recordError('Daily verification budget reached; new posts wait for manual review.')
    return { ran: false, reason: 'Daily verification budget reached.' }
  }

  const reward = await db.gasShareReward.findUnique({ where: { id: rewardId } })
  if (!reward || !['submitted', 'changes_required'].includes(reward.status)) return { ran: false, reason: 'Nothing to verify.' }
  // Atomic claim: only one caller wins the next attempt number.
  const claim = await db.gasShareReward.updateMany({
    where: { id: rewardId, verifyAttempts: { lt: opts.force ? MAX_ATTEMPTS_PER_REWARD + 3 : MAX_ATTEMPTS_PER_REWARD }, OR: [{ verifyCheckedAt: null }, { verifyCheckedAt: { lt: new Date(Date.now() - 20_000) } }] },
    data: { verifyAttempts: { increment: 1 }, verifyCheckedAt: new Date() },
  })
  if (claim.count === 0) return { ran: false, reason: 'Checked too recently or too many attempts.' }

  const order = await db.gasFeeOrder.findUnique({ where: { id: reward.sourceOrderId } })
  if (!order) return { ran: false, reason: 'Order missing.' }

  let post: XPost | null
  try {
    post = await provider.getPost(reward.postKey)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Provider error'
    logger.warn({ err, rewardId }, 'x verification lookup failed')
    await recordError(msg)
    await db.gasShareReward.update({ where: { id: rewardId }, data: { verifyStatus: 'inconclusive', verifyIssues: [] } })
    return { ran: true, outcome: 'inconclusive', reason: msg }
  }
  if (!post) {
    const issues = ['We could not find that post. Make sure it is public and the link is correct.']
    await db.gasShareReward.update({ where: { id: rewardId }, data: { status: 'changes_required', verifyStatus: 'failed', verifyIssues: issues } })
    return { ran: true, outcome: 'failed' }
  }

  const windowHours = Number((await readConfig('share_reward_window_hours')) ?? '1')
  const start = order.deliveredAt ?? order.updatedAt
  const handle = (await readConfig('share_reward_x_handle'))?.replace(/^@/, '') ?? null
  const result = checkPost({
    post, orderRef: order.orderRef, handle,
    windowStart: start,
    windowEnd: new Date(start.getTime() + (Number.isFinite(windowHours) ? windowHours : 1) * 3_600_000),
  })

  await db.gasShareReward.update({
    where: { id: rewardId },
    data: {
      verifyStatus: result.outcome,
      verifyIssues: result.outcome === 'failed' ? result.issues : result.unknown,
      postAuthor: post.authorHandle,
      postCreatedAt: post.createdAt,
      ...(result.outcome === 'failed' ? { status: 'changes_required' } : {}),
    },
  })
  await recordError(null)
  // Every tenth lookup of the day, refresh the balance so admins hear about a low one in time.
  if ((await usageToday()) % 10 === 0) {
    provider.getBalance().then(async (b) => { await writeConfig(X_VERIFY_LAST_BALANCE_KEY, b === null ? '' : String(b)); await alertIfLow(b) }).catch(() => {})
  }
  return { ran: true, outcome: result.outcome }
}

export interface XSettingsView {
  enabled: boolean
  autoApprove: boolean
  provider: XProviderId
  providers: { id: XProviderId; label: string; site: string; keyHint: string | null }[]
  hasKey: boolean
  dailyBudget: number
  usedToday: number
  lowBalanceUsd: number
  officialHandle: string | null
  lastError: string | null
  lastBalanceUsd: number | null
}

const lowBalance = async () => {
  const v = await readConfig(X_VERIFY_LOW_BALANCE_KEY)
  return v !== null && Number.isFinite(Number(v)) ? Number(v) : DEFAULT_LOW_BALANCE_USD
}

export async function getXSettings(): Promise<XSettingsView> {
  const [enabled, auto, provider, budget, low, handle, lastError, lastBalance, used, keys] = await Promise.all([
    readConfig(X_VERIFY_ENABLED_KEY), readConfig(X_VERIFY_AUTO_APPROVE_KEY), activeProviderId(),
    readConfig(X_VERIFY_DAILY_BUDGET_KEY), lowBalance(),
    readConfig('share_reward_x_handle'), readConfig(X_VERIFY_LAST_ERROR_KEY), readConfig(X_VERIFY_LAST_BALANCE_KEY), usageToday(),
    Promise.all(X_PROVIDER_IDS.map((id) => getApiKey(id))),
  ])
  const providers = X_PROVIDER_IDS.map((id, i) => ({
    id, label: X_PROVIDERS[id].label, site: X_PROVIDERS[id].site,
    // Only the last four characters, never the key itself.
    keyHint: keys[i] ? `••••${keys[i]!.slice(-4)}` : null,
  }))
  return {
    enabled: enabled === 'true',
    autoApprove: auto === 'true',
    provider,
    providers,
    hasKey: !!providers.find((p) => p.id === provider)?.keyHint,
    dailyBudget: Number(budget ?? '200') || 200,
    usedToday: used,
    lowBalanceUsd: low,
    officialHandle: handle?.replace(/^@/, '') ?? null,
    lastError,
    lastBalanceUsd: lastBalance !== null ? Number(lastBalance) : null,
  }
}

export interface XSettingsInput {
  enabled?: boolean | undefined
  autoApprove?: boolean | undefined
  provider?: XProviderId | undefined
  apiKey?: string | undefined
  dailyBudget?: number | undefined
  lowBalanceUsd?: number | undefined
  officialHandle?: string | undefined
}

export async function saveXSettings(i: XSettingsInput): Promise<void> {
  if (i.enabled !== undefined) await writeConfig(X_VERIFY_ENABLED_KEY, String(i.enabled))
  if (i.autoApprove !== undefined) await writeConfig(X_VERIFY_AUTO_APPROVE_KEY, String(i.autoApprove))
  if (i.dailyBudget !== undefined) await writeConfig(X_VERIFY_DAILY_BUDGET_KEY, String(Math.max(1, Math.min(100_000, Math.floor(i.dailyBudget)))))
  if (i.lowBalanceUsd !== undefined) await writeConfig(X_VERIFY_LOW_BALANCE_KEY, String(Math.max(0, i.lowBalanceUsd)))
  if (i.officialHandle !== undefined) {
    const h = i.officialHandle.trim().replace(/^@/, '')
    if (h && !/^[A-Za-z0-9_]{1,15}$/.test(h)) throw new AppError('VALIDATION_ERROR', 'That is not a valid X handle', 400)
    await writeConfig('share_reward_x_handle', h)
  }
  const current = await activeProviderId()
  const provider = i.provider ?? current
  if (i.apiKey !== undefined && i.apiKey.trim()) await writeConfig(providerKeyConfig(provider), encryptSecret(i.apiKey.trim()))
  if (provider !== current) {
    await writeConfig(X_PROVIDER_ID_KEY, provider)
    // The old provider's balance and error say nothing about the new one.
    await writeConfig(X_VERIFY_LAST_BALANCE_KEY, '')
    await recordError(null)
  }
}

const usd = (n: number) => `$${n.toFixed(2)}`

async function alertIfLow(balance: number | null): Promise<void> {
  if (balance === null || balance >= (await lowBalance())) return
  void createAdminNotif({
    category: 'GAS',
    title: 'X check balance is low',
    repeatKey: 'x-credits-low',
    body: `Only ${usd(balance)} is left with the X lookup provider. Top up so Share & Earn posts keep being checked automatically.`,
    href: '/admin/gas/share-rewards',
    roles: ['admin', 'super_admin'],
    telegram: false,
  })
}

/** Calls the provider once to prove the key works and read what is left on the account. */
export async function testXConnection(): Promise<{ ok: boolean; message: string }> {
  const built = await buildProvider()
  if (!built) return { ok: false, message: 'No API key is saved for this provider yet.' }
  try {
    const balance = await built.api.getBalance()
    await writeConfig(X_VERIFY_LAST_BALANCE_KEY, balance === null ? '' : String(balance))
    await recordError(null)
    await alertIfLow(balance)
    return { ok: true, message: balance === null ? 'Connected. The provider did not report a balance.' : `Connected. ${usd(balance)} left.` }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not reach the provider'
    await recordError(message)
    return { ok: false, message }
  }
}
