import { AVATAR_STATS } from '../lib/avatarSelect'
import { randomBytes } from 'crypto'
import { Prisma } from '@prisma/client'
import { db } from '../lib/prisma'
import { mayUseOfficialName, usesOfficialName } from '../lib/officialName'
import { AppError } from '../lib/errors'
import { assertCloudinaryUrl } from '../lib/upload'
import { assertSafeChannelText } from '../lib/channelTextSafety'
import { notify } from '../lib/notify'
import {
  CHANNELS_MAX_PER_USER_KEY, CHANNELS_MAX_PER_USER_DEFAULT,
  CHANNELS_MAX_MEMBERS_KEY, CHANNELS_MAX_MEMBERS_DEFAULT,
  getNumberConfig, FLAGS, isFlagEnabled,
} from './platformFlags.service'
import { resolveSharedAdPreviews, resolveSharedGasPreviews, assertSharedGasChainAvailable, summarizeReactions, REACTION_EMOJIS, type Market } from './chatThread.service'
import { slugify as baseSlugify } from './blog.service'
import { logger } from '../lib/logger'

/**
 * Telegram-style broadcast Channels. One owner posts text-only updates; every
 * other member is read-only (see the Channel/ChannelMember/ChannelMessage
 * comments in schema.prisma for why this is a separate model from ChatThread,
 * which is always a 2-person DM).
 */

const MESSAGE_MAX_LEN = 4000

// Static path segments registered under /channels/:idOrSlug in channel.routes.ts
// (e.g. GET /channels/directory) always win over the parametric route, so a
// channel slug equal to one of these would be permanently unreachable by slug.
const RESERVED_SLUGS = new Set(['directory', 'suggested'])

/** Base slug + a short random suffix, retried on the rare collision. Reuses
 *  blog.service.ts's slugify (diacritic-stripping etc.) rather than a second,
 *  divergent implementation — only the collision-retry strategy differs (blog
 *  posts append -2/-3…, channels get a short random suffix). */
async function generateUniqueSlug(name: string): Promise<string> {
  const base = baseSlugify(name).slice(0, 40)
  const baseIsReserved = RESERVED_SLUGS.has(base)
  for (let attempt = 0; attempt < 8; attempt++) {
    const suffix = randomBytes(3).toString('hex') // 24 bits — plenty once combined with a retry loop
    const slug = attempt === 0 && !baseIsReserved ? base : `${base}-${suffix}`
    if (RESERVED_SLUGS.has(slug)) continue
    const existing = await db.channel.findUnique({ where: { slug }, select: { id: true } })
    if (!existing) return slug
  }
  // Practically unreachable — fall back to a fully random slug.
  return randomBytes(8).toString('hex')
}

function assertOwner(channel: { ownerId: string }, userId: string): void {
  if (channel.ownerId !== userId) throw new AppError('FORBIDDEN', 'Only the channel owner can do that', 403)
}

const CHANNEL_CARD_SELECT = {
  id: true, name: true, description: true, slug: true, visibility: true, avatarUrl: true,
  memberCount: true, ownerId: true, lastMessageAt: true, createdAt: true, autoShareListings: true,
  owner: { select: { id: true, username: true, fullName: true, avatarUrl: true, tradeStats: AVATAR_STATS } },
} as const

/** Channels the user owns or has joined, newest activity first. */
export async function listMyChannels(userId: string) {
  const [memberships, hidden] = await Promise.all([
    db.channelMember.findMany({
      where: { userId },
      select: { role: true, channel: { select: CHANNEL_CARD_SELECT } },
      orderBy: { channel: { lastMessageAt: 'desc' } },
    }),
    hiddenChannels(userId),
  ])
  return memberships.map((m) => ({ ...m.channel, myRole: m.role as 'owner' | 'subscriber', hidden: hidden.has(m.channel.id) }))
}

async function hiddenChannels(userId: string): Promise<Set<string>> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { hiddenChannelIds: true } })
  return new Set(user?.hiddenChannelIds ?? [])
}

const HIDDEN_MAX = 500

