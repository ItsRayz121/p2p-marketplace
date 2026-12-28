/**
 * Extra Telegram accounts and alert email addresses of a staff member.
 *
 * An extra Telegram gets the same alerts and buttons, and opens the admin panel as this person, so adding
 * one needs the password and a 2FA code, and the role is checked again on every use. An extra email only
 * receives alerts: it cannot sign in or reset the password.
 */
import { randomBytes } from 'node:crypto'
import { db } from '../lib/prisma'
import { env } from '../lib/env'
import { AppError } from '../lib/errors'
import { generateOtp, hashOtp, hashToken, verifyOtp, verifyPassword } from '../lib/hash'
import { logger } from '../lib/logger'
import { sendOtpEmail } from './email.service'
import { SYNTHETIC_EMAIL_DOMAIN } from './auth.service'
import { isEstablishedAccount } from './accountLink.service'

export const STAFF_ROLES = ['admin', 'super_admin', 'kyc_reviewer', 'dispute_agent', 'support_agent'] as const
export const isStaffRole = (role: string) => (STAFF_ROLES as readonly string[]).includes(role)

const TG_LINK_TYPE = 'staff_telegram_link'
const EMAIL_TYPE = 'staff_alert_email'
const LINK_TTL_MS = 15 * 60_000
const MAX_EXTRA = 5

/** The staff member behind a Telegram account, main or extra. Null when it belongs to nobody on staff. */
export async function findStaffByTelegram(telegramId: bigint) {
  const select = { id: true, role: true, username: true, isBanned: true, isSuspended: true, identityErasedAt: true, mergedIntoId: true } as const
  const main = await db.user.findUnique({ where: { telegramId }, select })
  const user = main ?? (await db.staffTelegram.findUnique({ where: { telegramId }, select: { user: { select } } }))?.user
  return user && isStaffRole(user.role) && !user.isBanned && !user.isSuspended && !user.identityErasedAt && !user.mergedIntoId ? user : null
}

/** Whether this Telegram is an extra one of somebody on staff. Frees it when its owner has left the staff. */
export async function isExtraStaffTelegram(telegramId: bigint): Promise<boolean> {
  const row = await db.staffTelegram.findUnique({ where: { telegramId }, select: { id: true, user: { select: { role: true } } } })
  if (!row) return false
  if (isStaffRole(row.user.role)) return true
  await db.staffTelegram.deleteMany({ where: { id: row.id } })
  return false
}

export async function listStaffContacts(userId: string) {
  const [telegrams, emails] = await Promise.all([
    db.staffTelegram.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, username: true, blockedAt: true, createdAt: true } }),
    db.staffAlertEmail.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } }),
  ])
  return { telegrams, emails }
}

/** These actions always concern the person's own account. */
export async function auditSelf(userId: string, action: string, metadata: Record<string, string | null> = {}, ipAddress?: string): Promise<void> {
  await db.auditLog.create({ data: { actorId: userId, action, targetType: 'User', targetId: userId, metadata, ipAddress: ipAddress ?? null } })
    .catch((err) => logger.error({ err, action }, 'staff contact audit failed'))
}

async function assertPassword(userId: string, password: string): Promise<void> {
  const me = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } })
  if (!me || !(await verifyPassword(password, me.passwordHash))) throw new AppError('INVALID_PASSWORD', 'Incorrect password', 400)
}

export async function createStaffTelegramLink(userId: string, password: string): Promise<{ deepLink: string; expiresAt: Date }> {
  await assertPassword(userId, password)
  if ((await db.staffTelegram.count({ where: { userId } })) >= MAX_EXTRA) throw new AppError('LIMIT_REACHED', `You can add up to ${MAX_EXTRA} extra Telegram accounts.`, 400)
  const bot = env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '')
  if (!bot) throw new AppError('SERVICE_UNAVAILABLE', 'The Telegram bot is not set up.', 503)
  const token = randomBytes(24).toString('base64url')
  const expiresAt = new Date(Date.now() + LINK_TTL_MS)
  await db.otpCode.create({ data: { userId, type: TG_LINK_TYPE, codeHash: hashToken(token), expiresAt } })
  return { deepLink: `https://t.me/${bot}?start=link_${token}`, expiresAt }
}

export type StaffTelegramOutcome = 'linked' | 'not_mine' | 'in_use' | 'refused'

