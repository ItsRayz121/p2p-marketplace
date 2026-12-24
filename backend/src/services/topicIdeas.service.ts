// Article ideas for admins, from free sources:
//  - what people type into Google and YouTube (their search suggestions), for evergreen articles,
//    with searches we had not seen before marked as new (rising);
//  - searches suddenly popular today in our countries (Google Trends feed), checked every morning;
//  - this week's headlines on our subjects (topicNews.service), for articles to write now;
//  - our own Google searches (lib/searchConsole), once a key is set.
//
// Rebuilt on Monday and Thursday morning with a Telegram/bell summary to admins, about 90
// small requests each time; the daily trending check is 5. The suggestions endpoint is not an official API and gives no
// search volumes. If it stops answering, only this admin panel is affected.

import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { AppError } from '../lib/errors'
import { getSiteSearches, type SiteSearches } from '../lib/searchConsole'
import { createAdminNotif } from './adminNotification.service'
import { getNews, getTrending, type NewsItem, type TrendItem } from './topicNews.service'

const ENDPOINT = 'https://suggestqueries.google.com/complete/search'
const KEY = 'blog:topic-ideas'
const LOCK_KEY = 'blog:topic-ideas:lock'
const SEEN_KEY = 'blog:topic-ideas:seen'
const SEEN_SECONDS = 120 * 24 * 3600
const MAX_AGE_SECONDS = 7 * 24 * 3600
const CONCURRENCY = 10
const TIMEOUT_MS = 4000
const MAX_IDEAS = 200

const COUNTRIES: Record<string, string> = { pk: 'Pakistan', in: 'India', bd: 'Bangladesh', ng: 'Nigeria', id: 'Indonesia' }
const SEEDS = ['how to sell usdt', 'usdt rate', 'p2p usdt', 'bnb gas fee', 'usdt scam', 'usdt wrong network']
// By far the most searched phrases about USDT in each country (Google Trends, Dec 2026).
const RATE_SEEDS: Record<string, string> = { in: 'usdt to inr', bd: 'usdt to bdt', ng: 'usdt to naira', id: 'usdt to idr' }
const HOME_SEEDS = ['usdt to pkr', 'is usdt legal in', 'p2p account freeze', 'trc20 fee', 'trc20 vs bep20', 'fake usdt', 'address poisoning', 'not enough bnb for gas', 'binance p2p']

// Searches we must not write for: tools for cheating people, or "free money" bait.
const BLOCKED = /\b(hack|crack|generator|sender|software|mod apk|free usdt|flash usdt (buy|price|seller)|(buy|jual) flash|usdt flash)\b/i

// Token names are often ordinary words ("ink"), so a one-word name needs one of these beside it.
const CRYPTO_WORD = /\b(coin|token|crypto|contract|airdrop|network|wallet|listing|exchange|usdt|binance)\b/i

interface RawIdea { query: string; countries: string[]; sources: string[]; score: number; isNew: boolean }
interface Saved { ideas: RawIdea[]; trending: TrendItem[]; news: NewsItem[]; site: SiteSearches; checkedAt: string }
/** The page of ours a search belongs to. `answers`: the page itself is the answer, so no article is needed. */
export interface SitePage { path: string; answers: boolean }
export interface TopicIdea extends RawIdea { coveredBy: { id: string; title: string } | null; page: SitePage | null }

export function sitePage(query: string, tokens: { name: string; slug: string }[]): SitePage | null {
  const token = tokens.find((t) => aboutToken(query, t.name))
  const asksPrice = /\b(price|rate|value|worth)\b/i.test(query)
  if (token) return { path: `/markets/${token.slug}`, answers: asksPrice && !/\b(prediction|20\d\d|why|how)\b/i.test(query) }
  if (/\b(gas|trx|energy)\b/i.test(query)) return { path: '/gas', answers: false }
  if (/\busdt\b/i.test(query)) {
    // "usdt to pkr", "100 usdt to pkr", "pkr to usdt today", "usdt rate in pakistan"
    if (/^(\d[\d,.]* )?(usdt|pkr)( (to|in|rate|price|today|now|live|pakistan|pkr|usdt))+$/i.test(query) && /\b(pkr|pakistan)\b/i.test(query)) return { path: '/markets/usdt', answers: true }
    if (asksPrice || /\b(pkr|inr|bdt|naira|ngn|idr|rupiah)\b/i.test(query)) return { path: '/markets/usdt', answers: false }
  }
  return /\b(p2p|sell|buy|usdt)\b/i.test(query) ? { path: '/marketplace', answers: false } : null
}