/** Take a channel out of the user's own list, or put it back. Membership does not change. */
export async function setChannelHidden(userId: string, channelId: string, hidden: boolean): Promise<void> {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { id: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  const now = await hiddenChannels(userId)
  if (now.has(channelId) === hidden) return
  if (hidden) now.add(channelId)
  else now.delete(channelId)
  await db.user.update({ where: { id: userId }, data: { hiddenChannelIds: [...now].slice(-HIDDEN_MAX) } })
}

/**
 * Find a public channel by its exact name (any letter case) or link name. There is
 * deliberately no browsing or partial match: strangers' channels could be scams, so a
 * user has to already know which one they want.
 */
export async function searchChannelDirectory(userId: string, rawQuery: string) {
  const q = rawQuery.trim()
  if (q.length < 3) return []
  const channels = await db.channel.findMany({
    where: {
      visibility: 'public',
      owner: { isBanned: false, isSuspended: false },
      OR: [{ name: { equals: q, mode: 'insensitive' as const } }, { slug: q.toLowerCase() }],
    },
    select: CHANNEL_CARD_SELECT,
    orderBy: { memberCount: 'desc' },
    take: 10,
  })
  const memberships = await db.channelMember.findMany({
    where: { userId, channelId: { in: channels.map((c) => c.id) } },
    select: { channelId: true },
  })
  const joined = new Set(memberships.map((m) => m.channelId))
  return channels.map((c) => ({ ...c, isMember: joined.has(c.id) }))
}

const SUGGESTED_MAX = 5

/**
 * Public channels of people the user has completed a trade with, that they have not joined yet.
 * Open, dropped and disputed trades don't count, and there is no fallback: nobody else's
 * channel is ever offered, nor one the user hid. Any other channel is found by searching its exact name.
 */
export async function suggestedChannels(userId: string) {
  const mine = { OR: [{ buyerId: userId }, { sellerId: userId }] }
  const recent = { orderBy: { createdAt: 'desc' as const }, take: 100, select: { buyerId: true, sellerId: true } }
  const [usdt, ctm, unwanted, blocks] = await Promise.all([
    db.trade.findMany({ where: { ...mine, status: 'crypto_released' }, ...recent }),
    db.ctmTrade.findMany({ where: { ...mine, status: 'completed' }, ...recent }),
    hiddenChannels(userId),
    db.blockedUser.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const hidden = new Set([userId, ...blocks.flatMap((b) => [b.blockerId, b.blockedId])])
  const partners = [...new Set([...usdt, ...ctm].map((t) => (t.buyerId === userId ? t.sellerId : t.buyerId)))]

  const ownedBy = (ownerIds: string[]) => {
    const ids = ownerIds.filter((id) => !hidden.has(id))
    if (ids.length === 0) return Promise.resolve([])
    return db.channel.findMany({
      where: {
        ownerId: { in: ids },
        visibility: 'public',
        owner: { isBanned: false, isSuspended: false },
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 20,
      select: {
        ...CHANNEL_CARD_SELECT,
        members: { where: { userId }, select: { id: true } },
      },
    })
  }
  const found = await ownedBy(partners)
  return found
    .filter((c) => c.members.length === 0 && !unwanted.has(c.id))
    .slice(0, SUGGESTED_MAX)
    .map(({ members: _members, ...c }) => ({ ...c, isMember: false }))
}

/** RupChain Official sits in the same tab, so only staff may name a channel after us. */
async function assertNameAllowed(userId: string, name: string): Promise<void> {
  if (!usesOfficialName(name)) return
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } })
  if (!mayUseOfficialName(user?.role)) throw new AppError('VALIDATION_ERROR', 'Channel names cannot use the RupChain name. Pick another name.', 400)
}

export async function createChannel(userId: string, input: { name: string; description?: string | undefined; visibility: 'public' | 'private' }): Promise<{ id: string; slug: string }> {
  await assertNameAllowed(userId, input.name)
  const name = input.name.trim()
  if (name.length < 3) throw new AppError('VALIDATION_ERROR', 'Channel name must be at least 3 characters', 400)
  const description = input.description?.trim() || null

  // Known race (not fixed, low priority): this is check-then-act, so two
  // near-simultaneous creates from the same user right at the cap could both
  // pass. Requires deliberate double-tap/multi-tab abuse of a soft, non-
  // financial limit — same risk tolerance as other pre-existing checks in this
  // codebase (e.g. gas.freeCode.ts's first-order eligibility check).
  const maxPerUser = await getNumberConfig(CHANNELS_MAX_PER_USER_KEY, CHANNELS_MAX_PER_USER_DEFAULT)
  const ownedCount = await db.channel.count({ where: { ownerId: userId } })
  if (ownedCount >= maxPerUser) {
    throw new AppError('VALIDATION_ERROR', `You can own at most ${maxPerUser} channels`, 400)
  }

  const slug = await generateUniqueSlug(name)
  try {
    const channel = await db.channel.create({
      data: {
        ownerId: userId, name, description, slug, visibility: input.visibility,
        members: { create: { userId, role: 'owner' } },
      },
      select: { id: true, slug: true },
    })
    return channel
  } catch (err) {
    // Same-name race: another create() committed the same slug between our
    // uniqueness check and this insert (see generateUniqueSlug's check-then-act
    // comment above).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError('VALIDATION_ERROR', 'A channel with that name was just created — try a different name', 400)
    }
    throw err
  }
}

