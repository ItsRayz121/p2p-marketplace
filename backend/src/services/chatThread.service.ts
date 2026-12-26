import { AVATAR_STATS } from '../lib/avatarSelect'
import { getDisputedUserIds } from '../lib/tradingHold'
import { Prisma } from '@prisma/client'
import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { AppError } from '../lib/errors'
import { FLAGS, isFlagEnabled } from './platformFlags.service'
import { notify } from '../lib/notify'
import { logger } from '../lib/logger'

/**
 * Persistent counterparty messaging (Phase 4).
 *
 * One permanent ChatThread per unordered user pair (canonical userAId < userBId,
 * mirroring TradeStreak), reused across every trade the pair ever does. Each trade
 * is a TradeEpisode marker inside the thread, spanning BOTH markets. A thread also
 * comes into existence when either side finds the other by username search and
 * starts a conversation directly (startThread) — trading together is no longer
 * required, so BlockedUser is the escape hatch for unwanted contact.
 *
 * Everything is gated by `messaging_inbox_enabled` (default OFF): while OFF, the
 * lifecycle hooks below no-op (no thread/episode writes at all) and the inbox is
 * hidden, so deploying changes nothing until a super-admin flips the flag.
 *
 * The lifecycle hooks (openEpisode/closeEpisode) are BEST-EFFORT and never throw —
 * a messaging failure must never break or roll back a trade.
 */

export type Market = 'usdt' | 'ctm'

/** Canonical ordering: the smaller id is always userA. */
function canonicalPair(x: string, y: string): { userAId: string; userBId: string } {
  return x < y ? { userAId: x, userBId: y } : { userAId: y, userBId: x }
}

/** Prisma `where` fragment excluding the caller's self-notes thread (userAId === userBId
 *  is otherwise impossible — see getOrCreateSelfThread). Shared by getInbox and
 *  getInboxSummary so the two queries can't drift on what counts as a "real" thread. */
function excludeSelfThread(userId: string) {
  return { NOT: { userAId: userId, userBId: userId } }
}

/** Flattens `tradeStats.badge` onto the user object as `badge`, matching the
 *  shape every other surface (marketplace/profile/trade) exposes it in — keeps
 *  getInbox and getThread from independently drifting on this transform. */
function toChatUser<T extends { tradeStats: { badge: string; equippedBadge?: string | null; equippedCosmetics?: unknown } | null }>(
  raw: T,
): Omit<T, 'tradeStats'> & { badge: string | null; equippedBadge: string | null; equippedCosmetics: unknown } {
  const { tradeStats, ...rest } = raw
  return { ...rest, badge: tradeStats?.badge ?? null, equippedBadge: tradeStats?.equippedBadge ?? null, equippedCosmetics: tradeStats?.equippedCosmetics ?? null }
}

/** Get or create the thread for a pair. Idempotent under concurrency (upsert). */
async function getOrCreateThread(x: string, y: string): Promise<{ id: string; userAId: string; userBId: string }> {
  const { userAId, userBId } = canonicalPair(x, y)
  const thread = await db.chatThread.upsert({
    where: { userAId_userBId: { userAId, userBId } },
    update: {},
    create: { userAId, userBId },
    select: { id: true, userAId: true, userBId: true },
  })
  return thread
}

// ─── Lifecycle hooks (best-effort, called from trade services) ───────────────

/**
 * Record that a trade opened between two users: ensures the pair's thread exists,
 * creates the episode marker (idempotent on market+tradeId), and posts a system
 * divider line. No-op when the feature flag is OFF. Never throws.
 */
export async function openEpisode(params: {
  market: Market
  tradeId: string
  tradeRef: string
  buyerId: string
  sellerId: string
  fiatAmount?: Prisma.Decimal | number | string | null
}): Promise<void> {
  try {
    if (!(await isFlagEnabled(FLAGS.MESSAGING_INBOX))) return
    if (params.buyerId === params.sellerId) return
    const thread = await getOrCreateThread(params.buyerId, params.sellerId)
    const fiat = params.fiatAmount != null ? new Prisma.Decimal(params.fiatAmount) : null
    // Idempotent: unique (market, tradeId) means a retried open won't duplicate.
    const existing = await db.tradeEpisode.findUnique({
      where: { market_tradeId: { market: params.market, tradeId: params.tradeId } },
      select: { id: true },
    })
    if (existing) return
    await db.tradeEpisode.create({
      data: {
        threadId: thread.id,
        market: params.market,
        tradeId: params.tradeId,
        tradeRef: params.tradeRef,
        outcome: 'active',
        ...(fiat ? { fiatAmount: fiat } : {}),
      },
    })
    await db.chatThreadMessage.create({
      data: {
        threadId: thread.id,
        senderId: '',
        isSystem: true,
        body: `Trade ${params.tradeRef} opened.`,
      },
    })
    await db.chatThread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date() } })
  } catch (err) {
    logger.warn({ err, tradeId: params.tradeId }, 'openEpisode failed (non-fatal)')
  }
}

/**
 * Record a trade reaching a terminal state. Updates the episode outcome + endedAt
 * and posts a system divider. Never throws.
 *
 * NOT flag-gated (unlike openEpisode): an episode only exists if the flag was ON
 * when the trade opened, and closing one that exists is always cheap + correct.
 * Gating this on the flag was a bug — trades that completed while the flag was
 * OFF left their episode stuck at `active` forever, showing "In progress" in the
 * inbox even though the trade was long done. reconcileTradeEpisodes.ts backfills
 * the ones already stuck; keeping this ungated stops new ones from accruing
 * whenever the flag is toggled.
 */
