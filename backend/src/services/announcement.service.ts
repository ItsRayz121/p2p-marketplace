// Broadcast announcements — admin-composed product/feature/gas updates fanned
// out across the website banner (web), in-app bell, and Telegram bot.
//
// Channels are independent: "web" needs no fan-out (the banner is queried live
// per user, filtered by dismissals); "bell" writes a Notification row per
// opted-in user; "telegram" DMs every opted-in linked user, THROTTLED to stay
// under Telegram's ~30 msg/sec ceiling. The heavy fan-out runs in a background
// job (see queues) — createAnnouncement only writes the row + enqueues.
import { db } from '../lib/prisma'
import { Prisma } from '@prisma/client'
import { logger } from '../lib/logger'
import { sendTelegramAnnouncement } from '../lib/telegram.notify'

export type AnnouncementChannel = 'web' | 'bell' | 'telegram' | 'inbox'
export const ANNOUNCEMENT_CHANNELS: readonly AnnouncementChannel[] = ['web', 'bell', 'telegram', 'inbox'] as const

export interface CreateAnnouncementInput {
  title: string
  body: string
  linkUrl?: string
  channels: AnnouncementChannel[]
  allowReplies?: boolean
  isImportant?: boolean
  adminId: string
}

/**
 * Preflight reach estimate shown in the admin "Send?" confirmation. Counts the
 * users an announcement would actually touch given current opt-out state.
 */
export async function getAudienceCounts(): Promise<{ bell: number; telegram: number }> {
  const [bell, telegram] = await Promise.all([
    db.user.count({ where: { announcementsEnabled: true, isBanned: false } }),
    // Reachable on Telegram = linked AND not blocked (blocked users would 403).
    db.user.count({ where: { announcementsEnabled: true, isBanned: false, telegramId: { not: null }, telegramBlockedAt: null } }),
  ])
  return { bell, telegram }
}

/** Write the announcement row. The caller enqueues the broadcast job. */
export async function createAnnouncement(input: CreateAnnouncementInput) {
  return db.announcement.create({
    data: {
      title:    input.title,
      body:     input.body,
      linkUrl:  input.linkUrl ?? null,
      channels: input.channels,
      allowReplies: input.allowReplies === true && input.channels.includes('inbox'),
      isImportant: input.isImportant === true && input.channels.includes('inbox'),
      sentByAdminId: input.adminId,
    },
  })
}

const BELL_BATCH = 500          // Notification rows per createMany
// Telegram broadcast pacing. Sequential, one message every TG_SEND_INTERVAL_MS
// → ~20/sec, deliberately under the 30/sec free ceiling with headroom. We do NOT
// fire bursts in parallel: sequential pacing makes 429 back-off correct.
const TG_SEND_INTERVAL_MS = 50
// If Telegram ever asks us to wait longer than this, it's a shadow-ban / heavy
// throttle signal — we ABORT the whole broadcast rather than keep pushing
// ("better no leads than a banned bot"). Lower than the 300s spam-report
// threshold so we bail well before that territory.
const TG_ABORT_RETRY_AFTER_S = 60
// Circuit breaker: if this many recipients in a row reject us (403 / never
// started the bot), something is systemically wrong — abort before we rack up a
// pile of failed sends, which is itself an early shadow-ban signal.
const TG_MAX_CONSECUTIVE_BLOCKED = 25
// Max attempts per user when OUR OWN limiter keeps deferring the send (heavy
// concurrent transactional traffic). After this we skip the user, never the bot.
const TG_MAX_ATTEMPTS = 6

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Deliver an announcement to the bell + Telegram channels. Idempotency is
 * best-effort: the job runs once (attempts:1) and stamps delivery counts. The
 * "web" channel needs no work here — the banner endpoint reads it live.
 */