const STOP = new Set(['how', 'to', 'the', 'a', 'an', 'in', 'on', 'of', 'is', 'for', 'and', 'or', 'what', 'my', 'do', 'i', 'it', 'you', 'your', 'today', 'now', 'vs', 'from', 'with', 'can', 'get', 'after', 'due'])
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** A post covers a query when one of its headline fields holds every meaningful word of it. */
export function covers(query: string, fields: (string | null)[]): boolean {
  const need = words(query).filter((w) => !STOP.has(w))
  if (need.length === 0) return false
  return fields.some((f) => {
    const have = new Set(words(f ?? ''))
    return need.every((w) => have.has(w) || have.has(`${w}s`) || (w.endsWith('s') && have.has(w.slice(0, -1))))
  })
}

/** Is a suggestion for a token's name about the token, and not printer ink? */
export function aboutToken(query: string, name: string): boolean {
  const n = words(name).join(' ')
  return ` ${words(query).join(' ')} `.includes(` ${n} `) && (n.includes(' ') || CRYPTO_WORD.test(query))
}

async function suggest(country: string, seed: string, youtube: boolean): Promise<string[] | null> {
  try {
    const url = `${ENDPOINT}?client=firefox${youtube ? '&ds=yt' : ''}&hl=en&gl=${country}&q=${encodeURIComponent(seed)}`
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return null
    const body = await res.json() as unknown
    const list = Array.isArray(body) ? body[1] : null
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : null
  } catch {
    return null
  }
}

async function build(): Promise<Saved> {
  const tokens = await db.ctmToken.findMany({ where: { status: 'approved', isListingEnabled: true }, select: { name: true, symbol: true } })
  const jobs: { country: string; seed: string; token?: string; youtube?: boolean }[] = [
    ...[...SEEDS, ...HOME_SEEDS].map((seed) => ({ country: 'pk', seed, youtube: true })),
    ...Object.keys(COUNTRIES).flatMap((country) => SEEDS.map((seed) => ({ country, seed }))),
    ...HOME_SEEDS.map((seed) => ({ country: 'pk', seed })),
    ...Object.entries(RATE_SEEDS).map(([country, seed]) => ({ country, seed })),
    ...tokens.flatMap((t) => [`${t.name} coin`, `${t.name} token price`].map((seed) => ({ country: 'pk', seed, token: t.name }))),
  ]
  const found = new Map<string, { countries: Set<string>; sources: Set<string>; score: number }>()
  let answered = 0
  const queue = [...jobs]
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const list = await suggest(job.country, job.seed, !!job.youtube)
      if (!list) continue
      answered += 1
      list.forEach((raw, position) => {
        const query = raw.trim().toLowerCase()
        if (query.length < 6 || query.length > 90 || BLOCKED.test(query)) return
        if (job.token && !aboutToken(query, job.token)) return
        const entry = found.get(query) ?? { countries: new Set<string>(), sources: new Set<string>(), score: 0 }
        entry.countries.add(COUNTRIES[job.country]!)
        entry.sources.add(job.youtube ? 'YouTube' : 'Google')
        entry.score += Math.max(1, 10 - position) // Google lists the strongest suggestion first
        found.set(query, entry)
      })
    }
  }))
  // Mostly failures: keep the old list instead of saving a thin one for a week.
  if (answered < jobs.length / 2) throw new Error(`only ${answered} of ${jobs.length} suggestion requests answered`)
  // The first run has nothing to compare with, so nothing counts as new.
  const seen = new Set(await redis.smembers(SEEN_KEY))
  if (found.size > 0) { await redis.sadd(SEEN_KEY, ...found.keys()); await redis.expire(SEEN_KEY, SEEN_SECONDS) }
  const names = tokens.map((t) => t.name)
  const [news, trending, site] = await Promise.all([getNews(names), getTrending(COUNTRIES, names), getSiteSearches()])
  const ideas = [...found.entries()]
    .map(([query, e]) => ({ query, countries: [...e.countries], sources: [...e.sources], score: e.score, isNew: seen.size > 0 && !seen.has(query) }))
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.score - a.score || a.query.localeCompare(b.query))
    .slice(0, MAX_IDEAS)
  return { ideas, trending, news, site, checkedAt: new Date().toISOString() }
}

async function rebuild(): Promise<Saved> {
  const saved = await build()
  await redis.set(KEY, JSON.stringify(saved), 'EX', MAX_AGE_SECONDS)
  return saved
}

export interface TopicIdeas extends Omit<Saved, 'ideas'> { ideas: TopicIdea[] }