/** Full channel view — meta always returned; `messages` only populated for members (or the public preview caller explicitly opts out of via listMessages). */
export async function getChannel(userId: string, idOrSlug: string) {
  const channel = await db.channel.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: CHANNEL_CARD_SELECT,
  })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  const membership = await db.channelMember.findUnique({
    where: { channelId_userId: { channelId: channel.id, userId } },
    select: { role: true },
  })
  if (!membership && channel.visibility === 'private' && idOrSlug !== channel.slug) {
    // A private channel previews fine to a non-member who arrived via its
    // CURRENT invite slug (so the Join button can render) — but not to someone
    // who only has its id (e.g. a kicked ex-member, or a stale cached link), and
    // not after the owner rotates the slug. See joinChannel's matching check.
    throw new AppError('NOT_FOUND', 'Channel not found', 404)
  }
  return { ...channel, myRole: (membership?.role as 'owner' | 'subscriber' | undefined) ?? null, isMember: !!membership }
}

const CHANNEL_MESSAGE_SELECT = {
  id: true, senderId: true, body: true, attachmentUrl: true, deletedAt: true, editedAt: true, isSystem: true, createdAt: true,
  clientId: true, sharedAdMarket: true, sharedAdId: true, sharedAdPriceSnapshot: true, sharedAdPrevPriceSnapshot: true, sharedGasChainSlug: true, replyToId: true,
} as const

/** Compact quote of an earlier broadcast — never exposes more than a short preview. */
type ReplyTarget = { id: string; preview: string; hasImage: boolean; deleted: boolean }

async function resolveReplyTargets(
  channelId: string,
  messages: Array<{ id: string; body: string; attachmentUrl: string | null; deletedAt: Date | null; replyToId: string | null }>,
): Promise<Map<string, ReplyTarget>> {
  const out = new Map<string, ReplyTarget>()
  const toTarget = (m: { id: string; body: string; attachmentUrl: string | null; deletedAt: Date | null }): ReplyTarget =>
    m.deletedAt
      ? { id: m.id, preview: '', hasImage: false, deleted: true }
      : { id: m.id, preview: m.body.slice(0, 120), hasImage: !!m.attachmentUrl, deleted: false }
  const loaded = new Map(messages.map((m) => [m.id, m]))
  const missing: string[] = []
  for (const m of messages) {
    if (!m.replyToId || out.has(m.replyToId)) continue
    const orig = loaded.get(m.replyToId)
    if (orig) out.set(orig.id, toTarget(orig))
    else missing.push(m.replyToId)
  }
  if (missing.length) {
    const rows = await db.channelMessage.findMany({
      where: { channelId, id: { in: [...new Set(missing)] } },
      select: { id: true, body: true, attachmentUrl: true, deletedAt: true },
    })
    for (const r of rows) out.set(r.id, toTarget(r))
  }
  return out
}

/** Message history — members only (a non-member must join first, matching the invite-link model). */
export async function listChannelMessages(userId: string, channelId: string) {
  const membership = await db.channelMember.findUnique({
    where: { channelId_userId: { channelId, userId } },
    select: { id: true },
  })
  if (!membership) throw new AppError('FORBIDDEN', 'Join this channel to see its messages', 403)
  // Newest 500, not oldest — `desc` + reverse. A channel that outlives 500
  // broadcasts must keep showing its LATEST posts, not get stuck showing only
  // whatever happened to be sent first.
  const rows = await db.channelMessage.findMany({
    where: { channelId },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { ...CHANNEL_MESSAGE_SELECT, reactions: true },
  })
  rows.reverse()
  const messages = rows.map((m) => (m.deletedAt
    ? { ...m, body: '', attachmentUrl: null, sharedAdMarket: null, sharedAdId: null, sharedAdPriceSnapshot: null, sharedAdPrevPriceSnapshot: null, sharedGasChainSlug: null }
    : m))

  // Resolve one-tap-shared listings/gas chains to their CURRENT live state,
  // same as the DM inbox (see resolveSharedAdPreviews/resolveSharedGasPreviews)
  // for everything EXCEPT price: a channel post's price is overridden below
  // with the per-message sharedAdPriceSnapshot taken at send time, so a
  // broadcast history of "Price updated" posts keeps showing what each post
  // actually announced instead of drifting to today's price.
  const refs = messages
    .filter((m): m is typeof m & { sharedAdMarket: string; sharedAdId: string } => !!m.sharedAdMarket && !!m.sharedAdId)
    .map((m) => ({ market: m.sharedAdMarket as Market, id: m.sharedAdId }))
  const gasSlugs = messages
    .filter((m): m is typeof m & { sharedGasChainSlug: string } => !!m.sharedGasChainSlug)
    .map((m) => m.sharedGasChainSlug)
  const [sharedAdMap, sharedGasMap] = await Promise.all([
    resolveSharedAdPreviews(refs),
    resolveSharedGasPreviews(gasSlugs),
  ])
  const replyTargets = await resolveReplyTargets(channelId, messages)
  return messages.map((m) => {
    const { sharedAdPriceSnapshot, sharedAdPrevPriceSnapshot, reactions: rawReactions, ...rest } = m
    return {
      ...rest,
      reactions: m.deletedAt ? [] : summarizeReactions(rawReactions, userId),
      replyTo: m.replyToId ? (replyTargets.get(m.replyToId) ?? { id: m.replyToId, preview: '', hasImage: false, deleted: true }) : null,
      sharedAd: m.sharedAdMarket && m.sharedAdId
        ? {
            ...(sharedAdMap.get(`${m.sharedAdMarket}:${m.sharedAdId}`) ?? { market: m.sharedAdMarket as Market, id: m.sharedAdId, deleted: true }),
            // Rows sent before the snapshot column existed have no stored price —
            // fall back to the live-resolved one rather than showing nothing.
            ...(sharedAdPriceSnapshot != null ? { price: sharedAdPriceSnapshot.toString() } : {}),
            ...(sharedAdPrevPriceSnapshot != null ? { prevPrice: sharedAdPrevPriceSnapshot.toString() } : {}),
          }
        : null,
      sharedGas: m.sharedGasChainSlug
        ? sharedGasMap.get(m.sharedGasChainSlug.toUpperCase()) ?? { slug: m.sharedGasChainSlug, deleted: true }
        : null,
    }
  })
}

