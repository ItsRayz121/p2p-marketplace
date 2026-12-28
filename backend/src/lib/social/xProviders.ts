/**
 * Services that look a public X post or profile up for us. None is run by, or affiliated with, X. Each one needs
 * only an API key: never send them an X login or cookies.
 *
 * Paths, parameters and field names come from each provider's own docs (read 2026-12-28). None has been called
 * with a live key yet, so "Test connection" in the settings is the proof that a key works.
 * twitterapi.io, the provider used before, closed on 2026-12-19 (its API answers HTTP 410).
 */
const REQUEST_TIMEOUT_MS = 8_000

export interface XPost {
  id: string
  text: string
  createdAt: Date | null
  authorHandle: string | null
  /** Expanded URLs when the provider returns entity data; null when it only gives shortened links. */
  urls: string[] | null
  hasMedia: boolean | null
  isReply: boolean
  isRetweet: boolean
}

export class ProviderError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'budget' | 'transient' | 'not_found') {
    super(message)
  }
}

export interface XProvider {
  getPost(id: string): Promise<XPost | null>
  /** Money left with the provider, in USD; null when it did not say. */
  getBalance(): Promise<number | null>
  /** Profile bio text of an account, or null when the account does not exist. */
  getProfileBio(handle: string): Promise<string | null>
  /** Whether `source` follows `target`; null when the provider did not say. */
  isFollowing(source: string, target: string): Promise<boolean | null>
}

export const X_PROVIDER_IDS = ['getxapi', 'socialdata', 'twitterapis'] as const
export type XProviderId = (typeof X_PROVIDER_IDS)[number]
export const DEFAULT_X_PROVIDER: XProviderId = 'getxapi'

type Json = Record<string, unknown>
const asStr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const asObj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)

/** One reader for every provider: they return the same post under slightly different field names. */
export function parseTweet(raw: Json): XPost | null {
  // `id_str` first: a numeric post id is too big for a JavaScript number and would be rounded.
  const id = asStr(raw.id_str) ?? asStr(raw.id) ?? (typeof raw.id === 'number' ? String(raw.id) : null)
  const text = asStr(raw.full_text) ?? asStr(raw.text)
  if (!id || text === null) return null
  const author = asObj(raw.author) ?? asObj(raw.user)
  const entities = asObj(raw.entities)
  const urlList = entities && Array.isArray(entities.urls) ? (entities.urls as Json[]) : null
  const created = asStr(raw.createdAt) ?? asStr(raw.created_at) ?? asStr(raw.tweet_created_at)
  const createdMs = created ? Date.parse(created) : NaN
  const media = [raw.media, asObj(raw.extendedEntities)?.media, asObj(raw.extended_entities)?.media, entities?.media].filter(Array.isArray) as unknown[][]
  return {
    id, text,
    createdAt: Number.isFinite(createdMs) ? new Date(createdMs) : null,
    authorHandle: asStr(author?.userName) ?? asStr(author?.username) ?? asStr(author?.screen_name) ?? asStr(raw.authorUserName),
    urls: urlList ? urlList.map((u) => asStr(u.expanded_url) ?? asStr(u.url)).filter((u): u is string => !!u) : null,
    hasMedia: typeof raw.hasMedia === 'boolean' ? raw.hasMedia : media.length ? media.some((m) => m.length > 0) : null,
    isReply: raw.isReply === true || raw.is_reply === true || !!asStr(raw.in_reply_to_status_id_str) || !!asStr(raw.in_reply_to_status_id),
    isRetweet: raw.is_retweet === true || raw.retweeted_tweet != null || raw.retweeted_status != null || /^RT @/.test(text),
  }
}

async function getJson(url: string, key: string, forbidden: 'auth' | 'not_found' = 'auth'): Promise<Json> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS)
  try {
    // No redirects: the key must only ever reach the host written in this file.
    const res = await fetch(url, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, redirect: 'error', signal: ctrl.signal })
    if (res.status === 403 && forbidden === 'not_found') throw new ProviderError('This post is not public', 'not_found')
    if (res.status === 401 || res.status === 403) throw new ProviderError('The provider rejected the request (check the API key)', 'auth')
    if (res.status === 402) throw new ProviderError('The provider account is out of credits', 'budget')
    if (res.status === 404) throw new ProviderError('Not found', 'not_found')
    if (res.status === 410) throw new ProviderError('This provider has closed its API. Pick another one.', 'transient')
    if (res.status === 429) throw new ProviderError('Too many lookups at once; the provider asked us to slow down', 'transient')
    if (!res.ok) throw new ProviderError(`Provider answered HTTP ${res.status}`, 'transient')
    return (await res.json()) as Json
  } catch (err) {
    if (err instanceof ProviderError) throw err
    throw new ProviderError('The provider could not be reached', 'transient')
  } finally {
    clearTimeout(timer)
  }
}

