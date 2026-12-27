import { describe, expect, it } from 'vitest'
import type { Trade } from '@/lib/api'
import { mergeRecentTrades } from '@/lib/recentTrades'

const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T10:00:00Z`
const usdt = (d: number) => ({ id: `u${d}`, buyerId: 'me', sellerId: 's', seller: { fullName: 'Sana' }, buyer: { fullName: 'Me' }, status: 'crypto_released', amount: '10', coin: 'USDT', createdAt: day(d) }) as unknown as Trade
const ctm = (d: number) => ({ id: `c${d}`, tradeRef: `REF${d}`, status: 'completed', tokenAmount: '5.5', createdAt: day(d), token: { symbol: 'SDA' }, buyer: { id: 'b', username: 'bilal' }, seller: { id: 'me', username: 'me' } })

describe('recent trades on the dashboard', () => {
  it('shows the latest five of both markets together, newest first', () => {
    const r = mergeRecentTrades([usdt(9), usdt(7), usdt(5), usdt(3)], [ctm(8), ctm(6), ctm(4)], [], 'me')
    expect(r.map((t) => t.key)).toEqual(['usdt-u9', 'ctm-c8', 'usdt-u7', 'ctm-c6', 'usdt-u5'])
    expect(r[1]).toMatchObject({ href: '/ctm/trade/REF8', counterparty: 'bilal', symbol: 'SDA', amount: 5.5 })
    expect(r[1]!.status.label).toBe('Completed')
  })
  it('keeps the last known rows of a market that failed to load', () => {
    const before = mergeRecentTrades([usdt(2)], [ctm(1)], [], 'me')
    expect(mergeRecentTrades([usdt(9)], null, before, 'me').map((t) => t.key)).toEqual(['usdt-u9', 'ctm-c1'])
  })
})