export async function closeEpisode(params: {
  market: Market
  tradeId: string
  outcome: 'completed' | 'cancelled' | 'expired' | 'disputed' | 'dispute_resolved'
}): Promise<void> {
  try {
    const episode = await db.tradeEpisode.findUnique({
      where: { market_tradeId: { market: params.market, tradeId: params.tradeId } },
      select: { id: true, threadId: true, tradeRef: true, outcome: true },
    })
    if (!episode) return
    // 'disputed' is not strictly terminal, but we still surface it; don't overwrite
    // an already-finalized completed/cancelled/expired/dispute_resolved outcome.
    if (['completed', 'cancelled', 'expired', 'dispute_resolved'].includes(episode.outcome)) return
    await db.tradeEpisode.update({
      where: { id: episode.id },
      data: { outcome: params.outcome, endedAt: new Date() },
    })
    const label: Record<string, string> = {
      completed: 'completed', cancelled: 'cancelled', expired: 'expired', disputed: 'disputed', dispute_resolved: 'resolved',
    }
    await db.chatThreadMessage.create({
      data: {
        threadId: episode.threadId,
        senderId: '',
        isSystem: true,
        body: `Trade ${episode.tradeRef} ${label[params.outcome] ?? params.outcome}.`,
      },
    })
    await db.chatThread.update({ where: { id: episode.threadId }, data: { lastMessageAt: new Date() } })
  } catch (err) {
    logger.warn({ err, tradeId: params.tradeId }, 'closeEpisode failed (non-fatal)')
  }
}

/**
 * Undo a 'disputed' episode closure when the dispute is DISMISSED and the trade
 * hands back to its real in-progress rung — otherwise the inbox would show the
 * thread as permanently "Disputed" even though the trade resumed normally.
 * Only reopens from 'disputed'; never touches a genuinely terminal outcome.
 */
export async function reopenEpisode(params: { market: Market; tradeId: string }): Promise<void> {
  try {
    const episode = await db.tradeEpisode.findUnique({
      where: { market_tradeId: { market: params.market, tradeId: params.tradeId } },
      select: { id: true, threadId: true, tradeRef: true, outcome: true },
    })
    if (!episode || episode.outcome !== 'disputed') return
    await db.tradeEpisode.update({ where: { id: episode.id }, data: { outcome: 'active', endedAt: null } })
    // Narrate the resume the same way closeEpisode narrates a close — otherwise
    // the inbox timeline shows a "disputed" divider with no explanation of how
    // the trade got back to active.
    await db.chatThreadMessage.create({
      data: {
        threadId: episode.threadId,
        senderId: '',
        isSystem: true,
        body: `Trade ${episode.tradeRef} resumed — the dispute was dismissed.`,
      },
    })
    await db.chatThread.update({ where: { id: episode.threadId }, data: { lastMessageAt: new Date() } })
  } catch (err) {
    logger.warn({ err, tradeId: params.tradeId }, 'reopenEpisode failed (non-fatal)')
  }
}

// ─── User-facing reads/writes (routes) ───────────────────────────────────────

function assertParticipant(thread: { userAId: string; userBId: string }, userId: string): void {
  if (thread.userAId !== userId && thread.userBId !== userId) {
    throw new AppError('FORBIDDEN', 'Not a participant of this conversation', 403)
  }
}

/** True if either side has blocked the other. */
async function isBlockedEitherWay(aId: string, bId: string): Promise<boolean> {
  const hit = await db.blockedUser.findFirst({
    where: { OR: [{ blockerId: aId, blockedId: bId }, { blockerId: bId, blockedId: aId }] },
    select: { id: true },
  })
  return !!hit
}

type LastMessageRow = {
  threadId: string; senderId: string; body: string; isSystem: boolean; deliveredAt: Date | null; readAt: Date | null
  createdAt: Date; sharedAdMarket: string | null; sharedGasChainSlug: string | null; deletedAt: Date | null; attachmentUrl: string | null
}

/** Inbox: the user's threads, newest activity first, with unread + active-trade counts. */
export async function getInbox(userId: string) {
  const threads = await db.chatThread.findMany({
    // Exclude the self-notes thread at the query level, not just after fetching —
    // it's surfaced separately as the pinned "My Notes" entry. Filtering post-take
    // instead of here would let it silently occupy one of the 100 slots below and
    // push out the 100th real conversation for anyone with that many threads.
    where: { OR: [{ userAId: userId }, { userBId: userId }], ...excludeSelfThread(userId) },
    orderBy: { lastMessageAt: 'desc' },
    take: 100,
    select: {
      id: true, userAId: true, userBId: true, lastMessageAt: true, unreadByA: true, unreadByB: true,
      userA: { select: { id: true, username: true, fullName: true, avatarUrl: true, lastSeenAt: true, tradeStats: { select: { badge: true, equippedBadge: true, equippedCosmetics: true } } } },
      userB: { select: { id: true, username: true, fullName: true, avatarUrl: true, lastSeenAt: true, tradeStats: { select: { badge: true, equippedBadge: true, equippedCosmetics: true } } } },
      episodes: { select: { outcome: true } },
    },
  })

  // Newest message per thread. Deliberately NOT a nested `messages: { take: 1 }`:
  // Prisma 5 runs that as one `WHERE threadId IN (...)` query with no LIMIT and
  // trims in memory, so every inbox load pulled every message of all 100 threads
  // (~2,000 rows) across the network — real egress on the Supabase pooler.
  // DISTINCT ON uses the (threadId, createdAt) index and returns ≤ 1 row/thread.
  const threadIds = threads.map((t) => t.id)
  const lastRows = threadIds.length
    ? await db.$queryRaw<LastMessageRow[]>`
        SELECT DISTINCT ON ("threadId") "threadId", "senderId", "body", "isSystem", "deliveredAt", "readAt",
               "createdAt", "sharedAdMarket", "sharedGasChainSlug", "deletedAt", "attachmentUrl"
        FROM "ChatThreadMessage"
        WHERE "threadId" IN (${Prisma.join(threadIds)})
        ORDER BY "threadId", "createdAt" DESC`
    : []
  const lastByThread = new Map(lastRows.map((r) => [r.threadId, r]))

  // Loading the inbox is the recipient's device "seeing" the thread list — mark
  // every not-yet-delivered message the OTHER side sent as delivered now. Read
  // still requires actually opening the thread (getThread).
  if (threadIds.length) {
    await db.chatThreadMessage.updateMany({
      where: { threadId: { in: threadIds }, senderId: { not: userId }, isSystem: false, deliveredAt: null },
      data: { deliveredAt: new Date() },
    }).catch(() => {})
  }

  const disputedIds = await getDisputedUserIds(threads.map((t) => (t.userAId === userId ? t.userBId : t.userAId)))
  return threads.map((t) => {
    const isA = t.userAId === userId
    const other = toChatUser(isA ? t.userB : t.userA)
    const disputed = disputedIds.has(other.id)
    const unread = isA ? t.unreadByA : t.unreadByB
    const activeTrades = t.episodes.filter((e) => e.outcome === 'active').length
    // Trades between these two people that are in dispute right now (cleared when it resolves).
    const disputedTrades = t.episodes.filter((e) => e.outcome === 'disputed').length
    const last = lastByThread.get(t.id)
    return {
      threadId: t.id,
      other: disputed ? { ...other, disputed: true } : other,
      lastMessageAt: t.lastMessageAt,
      lastMessagePreview: last && !last.deletedAt ? (last.body || (last.sharedAdMarket ? '📎 Shared a listing' : last.sharedGasChainSlug ? '⛽ Shared gas fees' : last.attachmentUrl ? (last.attachmentUrl.includes('/video/upload/') ? '🎤 Voice message' : '📷 Photo') : '')) : null,
      lastMessageStatus: last && last.senderId === userId
        ? (last.readAt ? 'read' : last.deliveredAt ? 'delivered' : 'sent')
        : null,
      unread,
      activeTrades,
      disputedTrades,
      totalTrades: t.episodes.length,
    }
  })
}