export async function getTopicIdeas(): Promise<TopicIdeas> {
  const raw = await redis.get(KEY)
  let saved = raw ? JSON.parse(raw) as Saved : null
  if (saved && !saved.trending) saved = null // saved before trending searches were added
  if (!saved) {
    if (!(await redis.set(LOCK_KEY, '1', 'EX', 60, 'NX'))) throw new AppError('TOPICS_BUSY', 'The topic list is being built. Try again in a minute.', 503)
    try {
      saved = await rebuild()
    } catch (err) {
      logger.warn({ err }, 'Could not build the topic list')
      throw new AppError('TOPICS_UNAVAILABLE', 'Google did not answer. Try again in a few minutes.', 503)
    }
  }
  return withCoverage(saved)
}

async function withCoverage(saved: Saved): Promise<TopicIdeas> {
  const [posts, tokens] = await Promise.all([
    db.blogPost.findMany({ select: { id: true, title: true, slug: true, metaTitle: true, focusKeyword: true } }),
    db.ctmToken.findMany({ where: { status: 'approved', isListingEnabled: true }, select: { name: true, slug: true } }),
  ])
  const ideas = saved.ideas.map((i) => {
    const hit = posts.find((p) => covers(i.query, [p.title, p.slug, p.metaTitle, p.focusKeyword]))
    return { ...i, coveredBy: hit ? { id: hit.id, title: hit.title } : null, page: sitePage(i.query, tokens) }
  })
  return { ...saved, ideas }
}

/** From 9:00 Pakistan time (UTC+5, no clock changes): the day to report, else null. `full` on Monday and Thursday. */
export function digestDay(now: Date): { day: string; full: boolean } | null {
  const pk = new Date(now.getTime() + 5 * 3600_000)
  return pk.getUTCHours() >= 9 ? { day: pk.toISOString().slice(0, 10), full: [1, 4].includes(pk.getUTCDay()) } : null
}

const trendLine = (t: TrendItem) => `${t.query} (${t.country}${t.traffic ? `, ${t.traffic} searches` : ''})`

/** The days between two summaries: a message only when a crypto search is trending. */
async function runTrendAlert(): Promise<void> {
  const tokens = await db.ctmToken.findMany({ where: { status: 'approved', isListingEnabled: true }, select: { name: true } })
  const trending = await getTrending(COUNTRIES, tokens.map((t) => t.name))
  const raw = await redis.get(KEY)
  if (raw) await redis.set(KEY, JSON.stringify({ ...JSON.parse(raw) as Saved, trending }), 'KEEPTTL')
  if (trending.length === 0) return
  await createAdminNotif({
    category: 'SYSTEM',
    title: `Trending now: ${trending[0]!.query}`,
    body: `${trending.slice(0, 5).map((t) => `- ${trendLine(t)}`).join('\n')}\n\nAn article within a day or two can catch this.`,
    href: '/admin/blog',
    telegram: true,
  })
}

/** Hourly check that does its work once each morning. The Redis mark keeps it to one run a day. */
export async function runTopicDigest(now = new Date()): Promise<void> {
  const due = digestDay(now)
  if (!due) return
  const { day, full } = due
  const mark = `blog:topic-digest:${day}`
  if (!(await redis.set(mark, '1', 'EX', 3 * 24 * 3600, 'NX'))) return
  if (!full) return runTrendAlert()
  let topics: TopicIdeas
  try {
    topics = await withCoverage(await rebuild())
  } catch (err) {
    // Not worth an alert: the panel keeps its last list and the next digest tries again.
    logger.warn({ err }, 'Topic digest skipped')
    return
  }
  const open = topics.ideas.filter((i) => !i.coveredBy && !i.page?.answers)
  const rising = open.filter((i) => i.isNew)
  const list = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.map((l) => `- ${l}`).join('\n')}` : '')
  const site = topics.site.status === 'ok' ? topics.site.queries.slice(0, 5).map((q) => `${q.query} (${q.clicks} clicks, position ${q.position})`) : []
  await createAdminNotif({
    category: 'SYSTEM',
    title: `Blog topics: ${rising.length} new ${rising.length === 1 ? 'search' : 'searches'}, ${topics.news.length} ${topics.news.length === 1 ? 'headline' : 'headlines'}`,
    body: [
      list('Trending now', topics.trending.slice(0, 3).map(trendLine)),
      list(rising.length ? 'New searches' : 'Not written yet', (rising.length ? rising : open).slice(0, 5).map((i) => i.query)),
      list('In the news', topics.news.slice(0, 3).map((n) => `${n.title} (${n.source})`)),
      list('Your top Google searches', site),
    ].filter(Boolean).join('\n\n'),
    href: '/admin/blog',
    telegram: true,
  })
}
