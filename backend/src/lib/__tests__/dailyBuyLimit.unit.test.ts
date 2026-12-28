import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { applyDailyBuy, currentDailyBuyUsed } from '../dailyBuyLimit'

const HOUR = 60 * 60 * 1000
const now = new Date('2026-12-28T10:00:00Z')
const at = (ms: number) => new Date(now.getTime() + ms)
const user = (used: number, reset: Date | null, limit = 50000) => ({
  dailyBuyUsed: new Prisma.Decimal(used),
  dailyBuyLimit: new Prisma.Decimal(limit),
  dailyBuyReset: reset,
})
const messageOf = (fn: () => unknown) => {
  try { fn() } catch (e) { return (e as Error).message }
  return null
}

describe('applyDailyBuy', () => {
  it('restarts a counter that never had a reset time (old totals must not block a small trade)', () => {
    const next = applyDailyBuy(user(49900, null), 10220, 'counterparty', now)
    expect(next.dailyBuyUsed.toString()).toBe('10220')
    expect(next.dailyBuyReset).toEqual(at(24 * HOUR))
  })

  it('restarts once the 24 hours have passed', () => {
    const next = applyDailyBuy(user(50000, at(0)), 10220, 'self', now)
    expect(next.dailyBuyUsed.toString()).toBe('10220')
    expect(next.dailyBuyReset).toEqual(at(24 * HOUR))
  })

  it('adds up inside the window without moving the reset time', () => {
    const next = applyDailyBuy(user(20000, at(5 * HOUR)), 30000, 'self', now)
    expect(next.dailyBuyUsed.toString()).toBe('50000')
    expect(next.dailyBuyReset).toEqual(at(5 * HOUR))
  })

  it('lets a buyer trade again day after day', () => {
    let u = user(0, null)
    for (let day = 0; day < 5; day++) {
      u = { ...u, ...applyDailyBuy(u, 50000, 'self', at(day * 24 * HOUR)) }
    }
    expect(u.dailyBuyUsed.toString()).toBe('50000')
  })

  it('still blocks going over the limit inside the window', () => {
    expect(() => applyDailyBuy(user(45000, at(HOUR)), 10220, 'self', now))
      .toThrowError(expect.objectContaining({ code: 'DAILY_LIMIT_EXCEEDED', statusCode: 400 }))
  })

  it('still blocks a single trade above the whole limit after a restart', () => {
    const msg = messageOf(() => applyDailyBuy(user(0, null), 50001, 'self', now))
    expect(msg).toBe('This trade is over your daily buying limit of PKR 50,000. Try a smaller amount.')
  })

  it('tells the buyer what is left and when it resets', () => {
    const msg = messageOf(() => applyDailyBuy(user(45000, at(4.2 * HOUR)), 10220, 'self', now))
    expect(msg).toBe('You have PKR 5,000 left of your daily buying limit. It resets in about 5 hours.')
  })

  it("tells the seller it is the buyer's limit, without revealing the buyer's numbers", () => {
    const msg = messageOf(() => applyDailyBuy(user(45000, at(HOUR)), 10220, 'counterparty', now))
    expect(msg).toBe("This trade is over the buyer's daily buying limit. Try a smaller amount or another ad.")
  })
})

describe('currentDailyBuyUsed', () => {
  it('shows zero when the window is over or never started', () => {
    expect(currentDailyBuyUsed({ dailyBuyUsed: 49900, dailyBuyReset: null }, now)).toBe(0)
    expect(currentDailyBuyUsed({ dailyBuyUsed: 49900, dailyBuyReset: at(-1) }, now)).toBe(0)
  })
  it('shows the running total inside the window', () => {
    expect(currentDailyBuyUsed({ dailyBuyUsed: new Prisma.Decimal(12000), dailyBuyReset: at(HOUR) }, now)).toBe(12000)
  })
})
