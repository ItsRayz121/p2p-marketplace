import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { MarketRow } from '@/lib/api'
import { extractFaq, hasLiveBlocks, splitArticle, tokenRowFor, withDefaultBlocks } from '@/lib/articleBlocks'
import { fmtLocal, localPrices } from '@/lib/localPrices'
import { LocalPriceTable } from '@/components/markets/LocalPriceTable'

const row = (over: Partial<MarketRow> = {}): MarketRow => ({
  kind: 'ctm', slug: 'interlink', symbol: 'ITL', name: 'InterLink Token', logoUrl: null, lastPricePkr: 460, lastPriceUsdt: 1.608392,
  buyPricePkr: null, sellPricePkr: 460, changePercent24h: null, sparkline: [], totalVolumePkr: '0', totalTrades: 15, lastTradedAt: null,
  dataSource: 'active_listings', lowData: true, ...over,
})
const fx = { rates: { PKR: 276.6, INR: 92.9, BDT: 125, NGN: 1398, IDR: 18433 }, updatedAt: '2026-12-24T00:00:00Z' }

describe('live blocks', () => {
  it('splits an article around its blocks, also after the editor adds attributes', () => {
    const html = '<p>a</p><p class="x"> [[price:sidra-chain]] </p><h2>b</h2><p>[[chart:sidra-chain]]</p>'
    expect(splitArticle(html)).toEqual([
      { type: 'html', html: '<p>a</p>' }, { type: 'price', slug: 'sidra-chain' }, { type: 'html', html: '<h2>b</h2>' }, { type: 'chart', slug: 'sidra-chain' },
    ])
    expect(hasLiveBlocks(html)).toBe(true); expect(hasLiveBlocks(html)).toBe(true)
  })
  it('leaves an ordinary article untouched, including a block mentioned inside a sentence', () => {
    const html = '<p>write [[price:x]] here</p>'
    expect(splitArticle(html)).toEqual([{ type: 'html', html }])
  })
  it('adds the blocks before the first heading of an older token article', () => {
    expect(withDefaultBlocks('<p>i</p><h2>x</h2>', 's')).toBe('<p>i</p><p>[[price:s]]</p><p>[[chart:s]]</p><h2>x</h2>')
  })
  it('finds the token from the saved subcategory, only for token articles', () => {
    expect(tokenRowFor({ category: 'CTM Token', subcategory: 'InterLink Token (ITL)' }, [row()])?.slug).toBe('interlink')
    expect(tokenRowFor({ category: 'Crypto Gas', subcategory: 'InterLink Token (ITL)' }, [row()])).toBeNull()
    expect(tokenRowFor({ category: 'CTM Token', subcategory: null }, [row()])).toBeNull()
  })
})

describe('extractFaq', () => {
  it('reads question and answer pairs and stops at the next section', () => {
    expect(extractFaq('<h2>Intro</h2><h3>No</h3><p>x</p><h2>Frequently asked questions</h2><h3>Is A &amp; B ok?</h3><p>Yes, <b>it is</b>.</p><h3>Two?</h3><p>2</p><h2>End</h2><h3>Not me</h3><p>n</p>'))
      .toEqual([{ q: 'Is A & B ok?', a: 'Yes, it is .' }, { q: 'Two?', a: '2' }])
    expect(extractFaq('<h2>Intro</h2><p>x</p>')).toEqual([])
  })
})

describe('local prices', () => {
  it('uses the real PKR price and converts the rest from USDT', () => {
    const p = Object.fromEntries(localPrices(row(), fx).map((x) => [x.code, x.value]))
    expect(p.PKR).toBe(460)
    expect(p.INR).toBeCloseTo(149.42, 1)
    expect(Object.keys(p)).toEqual(['PKR', 'INR', 'BDT', 'NGN', 'IDR'])
  })
  it('shows only real numbers when rates are missing', () => {
    expect(localPrices(row(), null).map((x) => x.code)).toEqual(['PKR'])
    expect(localPrices(row(), { ...fx, rates: { INR: 92 } }).map((x) => x.code)).toEqual(['PKR', 'INR'])
  })
  it('keeps tiny prices readable', () => {
    expect(fmtLocal(0.001748)).toBe('0.001748'); expect(fmtLocal(29646.6)).toBe('29,647'); expect(fmtLocal(149.4)).toBe('149.40')
  })
  it('says so when a token has no price', () => {
    render(<LocalPriceTable row={row({ symbol: 'INK', lastPricePkr: null, lastPriceUsdt: null })} fx={fx} />)
    expect(screen.getByText(/no price to show/)).toBeTruthy()
  })
})
