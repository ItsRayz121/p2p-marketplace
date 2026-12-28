import { describe, expect, it } from 'vitest'
import { randomBytes } from 'crypto'
import { addressPattern, checkAddress, isLookalike } from '../addressRisk'

const level = (a: string) => checkAddress(a)?.level ?? null

describe('unusual addresses', () => {
  it('refuses repeated patterns, zero and burn addresses', () => {
    for (const a of [
      `0x${'cd'.repeat(32)}`, `0x${'0'.repeat(40)}`, `0x${'0'.repeat(39)}1`, `0x${'0'.repeat(63)}1`,
      '0x000000000000000000000000000000000000dEaD', `0x${'1234567890'.repeat(4)}`, `0x${'abcdef0123456789'.repeat(4)}`,
      `T${'A'.repeat(33)}`, '11111111111111111111111111111111', `0x${'a1b2'.repeat(10)}`,
    ]) expect(level(a), a).toBe('fake')
  })

  it('refuses the USDT contract and a mistyped checksum', () => {
    expect(level('0x55d398326f99059fF775485246999027B3197955')).toBe('fake')
    expect(level('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('fake')
    expect(level('0x467DA810050d0e426875d350c6ae10e4508f4ed1')).toBe('fake')
  })

  it('warns about possible but odd addresses', () => {
    expect(level('0x00000000000000adc04c56bf30ac9d3c0aaf14dc')).toBe('doubtful')
  })

  it('accepts ordinary addresses on every chain and exchange account numbers', () => {
    for (const a of [
      '0x467da810050d0e426875d350c6ae10e4508f4ed1', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
      'TKzxdSv2FZKQrEqkKVgp5DcwEXBEKMg2Ax', '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG', '111111111', 'someone@example.com', '',
    ]) expect(level(a), a).toBeNull()
  })

  it('never flags random addresses', () => {
    for (let i = 0; i < 20_000; i++) {
      const h = randomBytes(32).toString('hex')
      expect(addressPattern(`0x${h}`)).toBeNull()
      expect(addressPattern(`0x${h.slice(0, 40)}`)).toBeNull()
    }
  })

  it('spots a lookalike but not the same address', () => {
    const real = '0x467da810050d0e426875d350c6ae10e4508f4ed1'
    expect(isLookalike(real, '0x467d111111111111111111111111111111114ed1')).toBe(true)
    expect(isLookalike(real, real.toUpperCase().replace('0X', '0x'))).toBe(false)
    expect(isLookalike(real, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBe(false)
  })
})
