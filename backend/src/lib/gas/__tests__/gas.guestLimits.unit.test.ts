/** Guests can't pass the daily limits with IPv6 addresses, address letter case, or orders sent together. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ spend: new Map<string, number>(), held: new Set<string>(), count: vi.fn(async (_a: unknown) => 0) }))
vi.mock('../../env', () => ({ env: { GAS_GUEST_DAILY_LIMIT_USD: 10 } }))
vi.mock('../../prisma', () => ({ db: { gasFeeOrder: { count: m.count } } }))
vi.mock('../../redis', () => ({
  redis: {
    incrbyfloat: async (k: string, n: number) => { m.spend.set(k, (m.spend.get(k) ?? 0) + n); return String(m.spend.get(k)) },
    expire: async () => 1,
    set: async (k: string) => (m.held.has(k) ? null : (m.held.add(k), 'OK')),
  },
}))

import { ipLimitKey } from '../../clientIpKey'
import { assertGuestDestinationLimit, withinGuestSpendLimit } from '../gas.guestLimits'

const ok = async () => 'order'
beforeEach(() => { m.spend.clear(); m.held.clear(); m.count.mockReset(); m.count.mockResolvedValue(0) })

describe('ipLimitKey', () => {
  it('counts every address of one IPv6 /64 as one visitor', () => {
    const one = ipLimitKey('2400:adc5:0012:3400:aaaa:bbbb:cccc:dddd')
    expect(one).toBe('2400:adc5:12:3400::/64')
    expect(ipLimitKey('2400:ADC5:12:3400::1')).toBe(one)
    expect(ipLimitKey('2400:adc5:12:3401::1')).not.toBe(one)
    expect(ipLimitKey('2400:adc5::1')).toBe('2400:adc5:0:0::/64')
    expect(ipLimitKey('::1')).toBe('0:0:0:0::/64')
  })
  it('leaves IPv4 alone', () => {
    expect(ipLimitKey('203.0.113.9')).toBe('203.0.113.9')
    expect(ipLimitKey('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(ipLimitKey(undefined)).toBe('unknown')
  })
})

describe('withinGuestSpendLimit', () => {
  it('lets only what fits through when many orders arrive together, from rotating IPv6 addresses', async () => {
    const create = vi.fn(ok)
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => withinGuestSpendLimit(null, `2400:adc5:12:3400::${i}`, 4, create)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2)
    expect(create).toHaveBeenCalledTimes(2)
    expect([...m.spend.values()]).toEqual([8])
  })
  it('gives the amount back when the order could not be saved', async () => {
    await expect(withinGuestSpendLimit(null, '203.0.113.9', 6, async () => { throw new Error('db') })).rejects.toThrow('db')
    await expect(withinGuestSpendLimit(null, '203.0.113.9', 6, ok)).resolves.toBe('order')
    await expect(withinGuestSpendLimit(null, '203.0.113.9', 6, ok)).rejects.toMatchObject({ code: 'GUEST_LIMIT_EXCEEDED' })
  })
  it('does not count logged-in users', async () => {
    await withinGuestSpendLimit('u1', '203.0.113.9', 500, ok)
    expect(m.spend.size).toBe(0)
  })
})

describe('assertGuestDestinationLimit', () => {
  it('treats one EVM wallet in any letter case as one, and keeps TRON exact', async () => {
    const evm = '0x' + 'aB'.repeat(20)
    await assertGuestDestinationLimit(null, evm)
    expect(m.count.mock.calls[0]![0]).toMatchObject({ where: { toAddress: { equals: evm, mode: 'insensitive' } } })
    const tron = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
    await assertGuestDestinationLimit(null, tron)
    expect(m.count.mock.calls[1]![0]).toMatchObject({ where: { toAddress: tron } })
    m.held.clear()
    m.count.mockResolvedValue(2)
    await expect(assertGuestDestinationLimit(null, evm)).rejects.toMatchObject({ code: 'DEST_LIMIT_EXCEEDED' })
    await expect(assertGuestDestinationLimit('u1', evm)).resolves.toBeUndefined()
  })
  it('takes orders for one wallet one at a time', async () => {
    const evm = '0x' + 'aB'.repeat(20)
    const sent = await Promise.allSettled([evm, evm.toLowerCase(), evm].map((a) => assertGuestDestinationLimit(null, a)))
    expect(sent.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})
