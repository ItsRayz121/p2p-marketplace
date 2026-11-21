import { describe, it, expect } from 'vitest'
import {
  toFiniteNumber, fmtAmount, fmtPkr, coinLimitText, pkrLimitText, hasStock, trustSummary, offerState,
} from '@/lib/offerMeta'

describe('offerMeta number helpers', () => {
  it('rejects missing and non-finite input instead of inventing a value', () => {
    for (const v of [null, undefined, '', 'abc', NaN, Infinity]) expect(toFiniteNumber(v as never)).toBeNull()
    expect(toFiniteNumber('12.5')).toBe(12.5)
    expect(fmtAmount('abc')).toBeNull()
    expect(fmtPkr(undefined)).toBeNull()
  })

  it('formats with a fixed locale so server and browser agree', () => {
    expect(fmtPkr('1234567.5')).toBe('PKR 1,234,567.5')
    expect(fmtAmount('1234.56789', 3)).toBe('1,234.568')
    expect(fmtAmount(0)).toBe('0')
  })

  it('USDT limits are in the ad coin, not PKR', () => {
    expect(coinLimitText('10', '5000', 'USDT')).toBe('10 – 5,000 USDT')
    expect(coinLimitText('10', null, 'USDT')).toBeNull()
    expect(coinLimitText('x', '5000', 'USDT')).toBeNull()
  })

  it('token limits are PKR; a null bound means no cap, both null hides the line', () => {
    expect(pkrLimitText('500', '50000')).toBe('PKR 500 – 50,000')
    expect(pkrLimitText(null, '50000')).toBe('PKR 0 – 50,000')
    expect(pkrLimitText('500', null)).toBe('PKR 500 – no max')
    expect(pkrLimitText(null, undefined)).toBeNull()
  })

  it('hasStock is true only for a finite amount above zero', () => {
    expect(hasStock('0.001')).toBe(true)
    for (const v of ['0', '-1', 'x', null, undefined]) expect(hasStock(v as never)).toBe(false)
  })
})

describe('trustSummary', () => {
  it('labels a trader with no history as new, not as 0% completion', () => {
    const t = trustSummary({ completionRate: '0', completedTrades: 0, totalTrades: 0, avgRating: '0' })
    expect(t.isNew).toBe(true)
    expect(t.completionPct).toBeNull()
    expect(t.spoken).toMatch(/new trader/i)
  })

  it('reports real stats and a spoken summary', () => {
    const t = trustSummary({ completionRate: '0.975', completedTrades: 120, totalTrades: 123, avgRating: '4.84' })
    expect(t.isNew).toBe(false)
    expect(t.completionPct).toBeCloseTo(97.5)
    expect(t.rating).toBeCloseTo(4.84)
    expect(t.spoken).toBe('98 percent completion rate, rated 4.8 out of 5, 120 completed trades')
  })

  it('clamps out-of-range values and drops a zero rating', () => {
    const t = trustSummary({ completionRate: '1.7', completedTrades: 1, totalTrades: 1, avgRating: '0' })
    expect(t.completionPct).toBe(100)
    expect(t.rating).toBeNull()
    expect(t.spoken).toContain('1 completed trade')
    expect(t.spoken).not.toContain('trades')
  })

  it('survives missing stats entirely', () => {
    expect(trustSummary(undefined).isNew).toBe(true)
    expect(trustSummary(null).completedTrades).toBe(0)
  })
})

describe('offerState precedence', () => {
  const base = { availableAmount: '100' }
  it('open when stocked and the trader is online', () => {
    expect(offerState(base)).toBe('open')
    expect(offerState({ ...base, seller: { availability: { online: true } } })).toBe('open')
  })
  it('offline wins over bond and sold out', () => {
    expect(offerState({ availableAmount: '0', makerBondInsufficient: true, seller: { availability: { online: false } } })).toBe('offline')
  })
  it('bond before sold out', () => {
    expect(offerState({ availableAmount: '0', makerBondInsufficient: true })).toBe('bond')
  })
  it('sold out for zero, negative or invalid stock', () => {
    for (const a of ['0', '-5', 'abc']) expect(offerState({ availableAmount: a })).toBe('soldout')
  })
})
