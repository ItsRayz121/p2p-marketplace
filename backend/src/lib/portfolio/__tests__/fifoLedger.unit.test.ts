import { describe, it, expect } from 'vitest'
import { FifoLedger, computePosition, sortEvents, type TradeEvent } from '../fifo'

// The chart steps one ledger through a sorted history and snapshots it at each sample time. That is
// only correct if a snapshot after the first k events equals computePosition over those k events.
describe('FifoLedger', () => {
  const T0 = Date.UTC(2024, 0, 1)
  const at = (d: number) => new Date(T0 + d * 86_400_000).toISOString()
  const events: TradeEvent[] = [
    { id: 'o1', assetId: 'a', type: 'OPENING', at: at(0), quantity: '5', basis: null },
    { id: 'b1', assetId: 'a', type: 'BUY', at: at(1), quantity: '10', consideration: '1000', fee: '2' },
    { id: 's1', assetId: 'a', type: 'SELL', at: at(1), quantity: '7.5', consideration: '900', fee: '1' },
    { id: 'b2', assetId: 'a', type: 'BUY', at: at(2), quantity: '3.333', consideration: '400.1', costUnknown: true },
    { id: 's2', assetId: 'a', type: 'SELL', at: at(3), quantity: '20', consideration: '2500' },
    { id: 'b3', assetId: 'a', type: 'BUY', at: at(4), quantity: '1', consideration: '120' },
  ]

  it('a snapshot after each event equals computePosition over that prefix', () => {
    const sorted = sortEvents(events)
    const ledger = new FifoLedger('a')
    sorted.forEach((e, k) => {
      ledger.apply(e)
      expect(ledger.snapshot()).toEqual(computePosition('a', sorted.slice(0, k + 1)))
    })
  })

  it('an earlier snapshot is not changed by later events', () => {
    const ledger = new FifoLedger('a')
    const sorted = sortEvents(events)
    sorted.slice(0, 3).forEach((e) => ledger.apply(e))
    const early = ledger.snapshot()
    const copy = structuredClone(early)
    sorted.slice(3).forEach((e) => ledger.apply(e))
    expect(early).toEqual(copy)
  })

  it('rejects a duplicate id and an event for another asset', () => {
    const ledger = new FifoLedger('a')
    ledger.apply(events[1]!)
    expect(() => ledger.apply(events[1]!)).toThrow('duplicate event id')
    expect(() => ledger.apply({ ...events[1]!, id: 'x', assetId: 'b' })).toThrow('event for another asset')
  })
})