/** Total active-trade episodes across all the user's threads (dropdown badge). */
export async function getInboxSummary(userId: string): Promise<{ unreadThreads: number; activeTrades: number }> {
  // Two COUNTs instead of loading every thread + every trade episode: this badge is
  // fetched often, and the old shape shipped hundreds of rows per call over the pool.
  // Both exclude the self-notes thread — see getInbox above.
  const [unreadThreads, activeTrades] = await Promise.all([
    db.chatThread.count({
      where: { ...excludeSelfThread(userId), OR: [{ userAId: userId, unreadByA: true }, { userBId: userId, unreadByB: true }] },
    }),
    db.tradeEpisode.count({
      where: { outcome: 'active', thread: { OR: [{ userAId: userId }, { userBId: userId }], ...excludeSelfThread(userId) } },
    }),
  ])
  return { unreadThreads, activeTrades }
}

export interface SharedAdPreview {
  market: Market
  id: string
  /** True when the referenced Ad/CtmListing no longer exists (deleted since shared). */
  deleted: boolean
  side?: 'buy' | 'sell'
  status?: string
  symbol?: string
  name?: string
  logoUrl?: string | null
  /** USDT ad network (BEP20, Aptos, …) — absent for CTM tokens. */
  network?: string | null
  /** PKR price, as a string (Prisma Decimal → string). */
  price?: string
}

/**
 * Batch-resolve one-tap-shared listing references to their CURRENT live state
 * (see the sharedAdMarket/sharedAdId comment on ChatThreadMessage) — a shared
 * card should always show what's true right now, not a stale send-time price.
 * A ref whose row no longer exists is simply absent from the returned map;
 * callers fill in `{ deleted: true }` themselves.
 */
export async function resolveSharedAdPreviews(refs: { market: Market; id: string }[]): Promise<Map<string, SharedAdPreview>> {
  const map = new Map<string, SharedAdPreview>()
  if (refs.length === 0) return map
  const usdtIds = [...new Set(refs.filter((r) => r.market === 'usdt').map((r) => r.id))]
  const ctmIds = [...new Set(refs.filter((r) => r.market === 'ctm').map((r) => r.id))]
  const [ads, listings] = await Promise.all([
    usdtIds.length
      ? db.ad.findMany({ where: { id: { in: usdtIds } }, select: { id: true, side: true, status: true, coin: true, network: true, price: true } })
      : Promise.resolve([]),
    ctmIds.length
      ? db.ctmListing.findMany({ where: { id: { in: ctmIds } }, select: { id: true, side: true, status: true, pricePerUnit: true, token: { select: { symbol: true, name: true, logoUrl: true } } } })
      : Promise.resolve([]),
  ])
  for (const a of ads) {
    map.set(`usdt:${a.id}`, { market: 'usdt', id: a.id, deleted: false, side: a.side, status: a.status, symbol: a.coin, name: a.coin, logoUrl: null, network: a.network, price: a.price.toString() })
  }
  for (const l of listings) {
    map.set(`ctm:${l.id}`, { market: 'ctm', id: l.id, deleted: false, side: l.side, status: l.status, symbol: l.token.symbol, name: l.token.name, logoUrl: l.token.logoUrl ?? null, network: null, price: l.pricePerUnit.toString() })
  }
  return map
}

export interface SharedGasPreview {
  slug: string
  /** True when the chain no longer exists, or has since been hidden/archived. */
  deleted: boolean
  name?: string
  symbol?: string
  logoUrl?: string | null
  networkLabel?: string
}

/**
 * Batch-resolve one-tap-shared gas-chain references to their CURRENT live
 * config — mirrors resolveSharedAdPreviews. Gas chains aren't user-owned, so
 * there's no ownership check, just a "is it still publicly shown" gate: a
 * chain the admin has since hidden/archived resolves as deleted rather than
 * still advertising a chain that's no longer available.
 */
export async function resolveSharedGasPreviews(slugs: string[]): Promise<Map<string, SharedGasPreview>> {
  const map = new Map<string, SharedGasPreview>()
  const uniqueSlugs = [...new Set(slugs.map((s) => s.toUpperCase()))]
  if (uniqueSlugs.length === 0) return map
  const chains = await db.gasChainConfig.findMany({
    where: { slug: { in: uniqueSlugs } },
    select: { slug: true, name: true, symbol: true, logoUrl: true, networkLabel: true, isVisibleToUsers: true, isArchived: true },
  })
  for (const c of chains) {
    map.set(c.slug, {
      slug: c.slug,
      deleted: !c.isVisibleToUsers || c.isArchived,
      name: c.name,
      symbol: c.symbol,
      logoUrl: c.logoUrl,
      networkLabel: c.networkLabel,
    })
  }
  return map
}