export async function runAnnouncementBroadcast(announcementId: string): Promise<void> {
  const ann = await db.announcement.findUnique({ where: { id: announcementId } })
  if (!ann) {
    logger.warn({ announcementId }, '[announcement] broadcast: row not found — skipping')
    return
  }
  const channels = ann.channels as AnnouncementChannel[]

  // ── Bell fan-out ──────────────────────────────────────────────────────────
  let bellRecipients = 0
  if (channels.includes('bell')) {
    const metadata = { announcementId: ann.id, ...(ann.linkUrl ? { linkUrl: ann.linkUrl } : {}) } as Prisma.InputJsonValue
    let cursor: string | undefined
    for (;;) {
      const users = await db.user.findMany({
        where: { announcementsEnabled: true, isBanned: false },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BELL_BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      })
      if (users.length === 0) break
      await db.notification.createMany({
        data: users.map((u) => ({
          userId: u.id,
          type: 'announcement',
          title: ann.title,
          body: ann.body,
          metadata,
        })),
      })
      bellRecipients += users.length
      cursor = users[users.length - 1]!.id
      if (users.length < BELL_BATCH) break
    }
    logger.info({ announcementId, bellRecipients }, '[announcement] bell fan-out complete')
  }

  // ── Telegram throttled broadcast ──────────────────────────────────────────
  // Sequential + paced (~20/sec). Honors retry_after on 429, aborts on a
  // shadow-ban-grade back-off, and permanently flags users who 403 so neither
  // this nor any future broadcast/transactional send ever DMs them again.
  let telegramSent = 0
  let telegramFailed = 0
  let telegramBlocked = 0
  if (channels.includes('telegram')) {
    const recipients = await db.user.findMany({
      where: { announcementsEnabled: true, isBanned: false, telegramId: { not: null }, telegramBlockedAt: null },
      select: { telegramId: true },
    })

    const blockedIds: bigint[] = []
    let aborted = false
    let consecutiveBlocked = 0

    outer:
    for (const u of recipients) {
      const tgId = u.telegramId!
      let settled = false
      for (let attempt = 0; attempt < TG_MAX_ATTEMPTS && !settled; attempt++) {
        const r = await sendTelegramAnnouncement(tgId, ann.title, ann.body, ann.linkUrl ?? undefined)

        if (r.ok) { telegramSent++; consecutiveBlocked = 0; settled = true; break }

        if (r.blocked) {
          telegramBlocked++; blockedIds.push(tgId); settled = true
          if (++consecutiveBlocked >= TG_MAX_CONSECUTIVE_BLOCKED) {
            logger.error({ announcementId, consecutiveBlocked },
              '[announcement] too many recipients in a row reject the bot — ABORTING broadcast')
            aborted = true; break outer
          }
          break
        }

        if (r.retryAfter !== undefined) {
          if (r.retryAfter > TG_ABORT_RETRY_AFTER_S) {
            logger.error({ announcementId, retryAfter: r.retryAfter },
              '[announcement] Telegram asked for a long back-off — ABORTING broadcast to protect the bot')
            aborted = true; break outer
          }
          await sleep((r.retryAfter + 1) * 1000)
          continue // honor Telegram's back-off, then retry this user
        }

        if (r.throttledLocally) {
          await sleep(300) // our own global limiter is saturated — wait, then retry
          continue
        }

        // Other transient error — skip this user, don't penalise the bot.
        telegramFailed++; consecutiveBlocked = 0; settled = true
        break
      }
      if (!settled) telegramFailed++ // attempts exhausted (stayed throttled)
      await sleep(TG_SEND_INTERVAL_MS)
    }

    // Persist blocked users in one batch so we never message them again.
    if (blockedIds.length > 0) {
      await db.user.updateMany({
        where: { telegramId: { in: blockedIds } },
        data: { telegramBlockedAt: new Date() },
      }).catch((err) => logger.warn({ err }, '[announcement] failed to flag blocked Telegram users'))
    }

    logger.info(
      { announcementId, telegramSent, telegramFailed, telegramBlocked, aborted },
      '[announcement] telegram broadcast complete',
    )
  }

  await db.announcement.update({
    where: { id: announcementId },
    data: { bellRecipients, telegramSent, telegramFailed: telegramFailed + telegramBlocked },
  }).catch((err) => logger.warn({ err, announcementId }, '[announcement] failed to stamp delivery counts'))
}

