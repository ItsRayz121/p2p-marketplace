import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { D } from '../lib/portfolio/decimal'
import { authenticate } from '../middleware/auth.middleware'
import { db } from '../lib/prisma'
import { AppError, Errors } from '../lib/errors'
import { validateCustomAsset, type CustomAssetInput } from '../lib/portfolioAsset'
import { eventSchema, priceSchema, cleanNote } from '../lib/portfolio/eventInput'
import { buildSummary } from '../lib/portfolio/summaryBuilder'
import { computePeriodPerformance, sameDayInZone } from '../lib/portfolio/periodPerformance'
import { openingMarketTotal, readLots, type OpeningLot } from '../lib/portfolio/period'
import { toSummaryRow } from '../lib/portfolio/rows'
import { chooseFxStamp, cleanRate, type Quote } from '../lib/portfolio/currency'
import { computePerformance, currentMarksIn } from '../lib/portfolio/performance'
import { getStringConfig } from '../services/platformFlags.service'
import { runUsdtImport } from '../services/portfolioUsdtImport.service'
import { USDT_ASSET_KEY } from '../lib/portfolio/usdtImport'
import { mergeImportReports } from '../lib/portfolio/mergeImportReports'
import { runCtmImport, listExcludedTrades, recordExcludedBatch, checkExcludedTradeRecordable, ensureLinkedAsset } from '../services/portfolioImport.service'
import { platformMarksFor, platformHistoryFor, mergeMarks, logosFor, slugsFor } from '../services/portfolioMarks.service'
import { assertTokenImageUrl } from '../lib/portfolio/tokenImage'
import { dropTokenImage } from '../services/portfolioTokenImage.service'
import { identityKey, MAX_ACTIVE_INTERESTS_PER_USER } from '../lib/portfolio/interest'
import { isPortfolioEnabled } from '../lib/portfolio/flag'
import { restorePortfolioBackup } from '../services/portfolioRestore.service'
import { linkedTokenRef } from '../lib/portfolio/linkedTokenRef'
import { currentRows, ensurePeriodForNewPortfolio, getActivePeriod, type PeriodView } from '../services/portfolioPeriod.service'
import { snapshotSoon } from '../services/portfolioSnapshot.service'

/** Per-user cap so a client bug or abuse cannot grow this table without bound. */
export const MAX_PORTFOLIO_ASSETS = 200
export const MAX_PORTFOLIO_EVENTS = 5000
/** Corrections kept per entry, and revisions kept per user, so history cannot grow without bound. */
export const MAX_REVISIONS_PER_EVENT = 50
export const MAX_REVISIONS_PER_USER = 20000
const ARCHIVED_ENTRY_MESSAGE = 'This entry is part of your archived history (from before tracking started), so it is kept as it was. If something is missing now, record a new entry.'

const EVENT_SELECT = {
  id: true, assetId: true, type: true, occurredAt: true, quantity: true, consideration: true,
  fee: true, basis: true, zeroCost: true, quote: true, fxRate: true, fxSource: true, note: true, createdAt: true,
  source: true, voidedAt: true, voidReason: true, editedAt: true, linkedTradeRef: true, priceBasis: true, archivedInPeriodId: true,
} as const

type EventRow = {
  id: string; assetId: string; type: string; occurredAt: Date
  quantity: { toFixed(): string }; consideration: { toFixed(): string } | null
  fee: { toFixed(): string } | null; basis: { toFixed(): string } | null
  zeroCost: boolean; quote: string; fxRate: { toFixed(): string } | null; fxSource: string | null
  note: string | null; createdAt: Date
  source: string; voidedAt: Date | null; voidReason: string | null; editedAt?: Date | null; linkedTradeRef?: string | null; priceBasis?: string | null; archivedInPeriodId?: string | null
}

/** Decimal columns leave the API as strings, never numbers. */
function eventDto(r: EventRow) {
  return {
    id: r.id,
    assetId: r.assetId,
    type: r.type,
    occurredAt: r.occurredAt.toISOString(),
    quantity: r.quantity.toFixed(),
    consideration: r.consideration?.toFixed() ?? null,
    fee: r.fee?.toFixed() ?? null,
    basis: r.basis?.toFixed() ?? null,
    zeroCost: r.zeroCost,
    quote: r.quote,
    fxRate: r.fxRate?.toFixed() ?? null,
    fxSource: r.fxSource,
    note: r.note,
    /** 'manual' (typed by the user) or 'ctm' (read from a settled RupChain trade). Set by the server only. */
    source: r.source,
    /** An imported entry whose trade stopped qualifying: shown, but excluded from every calculation. */
    voided: r.voidedAt !== null,
    voidReason: r.voidReason,
    /** When the user last corrected this entry; null if never. Earlier versions are in the entry's history. */
    editedAt: r.editedAt ? r.editedAt.toISOString() : null,
    /** The RupChain trade this entry was recorded for by hand (a trade left out of automatic tracking), or null. */
    linkedTradeRef: r.linkedTradeRef ?? null,
    /** 'platform' = the RupChain price was used, 'own' = the price the user got; null if not stated. */
    priceBasis: r.priceBasis ?? null,
    /** True for an entry from before tracking started: kept for the record, read-only, and not part of the current period. */
    archived: Boolean(r.archivedInPeriodId),
    createdAt: r.createdAt.toISOString(),
  }
}

/** Only the known fields of a stored correction record leave the account, as plain strings / booleans / null. */
const BEFORE_TEXT = ['type', 'occurredAt', 'quantity', 'consideration', 'fee', 'basis', 'quote', 'fxRate', 'fxSource', 'note', 'priceBasis'] as const
function backupBefore(raw: unknown) {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Record<string, string | boolean | null> = {}
  for (const k of BEFORE_TEXT) if (k in src) out[k] = typeof src[k] === 'string' ? src[k] : null
  if (typeof src.zeroCost === 'boolean') out.zeroCost = src.zeroCost
  return out
}

/** The part of an entry a correction can change, as plain strings, for the revision log. */
function revisionSnapshot(r: EventRow) {
  const { id, assetId, source, voided, voidReason, createdAt, editedAt, linkedTradeRef, archived, ...fields } = eventDto(r)
  void id; void assetId; void source; void voided; void voidReason; void createdAt; void editedAt; void linkedTradeRef; void archived
  return fields
}

// Shape only (type + a generous size bound so oversized input is cheap to reject). The real rules
// (charset, URL scheme, credentials, invisible characters, lengths in characters) live in
// validateCustomAsset, which is also what the client form runs.
const bodySchema = z.object({
  name: z.string().max(1000),
  symbol: z.string().max(1000).nullish(),
  sourceUrl: z.string().max(5000).nullish(),
  network: z.string().max(1000).nullish(),
  contractAddress: z.string().max(1000).nullish(),
  /** Absent = leave the image as it is; null = remove it. */
  logoUrl: z.string().max(500).nullish(),
  /** Sent only by the form that tells the user RupChain sees these details. */
  shareDetails: z.literal(true).optional(),
}).strict()

