import { describe, expect, it, vi } from 'vitest'
vi.mock('../../lib/prisma', () => ({ db: {} }))
vi.mock('../../lib/redis', () => ({ redis: {} }))
import { isOnePerson, mergeLinks, type Edge } from '../linkedAccounts.service'

const web = { email: 'a@example.test', telegramId: null, isBanned: false, tradingHold: false }
const tg = { ...web, email: 'telegram_1@users.rupchain.invalid', telegramId: 1n }
const check = (a: typeof web | typeof tg, b: typeof web | typeof tg, edges: Edge[] = [{ users: ['a', 'b'] }]) =>
  isOnePerson(mergeLinks(edges)[0]!, edges, new Map([['a', a], ['b', b]]))

describe('isOnePerson', () => {
  it('counts one website and one Telegram account with the same IP and name as one user', () => {
    expect(check(web, tg)).toBe(true)
    expect(check(tg, web, [{ users: ['a', 'b'] }, { users: ['a', 'b'], address: 'x' }])).toBe(true)
  })
  it('still flags real duplicates', () => {
    expect(check(web, web)).toBe(false)
    expect(check(tg, tg)).toBe(false)
    expect(check({ ...web, telegramId: 2n } as never, tg)).toBe(false)
    expect(check({ ...web, tradingHold: true }, tg)).toBe(false)
    expect(check({ ...web, isBanned: true }, tg)).toBe(false)
    expect(check(web, tg, [{ users: ['a', 'b'], address: 'x' }])).toBe(false)
    expect(check(web, tg, [{ users: ['a', 'b', 'c'] }])).toBe(false)
  })
})