/** Active website banners for a user — "web" channel, not yet dismissed. */
export async function getActiveBanners(userId: string) {
  // Respect the opt-out: a user who muted announcements sees no banner either.
  const pref = await db.user.findUnique({ where: { id: userId }, select: { announcementsEnabled: true } })
  if (pref && !pref.announcementsEnabled) return []

  const rows = await db.announcement.findMany({
    where: {
      isActive: true,
      channels: { has: 'web' },
      dismissals: { none: { userId } },
    },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { id: true, title: true, body: true, linkUrl: true, createdAt: true },
  })
  return rows
}

// ── RupChain Official inbox ──────────────────────────────────────────────────
// One stored announcement that everyone reads, so sending costs one row, not one per user.

type OfficialPost = { id: string; title: string; createdAt: Date }
/** Newest official post and newest important one, cached briefly because every page's message badge asks. */
let newestInbox: { at: number; any: OfficialPost | null; important: OfficialPost | null } | null = null
export function clearInboxCache(): void { newestInbox = null }

export interface OfficialState { officialUnread: boolean; officialImportant: { id: string; title: string } | null }

/** Whether RupChain Official has something this user has not opened, and the important post among it. */
export async function getOfficialState(userId: string): Promise<OfficialState> {
  if (!newestInbox || Date.now() - newestInbox.at > 60_000) {
    const find = (extra: { isImportant?: true }) => db.announcement.findFirst({
      where: { isActive: true, channels: { has: 'inbox' }, ...extra }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, createdAt: true },
    })
    const [any, important] = await Promise.all([find({}), find({ isImportant: true })])
    newestInbox = { at: Date.now(), any, important }
  }
  const { any, important } = newestInbox
  const none: OfficialState = { officialUnread: false, officialImportant: null }
  // Almost always nothing new: skip the user lookup for anything older than 30 days.
  const oldest = Date.now() - 30 * 24 * 60 * 60_000
  if (!any || any.createdAt.getTime() < oldest) return none
  const me = await db.user.findUnique({ where: { id: userId }, select: { officialInboxSeenAt: true, announcementsEnabled: true, createdAt: true } })
  if (!me?.announcementsEnabled) return none
  const seen = me.officialInboxSeenAt ?? me.createdAt
  return {
    officialUnread: any.createdAt > seen,
    officialImportant: important && important.createdAt > seen && important.createdAt.getTime() >= oldest ? { id: important.id, title: important.title } : null,
  }
}

export async function getInboxAnnouncements(userId: string) {
  const [items, me] = await Promise.all([
    db.announcement.findMany({
      where: { isActive: true, channels: { has: 'inbox' } },
      orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, title: true, body: true, linkUrl: true, allowReplies: true, isImportant: true, createdAt: true },
    }),
    db.user.findUnique({ where: { id: userId }, select: { officialInboxSeenAt: true, createdAt: true } }),
  ])
  return { items, seenAt: me?.officialInboxSeenAt ?? me?.createdAt ?? null }
}

export async function markInboxSeen(userId: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { officialInboxSeenAt: new Date() } })
}

// ── Ready-made announcements ─────────────────────────────────────────────────

export interface AnnouncementSource { key: string; group: 'Tasks' | 'Giveaways' | 'Promo codes' | 'Blog'; label: string; title: string; body: string; linkUrl: string }

const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' })

/** What is live right now and worth announcing, with the text already written. Admin can still edit it.
 * `wanted` ("task:ID") is kept even when it is too old for the short list. */
