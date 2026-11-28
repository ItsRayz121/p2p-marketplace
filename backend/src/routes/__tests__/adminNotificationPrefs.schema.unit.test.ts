import { describe, it, expect, vi } from 'vitest'

// Only the request schema is under test; keep the route module's runtime dependencies inert.
vi.mock('../../lib/prisma', () => ({ db: {} }))
vi.mock('../../lib/env', () => ({ env: { NODE_ENV: 'test' } }))
vi.mock('../../middleware/auth.middleware', () => ({ authenticate: vi.fn(), requireRole: () => vi.fn() }))
vi.mock('../../services/adminNotificationPrefs.service', () => ({}))
vi.mock('../../lib/push.service', () => ({}))
vi.mock('../../lib/telegram.notify', () => ({}))

import { notifPrefsPatchSchema } from '../adminNotification.routes'

describe('PUT /admin/notification-preferences body', () => {
  // The admin UI sends only the group being toggled (or the groups a bulk action touches).
  // In zod 4 an enum-keyed z.record() demands every key, which rejected all of these.
  it('accepts a single group', () => {
    expect(notifPrefsPatchSchema.safeParse({ groups: { disputes: { push: false } } }).success).toBe(true)
  })

  it('accepts several groups and an empty update', () => {
    expect(notifPrefsPatchSchema.safeParse({ groups: { kyc: { inApp: true }, risk: { telegram: true, sound: false } } }).success).toBe(true)
    expect(notifPrefsPatchSchema.safeParse({ groups: {} }).success).toBe(true)
  })

  it('rejects unknown groups, unknown channels and non-boolean values', () => {
    expect(notifPrefsPatchSchema.safeParse({ groups: { not_a_group: { push: true } } }).success).toBe(false)
    expect(notifPrefsPatchSchema.safeParse({ groups: { kyc: { email: true } } }).success).toBe(false)
    expect(notifPrefsPatchSchema.safeParse({ groups: { kyc: { push: 'yes' } } }).success).toBe(false)
    expect(notifPrefsPatchSchema.safeParse({ groups: { kyc: {} }, extra: 1 }).success).toBe(false)
  })
})
