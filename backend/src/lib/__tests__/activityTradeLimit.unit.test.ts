import { describe, expect, it } from 'vitest'
import { MAX_ACTIVITY_TRADES, pageTrades, parseTradeLimit } from '../activityTradeLimit'

describe('parseTradeLimit', () => {
  it('keeps the old size when nothing usable is asked for', () => {
    for (const raw of [undefined, '', 'abc', '0', '-5', ['10']]) expect(parseTradeLimit(raw)).toBe(30)
  })
  it('honours a page size and caps it', () => {
    expect(parseTradeLimit('10')).toBe(10)
    expect(parseTradeLimit('999999')).toBe(MAX_ACTIVITY_TRADES)
  })
})

describe('pageTrades', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => i)
  it('drops the probe row and reports more', () => {
    expect(pageTrades(rows(11), 10)).toEqual({ rows: rows(10), hasMore: true })
  })
  it('reports no more on an exact page or at the cap', () => {
    expect(pageTrades(rows(10), 10).hasMore).toBe(false)
    expect(pageTrades(rows(MAX_ACTIVITY_TRADES + 1), MAX_ACTIVITY_TRADES).hasMore).toBe(false)
  })
})
