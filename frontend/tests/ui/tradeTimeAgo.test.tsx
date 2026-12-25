import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { tradeTimeAgo } from '@/lib/timeAgo'
import { tradeTickerItem } from '@/components/shared/tickerItems'

afterEach(cleanup)
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000 - 1000).toISOString()

describe('trade age in the tickers', () => {
  it('is exact under a day, "Recently" up to 30 days, then left out', () => {
    expect(tradeTimeAgo(ago(0))).toBe('just now')
    expect(tradeTimeAgo(ago(3))).toBe('3h ago')
    expect(tradeTimeAgo(ago(24))).toBe('Recently')
    expect(tradeTimeAgo(ago(29 * 24))).toBe('Recently')
    expect(tradeTimeAgo(ago(50 * 24))).toBe('')
    expect(tradeTimeAgo('garbage')).toBe('')
  })
  it('still shows an old trade, just without a time', () => {
    render(<p>{tradeTickerItem({ id: '1', amount: '1000', coin: 'USDT', completedAt: ago(50 * 24), buyerUsername: 'ali', sellerUsername: 'sara' } as never)}</p>)
    expect(screen.getByText('ali bought from sara')).toBeTruthy()
    expect(screen.queryByText(/ago|Recently/)).toBeNull()
  })
})