/** The answer, or null when the provider says there is no such post or account. */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try { return await p } catch (err) {
    if (err instanceof ProviderError && err.kind === 'not_found') return null
    throw err
  }
}

const enc = encodeURIComponent
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v: unknown) => (typeof v === 'boolean' ? v : null)

/** https://docs.getxapi.com */
function getxapi(key: string): XProvider {
  const base = 'https://api.getxapi.com'
  return {
    async getPost(id) {
      const d = asObj((await orNull(getJson(`${base}/twitter/tweet/detail?id=${enc(id)}`, key)))?.data)
      return d ? parseTweet(d) : null
    },
    async getProfileBio(handle) {
      // A suspended account answers 200 with `unavailable` instead of a profile.
      const d = asObj((await orNull(getJson(`${base}/twitter/user/info?userName=${enc(handle)}`, key)))?.data)
      return d && !d.unavailable ? (asStr(d.description) ?? '') : null
    },
    async isFollowing(source, target) {
      const j = await getJson(`${base}/twitter/user/check_follow_relationship?source_user_name=${enc(source)}&target_user_name=${enc(target)}`, key)
      return bool(asObj(j.data)?.sourceFollowsTarget)
    },
    async getBalance() {
      const j = await getJson(`${base}/account/me`, key)
      return num(j.balance_total) ?? num(j.credits_remaining)
    },
  }
}

/** https://docs.socialdata.tools (its follow check takes account ids, not names) */
function socialdata(key: string): XProvider {
  const base = 'https://api.socialdata.tools'
  const seen = new Map<string, Promise<Json | null>>()
  const user = (handle: string) => {
    const h = handle.toLowerCase()
    let p = seen.get(h)
    if (!p) { p = orNull(getJson(`${base}/twitter/user/${enc(handle)}`, key)); seen.set(h, p) }
    return p
  }
  return {
    async getPost(id) {
      // 403 here means the author's posts are protected, not that the key is wrong.
      const j = await orNull(getJson(`${base}/twitter/tweets/${enc(id)}`, key, 'not_found'))
      return j ? parseTweet(j) : null
    },
    async getProfileBio(handle) {
      const u = await user(handle)
      return u && asStr(u.id_str) ? (asStr(u.description) ?? '') : null
    },
    async isFollowing(source, target) {
      const [a, b] = [asStr((await user(source))?.id_str), asStr((await user(target))?.id_str)]
      if (!a || !b) return null
      return bool((await getJson(`${base}/twitter/user/${enc(a)}/following/${enc(b)}`, key)).is_following)
    },
    async getBalance() {
      return num((await getJson(`${base}/user/balance`, key)).balance_usd)
    },
  }
}

/** https://docs.twitterapis.com */
function twitterapis(key: string): XProvider {
  const base = 'https://api.twitterapis.com/twitter'
  return {
    async getPost(id) {
      const d = asObj((await orNull(getJson(`${base}/tweet/detail?id=${enc(id)}`, key)))?.tweet)
      return d ? parseTweet(d) : null
    },
    async getProfileBio(handle) {
      const u = asObj((await orNull(getJson(`${base}/user/info?username=${enc(handle)}`, key)))?.user)
      return u ? (asStr(u.description) ?? '') : null
    },
    async isFollowing(source, target) {
      const j = await getJson(`${base}/user/check_follow_relationship?source_username=${enc(source)}&target_username=${enc(target)}`, key)
      return bool(asObj(j.relationship)?.following)
    },
    async getBalance() {
      return num((await getJson(`${base}/account/me`, key)).credits_remaining)
    },
  }
}

export const X_PROVIDERS: Record<XProviderId, { label: string; site: string; followLookups: number; make: (key: string) => XProvider }> = {
  // followLookups: paid calls one X follow task costs (profile + follow check).
  getxapi: { label: 'GetXAPI', site: 'https://www.getxapi.com', followLookups: 2, make: getxapi },
  socialdata: { label: 'SocialData', site: 'https://socialdata.tools', followLookups: 3, make: socialdata },
  twitterapis: { label: 'TwitterAPIs', site: 'https://www.twitterapis.com', followLookups: 2, make: twitterapis },
}

export const isXProviderId = (v: unknown): v is XProviderId => (X_PROVIDER_IDS as readonly unknown[]).includes(v)