/**
 * Validate a one-tap-shared gas-chain slug at send time and return its
 * canonical (DB-cased) slug. Shared by both DM and channel message posting
 * so the availability rule can never drift between the two surfaces.
 */
export async function assertSharedGasChainAvailable(slug: string): Promise<string> {
  const chain = await db.gasChainConfig.findUnique({
    where: { slug: slug.toUpperCase() },
    select: { slug: true, isVisibleToUsers: true, isArchived: true },
  })
  if (!chain || !chain.isVisibleToUsers || chain.isArchived) {
    throw new AppError('VALIDATION_ERROR', 'This gas chain is no longer available', 400)
  }
  return chain.slug
}

/**
 * Full thread view: messages + episode dividers + relationship stats.
 * `markRead` (default true) controls the per-message readAt receipt only —
 * pass false for a background poll while the tab isn't actually visible, so a
 * "Read" tick isn't shown for a message nobody has actually looked at yet.
 * Delivery (deliveredAt) and the thread-level unread flag are unaffected.
 */
export async function getThread(userId: string, threadId: string, markRead = true) {
  const thread = await db.chatThread.findUnique({
    where: { id: threadId },
    select: {
      id: true, userAId: true, userBId: true,
      userA: { select: { id: true, username: true, fullName: true, avatarUrl: true, lastSeenAt: true, tradeStats: { select: { badge: true, equippedBadge: true, equippedCosmetics: true } } } },
      userB: { select: { id: true, username: true, fullName: true, avatarUrl: true, lastSeenAt: true, tradeStats: { select: { badge: true, equippedBadge: true, equippedCosmetics: true } } } },
      messages: { orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, senderId: true, body: true, attachmentUrl: true, deletedAt: true, isSystem: true, deliveredAt: true, readAt: true, createdAt: true, clientId: true, sharedAdMarket: true, sharedAdId: true, sharedGasChainSlug: true, replyToId: true, reactions: true } },
      episodes: { orderBy: { startedAt: 'asc' }, select: { id: true, market: true, tradeId: true, tradeRef: true, outcome: true, fiatAmount: true, startedAt: true, endedAt: true } },
    },
  })
  if (!thread) throw new AppError('NOT_FOUND', 'Conversation not found', 404)
  assertParticipant(thread, userId)

  // Mark read for this viewer — opening the thread means every message the
  // OTHER side sent has now been delivered AND seen (delivered may already be
  // set from an inbox-list fetch; read always follows from opening the thread).
  // These ticks are only ever shown to the SENDER on their own later fetch (see
  // receiptStatus below), which queries fresh from the DB — so there's nothing
  // to backfill into the response built from the pre-update `thread.messages`
  // read above.
  const isA = thread.userAId === userId
  const now = new Date()
  await Promise.all([
    db.chatThread.update({
      where: { id: threadId },
      data: isA ? { unreadByA: false } : { unreadByB: false },
    }),
    db.chatThreadMessage.updateMany({
      where: { threadId, senderId: { not: userId }, isSystem: false, deliveredAt: null },
      data: { deliveredAt: now },
    }),
    markRead
      ? db.chatThreadMessage.updateMany({
          where: { threadId, senderId: { not: userId }, isSystem: false, readAt: null },
          data: { readAt: now },
        })
      : Promise.resolve(null),
  ]).catch((err) => logger.warn({ err, threadId }, 'failed to mark thread read/delivered (non-fatal)'))

  const stats = { completed: 0, cancelled: 0, expired: 0, disputed: 0, active: 0, total: thread.episodes.length }
  const s = stats as Record<string, number>
  for (const e of thread.episodes) {
    // dispute_resolved folds into `completed` — same "done" bucket the rest of
    // the codebase uses for it (see reconcileTradeEpisodes.ts, CtmStatusTimeline).
    const key = e.outcome === 'dispute_resolved' ? 'completed' : e.outcome
    if (key in stats) s[key] = (s[key] ?? 0) + 1
  }

  // ── Unify the timeline: the actual per-trade room chat still lives in
  //    TradeMessage / CtmTradeMessage (source of truth for a trade, untouched).
  //    The inbox is a UNION VIEW that folds each episode's real messages into
  //    the thread's own free-chat messages, so a line typed in the trade room
  //    shows up here too. Trade *system* step-lines ("proof uploaded",
  //    "payment confirmed"…) are included too and render as centered status
  //    lines: they used to be hidden, which left the inbox silent on exactly the
  //    moments a trader needs to act. postCtm/TradeSystemMessage bump the
  //    counterparty's unread flag (bumpThreadForTradeStep) so they surface.
  const usdtTradeIds = thread.episodes.filter((e) => e.market === 'usdt').map((e) => e.tradeId)
  const ctmTradeIds = thread.episodes.filter((e) => e.market === 'ctm').map((e) => e.tradeId)
  const [usdtMsgs, ctmMsgs] = await Promise.all([
    usdtTradeIds.length
      ? db.tradeMessage.findMany({
          where: { tradeId: { in: usdtTradeIds } },
          select: { id: true, senderId: true, message: true, attachmentUrl: true, isSystem: true, createdAt: true, deliveredAt: true, readAt: true },
        })
      : Promise.resolve([]),
    ctmTradeIds.length
      ? db.ctmTradeMessage.findMany({
          where: { tradeId: { in: ctmTradeIds } },
          select: { id: true, senderId: true, message: true, attachmentUrl: true, isSystem: true, createdAt: true, deliveredAt: true, readAt: true },
        })
      : Promise.resolve([]),
  ])

  type Msg = { id: string; senderId: string; body: string; attachmentUrl: string | null; deletedAt: Date | null; isSystem: boolean; createdAt: Date; status: 'sent' | 'delivered' | 'read' | null; clientId: string | null; sharedAdMarket: string | null; sharedAdId: string | null; sharedGasChainSlug: string | null; replyToId: string | null; reactions?: unknown }
  // Prefix trade-message ids so they can never collide with thread-message ids.
  // Only the thread's own messages support soft delete + shared-ad references —
  // folded trade-room lines never carry a deletedAt, but DO carry their own real
  // receipt status now that TradeMessage/CtmTradeMessage have deliveredAt/readAt
  // columns (marked by the trade room's own getMessages, not by this read-only view).
  const receiptStatus = (senderId: string, deliveredAt: Date | null, readAt: Date | null): Msg['status'] =>
    senderId !== userId ? null : readAt ? 'read' : deliveredAt ? 'delivered' : 'sent'
  const messages: Msg[] = [
    ...thread.messages.map((m) => ({ id: m.id, senderId: m.senderId, body: m.body, attachmentUrl: m.attachmentUrl, deletedAt: m.deletedAt, isSystem: m.isSystem, createdAt: m.createdAt, status: receiptStatus(m.senderId, m.deliveredAt, m.readAt), clientId: m.clientId, sharedAdMarket: m.sharedAdMarket, sharedAdId: m.sharedAdId, sharedGasChainSlug: m.sharedGasChainSlug, replyToId: m.replyToId, reactions: m.reactions })),
    ...usdtMsgs.map((m) => ({ id: `tm_${m.id}`, senderId: m.senderId, body: m.message, attachmentUrl: m.attachmentUrl, deletedAt: null, isSystem: m.isSystem, createdAt: m.createdAt, status: receiptStatus(m.senderId, m.deliveredAt, m.readAt), clientId: null, sharedAdMarket: null, sharedAdId: null, sharedGasChainSlug: null, replyToId: null })),
    ...ctmMsgs.map((m) => ({ id: `cm_${m.id}`, senderId: m.senderId, body: m.message, attachmentUrl: m.attachmentUrl, deletedAt: null, isSystem: m.isSystem, createdAt: m.createdAt, status: receiptStatus(m.senderId, m.deliveredAt, m.readAt), clientId: null, sharedAdMarket: null, sharedAdId: null, sharedGasChainSlug: null, replyToId: null })),
  ].sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) // id tie-break keeps same-millisecond lifecycle lines in a stable order across polls
    // Redact retracted messages to a tombstone in the inbox view (the row itself
    // is retained in the DB for dispute review). Also clear the shared-ad/
    // shared-gas reference so a retracted "share" message can't still resolve
    // and surface live data after retraction.
    .map((m) => (m.deletedAt ? { ...m, body: '', attachmentUrl: null, sharedAdMarket: null, sharedAdId: null, sharedGasChainSlug: null } : m))

  // Resolve any shared-ad/shared-gas references to their CURRENT live state
  // (price, side, whether it's still active) rather than a stale send-time
  // snapshot — a one-tap-shared card should always reflect what the recipient
  // would actually see if they tapped through to it right now.
  const sharedRefs = messages
    .filter((m): m is Msg & { sharedAdMarket: string; sharedAdId: string } => !!m.sharedAdMarket && !!m.sharedAdId)
    .map((m) => ({ market: m.sharedAdMarket as Market, id: m.sharedAdId }))
  const sharedGasSlugs = messages
    .filter((m): m is Msg & { sharedGasChainSlug: string } => !!m.sharedGasChainSlug)
    .map((m) => m.sharedGasChainSlug)
  const [sharedAdMap, sharedGasMap] = await Promise.all([
    resolveSharedAdPreviews(sharedRefs),
    resolveSharedGasPreviews(sharedGasSlugs),
  ])
  const byId = new Map(messages.map((x) => [x.id, x]))
  const messagesWithSharedAd = messages.map(({ reactions: rawReactions, ...m }) => ({
    ...m,
    reactions: m.deletedAt ? [] : summarizeReactions(rawReactions, userId),
    replyTo: m.replyToId
      ? (() => {
          const o = byId.get(m.replyToId!)
          if (!o) return { id: m.replyToId!, senderId: '', preview: '', hasImage: false, deleted: true }
          return o.deletedAt
            ? { id: o.id, senderId: o.senderId, preview: '', hasImage: false, deleted: true }
            : { id: o.id, senderId: o.senderId, preview: o.body.slice(0, 120), hasImage: !!o.attachmentUrl, deleted: false }
        })()
      : null,
    sharedAd: m.sharedAdMarket && m.sharedAdId
      ? sharedAdMap.get(`${m.sharedAdMarket}:${m.sharedAdId}`) ?? { market: m.sharedAdMarket as Market, id: m.sharedAdId, deleted: true }
      : null,
    sharedGas: m.sharedGasChainSlug
      ? sharedGasMap.get(m.sharedGasChainSlug.toUpperCase()) ?? { slug: m.sharedGasChainSlug, deleted: true }
      : null,
  }))

  // Live status for ACTIVE episodes so the thread can show a progress bar (H1).
  // The episode's own `outcome` stays 'active' the whole time, so we join to the
  // real trade for its granular status. Bounded — usually 0–1 active per thread.
  const activeUsdtIds = thread.episodes.filter((e) => e.market === 'usdt' && e.outcome === 'active').map((e) => e.tradeId)
  const activeCtmIds = thread.episodes.filter((e) => e.market === 'ctm' && e.outcome === 'active').map((e) => e.tradeId)
  const [uStatuses, cStatuses] = await Promise.all([
    activeUsdtIds.length ? db.trade.findMany({ where: { id: { in: activeUsdtIds } }, select: { id: true, status: true, takerFirst: true } }) : Promise.resolve([]),
    activeCtmIds.length ? db.ctmTrade.findMany({ where: { id: { in: activeCtmIds } }, select: { id: true, status: true, takerFirst: true } }) : Promise.resolve([]),
  ])
  const liveByTrade = new Map([...uStatuses, ...cStatuses].map((t) => [t.id, { status: t.status as string, takerFirst: t.takerFirst }]))

  // Whether THIS viewer has already rated each completed trade — lets the inbox
  // hide the "Rate this trade" prompt once a rating is in (H2). Only completed
  // episodes can be rated, so we scope the lookup to them.
  const completedUsdtIds = thread.episodes.filter((e) => e.market === 'usdt' && e.outcome === 'completed').map((e) => e.tradeId)
  const completedCtmIds = thread.episodes.filter((e) => e.market === 'ctm' && e.outcome === 'completed').map((e) => e.tradeId)
  const [uRatings, cRatings] = await Promise.all([
    completedUsdtIds.length ? db.tradeRating.findMany({ where: { tradeId: { in: completedUsdtIds }, ratedByUserId: userId }, select: { tradeId: true } }) : Promise.resolve([]),
    completedCtmIds.length ? db.ctmTradeRating.findMany({ where: { tradeId: { in: completedCtmIds }, ratedByUserId: userId }, select: { tradeId: true } }) : Promise.resolve([]),
  ])
  const ratedByMe = new Set<string>([...uRatings, ...cRatings].map((r) => r.tradeId))

  const other = toChatUser(isA ? thread.userB : thread.userA)
  const [blockedByMe, blockedMe] = await Promise.all([
    db.blockedUser.findUnique({ where: { blockerId_blockedId: { blockerId: userId, blockedId: other.id } }, select: { id: true } }),
    db.blockedUser.findUnique({ where: { blockerId_blockedId: { blockerId: other.id, blockedId: userId } }, select: { id: true } }),
  ])
  return {
    threadId: thread.id,
    other,
    stats,
    episodes: thread.episodes.map((e) => ({
      ...e,
      fiatAmount: e.fiatAmount ? e.fiatAmount.toString() : null,
      status: e.outcome === 'active' ? (liveByTrade.get(e.tradeId)?.status ?? null) : null,
      takerFirst: liveByTrade.get(e.tradeId)?.takerFirst ?? false,
      ratedByMe: e.outcome === 'completed' ? ratedByMe.has(e.tradeId) : false,
    })),
    messages: messagesWithSharedAd,
    blockedByMe: !!blockedByMe,
    blockedMe: !!blockedMe,
  }
}

