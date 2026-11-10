import { describe, expect, it } from 'vitest'
import { classifyTronNodeAnswer, classifyTronscan, mergeTronObservations } from '../gas.tronStatus'

// Real shapes captured from TronGrid for the 6.3 TRX payout that was wrongly reported "not seen".
const minedInfo = { blockNumber: 87852368, receipt: { net_fee: 100000 } }
const minedTx = { ret: [{ contractRet: 'SUCCESS' }], txID: 'x', raw_data: {} }

describe('classifyTronNodeAnswer', () => {
  it('mined TRX transfer → success', () => {
    expect(classifyTronNodeAnswer({ info: minedInfo, tx: minedTx })).toBe('success')
  })
  it('mined, info only (no tx body) and no failure marker → success', () => {
    expect(classifyTronNodeAnswer({ info: minedInfo, tx: {} })).toBe('success')
  })
  it('mined with REVERT → reverted', () => {
    expect(classifyTronNodeAnswer({ info: minedInfo, tx: { ret: [{ contractRet: 'REVERT' }] } })).toBe('reverted')
    expect(classifyTronNodeAnswer({ info: { ...minedInfo, result: 'FAILED' }, tx: {} })).toBe('reverted')
  })
  it('known but unmined → mempool', () => {
    expect(classifyTronNodeAnswer({ info: {}, tx: { raw_data: {}, txID: 'x' } })).toBe('mempool')
  })
  it('empty answers → not_found', () => {
    expect(classifyTronNodeAnswer({ info: {}, tx: {} })).toBe('not_found')
    expect(classifyTronNodeAnswer({ info: null, tx: null })).toBe('not_found')
  })
})

describe('mergeTronObservations — outage is never "not found"', () => {
  it('all sources down → unreachable', () => {
    expect(mergeTronObservations([null, null])).toBe('unreachable')
  })
  it('one source down, one says not_found → not_found', () => {
    expect(mergeTronObservations([null, 'not_found'])).toBe('not_found')
  })
  it('any source that saw it success wins over others saying not_found', () => {
    expect(mergeTronObservations(['not_found', null, 'success'])).toBe('success')
  })
  it('reverted beats mempool/not_found', () => {
    expect(mergeTronObservations(['not_found', 'reverted', 'mempool'])).toBe('reverted')
  })
})

describe('classifyTronscan', () => {
  it('success / empty', () => {
    expect(classifyTronscan({ contractRet: 'SUCCESS', block: 1 })).toBe('success')
    expect(classifyTronscan({})).toBe('not_found')
  })
})
