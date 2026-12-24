import { describe, it, expect } from 'vitest'
import { maskMethods, maskRef, publicAd, publicCtmListing } from '../privateListing'

const ADDR = '0x55d398326f99059fF775485246999027B3197955'
const ad = { settlementMethod: ADDR, settlementDestinations: [{ method: 'wallet_blockchain', network: 'BEP20', address: ADDR }, { method: 'Binance', network: null, address: '123456789' }], tokenDeliveryTypes: ['wallet_blockchain', 'Binance'], networks: ['BEP20'], network: 'BEP20' }

describe('what the public sees of a listing', () => {
  it('keeps the choices of an ad and hides every address and UID', () => {
    const out = publicAd(ad)
    expect(JSON.stringify(out)).not.toMatch(/0x55d3|123456789/)
    expect(out.settlementDestinations).toEqual([{ method: 'wallet_blockchain', network: 'BEP20', address: '' }, { method: 'Binance', network: null, address: '' }])
  })
  it('still offers the method of an older ad that has one address and no list', () => {
    const out = publicAd({ ...ad, settlementDestinations: null, tokenDeliveryTypes: ['wallet_blockchain'] })
    expect(out.settlementMethod).toBeNull()
    expect(out.settlementDestinations).toEqual([{ method: 'wallet_blockchain', network: 'BEP20', address: '' }])
  })
  it('leaves a sell ad without a destination alone', () => {
    expect(publicAd({ ...ad, settlementMethod: null, settlementDestinations: null }).settlementDestinations).toBeNull()
  })
  it('hides token and USDT addresses of a community listing', () => {
    const out = publicCtmListing({ id: 'a', settlementMethod: ADDR, usdtSettlementDestinations: [{ method: 'BEP20', address: ADDR, label: ADDR }], reviewNote: 'internal' })
    expect(JSON.stringify(out)).not.toContain('0x55d3')
    expect(out).toMatchObject({ id: 'a', reviewNote: null })
  })
  it('masks account numbers and drops the holder name', () => {
    expect(maskRef('0300 1234567')).toBe('•••• 567')
    expect(maskRef('12345')).toBe('••••')
    expect(maskMethods([{ id: 'x', ref: '03001234567', accountName: 'Some One' }, { id: 'y' } as { id: string; ref?: string }])).toEqual([{ id: 'x', ref: '•••• 567' }, { id: 'y' }])
  })
})
