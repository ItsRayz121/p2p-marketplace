import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createHash, createHmac } from 'node:crypto'

const TEST_BOT_TOKEN = '123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS_ONLY'

vi.mock('../env', () => ({ env: { TELEGRAM_BOT_TOKEN: '123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS_ONLY' } }))
vi.mock('../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

// Sign fields exactly as Telegram's Login Widget does: key = SHA-256(bot token).
function sign(fields: Record<string, string | number>, token = TEST_BOT_TOKEN): Record<string, string | number> {
  const dataCheckString = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n')
  const key = createHash('sha256').update(token).digest()
  return { ...fields, hash: createHmac('sha256', key).update(dataCheckString).digest('hex') }
}

let validateLoginWidgetData: typeof import('../telegram')['validateLoginWidgetData']

beforeAll(async () => {
  validateLoginWidgetData = (await import('../telegram')).validateLoginWidgetData
})

const now = () => Math.floor(Date.now() / 1000)

describe('validateLoginWidgetData', () => {
  it('accepts a genuine, fresh payload and returns the user', () => {
    const out = validateLoginWidgetData(sign({ id: 777000, first_name: 'Ada', username: 'ada', auth_date: now() }))
    expect(out?.user).toEqual({ id: 777000, firstName: 'Ada', username: 'ada' })
  })

  it('rejects a tampered field', () => {
    const signed = sign({ id: 777000, first_name: 'Ada', auth_date: now() })
    expect(validateLoginWidgetData({ ...signed, id: 777001 })).toBeNull()
  })

  it('rejects a payload signed with another bot token', () => {
    expect(validateLoginWidgetData(sign({ id: 1, first_name: 'A', auth_date: now() }, '999:OTHER'))).toBeNull()
  })

  it('rejects a Mini App style signature (WebAppData key)', () => {
    const fields = { id: 5, first_name: 'A', auth_date: now() }
    const dcs = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n')
    const key = createHmac('sha256', 'WebAppData').update(TEST_BOT_TOKEN).digest()
    expect(validateLoginWidgetData({ ...fields, hash: createHmac('sha256', key).update(dcs).digest('hex') })).toBeNull()
  })

  it('rejects a stale payload', () => {
    expect(validateLoginWidgetData(sign({ id: 1, first_name: 'A', auth_date: now() - 16 * 60 }))).toBeNull()
  })

  it('ignores unknown extra fields and never returns them', () => {
    const signed = sign({ id: 1, first_name: 'A', auth_date: now() })
    // An extra key is ignored by the check, so the hash still matches the known
    // fields; what matters is it never reaches the returned user.
    const out = validateLoginWidgetData({ ...signed, role: 'admin' })
    expect(out?.user).toEqual({ id: 1, firstName: 'A' })
  })

  it('rejects a missing or malformed hash', () => {
    expect(validateLoginWidgetData({ id: 1, first_name: 'A', auth_date: now() })).toBeNull()
    expect(validateLoginWidgetData({ id: 1, first_name: 'A', auth_date: now(), hash: 'abc' })).toBeNull()
  })
})
