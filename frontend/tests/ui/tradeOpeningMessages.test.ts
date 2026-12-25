import { describe, it, expect } from 'vitest'
import { presentTradeMessage } from '@/lib/tradeChat'

const people = { m: 'Merchant', t: 'Taker' }
const sys = (senderId: string, body: string) => ({ senderId, isSystem: true, body })

describe('opening lines of a trade chat', () => {
  it('shows the step guide as a RupChain message with one line per side', () => {
    const v = presentTradeMessage(sys('t', 'Trade started. Seller: send the tokens. Buyer: confirm once they arrive. Keep all communication in this chat.'), 't', people)
    expect(v).toEqual({
      kind: 'event', mine: false, senderName: 'RupChain',
      text: 'Trade started.\nSeller: send the tokens.\nBuyer: confirm once they arrive.\nKeep all communication in this chat.',
    })
  })

  it('puts the trade terms on the side of the trader who wrote them', () => {
    const body = 'My trade terms:\n- No third-party payments'
    expect(presentTradeMessage(sys('m', body), 't', people)).toEqual({ kind: 'event', mine: false, senderName: 'Merchant', text: body })
    expect(presentTradeMessage(sys('m', body), 'm', people)).toMatchObject({ kind: 'event', mine: true, senderName: 'You' })
  })

  it('does not credit older terms rows to a trader, because their stored sender is unreliable', () => {
    expect(presentTradeMessage(sys('t', 'Merchant’s terms: pay fast'), 't', people)).toMatchObject({ kind: 'event', mine: false, senderName: 'RupChain' })
  })

  it('keeps short status lines as quiet notices', () => {
    expect(presentTradeMessage(sys('t', 'Trade cancelled by buyer.'), 't', people).kind).toBe('notice')
  })
})