/**
 * Join by id (public channels) OR by
 * slug (required for a private channel: knowing only its id, e.g. from having
 * been a member before, must NOT be enough — otherwise a kicked member could
 * just rejoin, and kickMember would provide no real ban).
 */
export async function joinChannel(userId: string, idOrSlug: string): Promise<void> {
  const channel = await db.channel.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: { id: true, visibility: true, slug: true, memberCount: true },
  })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  if (channel.visibility === 'private' && idOrSlug !== channel.slug) {
    throw new AppError('NOT_FOUND', 'Channel not found', 404)
  }
  const existing = await db.channelMember.findUnique({ where: { channelId_userId: { channelId: channel.id, userId } }, select: { id: true } })
  if (existing) return unhideJoined(userId, channel.id) // idempotent

  const maxMembers = await getNumberConfig(CHANNELS_MAX_MEMBERS_KEY, CHANNELS_MAX_MEMBERS_DEFAULT)
  // Guarded atomic increment — updateMany only touches the row (and only
  // increments) while still under the cap, closing the check-then-act race two
  // concurrent joins on an almost-full channel could otherwise both slip through.
  const capped = await db.channel.updateMany({
    where: { id: channel.id, memberCount: { lt: maxMembers } },
    data: { memberCount: { increment: 1 } },
  })
  if (capped.count === 0) throw new AppError('VALIDATION_ERROR', 'This channel is full', 400)
  try {
    await db.channelMember.create({ data: { channelId: channel.id, userId, role: 'subscriber' } })
  } catch (err) {
    // Roll back the increment — either member creation genuinely failed, or a
    // concurrent duplicate-join race lost to another request past the
    // `existing` check above (P2002 on the channelId+userId unique constraint).
    // Logged rather than silently swallowed: if THIS also fails, memberCount is
    // left one over actual membership, which is worth knowing about even though
    // there's no automatic retry for it.
    await db.channel.update({ where: { id: channel.id }, data: { memberCount: { decrement: 1 } } })
      .catch((rollbackErr) => logger.warn({ err: rollbackErr, channelId: channel.id }, 'joinChannel: memberCount rollback failed (non-fatal, count may now be inflated)'))
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return
    throw err
  }
  await unhideJoined(userId, channel.id)
}

/** Someone who joins a channel they once hid wants to see it again. Never fails the join itself. */
async function unhideJoined(userId: string, channelId: string): Promise<void> {
  await setChannelHidden(userId, channelId, false)
    .catch((err) => logger.warn({ err, channelId }, 'joinChannel: could not unhide the channel (non-fatal)'))
}

export async function leaveChannel(userId: string, channelId: string): Promise<void> {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  if (channel.ownerId === userId) {
    throw new AppError('VALIDATION_ERROR', 'Delete the channel instead of leaving your own channel', 400)
  }
  const membership = await db.channelMember.findUnique({ where: { channelId_userId: { channelId, userId } }, select: { id: true } })
  if (!membership) return // idempotent
  await db.$transaction([
    db.channelMember.delete({ where: { id: membership.id } }),
    db.channel.update({ where: { id: channelId }, data: { memberCount: { decrement: 1 } } }),
  ])
}

