// Headlines for "write it now" articles, from publishers' own public RSS feeds. Only a title
// and a link to the publisher are kept, for admins; the text is never copied.

import { logger } from '../lib/logger'

export interface NewsItem { title: string; link: string; source: string; publishedAt: string }

const FEEDS: [string, string][] = [
  ['Cointelegraph', 'https://cointelegraph.com/rss'],
  ['Cointelegraph', 'https://cointelegraph.com/rss/tag/stablecoin'],
  ['CoinDesk', 'https://www.coindesk.com/arc/outboundfeeds/rss/'],
  ['Decrypt', 'https://decrypt.co/feed'],
  ['The Block', 'https://www.theblock.co/rss.xml'],
  ['ProPakistani', 'https://propakistani.pk/feed/'],
]
const MAX_AGE_MS = 7 * 86_400_000
const MAX_ITEMS = 30

// What our users care about: USDT, P2P, gas, scams, and crypto rules where they live.
const OURS = /\b(usdt|tether|stablecoins?|p2p|pvara|binance|bnb|trc20|bep20|tron|scams?|scammers?|phishing|poisoning|gas fees?|self-custody)\b/i
const HOME = /\b(pakistan|india|bangladesh|nigeria|indonesia|sbp|rbi)\b/i
const CRYPTO = /\b(crypto|cryptocurrenc(y|ies)|bitcoin|virtual assets?|digital assets?|blockchain)\b/i

export const isRelevant = (title: string, tokenNames: string[] = []): boolean =>
  OURS.test(title) || (HOME.test(title) && CRYPTO.test(title))
  || tokenNames.some((n) => n.includes(' ') && title.toLowerCase().includes(n.toLowerCase()))

const decode = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()

export function parseFeed(xml: string, source: string): NewsItem[] {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].flatMap(([item]) => {
    const get = (tag: string) => decode(item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '')
    const [title, link, time] = [get('title'), get('link'), Date.parse(get('pubDate'))]
    if (!title || !/^https:\/\//.test(link) || Number.isNaN(time)) return []
    return [{ title: title.slice(0, 200), link, source, publishedAt: new Date(time).toISOString() }]
  })
}

export async function getNews(tokenNames: string[], now = Date.now()): Promise<NewsItem[]> {
  const lists = await Promise.all(FEEDS.map(async ([source, url]) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'RupChain-TopicFinder/1.0' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return parseFeed(await res.text(), source)
    } catch (err) {
      logger.warn({ err, source }, 'News feed could not be read')
      return []
    }
  }))
  const seen = new Set<string>()
  return lists.flat()
    .filter((n) => now - Date.parse(n.publishedAt) < MAX_AGE_MS && isRelevant(n.title, tokenNames))
    .filter((n) => !seen.has(n.title) && !!seen.add(n.title))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MAX_ITEMS)
}
