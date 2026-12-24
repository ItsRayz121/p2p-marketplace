import { generateKeyPairSync, createVerify } from 'node:crypto'
import { describe, it, expect, vi, afterEach } from 'vitest'

const key = vi.hoisted(() => ({ env: { GSC_SERVICE_ACCOUNT: undefined as string | undefined } }))
vi.mock('../../lib/env', () => key)
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn() } }))

import { getSiteSearches } from '../../lib/searchConsole'
import { getNews, getTrending, isRelevant, parseFeed } from '../topicNews.service'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const item = (title: string, link: string, date = 'Wed, 23 Dec 2026 10:00:00 GMT') => `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate></item>`
afterEach(() => { vi.unstubAllGlobals(); key.env.GSC_SERVICE_ACCOUNT = undefined })

describe('news feeds', () => {
  it('reads title, link and date, and drops items with an unsafe link or no date', () => {
    const xml = item('Tether &amp; you', 'https://a.example/1') + item('Bad', 'javascript:alert(1)') + item('No date', 'https://a.example/2', '')
    expect(parseFeed(xml, 'A')).toEqual([{ title: 'Tether & you', link: 'https://a.example/1', source: 'A', publishedAt: '2026-12-23T10:00:00.000Z' }])
  })
  it('keeps our subjects only', () => {
    expect(isRelevant('State Bank Bans Cryptocurrencies in Pakistan')).toBe(true)
    expect(isRelevant('Pakistani Astronaut Wants to Go Back to Space')).toBe(false)
    expect(isRelevant('Ink prices rise', ['Ink'])).toBe(false)
    expect(isRelevant('Sidra Chain sets a date', ['Sidra Chain'])).toBe(true)
  })
  it('survives a dead feed, removes repeats and old items', async () => {
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => { if (n++ === 0) throw new Error('down'); return new Response(item('USDT news', 'https://a.example/1') + item('USDT old', 'https://a.example/3', 'Wed, 02 Dec 2026 10:00:00 GMT')) }))
    expect((await getNews([], NOW)).map((x) => x.title)).toEqual(['USDT news'])
  })
})

describe('Search Console', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const account = JSON.stringify({ client_email: 'bot@x.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) })
  it('says so when no key is set, without calling Google', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    expect(await getSiteSearches()).toEqual({ status: 'not_connected' }); expect(f).not.toHaveBeenCalled()
  })
  it('signs in with a valid token request and reads the queries', async () => {
    key.env.GSC_SERVICE_ACCOUNT = account
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: unknown }) => {
      if (url.includes('oauth2')) {
        const [head, body, sig] = (init.body as URLSearchParams).get('assertion')!.split('.') as [string, string, string]
        expect(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, sig, 'base64url')).toBe(true)
        return new Response(JSON.stringify({ access_token: 't' }))
      }
      expect(url).toContain('sites/sc-domain%3Arupchain.com/searchAnalytics/query')
      return new Response(JSON.stringify({ rows: [{ keys: ['rupchain'], clicks: 9, impressions: 20, position: 1.234 }] }))
    }))
    expect(await getSiteSearches(NOW)).toEqual({ status: 'ok', queries: [{ query: 'rupchain', clicks: 9, impressions: 20, position: 1.2 }] })
  })
  it('never repeats the key in an error', async () => {
    key.env.GSC_SERVICE_ACCOUNT = 'SECRET-not-json'
    expect(JSON.stringify(await getSiteSearches())).not.toContain('SECRET-not')
    key.env.GSC_SERVICE_ACCOUNT = account
    vi.stubGlobal('fetch', vi.fn(async (u: string) => u.includes('oauth2') ? new Response('{"access_token":"t"}') : new Response('{}', { status: 403 })))
    expect(await getSiteSearches()).toMatchObject({ status: 'error', message: expect.stringContaining('bot@x.iam') })
  })
})

describe('getTrending', () => {
  const xml = (q: string) => `<rss><item><title>${q}</title><ht:approx_traffic>2,000+</ht:approx_traffic></item><item><title>cricket score</title></item></rss>`
  it('keeps only crypto searches, with country and count, and survives a failed country', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { if (u.endsWith('=NG')) throw new Error('down'); return new Response(xml('binance hack')) }))
    expect(await getTrending({ pk: 'Pakistan', ng: 'Nigeria' }, [])).toEqual([{ query: 'binance hack', country: 'Pakistan', traffic: '2,000+' }])
    vi.unstubAllGlobals()
  })
})