export async function updateChannel(userId: string, channelId: string, input: { name?: string | undefined; description?: string | undefined; visibility?: 'public' | 'private' | undefined; avatarUrl?: string | undefined; autoShareListings?: boolean | undefined }) {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true, name: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)
  const name = input.name?.trim()
  if (name !== undefined && name !== channel.name) await assertNameAllowed(userId, name)
  if (name !== undefined && name.length < 3) throw new AppError('VALIDATION_ERROR', 'Channel name must be at least 3 characters', 400)
  // Only our own Cloudinary uploads — same rule as user avatars — prevents
  // storing arbitrary third-party image URLs (tracking pixels, phishing).
  if (input.avatarUrl !== undefined) assertCloudinaryUrl(input.avatarUrl, 'avatarUrl')
  const updated = await db.channel.update({
    where: { id: channelId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      ...(input.autoShareListings !== undefined ? { autoShareListings: input.autoShareListings } : {}),
    },
    select: CHANNEL_CARD_SELECT,
  })
  return updated
}

/** Revokes every previously-shared invite link by rotating the slug. Owner only. */
export async function regenerateInvite(userId: string, channelId: string): Promise<{ slug: string }> {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true, name: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)
  const slug = await generateUniqueSlug(channel.name)
  await db.channel.update({ where: { id: channelId }, data: { slug } })
  return { slug }
}

export async function deleteChannel(userId: string, channelId: string): Promise<void> {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)
  await db.channel.delete({ where: { id: channelId } }) // cascades members + messages
}

/**
 * Remove a subscriber. Owner only; cannot kick yourself (delete the channel
 * instead). For a PRIVATE channel this also rotates the invite slug — it's the
 * only join gate a private channel has (see joinChannel), so without rotating
 * it the kicked member could just reuse the same invite link to rejoin
 * immediately, making the kick a no-op. A public channel's slug is left alone:
 * it isn't a join gate there (the directory is), so rotating it would only
 * break links for no security benefit.
 */
export async function kickMember(userId: string, channelId: string, targetUserId: string): Promise<void> {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true, visibility: true, name: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)
  if (targetUserId === userId) throw new AppError('VALIDATION_ERROR', "You can't remove yourself as owner", 400)
  const membership = await db.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: targetUserId } }, select: { id: true } })
  if (!membership) return // idempotent
  const newSlug = channel.visibility === 'private' ? await generateUniqueSlug(channel.name) : undefined
  await db.$transaction([
    db.channelMember.delete({ where: { id: membership.id } }),
    db.channel.update({
      where: { id: channelId },
      data: { memberCount: { decrement: 1 }, ...(newSlug ? { slug: newSlug } : {}) },
    }),
  ])
}

export async function listMembers(userId: string, channelId: string) {
  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)
  // Capped at the CONFIGURED member ceiling (not a fixed 500) so an owner can
  // always see and moderate every member a channel is actually allowed to have.
  // Floored — getNumberConfig parses the raw PlatformConfig string and Prisma's
  // `take` rejects a non-integer.
  const maxMembers = Math.max(1, Math.floor(await getNumberConfig(CHANNELS_MAX_MEMBERS_KEY, CHANNELS_MAX_MEMBERS_DEFAULT)))
  return db.channelMember.findMany({
    where: { channelId },
    orderBy: { joinedAt: 'asc' },
    take: maxMembers,
    select: { role: true, joinedAt: true, user: { select: { id: true, username: true, fullName: true, avatarUrl: true, tradeStats: AVATAR_STATS } } },
  })
}

/**
 * Post a broadcast message. Owner-only (broadcast, not group chat — see the
 * Channel model comment). `sharedAd` mirrors ChatThreadMessage's one-tap
 * "share my listing", validated the same way: must be the owner's own active
 * listing. `sharedGasChainSlug` is the gas-fee equivalent — no ownership to
 * check (chains aren't user-owned), just that the chain is real and still
 * shown to users.
 */