/** Bot side of the link above. 'not_mine' means the token is not a staff token, so the normal link flow handles it. */
export async function linkStaffTelegram(token: string, telegramId: bigint, username?: string): Promise<StaffTelegramOutcome> {
  const otp = await db.otpCode.findFirst({ where: { type: TG_LINK_TYPE, codeHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() } } })
  if (!otp) return 'not_mine'
  // Claim it first: the same link opened twice at once must not add two accounts.
  const claimed = await db.otpCode.updateMany({ where: { id: otp.id, usedAt: null }, data: { usedAt: new Date() } })
  if (claimed.count === 0) return 'refused'
  const user = await db.user.findUnique({ where: { id: otp.userId }, select: { id: true, role: true, username: true, isBanned: true, isSuspended: true } })
  if (!user || !isStaffRole(user.role) || user.isBanned || user.isSuspended) return 'refused'
  // It must not already open another account: signing in with it would become ambiguous.
  const [owner, extra] = await Promise.all([
    db.user.findUnique({ where: { telegramId }, select: { id: true } }),
    isExtraStaffTelegram(telegramId),
  ])
  if (extra) return 'in_use'
  if (owner) {
    if (await isEstablishedAccount(owner.id)) return 'in_use'
    // Opening the Mini App once creates an empty account. Free the Telegram from it, as the normal link does.
    await db.user.update({
      where: { id: owner.id },
      data: { telegramId: null, telegramUsername: null, telegramPhotoUrl: null, telegramAuthAt: null, email: `freed_${owner.id}@${SYNTHETIC_EMAIL_DOMAIN}` },
    })
    await db.session.updateMany({ where: { userId: owner.id, revokedAt: null }, data: { revokedAt: new Date() } })
  }
  const count = await db.staffTelegram.count({ where: { userId: user.id } })
  if (count >= MAX_EXTRA) return 'refused'
  await db.staffTelegram.create({ data: { userId: user.id, telegramId, username: username ?? null } })
  await auditSelf(user.id, 'STAFF_TELEGRAM_ADDED', { username: username ?? null })
  const { createAdminNotif } = await import('./adminNotification.service')
  await createAdminNotif({
    category: 'SYSTEM',
    title: 'Extra Telegram added to a staff account',
    body: `${username ? `@${username}` : 'A Telegram account'} can now open the admin panel as ${user.username}. If this was not planned, remove it in Settings > Connections and change the password.`,
    href: '/admin/settings?tab=connections',
    roles: ['admin', 'super_admin'],
    telegram: true,
  })
  return 'linked'
}

/** Removing one also signs out every device: a session opened from that Telegram must not live on. */
export async function removeStaffTelegram(userId: string, id: string): Promise<void> {
  const removed = await db.staffTelegram.deleteMany({ where: { id, userId } })
  if (removed.count === 0) throw new AppError('NOT_FOUND', 'That Telegram account is not linked.', 404)
  await db.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
}

const emailPayload = (code: string, email: string) => `${code}:${email}`

export async function startStaffAlertEmail(userId: string, password: string, rawEmail: string): Promise<void> {
  await assertPassword(userId, password)
  const email = rawEmail.trim().toLowerCase()
  const [count, exists] = await Promise.all([
    db.staffAlertEmail.count({ where: { userId } }),
    db.staffAlertEmail.findUnique({ where: { userId_email: { userId, email } }, select: { id: true } }),
  ])
  if (exists) throw new AppError('CONFLICT', 'This address already gets alerts.', 409)
  if (count >= MAX_EXTRA) throw new AppError('LIMIT_REACHED', `You can add up to ${MAX_EXTRA} alert addresses.`, 400)
  const code = generateOtp()
  await db.otpCode.create({ data: { userId, type: EMAIL_TYPE, codeHash: await hashOtp(emailPayload(code, email)), expiresAt: new Date(Date.now() + 10 * 60_000) } })
  await sendOtpEmail(email, code, 'verify')
}

export async function confirmStaffAlertEmail(userId: string, rawEmail: string, code: string): Promise<void> {
  const email = rawEmail.trim().toLowerCase()
  const otp = await db.otpCode.findFirst({ where: { userId, type: EMAIL_TYPE, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } })
  if (!otp || !(await verifyOtp(emailPayload(code, email), otp.codeHash))) throw new AppError('INVALID_OTP', 'Invalid or expired code', 400)
  await db.$transaction([
    db.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } }),
    db.staffAlertEmail.upsert({ where: { userId_email: { userId, email } }, create: { userId, email }, update: {} }),
  ])
}

export async function removeStaffAlertEmail(userId: string, id: string): Promise<void> {
  await db.staffAlertEmail.deleteMany({ where: { id, userId } })
}
