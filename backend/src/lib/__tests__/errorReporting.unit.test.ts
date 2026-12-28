import { describe, it, expect, vi } from 'vitest'
import type { ErrorEvent } from '@sentry/node'

vi.mock('../env', () => ({ env: { NODE_ENV: 'production' } }))

import { cleanEvent, createThrottle, initErrorReporting, reportError, scrubText } from '../errorReporting'

const HEX64 = 'ab12'.repeat(16)

describe('scrubText', () => {
  it.each([
    ['email', 'no user ali.khan+1@gmail.com found', 'ali.khan'],
    ['private key', `bad key ${HEX64}`, HEX64],
    ['EVM address', 'to 0x1111111111111111111111111111111111111111', '0x1111'],
    ['TRON address', 'to TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', 'TQn9Y2'],
    ['CNIC', 'dup 42101-1234567-1', '1234567'],
    ['phone', 'sms to +92 300 1234567 failed', '1234567'],
    ['IBAN', 'account PK36SCBL0000001123456702', '1123456702'],
    ['RPC key in a path', 'POST https://eth.example.com/v2/sEcReTkEy123 failed', 'sEcReTkEy123'],
    ['database login', 'cannot reach postgresql://user:hunter2@db.example.com:5432/x', 'hunter2'],
    ['quoted secret', '{"password":"hunter2 x"}', 'hunter2'],
    ['bearer', 'Authorization: Bearer abc.def', 'abc.def'],
    ['seed phrase', 'legal winner thank year wave sausage worth useful legal winner thank yellow', 'sausage'],
  ])('hides %s', (_name, text, secret) => {
    expect(scrubText(text)).not.toContain(secret)
  })

  it('drops the query Prisma prints, but keeps what failed', () => {
    const out = scrubText('\nInvalid `prisma.user.create()` invocation:\n\n{\n  data: {\n    fullName: "Ali Khan",\n  }\n}\n\nArgument `email` is missing.')
    expect(out).toBe('Invalid `prisma.user.create()` invocation: Argument `email` is missing.')
  })

  it('keeps ordinary messages readable', () => {
    const msg = "Cannot read properties of undefined (reading 'amount')"
    expect(scrubText(msg)).toBe(msg)
    expect(scrubText('timeout at https://api.example.com/x?key=1')).toBe('timeout at https://api.example.com')
  })
})

describe('cleanEvent', () => {
  it('sends approved fields only', () => {
    const event = {
      type: undefined, event_id: 'e1', release: 'abc', tags: { area: 'POST /trades/:id' },
      user: { email: 'LEAK' }, request: { headers: { cookie: 'LEAK' } }, extra: { a: 'LEAK' },
      contexts: { a: { b: 'LEAK' } }, breadcrumbs: [{ message: 'LEAK' }], server_name: 'LEAK',
      exception: { values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ function: 'pay', vars: { key: 'LEAK' } }] } }] },
    } as unknown as ErrorEvent
    const out = cleanEvent(event)
    expect(JSON.stringify(out)).not.toContain('LEAK')
    expect(out).toMatchObject({ event_id: 'e1', release: 'abc', tags: { area: 'POST /trades/:id' } })
    expect(out.exception?.values?.[0]).toMatchObject({ type: 'Error', value: 'boom', stacktrace: { frames: [{ function: 'pay' }] } })
  })
})

describe('createThrottle', () => {
  it('limits repeats and the daily total, then opens again', () => {
    const allow = createThrottle(2)
    const t = 1_800_000_000_000
    expect(allow('a', t)).toBe(true)
    expect(allow('a', t + 60_000)).toBe(false)
    expect(allow('a', t + 31 * 60_000)).toBe(true)
    expect(allow('b', t + 32 * 60_000)).toBe(false)
    expect(allow('b', t + 25 * 3_600_000)).toBe(true)
  })
})

it('does nothing without a key', async () => {
  await initErrorReporting()
  expect(() => reportError(new Error('x'), 'test')).not.toThrow()
})