export async function postChannelMessage(
  userId: string,
  channelId: string,
  body: string,
  clientId?: string,
  sharedAd?: { market: Market; id: string },
  attachmentUrl?: string,
  sharedGasChainSlug?: string,
  /** Only passed by autoShareToOwnerChannels on a price-update post — the price the listing had just before this update, so the card can show old → new. */
  sharedAdPrevPriceSnapshot?: string,
  /** Quote-reply to an earlier broadcast in this same channel. */
  replyToId?: string,
) {
  const text = body.trim()
  if (!text && !sharedAd && !attachmentUrl && !sharedGasChainSlug) throw new AppError('VALIDATION_ERROR', 'Message is empty', 400)
  if (text.length > MESSAGE_MAX_LEN) throw new AppError('VALIDATION_ERROR', 'Message too long', 400)
  if (sharedAd && sharedGasChainSlug) throw new AppError('VALIDATION_ERROR', 'Cannot share a listing and gas fees in the same message', 400)
  if (text) assertSafeChannelText(text)
  // Broadcasts fan out to every member (up to the channel cap), unlike a DM —
  // only our own Cloudinary uploads are allowed, so nobody can post an arbitrary
  // third-party URL (tracking pixel, phishing image) to a public audience.
  if (attachmentUrl) assertCloudinaryUrl(attachmentUrl, 'attachmentUrl')
  if (attachmentUrl?.includes('/video/upload/') && !(await isFlagEnabled(FLAGS.VOICE_MESSAGES, true))) {
    throw new AppError('FEATURE_DISABLED', 'Voice messages are currently disabled', 403)
  }

  const channel = await db.channel.findUnique({ where: { id: channelId }, select: { ownerId: true, name: true, slug: true, avatarUrl: true } })
  if (!channel) throw new AppError('NOT_FOUND', 'Channel not found', 404)
  assertOwner(channel, userId)

  if (replyToId) {
    const original = await db.channelMessage.findFirst({ where: { id: replyToId, channelId }, select: { id: true } })
    if (!original) throw new AppError('VALIDATION_ERROR', 'The message you are replying to no longer exists', 400)
  }

  // Price at THIS post's send time — stored on the row so it stays frozen even
  // after the listing's live price later changes (see the schema comment on
  // ChannelMessage.sharedAdPriceSnapshot).
  let sharedAdPriceSnapshot: string | undefined
  let sharedAdLabel: SharedListingLabel | undefined
  if (sharedAd) {
    if (sharedAd.market === 'usdt') {
      const ad = await db.ad.findUnique({ where: { id: sharedAd.id }, select: { userId: true, status: true, price: true, side: true, coin: true } })
      if (!ad || ad.userId !== userId) throw new AppError('FORBIDDEN', 'You can only share your own listings', 403)
      if (ad.status !== 'active') throw new AppError('VALIDATION_ERROR', 'This listing is no longer active', 400)
      sharedAdPriceSnapshot = ad.price.toString()
      sharedAdLabel = { side: ad.side, coin: ad.coin, logoUrl: null }
    } else {
      const listing = await db.ctmListing.findUnique({ where: { id: sharedAd.id }, select: { status: true, pricePerUnit: true, side: true, token: { select: { symbol: true, logoUrl: true } }, merchantProfile: { select: { userId: true } } } })
      if (!listing || listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'You can only share your own listings', 403)
      if (listing.status !== 'active') throw new AppError('VALIDATION_ERROR', 'This listing is no longer active', 400)
      sharedAdPriceSnapshot = listing.pricePerUnit.toString()
      sharedAdLabel = { side: listing.side, coin: listing.token.symbol, logoUrl: listing.token.logoUrl }
    }
  }
  const gasChainSlug = sharedGasChainSlug ? await assertSharedGasChainAvailable(sharedGasChainSlug) : undefined

  try {
    const [message] = await db.$transaction([
      db.channelMessage.create({
        data: {
          channelId, senderId: userId, body: text, clientId: clientId ?? null,
          ...(replyToId ? { replyToId } : {}),
          ...(attachmentUrl ? { attachmentUrl } : {}),
          ...(sharedAd ? {
            sharedAdMarket: sharedAd.market,
            sharedAdId: sharedAd.id,
            ...(sharedAdPriceSnapshot !== undefined ? { sharedAdPriceSnapshot } : {}),
            ...(sharedAdPrevPriceSnapshot !== undefined ? { sharedAdPrevPriceSnapshot } : {}),
          } : {}),
          ...(gasChainSlug ? { sharedGasChainSlug: gasChainSlug } : {}),
        },
        select: CHANNEL_MESSAGE_SELECT,
      }),
      db.channel.update({ where: { id: channelId }, data: { lastMessageAt: new Date() } }),
    ])
    // Broadcast a bell + push to every member (Telegram-style — every post
    // buzzes, since only the owner can post so volume is inherently low).
    // Fire-and-forget: never block the owner's send on a large member fan-out.
    const listingSummary = sharedAdLabel && sharedAdPriceSnapshot !== undefined
      ? describeSharedListing(sharedAdLabel, sharedAdPriceSnapshot, sharedAdPrevPriceSnapshot)
      : ''
    // An automatic price post's caption ("Price updated ⚡") says nothing on its own, so the
    // alert carries the token and old → new price instead. A caption the owner typed is kept.
    const isPriceUpdate = sharedAdPrevPriceSnapshot !== undefined
    const alertText = isPriceUpdate ? listingSummary : [listingSummary, text].filter(Boolean).join(' · ')
    void notifyChannelMembers(
      channelId, channel.name, channel.slug, userId,
      alertText || (gasChainSlug ? '⛽ Shared gas fees' : ''),
      attachmentUrl,
      channelAlertIcon(channel.avatarUrl, sharedAdLabel?.logoUrl),
    )
    return message
  } catch (err) {
    if (clientId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await db.channelMessage.findUnique({
        where: { channelId_senderId_clientId: { channelId, senderId: userId, clientId } },
        select: CHANNEL_MESSAGE_SELECT,
      })
      if (existing) return existing
    }
    throw err
  }
}