const interestBody = z.object({ consent: z.literal(true) }).strict()

const importBody = z.object({ dryRun: z.boolean().optional() }).strict()

const currencyQuery = z.object({ currency: z.enum(['PKR', 'USDT']).default('PKR') })

const SELECT = {
  id: true, name: true, symbol: true, sourceUrl: true, network: true, contractAddress: true, createdAt: true, archivedAt: true, logoUrl: true,
} as const

const listQuery = z.object({ includeArchived: z.enum(['1', 'true']).optional() })

function assetDto<T extends { archivedAt: Date | null }>(a: T) {
  return { ...a, archivedAt: a.archivedAt ? a.archivedAt.toISOString() : null }
}

/** Platform trade prices for tokens that mirror a RupChain token, merged under the user's own newer prices. */
async function withPlatformMarks(userId: string, manual: Array<{ assetId: string; price: string; quote: Quote; observedAt: Date }>) {
  const linked = await db.portfolioAsset.findMany({ where: { userId, ctmTokenId: { not: null } }, select: { id: true, ctmTokenId: true } })
  return mergeMarks(manual, await platformMarksFor(linked))
}

const MAX_RANGE_MS = 25 * 365 * 24 * 60 * 60 * 1000
const perfQuery = z.object({
  currency: z.enum(['PKR', 'USDT']).default('PKR'),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
})

function parseBody(body: unknown) {
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid token details', 400)
  const d = parsed.data
  const input: CustomAssetInput = { name: d.name }
  if (d.symbol != null) input.symbol = d.symbol
  if (d.sourceUrl != null) input.sourceUrl = d.sourceUrl
  if (d.network != null) input.network = d.network
  if (d.contractAddress != null) input.contractAddress = d.contractAddress
  const r = validateCustomAsset(input)
  if (!r.ok) {
    const first = Object.values(r.errors)[0] ?? 'Invalid token details'
    throw new AppError('VALIDATION_ERROR', first, 400)
  }
  if (d.logoUrl) assertTokenImageUrl(d.logoUrl)
  return {
    ...r.value,
    ...(d.logoUrl !== undefined ? { logoUrl: d.logoUrl } : {}),
    ...(d.shareDetails ? { sharedAt: new Date() } : {}),
  }
}

/**
 * The opening holdings of a tracking period as one read-only line for a token's history. Its cost is the ACTUAL
 * remaining cost of the units (null = not known; never the market price of that day).
 */
function baselineEntry(period: PeriodView, assetId: string, holdingId: string, quantity: string, lots: OpeningLot[]) {
  const allKnown = lots.length > 0 && lots.every((l) => l.basisPkr !== null)
  const basis = allKnown ? lots.reduce((sum, l) => sum.plus(l.basisPkr!), new D(0)).toFixed() : null
  return {
    id: `open:${holdingId}`,
    assetId,
    type: 'OPENING' as const,
    occurredAt: period.startedAt.toISOString(),
    quantity,
    consideration: null,
    fee: null,
    basis,
    zeroCost: basis !== null && new D(basis).isZero(),
    quote: 'PKR' as const,
    fxRate: null,
    fxSource: null,
    note: 'Holdings when tracking started (from your earlier records)',
    source: 'baseline' as const,
    voided: false,
    voidReason: null,
    editedAt: null,
    linkedTradeRef: null,
    priceBasis: null,
    archived: false,
    createdAt: period.startedAt.toISOString(),
  }
}

/**
 * Portfolio (analytical shadow ledger). Everything here is scoped to the authenticated user and
 * never reads or writes Wallet, Transaction, orders or any settlement table.
 * Responses are marked no-store: this is private finance metadata.
 */