export async function getAnnouncementSources(wanted?: string): Promise<AnnouncementSource[]> {
  const now = new Date()
  const newest = <T extends { id: string }>(rows: T[], count: number, kind: string) => rows.filter((r, i) => i < count || `${kind}:${r.id}` === wanted)
  const [allTasks, allGiveaways, allPromos, posts] = await Promise.all([
    db.platformTask.findMany({
      where: { isActive: true, isDraft: false, archivedAt: null, AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, { OR: [{ startsAt: null }, { startsAt: { lte: now } }] }] },
      orderBy: { createdAt: 'desc' }, take: 500,
      select: { id: true, title: true, description: true, rewardPoints: true, rewardUsdt: true, endsAt: true, maxClaims: true, claimedCount: true, budgetUsdt: true, spentUsdt: true },
    }),
    db.gasGiveawayCampaign.findMany({
      where: { isActive: true, status: 'open', OR: [{ entryDeadline: null }, { entryDeadline: { gt: now } }] },
      orderBy: { createdAt: 'desc' }, take: 500,
      select: { id: true, code: true, kolLabel: true, winnerCount: true, amountNative: true, gasTokenConfigId: true, entryDeadline: true },
    }),
    // A code made for one person must never be offered to everyone.
    db.gasPromoCode.findMany({
      where: { isActive: true, allowedUserId: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, code: true, expiresAt: true, marginSpentUsdt: true, marginBudgetUsdt: true },
    }),
    db.blogPost.findMany({ where: { status: 'published' }, orderBy: { publishedAt: 'desc' }, take: 10, select: { id: true, slug: true, title: true, excerpt: true } }),
  ])
  // Same rules as the member's task list: nothing with no spots or no budget left.
  const tasks = newest(allTasks.filter((t) => (t.maxClaims == null || t.claimedCount < t.maxClaims)
    && (t.budgetUsdt == null || t.rewardUsdt == null || Number(t.spentUsdt) + Number(t.rewardUsdt) <= Number(t.budgetUsdt))), 30, 'task')
  const giveaways = newest(allGiveaways, 20, 'giveaway')
  // A used-up code stays switched on but is refused at checkout.
  const promos = newest(allPromos.filter((p) => p.marginSpentUsdt < p.marginBudgetUsdt), 20, 'promo')
  const tokens = new Map((await db.gasTokenConfig.findMany({ where: { id: { in: giveaways.map((g) => g.gasTokenConfigId) } }, select: { id: true, symbol: true } })).map((t) => [t.id, t.symbol]))
  return [
    ...tasks.map((t): AnnouncementSource => {
      const reward = [t.rewardPoints && Number(t.rewardPoints) > 0 ? `${Number(t.rewardPoints)} points` : '', t.rewardUsdt && Number(t.rewardUsdt) > 0 ? `${Number(t.rewardUsdt)} USDT` : ''].filter(Boolean).join(' and ')
      return {
        key: `task:${t.id}`, group: 'Tasks', label: t.title, title: `New task: ${t.title}`.slice(0, 140),
        body: [t.description?.trim(), reward && `Reward: ${reward}.`, t.endsAt && `Open until ${day(t.endsAt)}.`].filter(Boolean).join('\n').slice(0, 2000) || 'A new task is open.',
        linkUrl: '/points?tab=tasks&bucket=available',
      }
    }),
    ...giveaways.map((g): AnnouncementSource => ({
      key: `giveaway:${g.id}`, group: 'Giveaways', label: `${g.kolLabel} (${g.code})`, title: `Gas giveaway: ${g.kolLabel}`.slice(0, 140),
      body: `${g.winnerCount} winner${g.winnerCount === 1 ? '' : 's'} will each get ${Number(g.amountNative)} ${tokens.get(g.gasTokenConfigId) ?? 'in gas'}.${g.entryDeadline ? ` Enter before ${day(g.entryDeadline)}.` : ''}`,
      linkUrl: `/gas/giveaway/${encodeURIComponent(g.code)}`,
    })),
    ...promos.map((p): AnnouncementSource => ({
      key: `promo:${p.id}`, group: 'Promo codes', label: p.code, title: `Gas discount: use code ${p.code}`,
      body: `Enter ${p.code} when you buy gas to pay a lower platform fee.${p.expiresAt ? ` Valid until ${day(p.expiresAt)}.` : ''}`, linkUrl: '/gas',
    })),
    ...posts.map((p): AnnouncementSource => ({
      key: `blog:${p.id}`, group: 'Blog', label: p.title, title: p.title.slice(0, 140), body: p.excerpt?.trim().slice(0, 2000) || 'New on the RupChain blog.', linkUrl: `/blog/${p.slug}`,
    })),
  ]
}

/** Hide a banner for one user (idempotent). */
export async function dismissBanner(userId: string, announcementId: string): Promise<void> {
  await db.announcementDismissal.upsert({
    where: { announcementId_userId: { announcementId, userId } },
    create: { announcementId, userId },
    update: {},
  })
}