/**
 * Auto-post a listing (new or price-updated) into every channel the maker owns
 * with `autoShareListings` on — reuses the exact same "share a listing" path a
 * human would tap in the composer (rich card: logo, name, price, buy/sell,
 * deep link), so it gets the same validation, idempotency and member fan-out
 * for free. Best-effort and NEVER throws: a channel broadcast must never break
 * an ad create/edit for the maker.
 */
export async function autoShareToOwnerChannels(
  ownerId: string,
  sharedAd: { market: Market; id: string },
  caption = '',
  /** The listing's price just before this update — only passed on a price-change edit, so the posted card can show old → new. */
  prevPriceSnapshot?: string,
) {
  try {
    const channels = await db.channel.findMany({
      where: { ownerId, autoShareListings: true },
      select: { id: true },
    })
    for (const { id } of channels) {
      await postChannelMessage(ownerId, id, caption, undefined, sharedAd, undefined, undefined, prevPriceSnapshot).catch((err) =>
        logger.warn({ err, channelId: id, sharedAd }, 'Auto-share to channel failed (non-fatal)'),
      )
    }
  } catch (err) {
    logger.warn({ err, ownerId, sharedAd }, 'Auto-share lookup failed (non-fatal)')
  }
}

type SharedListingLabel = { side: string; coin: string; logoUrl: string | null }

/** Community tokens can cost a fraction of a rupee, so small prices keep more decimals. */
const fmtPrice = (v: string) => Number(v).toLocaleString('en-US', { maximumFractionDigits: Number(v) < 1 ? 6 : 2 })

/**
 * One-line alert text for a shared listing. The token comes first so it is never cut off, e.g.
 * "ITLG price: PKR 0.45 → 0.5 (▲ 11.1%) · Selling" or "New listing: Selling USDT at PKR 285".
 * Listing prices are always in PKR, whatever the listing accepts as payment.
 */
export function describeSharedListing(l: { side: string; coin: string }, price: string, prevPrice?: string) {
  const side = l.side === 'buy' ? 'Buying' : 'Selling'
  const from = Number(prevPrice)
  const to = Number(price)
  if (prevPrice !== undefined && from !== to) {
    const pct = from > 0 ? Math.abs(((to - from) / from) * 100) : 0
    const change = pct >= 0.1 ? ` (${to > from ? '▲' : '▼'} ${pct.toFixed(1)}%)` : ''
    return `${l.coin} price: PKR ${fmtPrice(prevPrice)} → ${fmtPrice(price)}${change} · ${side}`
  }
  return `New listing: ${side} ${l.coin} at PKR ${fmtPrice(price)}`
}

/**
 * Picture for a channel alert: the channel's photo with the token's logo in its corner. A phone shows only one
 * image per alert, so Cloudinary joins the two. With only one of them available that one is used; with neither,
 * undefined, and the RupChain icon is shown.
 */