const MESSAGE_SELECT = { id: true, senderId: true, body: true, attachmentUrl: true, isSystem: true, createdAt: true, sharedAdMarket: true, sharedAdId: true, sharedGasChainSlug: true, replyToId: true } as const

/**
 * Post a message to a thread. Sender must be a participant. Bumps the other's
 * unread. `clientId` (optional) makes retried sends idempotent: the frontend's
 * auto-retry-on-failure reuses the same clientId, so a retry after a lost
 * response returns the original message instead of creating a duplicate.
 * `sharedAd` (optional) is a one-tap "share my listing" — the sender's OWN
 * active Ad/CtmListing, validated below so nobody can share someone else's
 * listing or a listing that's paused/deleted. `sharedGasChainSlug` (optional)
 * is a one-tap "share gas fees" — no ownership to check (chains aren't
 * user-owned), just that the chain is real and still shown to users.
 */
export async function postThreadMessage(
  userId: string,
  threadId: string,
  body: string,
  attachmentUrl?: string,
  clientId?: string,
  sharedAd?: { market: Market; id: string },
  sharedGasChainSlug?: string,
  /** Quote-reply to an earlier message in this same thread. */
  replyToId?: string,
) {
  const text = body.trim()
  if (!text && !attachmentUrl && !sharedAd && !sharedGasChainSlug) throw new AppError('VALIDATION_ERROR', 'Message is empty', 400)
  if (text.length > 2000) throw new AppError('VALIDATION_ERROR', 'Message too long', 400)
  if (sharedAd && sharedGasChainSlug) throw new AppError('VALIDATION_ERROR', 'Cannot share a listing and gas fees in the same message', 400)
  // Voice notes are Cloudinary audio (/video/upload/); honour the admin kill-switch.
  if (attachmentUrl?.includes('/video/upload/') && !(await isFlagEnabled(FLAGS.VOICE_MESSAGES, true))) {
    throw new AppError('FEATURE_DISABLED', 'Voice messages are currently disabled', 403)
  }

  const thread = await db.chatThread.findUnique({ where: { id: threadId }, select: { id: true, userAId: true, userBId: true } })
  if (!thread) throw new AppError('NOT_FOUND', 'Conversation not found', 404)
  assertParticipant(thread, userId)

  const otherId = thread.userAId === userId ? thread.userBId : thread.userAId
  if (await isBlockedEitherWay(userId, otherId)) {
    throw new AppError('FORBIDDEN', 'You can no longer message this person', 403)
  }

  if (replyToId) {
    // Folded trade-room lines (tm_/cm_) live in other tables and can't be quoted.
    const original = replyToId.startsWith('tm_') || replyToId.startsWith('cm_')
      ? null
      : await db.chatThreadMessage.findFirst({ where: { id: replyToId, threadId }, select: { id: true } })
    if (!original) throw new AppError('VALIDATION_ERROR', 'The message you are replying to is not available', 400)
  }

  if (sharedAd) {
    if (sharedAd.market === 'usdt') {
      const ad = await db.ad.findUnique({ where: { id: sharedAd.id }, select: { userId: true, status: true } })
      if (!ad || ad.userId !== userId) throw new AppError('FORBIDDEN', 'You can only share your own listings', 403)
      if (ad.status !== 'active') throw new AppError('VALIDATION_ERROR', 'This listing is no longer active', 400)
    } else {
      const listing = await db.ctmListing.findUnique({ where: { id: sharedAd.id }, select: { status: true, merchantProfile: { select: { userId: true } } } })
      if (!listing || listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'You can only share your own listings', 403)
      if (listing.status !== 'active') throw new AppError('VALIDATION_ERROR', 'This listing is no longer active', 400)
    }
  }
  const gasChainSlug = sharedGasChainSlug ? await assertSharedGasChainAvailable(sharedGasChainSlug) : undefined

  // clientId is sent on every send, not just retries, so this must stay a
  // single round trip on the common path — attempt the create and only fall
  // back to a lookup on the rare unique-constraint hit (matches the same
  // create-then-catch-P2002 idempotency convention used by gas.ledger.ts).
  const isA = thread.userAId === userId
  try {
    const [message] = await db.$transaction([
      db.chatThreadMessage.create({
        data: {
          threadId, senderId: userId, body: text, clientId: clientId ?? null,
          ...(replyToId ? { replyToId } : {}),
          ...(attachmentUrl ? { attachmentUrl } : {}),
          ...(sharedAd ? { sharedAdMarket: sharedAd.market, sharedAdId: sharedAd.id } : {}),
          ...(gasChainSlug ? { sharedGasChainSlug: gasChainSlug } : {}),
        },
        select: MESSAGE_SELECT,
      }),
      db.chatThread.update({
        where: { id: threadId },
        // Bump the OTHER participant's unread flag.
        data: { lastMessageAt: new Date(), ...(isA ? { unreadByB: true } : { unreadByA: true }) },
      }),
    ])
    // Notify the other party (self-notes thread has no "other" side). Bell
    // always updates live (SSE); the device buzz is coalesced to one per
    // 5-minute window per thread, mirroring trade chat's chatbuzz key.
    if (otherId !== userId) {
      void (async () => {
        const sender = await db.user.findUnique({ where: { id: userId }, select: { username: true } })
        const senderLabel = sender?.username ?? 'Someone'
        const preview = text.length > 60 ? text.slice(0, 57) + '…' : text || (attachmentUrl ? (attachmentUrl.includes('/video/upload/') ? '🎤 Voice message' : 'Sent a photo') : gasChainSlug ? '⛽ Shared gas fees' : 'New message')
        const buzzKey = `notif:chatbuzz:dm:${otherId}:${threadId}`
        const claimed = await redis.set(buzzKey, '1', 'EX', 300, 'NX').catch(() => 'OK')
        const silent = claimed === null
        notify(otherId, 'message', senderLabel, preview, { threadId }, undefined, '/messages/' + threadId, { silent, telegram: false })
      })().catch(() => {})
    }
    return message
  } catch (err) {
    // A retry of the same clientId (lost response, or a race between two
    // near-simultaneous retries) hits the unique constraint — return the
    // already-created row instead of failing or duplicating it.
    if (clientId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await db.chatThreadMessage.findUnique({
        where: { threadId_senderId_clientId: { threadId, senderId: userId, clientId } },
        select: MESSAGE_SELECT,
      })
      if (existing) return existing
    }
    throw err
  }
}

