import { describe, it, expect, vi } from 'vitest'
import pino from 'pino'
import { Writable } from 'node:stream'

vi.mock('../env', () => ({ env: { NODE_ENV: 'production' } }))

import { REDACT_PATHS } from '../logger'

function capture(obj: Record<string, unknown>): Record<string, unknown> {
  let out = ''
  const stream = new Writable({ write(chunk, _enc, cb) { out += String(chunk); cb() } })
  pino({ redact: { paths: REDACT_PATHS, censor: '[redacted]' } }, stream).info(obj, 'x')
  return JSON.parse(out) as Record<string, unknown>
}

describe('logger redaction', () => {
  it('hides secrets at the top level, nested, and in request/axios headers', () => {
    const line = capture({
      password: 'p1',
      user: { twoFaSecret: 's2', name: 'kept' },
      wallet: { inner: { mnemonic: 'm3' } },
      req: { headers: { authorization: 'Bearer abc', 'x-totp-code': '123456', 'user-agent': 'kept' } },
      err: { config: { headers: { Authorization: 'Bearer k' } } },
      symbol: 'USDT',
    })
    const s = JSON.stringify(line)
    for (const secret of ['p1', 's2', 'm3', 'Bearer abc', '123456', 'Bearer k']) expect(s).not.toContain(secret)
    expect(s).toContain('kept')
    expect(line.symbol).toBe('USDT')
  })
})