export function channelAlertIcon(avatarUrl: string | null | undefined, tokenLogoUrl: string | null | undefined): string | undefined {
  const parse = (url: string | null | undefined) => {
    const m = url?.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+)\/image\/upload\/(v\d+\/([\w\-/]+)\.\w+)$/)
    return m ? { base: m[1]!, path: m[2]!, publicId: m[3]! } : null
  }
  const avatar = parse(avatarUrl)
  const logo = parse(tokenLogoUrl)
  const main = avatar ?? logo
  if (!main) return undefined
  const badge = avatar && logo && avatar.base === logo.base
    ? `/l_${logo.publicId.replace(/\//g, ':')},c_fill,w_92,h_92,r_max,bo_6px_solid_white/fl_layer_apply,g_south_east`
    : ''
  return `${main.base}/image/upload/c_fill,g_auto,w_192,h_192${badge}/f_png/${main.path}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A channel can have up to CHANNELS_MAX_MEMBERS_DEFAULT (10,000) members —
// firing notify() for every one of them in a single tight loop would dispatch
// thousands of near-simultaneous DB writes/reads (each notify() call does its
// own notification insert + push-subscription lookup), which can exhaust the
// Postgres connection pool for the whole platform during that burst. Dispatch
// in small chunks with a short pause between them instead, so a large
// broadcast is spread over a few seconds rather than one instant spike.
const NOTIFY_CHUNK_SIZE = 100
const NOTIFY_CHUNK_DELAY_MS = 250

/**
 * Fan the "new broadcast" bell + web-push out to every member except the
 * owner who just posted it. Best-effort and never throws — a notification
 * failure must never surface as an error on the owner's send.
 */
async function notifyChannelMembers(
  channelId: string,
  channelName: string,
  channelSlug: string,
  ownerId: string,
  text: string,
  attachmentUrl?: string,
  icon?: string,
) {
  try {
    const preview = text.length > 90 ? text.slice(0, 87) + '…' : text || (attachmentUrl ? (attachmentUrl.includes('/video/upload/') ? '🎤 Voice message' : 'Sent a photo') : 'New broadcast')
    const members = await db.channelMember.findMany({
      where: { channelId, userId: { not: ownerId } },
      select: { userId: true },
    })
    for (let i = 0; i < members.length; i += NOTIFY_CHUNK_SIZE) {
      for (const { userId } of members.slice(i, i + NOTIFY_CHUNK_SIZE)) {
        // Channel broadcasts are never important enough for a Telegram DM —
        // telegram: false keeps them web-push + in-app bell only.
        notify(userId, 'channel_broadcast', channelName, preview, { channelId, ...(icon ? { icon } : {}) }, undefined, `/messages/channels/${channelSlug}`, { telegram: false, ...(icon ? { icon } : {}) })
      }
      if (i + NOTIFY_CHUNK_SIZE < members.length) await sleep(NOTIFY_CHUNK_DELAY_MS)
    }
  } catch (err) {
    logger.warn({ err, channelId }, 'Failed to fan out channel broadcast notifications (non-fatal)')
  }
}

// Shared by delete and edit — an owner can fix a typo or pull a broadcast
// shortly after sending, but not rewrite history long after members have read it.
const MESSAGE_MUTATE_WINDOW_MS = 15 * 60 * 1000

export async function deleteChannelMessage(userId: string, channelId: string, messageId: string) {
  const message = await db.channelMessage.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, senderId: true, isSystem: true, deletedAt: true, createdAt: true },
  })
  if (!message || message.channelId !== channelId || message.senderId !== userId || message.isSystem) {
    throw new AppError('NOT_FOUND', 'Message not found', 404)
  }
  if (message.deletedAt) return { ok: true }
  if (Date.now() - message.createdAt.getTime() > MESSAGE_MUTATE_WINDOW_MS) {
    throw new AppError('VALIDATION_ERROR', 'Messages can only be deleted within 15 minutes of sending.', 400)
  }
  await db.channelMessage.update({ where: { id: messageId }, data: { deletedAt: new Date() } })
  return { ok: true }
}

export async function editChannelMessage(userId: string, channelId: string, messageId: string, body: string) {
  const text = body.trim()
  if (!text) throw new AppError('VALIDATION_ERROR', 'Message is empty', 400)
  if (text.length > MESSAGE_MAX_LEN) throw new AppError('VALIDATION_ERROR', 'Message too long', 400)
  assertSafeChannelText(text)

  const message = await db.channelMessage.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, senderId: true, isSystem: true, deletedAt: true, createdAt: true },
  })
  if (!message || message.channelId !== channelId || message.senderId !== userId || message.isSystem) {
    throw new AppError('NOT_FOUND', 'Message not found', 404)
  }
  if (message.deletedAt) throw new AppError('VALIDATION_ERROR', 'This update was deleted', 400)
  if (Date.now() - message.createdAt.getTime() > MESSAGE_MUTATE_WINDOW_MS) {
    throw new AppError('VALIDATION_ERROR', 'Messages can only be edited within 15 minutes of sending.', 400)
  }
  const updated = await db.channelMessage.update({
    where: { id: messageId },
    data: { body: text, editedAt: new Date() },
    select: CHANNEL_MESSAGE_SELECT,
  })
  return updated
}

/** Set (or, with null / the same emoji again, clear) a member's reaction on a broadcast. */
export async function reactToChannelMessage(userId: string, channelId: string, messageId: string, emoji: string | null) {
  if (emoji !== null && !(REACTION_EMOJIS as readonly string[]).includes(emoji)) throw new AppError('VALIDATION_ERROR', 'Unsupported reaction', 400)
  const membership = await db.channelMember.findUnique({ where: { channelId_userId: { channelId, userId } }, select: { id: true } })
  if (!membership) throw new AppError('FORBIDDEN', 'Join this channel to react', 403)
  const message = await db.channelMessage.findUnique({ where: { id: messageId }, select: { channelId: true, isSystem: true, deletedAt: true, reactions: true } })
  if (!message || message.channelId !== channelId || message.isSystem || message.deletedAt) throw new AppError('NOT_FOUND', 'Message not found', 404)
  const current = message.reactions && typeof message.reactions === 'object' && !Array.isArray(message.reactions) ? { ...(message.reactions as Record<string, string>) } : {}
  if (emoji === null || current[userId] === emoji) delete current[userId]
  else current[userId] = emoji
  await db.channelMessage.update({ where: { id: messageId }, data: { reactions: Object.keys(current).length ? current : Prisma.DbNull } })
  return { reactions: summarizeReactions(current, userId) }
}