// Retraction is only allowed within this window of sending (matches the support
// chat). The original row is retained for dispute review regardless.
const MESSAGE_DELETE_WINDOW_MS = 15 * 60 * 1000

/**
 * Soft-delete (retract) one of the viewer's own thread messages. Only the
 * thread's own free-chat messages are deletable — folded trade-room lines (ids
 * prefixed tm_/cm_) and the counterparty's messages are not. The row is retained
 * for dispute review; the inbox renders a tombstone in its place.
 */
/** The quick-reaction set offered in the chat UI; the server rejects anything else. */
export const REACTION_EMOJIS = ['👍', '👎', '❤️', '😂', '😮', '😢', '🙏'] as const

/** Collapse the stored { userId: emoji } map into per-emoji counts for the viewer. */
export function summarizeReactions(raw: unknown, viewerId: string): Array<{ emoji: string; count: number; mine: boolean }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const byEmoji = new Map<string, { count: number; mine: boolean }>()
  for (const [uid, emoji] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof emoji !== 'string') continue
    const cur = byEmoji.get(emoji) ?? { count: 0, mine: false }
    cur.count += 1
    if (uid === viewerId) cur.mine = true
    byEmoji.set(emoji, cur)
  }
  return [...byEmoji.entries()].map(([emoji, v]) => ({ emoji, ...v }))
}