export async function portfolioRoutes(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
  })

  // Kill switch. When the feature is switched off every portfolio route answers 404, except the status
  // route the app uses to find out. Nothing is deleted; wallet, deposits and trading are not involved.
  app.addHook('onRequest', async (req) => {
    if (req.routeOptions?.url?.endsWith('/portfolio/status')) return
    if (!(await isPortfolioEnabled())) throw new AppError('PORTFOLIO_DISABLED', 'Portfolio is not available right now', 404)
  })

  app.get('/portfolio/status', { preHandler: [authenticate] }, async (_req, reply) => {
    return reply.send({ success: true, data: { enabled: await isPortfolioEnabled() } })
  })

  app.get('/portfolio/assets', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const q = listQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Invalid query', 400)
    const items = await db.portfolioAsset.findMany({
      where: q.data.includeArchived ? { userId } : { userId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      take: MAX_PORTFOLIO_ASSETS,
      select: { ...SELECT, ctmTokenId: true },
    })
    const interested = new Set(
      (await db.portfolioListingInterest.findMany({ where: { userId, withdrawnAt: null }, select: { assetId: true } })).map((r) => r.assetId),
    )
    const links = items.map((a) => ({ id: a.id, ctmTokenId: a.ctmTokenId }))
    const logos = await logosFor(links)
    const slugs = await slugsFor(links)
    return reply.send({ success: true, data: items.map(({ ctmTokenId, ...a }) => ({ ...assetDto(a), listingInterest: interested.has(a.id), linkedToRupChainToken: Boolean(ctmTokenId), logoUrl: logos.get(a.id) ?? a.logoUrl ?? null, catalogSlug: slugs.get(a.id) ?? null })) })
  })

  // Same name / symbol / link as an existing token is allowed and creates a separate asset.
  app.post('/portfolio/assets', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const value = parseBody(req.body)
    const count = await db.portfolioAsset.count({ where: { userId } })
    if (count >= MAX_PORTFOLIO_ASSETS) {
      throw new AppError('PORTFOLIO_ASSET_LIMIT', `You can track up to ${MAX_PORTFOLIO_ASSETS} custom tokens`, 400)
    }
    const item = await db.portfolioAsset.create({ data: { userId, ...value }, select: SELECT })
    return reply.code(201).send({ success: true, data: assetDto(item) })
  })

  // Metadata only. This route cannot touch quantities, transactions, cost basis or P&L: it updates
  // display fields of one row that the caller owns, and nothing else.
  app.patch('/portfolio/assets/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const value = parseBody(req.body)
    // Tokens that mirror a RupChain-listed token take their details from the platform catalog, so only
    // the user's own custom tokens match here. updateMany scoped by userId: another user's id behaves
    // exactly like a missing id (404), so ids cannot be probed across accounts.
    const before = value.logoUrl !== undefined || value.sharedAt
      ? await db.portfolioAsset.findFirst({ where: { id, userId, ctmTokenId: null }, select: { logoUrl: true, sharedAt: true } })
      : null
    // The admin list shows when a token was first shared, so an edit keeps that date.
    if (before?.sharedAt) delete value.sharedAt
    const res = await db.portfolioAsset.updateMany({ where: { id, userId, ctmTokenId: null }, data: value })
    if (res.count === 0) {
      const linked = await db.portfolioAsset.findFirst({ where: { id, userId, ctmTokenId: { not: null } }, select: { id: true } })
      if (linked) throw Errors.CONFLICT('This token is listed on RupChain, so its details are managed by RupChain and cannot be changed.')
    }
    if (res.count === 0) throw Errors.NOT_FOUND('Token')
    const item = await db.portfolioAsset.findFirst({ where: { id, userId }, select: SELECT })
    if (!item) throw Errors.NOT_FOUND('Token')
    // Consent was given for ONE network+contract. If that identity changed, the consent no longer applies.
    const newKey = identityKey(item.network, item.contractAddress)
    await db.portfolioListingInterest.updateMany({
      where: { assetId: id, userId, withdrawnAt: null, ...(newKey ? { identityKey: { not: newKey } } : {}) },
      data: { withdrawnAt: new Date() },
    })
    if (value.logoUrl !== undefined && before?.logoUrl && before.logoUrl !== item.logoUrl) void dropTokenImage(before.logoUrl)
    return reply.send({ success: true, data: assetDto(item) })
  })

  // Archive keeps the token's history and its realized profit/loss in your totals; it only hides the token.
  app.post('/portfolio/assets/:id/archive', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const res = await db.portfolioAsset.updateMany({ where: { id, userId, archivedAt: null }, data: { archivedAt: new Date() } })
    if (res.count === 0) throw await missingOrAlready(userId, id, 'archived')
    return reply.send({ success: true })
  })

  app.post('/portfolio/assets/:id/unarchive', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const res = await db.portfolioAsset.updateMany({ where: { id, userId, archivedAt: { not: null } }, data: { archivedAt: null } })
    if (res.count === 0) throw await missingOrAlready(userId, id, 'not archived')
    return reply.send({ success: true })
  })

  // Delete is only for tokens with NO records (e.g. added by mistake). A token with history is archived
  // instead, so a delete can never erase the numbers behind your profit and loss.
  app.delete('/portfolio/assets/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const found = await db.portfolioAsset.findFirst({ where: { id, userId }, select: { id: true, logoUrl: true } })
    if (!found) throw Errors.NOT_FOUND('Token')
    const records = await db.portfolioEvent.count({ where: { assetId: id, userId } })
    if (records > 0) {
      throw Errors.CONFLICT('This token has records. Archive it instead so your history is kept.')
    }
    await db.portfolioPriceObservation.deleteMany({ where: { assetId: id, userId } })
    // The relation filter makes this a no-op if a record was added in the meantime.
    const res = await db.portfolioAsset.deleteMany({ where: { id, userId, events: { none: {} } } })
    if (res.count === 0) throw Errors.CONFLICT('This token has records. Archive it instead so your history is kept.')
    void dropTokenImage(found.logoUrl)
    return reply.send({ success: true })
  })

  // ── Manual events (analytical records; never touch balances, orders or settlement) ──

  async function ownedAsset(userId: string, id: string, opts: { allowArchived?: boolean } = {}) {
    const a = await db.portfolioAsset.findFirst({ where: { id, userId }, select: { id: true, archivedAt: true } })
    if (!a) throw Errors.NOT_FOUND('Token') // other users' ids look exactly like missing ones
    if (a.archivedAt && !opts.allowArchived) throw Errors.CONFLICT('This token is archived. Restore it before adding records.')
    return a
  }

  async function missingOrAlready(userId: string, id: string, state: string) {
    const a = await db.portfolioAsset.findFirst({ where: { id, userId }, select: { id: true } })
    return a ? Errors.CONFLICT(`This token is already ${state}.`) : Errors.NOT_FOUND('Token')
  }

  // Every entry across all tokens, newest first, with search, filters and paging. Includes archived
  // tokens and entries that are shown but not counted, so the history is complete.
  const allEventsQuery = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    q: z.string().trim().max(60).optional(),
    type: z.enum(['BUY', 'SELL', 'OPENING']).optional(),
    source: z.enum(['manual', 'ctm', 'p2p']).optional(),
    status: z.enum(['counted', 'not_counted']).optional(),
    assetId: z.string().max(64).optional(),
  }).strict()
  app.get('/portfolio/events', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const q = allEventsQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Invalid filter or paging values', 400)
    const f = q.data
    const where = {
      userId,
      ...(f.type ? { type: f.type } : {}),
      ...(f.source ? { source: f.source } : {}),
      ...(f.status === 'counted' ? { voidedAt: null } : f.status === 'not_counted' ? { voidedAt: { not: null } } : {}),
      ...(f.assetId ? { assetId: f.assetId } : {}),
      ...(f.q
        ? {
            OR: [
              { note: { contains: f.q, mode: 'insensitive' as const } },
              { asset: { name: { contains: f.q, mode: 'insensitive' as const } } },
              { asset: { symbol: { contains: f.q, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    }
    const [total, rows] = await Promise.all([
      db.portfolioEvent.count({ where }),
      db.portfolioEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: f.offset,
        take: f.limit,
        select: { ...EVENT_SELECT, asset: { select: { name: true, symbol: true } } },
      }),
    ])
    return reply.send({
      success: true,
      data: {
        total,
        items: rows.map(({ asset, ...r }) => ({ ...eventDto(r), assetName: asset.name, assetSymbol: asset.symbol })),
      },
    })
  })

  // One token's entries. By default the CURRENT period: the opening holdings tracking started with (a read-only
  // line carrying their actual cost) followed by the entries since. `scope=archived` lists the earlier history
  // (kept for the record, read-only); `scope=all` lists both.
  const assetEventsQuery = z.object({ scope: z.enum(['current', 'archived', 'all']).default('current') })
  app.get('/portfolio/assets/:id/events', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const q = assetEventsQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Invalid scope', 400)
    await ownedAsset(userId, id, { allowArchived: true })
    const scope = q.data.scope
    const period = scope === 'archived' ? null : await getActivePeriod(userId)
    const rows = await db.portfolioEvent.findMany({
      where: { userId, assetId: id, ...(scope === 'archived' ? { archivedInPeriodId: { not: null } } : period && scope === 'current' ? { archivedInPeriodId: null } : {}) },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
      take: MAX_PORTFOLIO_EVENTS,
      select: EVENT_SELECT,
    })
    const items: unknown[] = rows.map(eventDto)
    const holding = period?.holdings.find((h) => h.assetId === id)
    if (period && holding && scope !== 'archived') items.unshift(baselineEntry(period, id, holding.id, holding.quantity, readLots(holding.lots)))
    return reply.send({ success: true, data: items })
  })

  app.post('/portfolio/assets/:id/events', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const parsed = eventSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid record', 400)
    }
    const e = parsed.data
    await ownedAsset(userId, id)

    // A retried submit (double click, flaky network) must not record the same event twice.
    if (e.clientRequestId) {
      const existing = await db.portfolioEvent.findFirst({
        where: { userId, clientRequestId: e.clientRequestId }, select: EVENT_SELECT,
      })
      if (existing) {
        if (existing.assetId !== id) throw Errors.CONFLICT('This request id was already used for a different token')
        return reply.send({ success: true, data: eventDto(existing) })
      }
    }

    const total = await db.portfolioEvent.count({ where: { userId } })
    if (total >= MAX_PORTFOLIO_EVENTS) {
      throw new AppError('PORTFOLIO_EVENT_LIMIT', `You can record up to ${MAX_PORTFOLIO_EVENTS} entries`, 400)
    }

    // Currency + exchange rate. The platform rate is stamped only for records dated ~now; older
    // records need a rate typed by the user or they cannot be shown in the other currency.
    const stamp = chooseFxStamp({
      userRate: e.fxRate,
      platformRate: e.fxRate ? null : await getStringConfig('rate_USDT_PKR', ''),
      occurredAtMs: Date.parse(e.occurredAt),
      nowMs: Date.now(),
    })

    let row: EventRow
    try {
      row = await db.portfolioEvent.create({
      data: {
        userId,
        assetId: id,
        type: e.type,
        occurredAt: new Date(e.occurredAt),
        quantity: e.quantity,
        consideration: e.consideration ?? null,
        fee: e.type === 'OPENING' ? null : (e.fee ?? '0'),
        basis: e.type === 'OPENING' ? (e.basis ?? null) : null,
        zeroCost: e.type === 'OPENING' ? Boolean(e.zeroCost) : false,
        quote: e.quote ?? 'PKR',
        fxRate: stamp.fxRate,
        fxSource: stamp.fxSource,
        note: cleanNote(e.note),
        priceBasis: e.type === 'OPENING' ? null : (e.priceBasis ?? null),
        clientRequestId: e.clientRequestId ?? null,
      },
      select: EVENT_SELECT,
      })
    } catch (err) {
      // Two saves with the same request id at the same instant: the database's uniqueness rule lets
      // exactly one through. The other gets the entry that was saved, not an error.
      if (e.clientRequestId && (err as { code?: string }).code === 'P2002') {
        const saved = await db.portfolioEvent.findFirst({ where: { userId, clientRequestId: e.clientRequestId, assetId: id }, select: EVENT_SELECT })
        if (saved) return reply.send({ success: true, data: eventDto(saved) })
      }
      throw err
    }
    snapshotSoon(userId, 'event')
    return reply.code(201).send({ success: true, data: eventDto(row) })
  })

  // Removes one of the caller's own manual records. Analytical only: nothing else is changed. The
  // entry as it was is kept in its history, so a removal can always be traced and re-entered.
  app.delete('/portfolio/assets/:id/events/:eventId', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id, eventId } = req.params as { id: string; eventId: string }
    const entry = await db.portfolioEvent.findFirst({ where: { id: eventId, assetId: id, userId }, select: EVENT_SELECT })
    if (!entry) throw Errors.NOT_FOUND('Entry')
    // Entries read from a RupChain trade mirror a platform record and cannot be edited or removed here.
    if (entry.source !== 'manual') throw Errors.CONFLICT('This entry was imported from a RupChain trade and is read-only.')
    if (entry.archivedInPeriodId) throw Errors.CONFLICT(ARCHIVED_ENTRY_MESSAGE)
    const removed = await db.$transaction(async (tx) => {
      const res = await tx.portfolioEvent.deleteMany({ where: { id: eventId, assetId: id, userId, source: 'manual' } })
      if (res.count === 0) return false
      await tx.portfolioEventRevision.create({
        data: { userId, eventId, assetId: id, action: 'delete', before: revisionSnapshot(entry) },
      })
      return true
    })
    if (!removed) throw Errors.NOT_FOUND('Entry')
    snapshotSoon(userId, 'event')
    return reply.send({ success: true })
  })

  // Corrects one of the caller's own manual records. The earlier version is kept in the entry's
  // history. Imported RupChain trades are never editable here, and nothing outside the user's own
  // portfolio tables is read or written. The update is conditional on the version that was read, so
  // two corrections at the same moment cannot silently overwrite each other.
  app.patch('/portfolio/assets/:id/events/:eventId', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id, eventId } = req.params as { id: string; eventId: string }
    const parsed = eventSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid record', 400)
    }
    const e = parsed.data
    await ownedAsset(userId, id)

    const current = await db.portfolioEvent.findFirst({ where: { id: eventId, assetId: id, userId }, select: EVENT_SELECT })
    if (!current) throw Errors.NOT_FOUND('Entry')
    if (current.source !== 'manual') throw Errors.CONFLICT('This entry was imported from a RupChain trade and is read-only.')
    if (current.archivedInPeriodId) throw Errors.CONFLICT(ARCHIVED_ENTRY_MESSAGE)
    // An entry recorded for a RupChain trade keeps the side you had in that trade.
    if (current.linkedTradeRef && e.type !== current.type) {
      throw new AppError('VALIDATION_ERROR', 'This entry was recorded for a RupChain trade, so it stays a ' + (current.type === 'BUY' ? 'buy' : 'sell'), 400)
    }

    const [perEvent, perUser] = await Promise.all([
      db.portfolioEventRevision.count({ where: { userId, eventId } }),
      db.portfolioEventRevision.count({ where: { userId } }),
    ])
    if (perEvent >= MAX_REVISIONS_PER_EVENT || perUser >= MAX_REVISIONS_PER_USER) {
      throw new AppError('PORTFOLIO_HISTORY_LIMIT', 'This entry has been corrected too many times. Remove it and record it again.', 400)
    }

    // Exchange rate: a typed rate wins; an unchanged date and currency keep the rate stored with the entry;
    // otherwise the same rule as a new record applies (platform rate only for a record dated about now).
    const quote = (e.quote ?? 'PKR') as Quote
    const sameBasis = current.quote === quote && current.occurredAt.getTime() === Date.parse(e.occurredAt)
    let stamp = chooseFxStamp({
      userRate: e.fxRate,
      platformRate: e.fxRate || sameBasis ? null : await getStringConfig('rate_USDT_PKR', ''),
      occurredAtMs: Date.parse(e.occurredAt),
      nowMs: Date.now(),
    })
    if (!e.fxRate && sameBasis && current.fxRate) {
      stamp = { fxRate: current.fxRate.toFixed(), fxSource: current.fxSource as 'platform' | 'manual' | null }
    }

    const data = {
      type: e.type,
      occurredAt: new Date(e.occurredAt),
      quantity: e.quantity,
      consideration: e.type === 'OPENING' ? null : (e.consideration ?? null),
      fee: e.type === 'OPENING' ? null : (e.fee ?? '0'),
      basis: e.type === 'OPENING' ? (e.basis ?? null) : null,
      zeroCost: e.type === 'OPENING' ? Boolean(e.zeroCost) : false,
      quote,
      fxRate: stamp.fxRate,
      fxSource: stamp.fxSource,
      note: cleanNote(e.note),
      priceBasis: e.type === 'OPENING' ? null : (e.priceBasis ?? null),
      editedAt: new Date(),
    }

    const saved = await db.$transaction(async (tx) => {
      // Only succeeds if nobody changed the entry since it was read.
      const res = await tx.portfolioEvent.updateMany({
        where: { id: eventId, assetId: id, userId, source: 'manual', editedAt: current.editedAt ?? null },
        data,
      })
      if (res.count === 0) return null
      await tx.portfolioEventRevision.create({
        data: { userId, eventId, assetId: id, action: 'edit', before: revisionSnapshot(current) },
      })
      return tx.portfolioEvent.findFirst({ where: { id: eventId, userId }, select: EVENT_SELECT })
    })
    if (!saved) throw Errors.CONFLICT('This entry was changed somewhere else. Reload it and try again.')
    snapshotSoon(userId, 'event')
    return reply.send({ success: true, data: eventDto(saved) })
  })

  // Earlier versions of one entry, newest first (also for an entry that has since been removed).
  app.get('/portfolio/assets/:id/events/:eventId/history', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id, eventId } = req.params as { id: string; eventId: string }
    await ownedAsset(userId, id, { allowArchived: true })
    const rows = await db.portfolioEventRevision.findMany({
      where: { userId, assetId: id, eventId },
      orderBy: { createdAt: 'desc' },
      take: MAX_REVISIONS_PER_EVENT,
      select: { id: true, action: true, before: true, createdAt: true },
    })
    return reply.send({
      success: true,
      data: rows.map((r) => ({ id: r.id, action: r.action, before: r.before, changedAt: r.createdAt.toISOString() })),
    })
  })

  // Manual current price: a price observation, not a transaction.
  app.post('/portfolio/assets/:id/price', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const parsed = priceSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid price', 400)
    }
    await ownedAsset(userId, id)
    // Same per-user bound as entries, so price history cannot grow without limit.
    if ((await db.portfolioPriceObservation.count({ where: { userId } })) >= MAX_PORTFOLIO_EVENTS) {
      throw new AppError('PORTFOLIO_PRICE_LIMIT', `You can keep up to ${MAX_PORTFOLIO_EVENTS} price entries`, 400)
    }
    const row = await db.portfolioPriceObservation.create({
      data: { userId, assetId: id, price: parsed.data.price, quote: parsed.data.quote ?? 'PKR', source: parsed.data.source ?? 'manual' },
      select: { price: true, quote: true, observedAt: true },
    })
    snapshotSoon(userId, 'event')
    return reply.code(201).send({ success: true, data: { price: row.price.toFixed(), quote: row.quote, observedAt: row.observedAt.toISOString() } })
  })

  // The one place every figure is built from, so the summary, the chart and the exports cannot disagree:
  // the opening baseline of the user's tracking period (with its ACTUAL costs) plus the entries since. A user
  // with no period yet (an existing portfolio waiting for the cutover) is shown exactly as before.
  async function loadContext(userId: string, currency: Quote) {
    const period = (await getActivePeriod(userId)) ?? (await ensurePeriodForNewPortfolio(userId))
    const [events, prices, platformRate, assets] = await Promise.all([
      db.portfolioEvent.findMany({
        where: { userId, voidedAt: null, archivedInPeriodId: null }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }], take: MAX_PORTFOLIO_EVENTS,
        select: EVENT_SELECT,
      }),
      db.portfolioPriceObservation.findMany({
        where: { userId }, orderBy: { observedAt: 'desc' }, distinct: ['assetId'],
        select: { assetId: true, price: true, quote: true, observedAt: true, source: true },
      }),
      getStringConfig('rate_USDT_PKR', ''),
      db.portfolioAsset.findMany({ where: { userId, OR: [{ ctmTokenId: USDT_ASSET_KEY }, { archivedAt: { not: null } }] }, select: { id: true, ctmTokenId: true, archivedAt: true } }),
    ])
    const usdtAssets = new Set(assets.filter((a) => a.ctmTokenId === USDT_ASSET_KEY).map((a) => a.id))
    const archivedAssets = new Set(assets.filter((a) => a.archivedAt !== null).map((a) => a.id))
    const marks = await withPlatformMarks(userId, prices.map((p) => ({ assetId: p.assetId, price: p.price.toFixed(), quote: p.quote as Quote, observedAt: p.observedAt, source: p.source })))
    const rows = currentRows({ events, period, currency, platformRate, usdtAssets })
    return { period, rows, marks, platformRate, archivedAssets }
  }

  /** Opening MARKET value of the baseline in `currency` (null unless every held token had a valid quote that day). */
  function openingMarketIn(period: PeriodView, currency: Quote): string | null {
    return openingMarketTotal(period.holdings.map((h) => ({ quantity: h.quantity, market: h.market })), currency, period.fxUsdtPkr)
  }

  // Results over the caller's recorded entries and the best current prices, in PKR or USDT. Unknown stays
  // unknown: a token whose records lack a usable exchange rate keeps its quantity and value, its cost is
  // unknown. Quantities never depend on the currency shown.
  app.get('/portfolio/summary', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const q = currencyQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'currency must be PKR or USDT', 400)

    const { period, rows, marks, platformRate, archivedAssets } = await loadContext(userId, q.data.currency)
    try {
      const data = buildSummary({ events: rows, prices: marks, currency: q.data.currency, platformRate })
      const positions = data.summary.positions
      const heldIds = positions.filter((p) => new D(p.quantity).gt(0) && !archivedAssets.has(p.assetId)).map((p) => p.assetId)
      const asOf = new Date(data.asOf)
      const tracking = period ? {
        version: period.version,
        startedAt: period.startedAt.toISOString(),
        timezone: period.timezone,
        startedToday: sameDayInZone(period.startedAt, asOf, period.timezone),
        openingMarketValue: openingMarketIn(period, q.data.currency),
      } : null
      // A long quiet spell is closed by the next view, so the chart always has a recent point (never blocks the reply).
      if (period) snapshotSoon(userId, 'view')
      return reply.send({
        success: true,
        data: {
          ...data,
          /** Tokens with a positive balance, archived ones excluded. The same number in PKR and USDT. */
          assetsHeld: heldIds.length,
          tracking,
        },
      })
    } catch (err) {
      req.log.error({ err }, 'portfolio summary failed')
      throw new AppError('PORTFOLIO_CALC_FAILED', 'Could not calculate your portfolio. Please contact support.', 500)
    }
  })

  // Value over time and period results. With a tracking period the series is the stored observations since
  // tracking began (never anything before it, no gap filled) plus the live value the headline shows. Without
  // one (an existing portfolio waiting for the cutover) it is the earlier on-the-fly history.
  app.get('/portfolio/performance', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const q = perfQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Invalid date range or currency', 400)
    const currency = q.data.currency
    const now = new Date()
    const to = q.data.to ? new Date(q.data.to) : now
    const ctx = await loadContext(userId, currency)

    if (ctx.period) {
      const period = ctx.period
      const from = q.data.from ? new Date(q.data.from) : period.startedAt
      if (from.getTime() > to.getTime() && q.data.from) throw new AppError('VALIDATION_ERROR', 'The start date must be before the end date', 400)
      if (to.getTime() - from.getTime() > MAX_RANGE_MS) throw new AppError('VALIDATION_ERROR', 'That date range is too long', 400)
      try {
        const summary = buildSummary({ events: ctx.rows, prices: ctx.marks, currency, platformRate: ctx.platformRate, now })
        const positions = summary.summary.positions.filter((p) => new D(p.quantity).gt(0))
        const priced = positions.filter((p) => p.value !== null).length
        const live = { value: priced === positions.length ? summary.summary.pricedValue : null, priced, held: positions.length }
        const snaps = await db.portfolioSnapshot.findMany({
          where: { periodId: period.id, takenAt: { gte: period.startedAt } }, orderBy: { takenAt: 'asc' }, take: 5000,
          select: { takenAt: true, valuePkr: true, fxUsdtPkr: true, heldCount: true, pricedCount: true },
        })
        const data = computePeriodPerformance({
          rows: ctx.rows,
          snapshots: snaps.map((s) => ({ takenAt: s.takenAt, valuePkr: s.valuePkr?.toFixed() ?? null, fxUsdtPkr: s.fxUsdtPkr?.toFixed() ?? null, heldCount: s.heldCount, pricedCount: s.pricedCount })),
          currency, version: period.version, startedAt: period.startedAt, timezone: period.timezone,
          startedToday: sameDayInZone(period.startedAt, now, period.timezone),
          ...(q.data.from ? { from } : {}), ...(q.data.to ? { to } : {}), now, live,
          openingMarketValue: openingMarketIn(period, currency),
        })
        return reply.send({ success: true, data })
      } catch (err) {
        if (err instanceof AppError) throw err
        req.log.error({ err }, 'portfolio performance failed')
        throw new AppError('PORTFOLIO_CALC_FAILED', 'Could not calculate your portfolio. Please contact support.', 500)
      }
    }

    // ── No tracking period yet: the earlier history, unchanged ──
    const [events, prices, usdtRows] = await Promise.all([
      db.portfolioEvent.findMany({
        where: { userId, voidedAt: null, archivedInPeriodId: null }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }], take: MAX_PORTFOLIO_EVENTS,
        select: EVENT_SELECT,
      }),
      db.portfolioPriceObservation.findMany({
        where: { userId }, orderBy: { observedAt: 'asc' }, take: MAX_PORTFOLIO_EVENTS,
        select: { assetId: true, price: true, quote: true, observedAt: true },
      }),
      db.portfolioAsset.findMany({ where: { userId, ctmTokenId: USDT_ASSET_KEY }, select: { id: true } }),
    ])
    const usdtAssets = new Set(usdtRows.map((a) => a.id))
    const first = events[0]?.occurredAt
    const from = q.data.from ? new Date(q.data.from) : (first ?? to)
    if (from.getTime() > to.getTime()) throw new AppError('VALIDATION_ERROR', 'The start date must be before the end date', 400)
    if (to.getTime() - from.getTime() > MAX_RANGE_MS) throw new AppError('VALIDATION_ERROR', 'That date range is too long', 400)

    const manualRows = prices.map((p) => ({ assetId: p.assetId, price: p.price.toFixed(), quote: p.quote as Quote, observedAt: p.observedAt }))
    // Past dates can also use the proven RupChain trade prices that were current then (linked tokens only).
    const linked = await db.portfolioAsset.findMany({ where: { userId, ctmTokenId: { not: null } }, select: { id: true, ctmTokenId: true } })
    const priceRows = [...manualRows, ...(await platformHistoryFor(linked))]
    // Latest observation per asset (rows are ascending, so later ones overwrite earlier ones).
    const latest = new Map<string, (typeof manualRows)[number]>()
    for (const p of manualRows) latest.set(p.assetId, p)
    for (const p of await withPlatformMarks(userId, [...latest.values()])) latest.set(p.assetId, p)

    try {
      const data = computePerformance({
        events: events.map((e) => toSummaryRow(e, ctx.platformRate, usdtAssets)),
        prices: priceRows,
        currency,
        currentMarks: currentMarksIn([...latest.values()], currency, cleanRate(ctx.platformRate)),
        from,
        to,
        now,
      })
      return reply.send({ success: true, data })
    } catch (err) {
      req.log.error({ err }, 'portfolio performance failed')
      throw new AppError('PORTFOLIO_CALC_FAILED', 'Could not calculate your portfolio. Please contact support.', 500)
    }
  })

  // Copy the caller's SETTLED RupChain trades into their tracker. One-way and read-only toward the
  // platform: it only reads trades and writes this user's own portfolio tables. `dryRun` previews.
  app.post('/portfolio/import/ctm', {
    preHandler: [authenticate],
    config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    const body = importBody.safeParse(req.body ?? {})
    if (!body.success) throw new AppError('VALIDATION_ERROR', 'Invalid request', 400)
    try {
      const limits = { dryRun: body.data.dryRun ?? false, maxAssets: MAX_PORTFOLIO_ASSETS, maxEvents: MAX_PORTFOLIO_EVENTS }
      const ctm = await runCtmImport(userId, limits)
      // P2P USDT trades join the same tracker (as the "Tether USDT" holding). The CTM step has already used part
      // of the per-user room, so the USDT step re-reads it.
      const usdt = await runUsdtImport(userId, limits)
      const report = mergeImportReports(ctm, usdt)
      if (!limits.dryRun && report.created + report.restored + report.voided > 0) snapshotSoon(userId, 'event')
      return reply.send({ success: true, data: report })
    } catch (err) {
      req.log.error({ err }, 'portfolio import failed')
      throw new AppError('PORTFOLIO_IMPORT_FAILED', 'Could not read your RupChain trades right now. Please try again later.', 500)
    }
  })
  // Trades that were NOT added automatically (disputed, closed by the timer or an administrator,
  // unverified transfer, unfinished), so the user can review them. Read-only toward the platform.
  const excludedQuery = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  })
  app.get('/portfolio/import/excluded', {
    preHandler: [authenticate],
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    const q = excludedQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'Invalid paging values', 400)
    try {
      return reply.send({ success: true, data: await listExcludedTrades(userId, q.data) })
    } catch (err) {
      req.log.error({ err }, 'portfolio excluded list failed')
      throw new AppError('PORTFOLIO_IMPORT_FAILED', 'Could not read your RupChain trades right now. Please try again later.', 500)
    }
  })

  // Record many left-out trades in one go ("Record all"). The caller must confirm explicitly, and each
  // trade is recorded with the amounts the platform holds for it. Safe to retry: one entry per trade.
  const batchBody = z.object({
    confirmed: z.literal(true),
    all: z.literal(true).optional(),
    tradeIds: z.array(z.string().min(1).max(64)).min(1).max(500).optional(),
  }).refine((b) => Boolean(b.all) !== Boolean(b.tradeIds), { message: 'Choose either all trades or a list of trades' })
  app.post('/portfolio/excluded-trades/record-batch', {
    preHandler: [authenticate],
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    const parsed = batchBody.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Please confirm to record these trades', 400)
    const b = parsed.data
    try {
      const report = await recordExcludedBatch(
        userId,
        b.all ? { all: true } : { tradeIds: b.tradeIds! },
        { maxAssets: MAX_PORTFOLIO_ASSETS, maxEvents: MAX_PORTFOLIO_EVENTS },
      )
      if (report.recorded > 0) snapshotSoon(userId, 'event')
      return reply.send({ success: true, data: report })
    } catch (err) {
      req.log.error({ err }, 'portfolio record-batch failed')
      throw new AppError('PORTFOLIO_IMPORT_FAILED', 'Could not record these trades right now. Please try again.', 500)
    }
  })

  // Record, by hand, a finished trade that was left out of automatic tracking. The caller confirms
  // the amounts. The trade itself (and anything about settlement) is only read, never changed, and
  // the entry is linked to the trade so it can be recorded once and the importer never adds it again.
  app.post('/portfolio/excluded-trades/:tradeId/record', {
    preHandler: [authenticate],
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    const { tradeId } = req.params as { tradeId: string }
    const parsed = eventSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid record', 400)
    }
    const e = parsed.data
    if (e.type === 'OPENING') throw new AppError('VALIDATION_ERROR', 'A trade is recorded as a buy or a sell', 400)

    const check = await checkExcludedTradeRecordable(userId, tradeId)
    if (!check.ok) {
      throw check.status === 404 ? Errors.NOT_FOUND('Trade') : Errors.CONFLICT(check.message)
    }
    if (e.type !== check.side) {
      throw new AppError('VALIDATION_ERROR', `You were the ${check.side === 'BUY' ? 'buyer' : 'seller'} in this trade, so it is recorded as a ${check.side === 'BUY' ? 'buy' : 'sell'}`, 400)
    }
    if (await db.portfolioEvent.findFirst({ where: { userId, linkedTradeRef: tradeId }, select: { id: true } })) {
      throw Errors.CONFLICT('You already recorded this trade.')
    }
    if ((await db.portfolioEvent.count({ where: { userId } })) >= MAX_PORTFOLIO_EVENTS) {
      throw new AppError('PORTFOLIO_EVENT_LIMIT', `You can record up to ${MAX_PORTFOLIO_EVENTS} entries`, 400)
    }
    const assetId = await ensureLinkedAsset(userId, check.token, { maxAssets: MAX_PORTFOLIO_ASSETS })
    if (!assetId) throw new AppError('PORTFOLIO_ASSET_LIMIT', `You can track up to ${MAX_PORTFOLIO_ASSETS} custom tokens`, 400)

    const chosen = chooseFxStamp({
      userRate: e.fxRate,
      platformRate: e.fxRate ? null : await getStringConfig('rate_USDT_PKR', ''),
      occurredAtMs: Date.parse(e.occurredAt),
      nowMs: Date.now(),
    })
    // A trade paid in USDT carries the rate it was actually done at: use that instead of leaving an older entry without one.
    const stamp = chosen.fxRate === null && check.fxRate ? { fxRate: check.fxRate, fxSource: 'platform' as const } : chosen
    try {
      const row = await db.portfolioEvent.create({
        data: {
          userId, assetId, type: e.type, occurredAt: new Date(e.occurredAt), quantity: e.quantity,
          consideration: e.consideration ?? null, fee: e.fee ?? '0', basis: null, zeroCost: false,
          quote: e.quote ?? 'PKR', fxRate: stamp.fxRate, fxSource: stamp.fxSource, note: cleanNote(e.note),
          linkedTradeRef: tradeId,
          priceBasis: e.priceBasis ?? null,
        },
        select: EVENT_SELECT,
      })
      snapshotSoon(userId, 'event')
      return reply.code(201).send({ success: true, data: eventDto(row) })
    } catch (err) {
      // Two requests at once for the same trade: the database lets exactly one through.
      if ((err as { code?: string }).code === 'P2002') throw Errors.CONFLICT('You already recorded this trade.')
      throw err
    }
  })

  // What the tracking period was started from and what stayed behind: the reconciliation facts recorded at the
  // cutover, and the earlier (lifetime) trading results over ALL entries, which are partial wherever the records
  // are. Read-only; the archived entries themselves are listed by /portfolio/events and /portfolio/assets/:id/events.
  app.get('/portfolio/archive', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const q = currencyQuery.safeParse(req.query)
    if (!q.success) throw new AppError('VALIDATION_ERROR', 'currency must be PKR or USDT', 400)
    const period = await getActivePeriod(userId)
    if (!period) return reply.send({ success: true, data: { period: null } })

    const [events, usdtRows, platformRate, archivedEntries] = await Promise.all([
      db.portfolioEvent.findMany({ where: { userId, voidedAt: null }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }], take: MAX_PORTFOLIO_EVENTS, select: EVENT_SELECT }),
      db.portfolioAsset.findMany({ where: { userId, ctmTokenId: USDT_ASSET_KEY }, select: { id: true } }),
      getStringConfig('rate_USDT_PKR', ''),
      db.portfolioEvent.count({ where: { userId, archivedInPeriodId: period.id } }),
    ])
    const usdtAssets = new Set(usdtRows.map((a) => a.id))
    const lifetime = buildSummary({ events: events.map((e) => toSummaryRow(e, platformRate, usdtAssets)), prices: [], currency: q.data.currency, platformRate })
    const sold = lifetime.summary.positions.reduce((n, p) => n + (p.soldCount ?? 0), 0)
    const soldIncomplete = lifetime.summary.positions.reduce((n, p) => n + (p.soldIncompleteCount ?? 0), 0)
    const rec = (period.reconciliation ?? {}) as { discrepancies?: unknown; context?: unknown }
    return reply.send({
      success: true,
      data: {
        period: { version: period.version, startedAt: period.startedAt.toISOString(), timezone: period.timezone, reason: period.reason },
        archivedEntries,
        discrepancies: Array.isArray(rec.discrepancies) ? rec.discrepancies : [],
        lifetime: { currency: q.data.currency, knownRealized: lifetime.summary.knownRealized, sales: sold, salesWithUnknownResult: soldIncomplete, partial: soldIncomplete > 0 },
      },
    })
  })

  // Everything the caller has recorded, for CSV / JSON export. Includes archived tokens and voided
  // entries (flagged) so a backup is complete. Never includes another user's data or internal ids
  // of the source system.
  app.get('/portfolio/export', {
    preHandler: [authenticate],
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    const [assets, events, prices, revisions] = await Promise.all([
      db.portfolioAsset.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, take: MAX_PORTFOLIO_ASSETS, select: { ...SELECT, ctmTokenId: true } }),
      db.portfolioEvent.findMany({
        where: { userId }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }], take: MAX_PORTFOLIO_EVENTS, select: EVENT_SELECT,
      }),
      db.portfolioPriceObservation.findMany({
        where: { userId }, orderBy: { observedAt: 'asc' }, take: MAX_PORTFOLIO_EVENTS,
        select: { assetId: true, price: true, quote: true, observedAt: true, source: true },
      }),
      // Every correction an account can hold (the per-account cap), so a restore keeps each entry's full history.
      db.portfolioEventRevision.findMany({
        // One more than the cap, only to learn whether the file is missing the oldest corrections.
        where: { userId }, orderBy: { createdAt: 'desc' }, take: MAX_REVISIONS_PER_USER + 1,
        select: { eventId: true, assetId: true, action: true, before: true, createdAt: true },
      }),
    ])
    const revisionsTruncated = revisions.length > MAX_REVISIONS_PER_USER
    if (revisionsTruncated) revisions.pop() // the extra, oldest row
    return reply.send({
      success: true,
      data: {
        exportedAt: new Date().toISOString(),
        // linkedTokenRef is a keyed hash of the platform token id, never the id itself: it lets a restore find the token again.
        // The image is left out: the backup reader is strict, and older app versions would refuse the file.
        assets: assets.map(({ ctmTokenId, logoUrl: _logoUrl, ...a }) => ({ ...assetDto(a), linkedToRupChainToken: ctmTokenId !== null, linkedTokenRef: ctmTokenId !== null ? linkedTokenRef(ctmTokenId) : null })),
        // Exactly the documented backup fields (the backup reader is strict about unknown ones).
        events: events.map((e) => { const { createdAt, archived, ...rest } = eventDto(e); void createdAt; void archived; return rest }),
        prices: prices.map((p) => ({ assetId: p.assetId, price: p.price.toFixed(), quote: p.quote, observedAt: p.observedAt.toISOString(), source: p.source })),
        revisionsTruncated,
        revisions: revisions.reverse().map((r) => ({ eventId: r.eventId, assetId: r.assetId, action: r.action, before: backupBefore(r.before), createdAt: r.createdAt.toISOString() })),
      },
    })
  })

  // Put a backup back into this account: tokens, entries, prices, correction history and links to
  // RupChain trades. Own portfolio tables only (see portfolioRestore.service.ts); idempotent; all or nothing.
  app.post('/portfolio/restore', {
    preHandler: [authenticate],
    bodyLimit: 16 * 1024 * 1024, // 5,000 entries + 5,000 prices + 20,000 correction records still fit
    config: { rateLimit: { max: 3, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const userId = req.user!.id
    try {
      const data = await restorePortfolioBackup(userId, req.body, {
        maxAssets: MAX_PORTFOLIO_ASSETS, maxEvents: MAX_PORTFOLIO_EVENTS,
        maxRevisionsPerEvent: MAX_REVISIONS_PER_EVENT, maxRevisionsPerUser: MAX_REVISIONS_PER_USER,
      })
      snapshotSoon(userId, 'event')
      return reply.send({ success: true, data })
    } catch (err) {
      if (err instanceof AppError) throw err
      if ((err as { code?: string }).code === 'P2002') throw Errors.CONFLICT('Another change to your portfolio happened at the same time. Please try the restore again.')
      req.log.error({ err }, 'portfolio restore failed')
      throw new AppError('PORTFOLIO_RESTORE_FAILED', 'Could not restore the backup. Nothing was changed. Please try again.', 500)
    }
  })

  // ── Optional: "I would like this token listed on RupChain" ──
  // Explicit, withdrawable, and only for tokens with a known network + contract. It never lists
  // anything; admins only ever see anonymous aggregate groups above a minimum size.
  app.post('/portfolio/assets/:id/interest', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    if (!interestBody.safeParse(req.body).success) throw new AppError('VALIDATION_ERROR', 'Consent must be given explicitly', 400)

    const asset = await db.portfolioAsset.findFirst({
      where: { id, userId },
      select: { id: true, name: true, network: true, contractAddress: true, ctmTokenId: true },
    })
    if (!asset) throw Errors.NOT_FOUND('Token')
    if (asset.ctmTokenId) throw Errors.CONFLICT('This token is already available on RupChain.')
    const key = identityKey(asset.network, asset.contractAddress)
    if (!key) throw new AppError('VALIDATION_ERROR', 'Add the network and contract address of this token first. A name alone cannot identify a token.', 400)

    const user = await db.user.findUnique({ where: { id: userId }, select: { isEmailVerified: true, isBanned: true } })
    if (!user || user.isBanned || !user.isEmailVerified) {
      throw new AppError('EMAIL_NOT_VERIFIED', 'Verify your email address to suggest a token.', 403)
    }

    // Already listed? Match on the same network + contract (hex addresses compare case-insensitively).
    const listed = await db.ctmToken.findFirst({
      where: {
        contractAddress: { equals: asset.contractAddress!, mode: 'insensitive' },
        network: { equals: asset.network!, mode: 'insensitive' },
      },
      select: { id: true },
    })
    if (listed) throw Errors.CONFLICT('This token is already available on RupChain.')

    const active = await db.portfolioListingInterest.count({ where: { userId, withdrawnAt: null } })
    const existing = await db.portfolioListingInterest.findFirst({ where: { userId, identityKey: key }, select: { id: true, withdrawnAt: true } })
    // Re-confirming an already-active suggestion is fine; a NEW one is capped per user.
    const alreadyActive = existing !== null && existing.withdrawnAt === null
    if (!alreadyActive && active >= MAX_ACTIVE_INTERESTS_PER_USER) {
      throw new AppError('INTEREST_LIMIT', `You can suggest up to ${MAX_ACTIVE_INTERESTS_PER_USER} tokens at a time`, 400)
    }

    await db.portfolioListingInterest.upsert({
      where: { userId_identityKey: { userId, identityKey: key } },
      create: { userId, assetId: asset.id, identityKey: key, displayName: asset.name },
      update: { assetId: asset.id, displayName: asset.name, consentedAt: new Date(), withdrawnAt: null },
    })
    return reply.send({ success: true, data: { listingInterest: true } })
  })

  app.delete('/portfolio/assets/:id/interest', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const res = await db.portfolioListingInterest.updateMany({ where: { assetId: id, userId, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    if (res.count === 0) throw Errors.NOT_FOUND('Suggestion')
    return reply.send({ success: true, data: { listingInterest: false } })
  })}
