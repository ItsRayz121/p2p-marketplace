import { describe, expect, it } from 'vitest'
import { isPlausibleEmail } from '../newsletterEmail'
import { isCloudflareIp } from '../cloudflareIps'
import { sortHealthIssues } from '../gas/systemHealth'

describe('newsletter addresses', () => {
  it.each(["a'or'1'='1@a.com", 'qa-sqli-new-9@example.com', 'x@foo.test', 'a b@c.com', '<x>@c.com', 'a@b', 'a..b@c.com', 'x@sub.example.org'])('refuses %s', (e) => expect(isPlausibleEmail(e)).toBe(false))
  it.each(['ali.khan+news@gmail.com', " Sara_1@Mail.co.uk ", "o'brien@corp.ie", 'x@testing.com', 'a@myexample.com'])('accepts %s', (e) => expect(isPlausibleEmail(e)).toBe(true))
})

it('knows Cloudflare proxy addresses from visitor addresses', () => {
  expect(['172.69.111.138', '162.158.1.1', '2606:4700::1'].every(isCloudflareIp)).toBe(true)
  expect(['39.40.1.2', '172.32.0.1', '2400:adc5::1', 'nonsense', ''].some(isCloudflareIp)).toBe(false)
})

describe('system health', () => {
  const ok = { redisOk: true, mnemonicConfigured: true, globallyPaused: false, wallets: [], rpc: {}, deposits: [] }
  it('is critical for a network on sale, a note for one that is off', () => {
    const r = sortHealthIssues({ ...ok, activeChains: new Set(['BSC']), rpc: { SUI: { reachable: false, error: 'fetch failed' }, BSC: { reachable: false, error: 'timeout' } }, wallets: [{ chainId: 'TRON', status: 'paused' }] })
    expect(r.critical).toHaveLength(1)
    expect(r.critical[0]).toContain('BSC')
    expect(r.notes).toHaveLength(2)
  })
  it('always reports Redis and the emergency pause', () => {
    expect(sortHealthIssues({ ...ok, activeChains: new Set(), redisOk: false, globallyPaused: true }).critical).toHaveLength(2)
  })
})