/** Set (or, with null / the same emoji again, clear) the viewer's reaction on a thread message. */
export async function reactToThreadMessage(userId: string, threadId: string, messageId: string, emoji: string | null) {
  if (messageId.startsWith('tm_') || messageId.startsWith('cm_')) throw new AppError('NOT_FOUND', 'Message not found', 404)
  if (emoji !== null && !(REACTION_EMOJIS as readonly string[]).includes(emoji)) throw new AppError('VALIDATION_ERROR', 'Unsupported reaction', 400)
  const thread = await db.chatThread.findUnique({ where: { id: threadId }, select: { id: true, userAId: true, userBId: true } })
  if (!thread) throw new AppError('NOT_FOUND', 'Conversation not found', 404)
  assertParticipant(thread, userId)
  const otherId = thread.userAId === userId ? thread.userBId : thread.userAId
  if (await isBlockedEitherWay(userId, otherId)) throw new AppError('FORBIDDEN', 'You can no longer interact with this person', 403)
  const message = await db.chatThreadMessage.findUnique({ where: { id: messageId }, select: { threadId: true, isSystem: true, deletedAt: true, reactions: true } })
  if (!message || message.threadId !== threadId || message.isSystem || message.deletedAt) throw new AppError('NOT_FOUND', 'Message not found', 404)
  const current = message.reactions && typeof message.reactions === 'object' && !Array.isArray(message.reactions) ? { ...(message.reactions as Record<string, string>) } : {}
  if (emoji === null || current[userId] === emoji) delete current[userId]
  else current[userId] = emoji
  await db.chatThreadMessage.update({ where: { id: messageId }, data: { reactions: Object.keys(current).length ? current : Prisma.DbNull } })
  return { reactions: summarizeReactions(current, userId) }
}

export async function deleteThreadMessage(userId: string, threadId: string, messageId: string) {
  // Folded trade-room messages carry a prefix and live in another table — never
  // retractable from the inbox.
  if (messageId.startsWith('tm_') || messageId.startsWith('cm_')) {
    throw new AppError('NOT_FOUND', 'Message not found', 404)
  }
  const message = await db.chatThreadMessage.findUnique({
    where: { id: messageId },
    select: { id: true, threadId: true, senderId: true, isSystem: true, deletedAt: true, createdAt: true },
  })
  if (!message || message.threadId !== threadId || message.senderId !== userId || message.isSystem) {
    throw new AppError('NOT_FOUND', 'Message not found', 404)
  }
  if (message.deletedAt) return { ok: true } // idempotent
  if (Date.now() - message.createdAt.getTime() > MESSAGE_DELETE_WINDOW_MS) {
    throw new AppError('VALIDATION_ERROR', 'Messages can only be deleted within 15 minutes of sending.', 400)
  }
  await db.chatThreadMessage.update({ where: { id: messageId }, data: { deletedAt: new Date() } })
  return { ok: true }
}

// ─── Username search + cold contact ──────────────────────────────────────────

