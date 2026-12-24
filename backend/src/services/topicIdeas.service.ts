// Article ideas for admins: what people actually type into Google, taken from its search
// suggestions in the countries we serve, and marked when a blog post already answers it.
//
// No schedule on purpose: the list is rebuilt when an admin opens it and the saved copy is
// more than a week old, so it costs nothing while nobody looks. The suggestions endpoint is
// free and needs no key, but it is not an official API and gives no search volumes. If it
// stops answering, only this admin panel is affected.

import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { AppError } from '../lib/errors'

const ENDPOINT = 'https://suggestqueries.google.com/complete/search'
const KEY = 'blog:topic-ideas'
const LOCK_KEY = 'blog:topic-ideas:lock'
const MAX_AGE_SECONDS = 7 * 24 * 3600
const CONCURRENCY = 10
const TIMEOUT_MS = 4000
const MAX_IDEAS = 200

const COUNTRIES: Record<string, string> = { pk: 'Pakistan', in: 'India', bd: 'Bangladesh', ng: 'Nigeria', id: 'Indonesia' }
const SEEDS = ['how to sell usdt', 'usdt rate', 'p2p usdt', 'bnb gas fee', 'usdt scam', 'usdt wrong network']
const HOME_SEEDS = ['usdt to pkr', 'is usdt legal in', 'p2p account freeze', 'trc20 fee', 'trc20 vs bep20', 'fake usdt', 'address poisoning', 'not enough bnb for gas', 'binance p2p']

// Searches we must not write for: tools for cheating people, or "free money" bait.
const BLOCKED = /\b(hack|crack|generator|sender|software|mod apk|free usdt|flash usdt (buy|price|seller)|(buy|jual) flash|usdt flash)\b/i

// Token names are often ordinary words ("ink"), so a one-word name needs one of these beside it.
const CRYPTO_WORD = /\b(coin|token|crypto|contract|airdrop|network|wallet|listing|exchange|usdt|binance)\b/i

interface RawIdea { query: string; countries: string[]; score: number }
interface Saved { ideas: RawIdea[]; checkedAt: string }
export interface TopicIdea extends RawIdea { coveredBy: { id: string; title: string } | null }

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

async function suggest(country: string, seed: string): Promise<string[] | null> {
  try {
    const url = `${ENDPOINT}?client=firefox&hl=en&gl=${country}&q=${encodeURIComponent(seed)}`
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
  const jobs: { country: string; seed: string; token?: string }[] = [
    ...Object.keys(COUNTRIES).flatMap((country) => SEEDS.map((seed) => ({ country, seed }))),
    ...HOME_SEEDS.map((seed) => ({ country: 'pk', seed })),
    ...tokens.flatMap((t) => [`${t.name} coin`, `${t.name} token price`].map((seed) => ({ country: 'pk', seed, token: t.name }))),
  ]
  const found = new Map<string, { countries: Set<string>; score: number }>()
  let answered = 0
  const queue = [...jobs]
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const list = await suggest(job.country, job.seed)
      if (!list) continue
      answered += 1
      list.forEach((raw, position) => {
        const query = raw.trim().toLowerCase()
        if (query.length < 6 || query.length > 90 || BLOCKED.test(query)) return
        if (job.token && !aboutToken(query, job.token)) return
        const entry = found.get(query) ?? { countries: new Set<string>(), score: 0 }
        entry.countries.add(COUNTRIES[job.country]!)
        entry.score += Math.max(1, 10 - position) // Google lists the strongest suggestion first
        found.set(query, entry)
      })
    }
  }))
  // Mostly failures: keep the old list instead of saving a thin one for a week.
  if (answered < jobs.length / 2) throw new Error(`only ${answered} of ${jobs.length} suggestion requests answered`)
  const ideas = [...found.entries()]
    .map(([query, e]) => ({ query, countries: [...e.countries], score: e.score }))
    .sort((a, b) => b.score - a.score || a.query.localeCompare(b.query))
    .slice(0, MAX_IDEAS)
  return { ideas, checkedAt: new Date().toISOString() }
}

export async function getTopicIdeas(): Promise<{ ideas: TopicIdea[]; checkedAt: string }> {
  const raw = await redis.get(KEY)
  let saved = raw ? JSON.parse(raw) as Saved : null
  if (!saved) {
    if (!(await redis.set(LOCK_KEY, '1', 'EX', 60, 'NX'))) throw new AppError('TOPICS_BUSY', 'The topic list is being built. Try again in a minute.', 503)
    try {
      saved = await build()
      await redis.set(KEY, JSON.stringify(saved), 'EX', MAX_AGE_SECONDS)
    } catch (err) {
      logger.warn({ err }, 'Could not build the topic list')
      throw new AppError('TOPICS_UNAVAILABLE', 'Google did not answer. Try again in a few minutes.', 503)
    }
  }
  const posts = await db.blogPost.findMany({ select: { id: true, title: true, slug: true, metaTitle: true, focusKeyword: true } })
  const ideas = saved.ideas.map((i) => {
    const hit = posts.find((p) => covers(i.query, [p.title, p.slug, p.metaTitle, p.focusKeyword]))
    return { ...i, coveredBy: hit ? { id: hit.id, title: hit.title } : null }
  })
  return { ideas, checkedAt: saved.checkedAt }
}
