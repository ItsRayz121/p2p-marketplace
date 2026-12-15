import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FastifyReply, FastifyRequest } from 'fastify'

const findUnique = vi.fn()
const redisGet = vi.fn()
const redisSet = vi.fn()
vi.mock('../../lib/prisma', () => ({ db: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }))
vi.mock('../../lib/redis', () => ({ redis: { get: (...a: unknown[]) => redisGet(...a), set: (...a: unknown[]) => redisSet(...a) } }))
vi.mock('../../lib/jwt', () => ({ verifyAccessToken: vi.fn(), verifyAppealToken: vi.fn() }))
vi.mock('otplib', () => ({ verify: vi.fn(async () => ({ valid: true })) }))

import { requireAdminStepUp, requireFreshTotp } from '../auth.middleware'

const req = (headers: Record<string, string> = {}) =>
  ({ user: { id: 'a1', email: 'a@x', role: 'super_admin' }, headers }) as unknown as FastifyRequest
const reply = {} as FastifyReply

describe('requireAdminStepUp', () => {
  beforeEach(() => { findUnique.mockReset(); redisGet.mockReset(); redisSet.mockReset(); delete process.env.ADMIN_2FA_OPTIONAL })
  afterEach(() => { delete process.env.ADMIN_2FA_OPTIONAL })

  it('refuses an admin without 2FA', async () => {
    findUnique.mockResolvedValue({ twoFaEnabled: false, twoFaSecret: null })
    await expect(requireAdminStepUp(req(), reply)).rejects.toMatchObject({ code: 'TWO_FA_SETUP_REQUIRED', statusCode: 403 })
  })

  it('lets an admin without 2FA through only when ADMIN_2FA_OPTIONAL=true', async () => {
    process.env.ADMIN_2FA_OPTIONAL = 'true'
    findUnique.mockResolvedValue({ twoFaEnabled: false, twoFaSecret: null })
    await expect(requireAdminStepUp(req(), reply)).resolves.toBeUndefined()
  })

  it('asks a 2FA admin for a code outside the grace window', async () => {
    findUnique.mockResolvedValue({ twoFaEnabled: true, twoFaSecret: 'S' })
    redisGet.mockResolvedValue(null)
    await expect(requireAdminStepUp(req(), reply)).rejects.toMatchObject({ code: 'TOTP_REQUIRED' })
  })

  it('accepts a valid code and opens the grace window', async () => {
    findUnique.mockResolvedValue({ twoFaEnabled: true, twoFaSecret: 'S' })
    redisGet.mockResolvedValue(null)
    await expect(requireAdminStepUp(req({ 'x-totp-code': '123456' }), reply)).resolves.toBeUndefined()
    expect(redisSet).toHaveBeenCalledWith('totp:stepup:a1', '1', 'EX', 300)
  })
})

describe('requireFreshTotp (hot wallet withdrawals)', () => {
  beforeEach(() => { findUnique.mockReset(); redisGet.mockReset(); redisSet.mockReset(); delete process.env.ADMIN_2FA_OPTIONAL })
  afterEach(() => { delete process.env.ADMIN_2FA_OPTIONAL })

  it('refuses an admin without 2FA even when ADMIN_2FA_OPTIONAL=true', async () => {
    process.env.ADMIN_2FA_OPTIONAL = 'true'
    findUnique.mockResolvedValue({ twoFaEnabled: false, twoFaSecret: null })
    await expect(requireFreshTotp(req({ 'x-totp-code': '123456' }), reply)).rejects.toMatchObject({ code: 'TWO_FA_SETUP_REQUIRED' })
  })

  it('asks for a code even inside the grace window', async () => {
    findUnique.mockResolvedValue({ twoFaEnabled: true, twoFaSecret: 'S' })
    redisGet.mockResolvedValue('1')
    await expect(requireFreshTotp(req(), reply)).rejects.toMatchObject({ code: 'TOTP_REQUIRED' })
  })

  it('lets only one of two racing requests use a code, and opens no grace window', async () => {
    findUnique.mockResolvedValue({ twoFaEnabled: true, twoFaSecret: 'S' })
    redisGet.mockResolvedValue(null)
    redisSet.mockResolvedValueOnce('OK').mockResolvedValueOnce(null)
    const results = await Promise.allSettled([1, 2].map(() => requireFreshTotp(req({ 'x-totp-code': '123456' }), reply)))
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(redisSet).not.toHaveBeenCalledWith('totp:stepup:a1', '1', 'EX', 300)
  })
})