/** Up to 10 users whose username OR display name matches, for the "find someone" search box. */
export async function searchUsers(userId: string, rawQuery: string) {
  const q = rawQuery.trim().replace(/^@/, '')
  if (q.length < 2) return []
  const [users, blockedEitherWay] = await Promise.all([
    db.user.findMany({
      where: {
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { fullName: { contains: q, mode: 'insensitive' } },
        ],
        NOT: { id: userId },
        isBanned: false,
        isSuspended: false,
      },
      select: { id: true, username: true, fullName: true, avatarUrl: true, tradeStats: AVATAR_STATS },
      // Exact/prefix matches first, then alphabetical, so typing the full
      // handle reliably surfaces that one account first.
      orderBy: { username: 'asc' },
      take: 10,
    }),
    db.blockedUser.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const blocked = new Set(blockedEitherWay.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)))
  return users.filter((u) => !blocked.has(u.id)).map(toChatUser)
}

/**
 * Get-or-create the viewer's own private-notes thread ("My Notes" — a
 * Saved-Messages-style scratchpad only they can see). A ChatThread with
 * userAId === userBId is otherwise never created — search and startThread both
 * refuse a self-target — so this is the one deliberate path into it, reached
 * via the dedicated "My Notes" entry in the inbox rather than by typing your
 * own username.
 */
export async function getOrCreateSelfThread(userId: string): Promise<{ threadId: string }> {
  const thread = await getOrCreateThread(userId, userId)
  return { threadId: thread.id }
}

/**
 * Start (or resume) a conversation with any user by username — no shared trade
 * required. This is the intentional cold-DM path search enables; BlockedUser
 * is what lets either side shut it down afterward.
 */
export async function startThread(userId: string, targetUsername: string): Promise<{ threadId: string }> {
  const target = await db.user.findFirst({
    where: { username: { equals: targetUsername.trim().replace(/^@/, ''), mode: 'insensitive' } },
    select: { id: true },
  })
  if (!target) throw new AppError('NOT_FOUND', 'No user with that username', 404)
  if (target.id === userId) throw new AppError('VALIDATION_ERROR', "You can't message yourself", 400)
  if (await isBlockedEitherWay(userId, target.id)) {
    throw new AppError('FORBIDDEN', 'You can no longer message this person', 403)
  }
  const thread = await getOrCreateThread(userId, target.id)
  return { threadId: thread.id }
}

/** Block the OTHER participant of a thread — either side may initiate. Idempotent. */
export async function blockThreadUser(userId: string, threadId: string): Promise<void> {
  const thread = await db.chatThread.findUnique({ where: { id: threadId }, select: { userAId: true, userBId: true } })
  if (!thread) throw new AppError('NOT_FOUND', 'Conversation not found', 404)
  assertParticipant(thread, userId)
  // The self-notes thread has no "other" side — the frontend never shows a block
  // control for it, but refuse it here too so a direct API call can't create a
  // self-block that then locks the user out of their own notes (postThreadMessage
  // refuses to send once isBlockedEitherWay matches, and there is no UI to undo it).
  if (thread.userAId === thread.userBId) throw new AppError('VALIDATION_ERROR', "You can't block yourself", 400)
  const otherId = thread.userAId === userId ? thread.userBId : thread.userAId
  await db.blockedUser.upsert({
    where: { blockerId_blockedId: { blockerId: userId, blockedId: otherId } },
    update: {},
    create: { blockerId: userId, blockedId: otherId },
  })
}

export async function unblockThreadUser(userId: string, threadId: string): Promise<void> {
  const thread = await db.chatThread.findUnique({ where: { id: threadId }, select: { userAId: true, userBId: true } })
  if (!thread) throw new AppError('NOT_FOUND', 'Conversation not found', 404)
  assertParticipant(thread, userId)
  const otherId = thread.userAId === userId ? thread.userBId : thread.userAId
  await db.blockedUser.deleteMany({ where: { blockerId: userId, blockedId: otherId } })
}

/**
 * A trade STEP (system line: "proof uploaded", "payment confirmed"…) was just
 * posted into a trade room. Those lines are shown in the pair's inbox thread, so
 * bump the counterparty's unread flag and the thread ordering exactly like a
 * typed message — otherwise the step sits invisible in the inbox until someone
 * opens the thread. The actor is the sender; the other trade party is the
 * recipient. Best-effort, never throws.
 */
export async function bumpThreadForTradeStep(market: Market, tradeId: string, actorId: string): Promise<void> {
  try {
    const trade = market === 'usdt'
      ? await db.trade.findUnique({ where: { id: tradeId }, select: { buyerId: true, sellerId: true } })
      : await db.ctmTrade.findUnique({ where: { id: tradeId }, select: { buyerId: true, sellerId: true } })
    if (!trade) return
    await bumpThreadForTradeMessage({ buyerId: trade.buyerId, sellerId: trade.sellerId, senderId: actorId })
  } catch (err) {
    logger.warn({ err, tradeId }, 'bumpThreadForTradeStep failed (non-fatal)')
  }
}

/**
 * Best-effort hook: a real per-trade room message was just posted, so bump the
 * pair's inbox thread (lastMessageAt + the recipient's unread) to keep the inbox
 * ordering/unread accurate — the trade message itself stays in TradeMessage /
 * CtmTradeMessage and is folded into the thread view by getThread(). No-op while
 * the inbox flag is OFF; never throws (a messaging failure must not break chat).
 */
export async function bumpThreadForTradeMessage(params: {
  buyerId: string
  sellerId: string
  senderId: string
}): Promise<void> {
  try {
    if (!(await isFlagEnabled(FLAGS.MESSAGING_INBOX))) return
    if (params.buyerId === params.sellerId) return
    const thread = await getOrCreateThread(params.buyerId, params.sellerId)
    const senderIsA = params.senderId === thread.userAId
    await db.chatThread.update({
      where: { id: thread.id },
      // Bump the recipient's unread flag (the participant who is NOT the sender).
      data: { lastMessageAt: new Date(), ...(senderIsA ? { unreadByB: true } : { unreadByA: true }) },
    })
  } catch (err) {
    logger.warn({ err, senderId: params.senderId }, 'bumpThreadForTradeMessage failed (non-fatal)')
  }
}
