import { describe, expect, it } from 'vitest'
import { episodeProgress, type TradeEpisode } from '@/lib/messaging'

const ep = (over: Partial<TradeEpisode>): TradeEpisode => ({
  id: 'e', market: 'ctm', tradeId: 't', tradeRef: 'CTM-1', outcome: 'active', fiatAmount: '100', startedAt: '', endedAt: null, ...over,
})

describe('episodeProgress', () => {
  it('counts the six steps the CTM trade room shows', () => {
    expect(episodeProgress(ep({ status: 'payment_confirmed' }))).toEqual({ index: 3, total: 6, label: 'Payment Confirmed' })
    expect(episodeProgress(ep({ status: 'completed' }))).toMatchObject({ index: 6, total: 6 })
  })

  it('names the coin step when the coins move first', () => {
    expect(episodeProgress(ep({ status: 'payment_confirmed', takerFirst: true }))?.label).toBe('Tokens Received')
    expect(episodeProgress(ep({ market: 'usdt', status: 'crypto_sent', takerFirst: true }))).toEqual({ index: 4, total: 5, label: 'Payment Sent' })
  })

  it('is empty for a finished trade or a status it does not know', () => {
    expect(episodeProgress(ep({ outcome: 'completed', status: null }))).toBeNull()
    expect(episodeProgress(ep({ status: 'disputed' }))).toBeNull()
  })
})
