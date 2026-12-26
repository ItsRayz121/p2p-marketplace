import { describe, expect, it } from 'vitest'
import { fmtFullRate, fmtQty, fmtTokenRate } from '@/lib/adFormat'

describe('token price on a card', () => {
  it.each([
    ['0.5', '0.50'], [0.001712, '0.0017'], ['0.002808', '0.0028'], ['0.00019', '0.0002'], ['1.58', '1.58'], ['460', '460'], [460, '460'],
    ['0.10000000', '0.10'], ['1234567.891', '1,234,567.891'], ['460.00', '460'], ['99.99996', '100'], [0.1 + 0.2, '0.30'],
  ])('%s → %s', (value, shown) => expect(fmtTokenRate(value)).toBe(shown))

  it('rounds halves up on the written digits, not on the binary number', () => {
    expect(fmtTokenRate('1.00005')).toBe('1.0001')
    expect(fmtTokenRate(1.00005)).toBe('1.0001')
    expect(fmtTokenRate('0.00005')).toBe('0.0001')
  })
  it('never shows a real price as zero, and tells zero from missing', () => {
    expect(fmtTokenRate('0.00004')).toBe('<0.0001')
    expect(fmtTokenRate(1.5e-9)).toBe('<0.0001')
    expect(fmtTokenRate('0')).toBe('0')
    for (const missing of [null, undefined, '', 'abc', Infinity]) expect(fmtTokenRate(missing)).toBeNull()
  })
  it('keeps the full quote for the details', () => {
    expect(fmtFullRate(0.00171232876)).toBe('0.00171233')
    expect(fmtFullRate(0.0000000342)).toBe('0.0000000342')
    expect(fmtFullRate(460)).toBe('460.00')
  })
  it('groups quantities and keeps small ones', () => {
    expect(fmtQty('100000')).toBe('100,000')
    expect(fmtQty('0.0005')).toBe('0.0005')
  })
})
