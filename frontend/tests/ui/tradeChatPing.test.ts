import { describe, it, expect } from 'vitest'
import { isAutoSendingPing, presentTradeMessage } from '@/lib/tradeChat'

const PING = "🔔 I'm sending the USDT now. Please wait for it to arrive in your wallet/account, then confirm receipt to complete the trade."

describe('legacy "I\'m sending" chat ping', () => {
  it('is recognised with or without the bell', () => {
    expect(isAutoSendingPing(PING)).toBe(true)
    expect(isAutoSendingPing(PING.replace('🔔 ', ''))).toBe(true)
    expect(isAutoSendingPing(PING.replace('USDT', 'CTM'))).toBe(true)
  })

  it('is hidden in trade chats, ordinary messages are not', () => {
    expect(presentTradeMessage({ senderId: 's', body: PING }, 'b', { s: 'Seller', b: 'Buyer' })).toEqual({ kind: 'hidden' })
    expect(presentTradeMessage({ senderId: 's', body: "I'm sending the USDT now" }, 'b', {}).kind).toBe('message')
    // A hand-typed message in similar words stays visible.
    expect(presentTradeMessage({ senderId: 's', body: "I'm sending the USDT now. Please wait for it to arrive, network is slow" }, 'b', {}).kind).toBe('message')
  })
})
