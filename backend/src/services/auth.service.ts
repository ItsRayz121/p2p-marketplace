import { randomBytes } from 'node:crypto'
import { applyWithdrawalLock } from './withdrawal-security.service'
import {
  generate as otpGenerate,
  verify as otpVerify,
  generateSecret as otpGenerateSecret,
  generateURI,
} from 'otplib'

const authenticator = {
  generateSecret: () => otpGenerateSecret(),
  keyuri: (account: string, service: string, secret: string) =>
    generateURI({ secret, label: account, issuer: service }) as string,
  generate: (secret: string) => otpGenerate({ secret }) as Promise<string>,
  verify: async ({ token, secret }: { token: string; secret: string }): Promise<boolean> => {
    const result = await otpVerify({ token, secret })
    return (result as { valid: boolean }).valid
  },
}
import qrcode from 'qrcode'
import { db } from '../lib/prisma'
import { EARNINGS_NETWORK } from '../lib/earningsWallet'
import { redis } from '../lib/redis'
import { currentDailyBuyUsed } from '../lib/dailyBuyLimit'
import { AppError } from '../lib/errors'
import { usesOfficialName, withoutOfficialName } from '../lib/officialName'
import {
  hashPassword,
  verifyPassword,
  generateOtp,
  hashOtp,
  verifyOtp,
  hashToken,
  generateReferralCode,
} from '../lib/hash'
import { signAccessToken, signPreAuthToken, verifyPreAuthToken, signAppealToken } from '../lib/jwt'
import {
  isDeviceTrusted,
  createTrustedDevice,
  revokeAllTrustedDevices,
} from './trusted-device.service'
import { sendOtpEmail } from './email.service'
import { logger } from '../lib/logger'
import { env } from '../lib/env'
import { resolveReferralOwner, bindReferral, notifyReferralJoined } from '../lib/gas/gas.referral'
import { resolveAndStoreCountry } from '../lib/geoip'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RegisterInput {
  email: string
  password: string
  fullName: string
  referralCode?: string
  intendedRole?: string
  ip?: string
}

export interface LoginInput {
  email: string
  password: string
  userAgent?: string
  ip?: string
  // Raw value of the `device_trust` cookie, if the browser presented one. When it
  // matches an active trusted device, a 2FA-enabled user skips the login code.
  deviceTrustToken?: string
}

export interface LoginResult {
  accessToken?: string
  refreshToken?: string
  preAuthToken?: string
  requiresTwoFa: boolean
  // Raw device-trust token to set as the `device_trust` cookie — present only
  // when the user opted to trust this device during 2FA verification.
  deviceTrustToken?: string
  user?: SafeUser
  // Set when the account is banned/suspended. The appeal token lets the user
  // submit an appeal without a full session.
  restricted?: {
    status: 'banned' | 'suspended'
    reason: string | null
    until: string | null
    appealToken: string
  }
}

export interface SafeUser {
  id: string
  email: string
  fullName: string
  username: string
  role: string
  kycStatus: string
  kycLevel: string
  isEmailVerified: boolean
  twoFaEnabled: boolean
  referralCode: string
  // Account-linking state surfaced to Settings. `telegramLinked` = a Telegram
  // identity is attached; `hasRealEmail` = the email is a real inbox (not the
  // synthetic Telegram address), i.e. website email/password login is usable.
  telegramLinked: boolean
  telegramUsername: string | null
  hasRealEmail: boolean
  dailyBuyUsed: number
  dailyBuyLimit: number
  createdAt: Date
  withdrawalLockedUntil: Date | null
  withdrawalLockReason: string | null
  tradingHold: boolean
  tradingHoldReason: string | null
  avatarUrl: string | null
  usernameChangedAt: Date | null
  tradeStats: {
    totalTrades: number
    completedTrades: number
    completionRate: number
    avgRating: number
    badge: string
    equippedBadge: string | null
    equippedCosmetics: unknown
    badgeLabel: string
    trustScore: number
  } | null
}

// In production the frontend (Vercel) and backend (Railway) live on different
// origins, so the refresh-token cookie must be SameSite=None;Secure to survive
// cross-site fetches. Locally we keep 'lax' (works with http://localhost).
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
  maxAge: 7 * 24 * 60 * 60, // 7 days in seconds
  // When COOKIE_DOMAIN is set (e.g. ".rupchain.com"), the refresh cookie becomes
  // first-party across subdomains — avoids third-party-cookie blocking between a
  // Vercel frontend and a Railway backend on the same parent domain.
  ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Prisma Decimal fields return a Decimal object, but if a column is null (e.g.
// older rows before a db push added the column) calling .toNumber() throws.
// Plain JS numbers are also accepted so the helper is safe in both cases.
function dec(val: { toNumber: () => number } | number | null | undefined, fallback = 0): number {
  if (val == null) return fallback
  if (typeof val === 'number') return val
  return val.toNumber()
}

// ─── Telegram synthetic-email identity ──────────────────────────────────────
// Telegram-only accounts have no real inbox, so signup synthesises a unique,
// clearly-non-deliverable address on the reserved .invalid TLD. The exact
// suffix is the source of truth for "this user has not set a real email yet"
// (drives the Settings "Add Email" prompt) and for detecting empty Telegram
// stub accounts during account-linking — so it MUST stay a single shared
// constant. Changing it would silently break stub detection and linking.
export const SYNTHETIC_EMAIL_DOMAIN = 'users.rupchain.invalid'

export function buildSyntheticEmail(telegramId: number | bigint): string {
  return `telegram_${telegramId}@${SYNTHETIC_EMAIL_DOMAIN}`
}

export function isSyntheticEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)
}

function toSafeUser(
  user: {
    id: string
    email: string
    fullName: string
    username: string
    role: string
    kycStatus: string
    kycLevel: string
    isEmailVerified: boolean
    twoFaEnabled: boolean
    referralCode: string
    telegramId?: bigint | null
    telegramUsername?: string | null
    dailyBuyUsed: { toNumber: () => number } | number | null
    dailyBuyLimit: { toNumber: () => number } | number | null
    dailyBuyReset: Date | null
    createdAt: Date
    withdrawalLockedUntil: Date | null
    withdrawalLockReason: string | null
    tradingHold: boolean
    tradingHoldReason: string | null
    avatarUrl: string | null
    usernameChangedAt: Date | null
    tradeStats: {
      totalTrades: number
      completedTrades: number
      completionRate: { toNumber: () => number } | number | null
      avgRating: { toNumber: () => number } | number | null
      badge: string
      equippedBadge: string | null
      equippedCosmetics: unknown
      badgeLabel: string
      trustScore: number
    } | null
  },
): SafeUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    username: user.username,
    role: user.role,
    kycStatus: user.kycStatus,
    kycLevel: user.kycLevel,
    isEmailVerified: user.isEmailVerified,
    twoFaEnabled: user.twoFaEnabled,
    referralCode: user.referralCode,
    telegramLinked: user.telegramId != null,
    telegramUsername: user.telegramUsername ?? null,
    hasRealEmail: !isSyntheticEmail(user.email),
    dailyBuyUsed: currentDailyBuyUsed({ dailyBuyUsed: dec(user.dailyBuyUsed), dailyBuyReset: user.dailyBuyReset }),
    dailyBuyLimit: dec(user.dailyBuyLimit, 50000),
    createdAt: user.createdAt,
    withdrawalLockedUntil: user.withdrawalLockedUntil,
    withdrawalLockReason: user.withdrawalLockReason,
    tradingHold: user.tradingHold,
    tradingHoldReason: user.tradingHoldReason,
    avatarUrl: user.avatarUrl,
    usernameChangedAt: user.usernameChangedAt,
    tradeStats: user.tradeStats
      ? {
          totalTrades: user.tradeStats.totalTrades,
          completedTrades: user.tradeStats.completedTrades,
          completionRate: dec(user.tradeStats.completionRate),
          avgRating: dec(user.tradeStats.avgRating),
          badge: user.tradeStats.badge,
          equippedBadge: user.tradeStats.equippedBadge,
          equippedCosmetics: user.tradeStats.equippedCosmetics,
          badgeLabel: user.tradeStats.badgeLabel,
          trustScore: user.tradeStats.trustScore,
        }
      : null,
  }
}

const USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  username: true,
  role: true,
  kycStatus: true,
  kycLevel: true,
  isEmailVerified: true,
  isSuspended: true,
  isBanned: true,
  twoFaEnabled: true,
  referralCode: true,
  telegramId: true,
  telegramUsername: true,
  googleId: true,
  discordId: true,
  dailyBuyUsed: true,
  dailyBuyLimit: true,
  dailyBuyReset: true,
  createdAt: true,
  withdrawalLockedUntil: true,
  withdrawalLockReason: true,
  tradingHold: true,
  tradingHoldReason: true,
  avatarUrl: true,
  usernameChangedAt: true,
  tradeStats: {
    select: {
      totalTrades: true,
      completedTrades: true,
      completionRate: true,
      avgRating: true,
      badge: true,
      equippedBadge: true, equippedCosmetics: true,
      badgeLabel: true,
      trustScore: true,
    },
  },
} as const

// ─── Brute-force guards (Redis, per-account) ─────────────────────────────────
// IP rate limits exist at the route level, but a distributed attacker rotates
// IPs — these counters key on the ACCOUNT instead. All windows are 15 minutes.

const LOCKOUT_WINDOW_SECS = 15 * 60

async function bumpFailCounter(key: string): Promise<number> {
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, LOCKOUT_WINDOW_SECS)
  return count
}

// Login: 10 wrong passwords per email per window. Counted for unknown emails
// too so the lockout response cannot be used for account enumeration.
async function assertLoginNotLocked(email: string): Promise<void> {
  const raw = await redis.get(`login:fail:${email.toLowerCase()}`)
  if (raw && parseInt(raw, 10) >= 10) {
    throw new AppError(
      'TOO_MANY_ATTEMPTS',
      'Too many failed login attempts. Please wait 15 minutes or reset your password.',
      429,
    )
  }
}

async function recordLoginFailure(email: string): Promise<void> {
  await bumpFailCounter(`login:fail:${email.toLowerCase()}`).catch(() => 0)
}

// Email OTPs (verify / password reset): 5 wrong codes per user per window.
// A 6-digit code with unlimited tries is brute-forceable; with 5 tries the
// success probability per window is 0.0005%.
async function assertOtpAttemptAllowed(userId: string, type: string): Promise<void> {
  const count = await bumpFailCounter(`otp:attempts:${type}:${userId}`)
  if (count > 5) {
    throw new AppError(
      'TOO_MANY_ATTEMPTS',
      'Too many incorrect codes. Please wait 15 minutes or request a new code.',
      429,
    )
  }
}

async function clearOtpAttempts(userId: string, type: string): Promise<void> {
  await redis.del(`otp:attempts:${type}:${userId}`).catch(() => 0)
}

// ─── Username permanence ──────────────────────────────────────────────────────
// UsernameHistory reserves every username a user has ever held, forever — the
// plain unique constraint on User.username only protects the CURRENT name, so
// without this a renamed-away handle was free for anyone (including a
// scammer) to grab. A name is available only if no history row exists for it,
// or the row already belongs to the SAME user (reclaiming an old handle).

export async function isUsernameAvailable(username: string, forUserId?: string): Promise<boolean> {
  const existing = await db.usernameHistory.findUnique({ where: { username }, select: { userId: true } })
  if (!existing) return true
  return existing.userId === forUserId
}

/** Idempotent: safe to call even if this exact (user, username) pair was already reserved. */
export async function reserveUsername(userId: string, username: string): Promise<void> {
  await db.usernameHistory.upsert({
    where: { username },
    update: {},
    create: { userId, username },
  })
}

// ─── Service Methods ──────────────────────────────────────────────────────────

export async function register(input: RegisterInput): Promise<{ message: string }> {
  const { email, password, fullName, referralCode, intendedRole, ip } = input
  // Messages shows this name to other people, so nobody may sign up as us.
  if (usesOfficialName(fullName)) throw new AppError('VALIDATION_ERROR', 'Names cannot use the RupChain name. Enter your own name.', 400)

  // Check email uniqueness
  const existing = await db.user.findUnique({ where: { email }, select: { id: true } })
  if (existing) throw new AppError('CONFLICT', 'An account with this email already exists', 409)

  // Resolve referral code to referrerId. A code may belong to EITHER namespace
  // (signup code or a gas/affiliate code) — they're unified, so cross-resolve both.
  let referredById: string | undefined
  if (referralCode) {
    const resolved = await resolveReferralOwner(referralCode)
    if (!resolved) throw new AppError('VALIDATION_ERROR', 'Invalid referral code', 400)
    referredById = resolved.ownerId
  }

  const passwordHash = await hashPassword(password)
  const username = `user_${randomBytes(3).toString('hex')}`
  const userReferralCode = generateReferralCode()
  const otpCode = generateOtp()
  const otpHash = await hashOtp(otpCode)

  let newUserId: string | undefined
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        fullName,
        username,
        referralCode: userReferralCode,
        ...(referredById ? { referredById } : {}),
        ...(ip ? { registrationIp: ip } : {}),
        intendedRole: intendedRole ?? 'user',
        termsAcceptedAt: new Date(),
        termsVersion: 'v1.0',
      },
    })

    await tx.tradeStats.create({ data: { userId: user.id } })
    await tx.usernameHistory.create({ data: { userId: user.id, username } })

    await tx.wallet.create({
      data: {
        userId: user.id,
        coin: 'USDT',
        network: EARNINGS_NETWORK,
        balance: 0,
        lockedBalance: 0,
      },
    })

    await tx.otpCode.create({
      data: {
        userId: user.id,
        type: 'email_verify',
        codeHash: otpHash,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
      },
    })
    newUserId = user.id
  })

  // Mirror the signup attribution into the gas referral system so a referred user
  // immediately starts earning their referrer gas commission (best-effort, idempotent).
  if (newUserId && referredById) {
    bindReferral(newUserId).catch((err) => logger.error({ err, userId: newUserId }, 'gas referral heal on register failed'))
  }
  // Resolve the signup country from the IP (fire-and-forget; display/analytics only).
  if (newUserId) resolveAndStoreCountry(newUserId, ip)

  // Send OTP email (non-blocking on failure)
  sendOtpEmail(email, otpCode, 'verify').catch((err) =>
    logger.error({ err, email }, 'Failed to send verification OTP'),
  )

  return { message: 'Registration successful. Check your email for a verification code.' }
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const { email, password, userAgent, ip, deviceTrustToken } = input

  await assertLoginNotLocked(email)

  const user = await db.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      role: true,
      isEmailVerified: true,
      isBanned: true,
      isSuspended: true,
      bannedUntil: true,
      suspendedUntil: true,
      moderationReason: true,
      twoFaEnabled: true,
      twoFaSecret: true,
    },
  })

  if (!user) {
    await recordLoginFailure(email)
    throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password', 401)
  }

  const passwordValid = await verifyPassword(password, user.passwordHash)
  if (!passwordValid) {
    await recordLoginFailure(email)
    throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password', 401)
  }

  // Successful password check clears the failure counter
  void redis.del(`login:fail:${email.toLowerCase()}`).catch(() => 0)

  if (!user.isEmailVerified)
    throw new AppError('EMAIL_NOT_VERIFIED', 'Please verify your email before logging in', 403)
  // Banned / suspended users do NOT get a full session. Instead we return a
  // restricted payload with a scoped appeal token so they can appeal.
  if (user.isBanned || user.isSuspended) {
    return {
      requiresTwoFa: false,
      restricted: {
        status: user.isBanned ? 'banned' : 'suspended',
        reason: user.moderationReason ?? null,
        until: (user.isBanned ? user.bannedUntil : user.suspendedUntil)?.toISOString() ?? null,
        appealToken: signAppealToken({ userId: user.id, email: user.email }),
      },
    }
  }

  // 2FA flow — issue pre-auth token, do NOT issue full session yet.
  // EXCEPTION: if this device was previously trusted (and still matches), skip
  // the login code and issue a full session directly. Step-up 2FA for
  // withdrawals / admin actions is unaffected.
  if (user.twoFaEnabled) {
    const trusted = await isDeviceTrusted({
      userId: user.id,
      token: deviceTrustToken,
      userAgent,
      ip,
    })
    if (!trusted) {
      const preAuthToken = signPreAuthToken({ userId: user.id, email: user.email })
      return { requiresTwoFa: true, preAuthToken }
    }
    // Trusted device → fall through to issue a full session below.
  }

  // Issue full session
  const { accessToken, refreshToken } = await createSession(user.id, user.email, user.role, userAgent, ip)

  const fullUser = await db.user.findUnique({ where: { id: user.id }, select: USER_SELECT })
  if (!fullUser) throw new AppError('NOT_FOUND', 'User not found', 404)

  return {
    requiresTwoFa: false,
    accessToken,
    refreshToken,
    user: toSafeUser(fullUser),
  }
}

export async function verifyEmail(userId: string, code: string): Promise<void> {
  await assertOtpAttemptAllowed(userId, 'email_verify')

  const otp = await db.otpCode.findFirst({
    where: {
      userId,
      type: 'email_verify',
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  })

  if (!otp) throw new AppError('INVALID_OTP', 'Invalid or expired verification code', 400)

  const valid = await verifyOtp(code, otp.codeHash)
  if (!valid) throw new AppError('INVALID_OTP', 'Invalid or expired verification code', 400)

  await clearOtpAttempts(userId, 'email_verify')

  await db.$transaction([
    db.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } }),
    db.user.update({ where: { id: userId }, data: { isEmailVerified: true } }),
  ])

  // If this account came in via a referral link, tell the referrer now — the
  // referred user has confirmed their email and is a real join. We deliberately
  // wait for verification (rather than firing at signup) so unverified ghost
  // signups can't notify-bomb a referrer. Google/Telegram signups are proven at
  // creation and notify immediately in their own paths. Best-effort + de-duped.
  db.user
    .findUnique({ where: { id: userId }, select: { referredById: true } })
    .then((u) => {
      if (u?.referredById) void notifyReferralJoined(u.referredById, userId)
    })
    .catch(() => { /* best-effort */ })
}

// Verifies the OTP and immediately creates a login session so the frontend
// can redirect the user into the app without a separate login step.
export async function verifyEmailAndLogin(
  userId: string,
  code: string,
  userAgent?: string,
  ip?: string,
): Promise<{ accessToken: string; refreshToken: string; user: SafeUser }> {
  await verifyEmail(userId, code)

  const user = await db.user.findUnique({ where: { id: userId }, select: USER_SELECT })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)

  const { accessToken, refreshToken } = await createSession(user.id, user.email, user.role, userAgent, ip)

  return { accessToken, refreshToken, user: toSafeUser(user) }
}

export async function resendOtp(email: string, type: 'verify' | 'reset'): Promise<void> {
  const user = await db.user.findUnique({ where: { email }, select: { id: true, isEmailVerified: true } })
  // Silently succeed if user not found (prevents email enumeration)
  if (!user) return

  const otpType = type === 'verify' ? 'email_verify' : 'password_reset'

  if (type === 'verify' && user.isEmailVerified) {
    throw new AppError('ALREADY_VERIFIED', 'Email is already verified', 400)
  }

  const code = generateOtp()
  const codeHash = await hashOtp(code)

  await db.otpCode.create({
    data: {
      userId: user.id,
      type: otpType,
      codeHash,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  })

  sendOtpEmail(email, code, type).catch((err) =>
    logger.error({ err, email }, 'Failed to resend OTP'),
  )
}

export async function forgotPassword(email: string): Promise<void> {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } })
  // Silently succeed to prevent email enumeration
  if (!user) return

  const code = generateOtp()
  const codeHash = await hashOtp(code)

  await db.otpCode.create({
    data: {
      userId: user.id,
      type: 'password_reset',
      codeHash,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  })

  sendOtpEmail(email, code, 'reset').catch((err) =>
    logger.error({ err, email }, 'Failed to send password reset OTP'),
  )
}

export async function resetPassword(email: string, code: string, newPassword: string): Promise<void> {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } })
  if (!user) throw new AppError('INVALID_OTP', 'Invalid or expired reset code', 400)

  await assertOtpAttemptAllowed(user.id, 'password_reset')

  const otp = await db.otpCode.findFirst({
    where: {
      userId: user.id,
      type: 'password_reset',
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  })

  if (!otp) throw new AppError('INVALID_OTP', 'Invalid or expired reset code', 400)

  const valid = await verifyOtp(code, otp.codeHash)
  if (!valid) throw new AppError('INVALID_OTP', 'Invalid or expired reset code', 400)

  await clearOtpAttempts(user.id, 'password_reset')

  const passwordHash = await hashPassword(newPassword)

  await db.$transaction([
    db.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } }),
    db.user.update({ where: { id: user.id }, data: { passwordHash } }),
    // Revoke all existing sessions on password reset
    db.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ])

  // Lock withdrawals for 24h after a password reset (security policy).
  // Fire-and-forget — failure must not roll back the reset itself.
  void applyWithdrawalLock(user.id, 'password_reset').catch(() => {})

  // Security event — clear trusted devices so 2FA is required on every device.
  void revokeAllTrustedDevices(user.id).catch(() => {})
}

export async function refreshAccessToken(
  tokenFromCookie: string,
): Promise<{ accessToken: string }> {
  const tokenHash = hashToken(tokenFromCookie)

  const session = await db.session.findUnique({
    where: { token: tokenHash },
    include: { user: { select: { id: true, email: true, role: true, isBanned: true } } },
  })

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired session', 401)
  }
  if (session.user.isBanned) {
    throw new AppError('ACCOUNT_BANNED', 'Your account has been banned', 403)
  }

  // Rolling session: every successful refresh slides the 7-day expiry window
  // forward, so a regularly-used session never lapses out from under the user.
  // (The caller also re-sets the refresh cookie's own maxAge to match.)
  await db.session
    .update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    })
    .catch(() => undefined)

  const accessToken = signAccessToken({
    userId: session.user.id,
    email: session.user.email,
    role: session.user.role,
  })

  return { accessToken }
}

export async function logout(userId: string, tokenFromCookie?: string): Promise<void> {
  if (tokenFromCookie) {
    const tokenHash = hashToken(tokenFromCookie)
    await db.session.updateMany({
      where: { userId, token: tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  } else {
    // Revoke all sessions for this user
    await db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }
}

export async function getMe(userId: string): Promise<SafeUser> {
  const user = await db.user.findUnique({ where: { id: userId }, select: USER_SELECT })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  return toSafeUser(user)
}

// ─── 2FA ──────────────────────────────────────────────────────────────────────

export async function setup2Fa(userId: string): Promise<{ secret: string; qrCodeUrl: string; otpauthUrl: string }> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, twoFaEnabled: true },
  })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  if (user.twoFaEnabled) throw new AppError('CONFLICT', '2FA is already enabled', 409)

  const secret = authenticator.generateSecret()
  const otpauthUrl = authenticator.keyuri(user.email, 'RupChain', secret)
  const qrCodeUrl = await qrcode.toDataURL(otpauthUrl)

  // Store secret temporarily (not yet enabled)
  await db.user.update({ where: { id: userId }, data: { twoFaSecret: secret } })

  return { secret, qrCodeUrl, otpauthUrl }
}

export async function enable2Fa(userId: string, code: string): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { twoFaSecret: true, twoFaEnabled: true },
  })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  if (user.twoFaEnabled) throw new AppError('CONFLICT', '2FA is already enabled', 409)
  if (!user.twoFaSecret) throw new AppError('VALIDATION_ERROR', 'Run 2FA setup first', 400)

  const valid = await authenticator.verify({ token: code, secret: user.twoFaSecret })
  if (!valid) throw new AppError('INVALID_OTP', 'Invalid 2FA code', 400)

  await db.user.update({ where: { id: userId }, data: { twoFaEnabled: true } })

  // Security event — drop any previously trusted devices so the new 2FA must be
  // proven afresh on each device.
  void revokeAllTrustedDevices(userId).catch(() => {})
}

export async function disable2Fa(userId: string, code: string): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { twoFaSecret: true, twoFaEnabled: true },
  })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  if (!user.twoFaEnabled) throw new AppError('VALIDATION_ERROR', '2FA is not enabled', 400)
  if (!user.twoFaSecret) throw new AppError('VALIDATION_ERROR', '2FA secret not found', 400)

  const valid = await authenticator.verify({ token: code, secret: user.twoFaSecret })
  if (!valid) throw new AppError('INVALID_OTP', 'Invalid 2FA code', 400)

  await db.user.update({
    where: { id: userId },
    data: { twoFaEnabled: false, twoFaSecret: null },
  })

  // Lock withdrawals for 72h after 2FA is disabled (security policy).
  void applyWithdrawalLock(userId, '2fa_disabled').catch(() => {})

  // Security event — clear trusted devices.
  void revokeAllTrustedDevices(userId).catch(() => {})
}

export async function verify2Fa(
  preAuthToken: string,
  code: string,
  userAgent?: string,
  ip?: string,
  trustDevice = false,
): Promise<LoginResult> {
  const payload = verifyPreAuthToken(preAuthToken)
  if (!payload) throw new AppError('UNAUTHORIZED', 'Invalid or expired pre-auth token', 401)

  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      email: true,
      role: true,
      twoFaSecret: true,
      twoFaEnabled: true,
      isBanned: true,
      isSuspended: true,
    },
  })

  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  if (user.isBanned) throw new AppError('ACCOUNT_BANNED', 'Your account has been banned', 403)
  if (user.isSuspended) throw new AppError('ACCOUNT_SUSPENDED', 'Your account has been suspended', 403)
  if (!user.twoFaEnabled || !user.twoFaSecret)
    throw new AppError('VALIDATION_ERROR', '2FA is not enabled', 400)

  // A pre-auth token is valid for 10 minutes — without a counter that is
  // enough runway to brute-force a 6-digit TOTP from many IPs.
  await assertOtpAttemptAllowed(user.id, '2fa_login')

  const valid = await authenticator.verify({ token: code, secret: user.twoFaSecret })
  if (!valid) throw new AppError('INVALID_OTP', 'Invalid 2FA code', 400)

  await clearOtpAttempts(user.id, '2fa_login')

  const { accessToken, refreshToken } = await createSession(user.id, user.email, user.role, userAgent, ip)
  const fullUser = await db.user.findUnique({ where: { id: user.id }, select: USER_SELECT })
  if (!fullUser) throw new AppError('NOT_FOUND', 'User not found', 404)

  // Opt-in: remember this device so the next login from it skips the code.
  let deviceTrustToken: string | undefined
  if (trustDevice) {
    deviceTrustToken = await createTrustedDevice({ userId: user.id, userAgent, ip })
  }

  return {
    requiresTwoFa: false,
    accessToken,
    refreshToken,
    user: toSafeUser(fullUser),
    ...(deviceTrustToken ? { deviceTrustToken } : {}),
  }
}

// ─── Google OAuth ─────────────────────────────────────────────────────────────

export type OAuthProvider = 'google' | 'discord'

export function loginOrRegisterWithGoogle(
  googleId: string,
  email: string,
  fullName: string,
  userAgent?: string,
  ip?: string,
  referralCode?: string,
): Promise<LoginResult> {
  return loginOrRegisterWithOAuth('google', googleId, email, fullName, userAgent, ip, referralCode)
}

// Shared get-or-create for OAuth providers that hand us a VERIFIED email
// (Google always does; the Discord route rejects unverified emails before it
// gets here). Find by provider id first, then by email, which links the
// provider to an existing email/password account.
export async function loginOrRegisterWithOAuth(
  provider: OAuthProvider,
  providerId: string,
  email: string,
  fullName: string,
  userAgent?: string,
  ip?: string,
  referralCode?: string,
): Promise<LoginResult> {
  const idField = provider === 'google' ? 'googleId' : 'discordId'
  // Provider id wins over email, so a returning user always lands on the
  // account that identity is linked to.
  let user =
    (await db.user.findFirst({ where: { [idField]: providerId }, select: USER_SELECT })) ??
    (await db.user.findFirst({ where: { email }, select: USER_SELECT }))

  if (!user) {
    // New user — auto-generate username from their provider name. Checked against
    // UsernameHistory (not just the live User table) so a handle someone else
    // used to hold — then renamed away from — can never be reassigned here.
    const safeName = withoutOfficialName(fullName, 'User')
    const base = safeName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 15) || 'user'
    let username = base + Math.floor(1000 + Math.random() * 9000)
    for (let i = 0; i < 5 && !(await isUsernameAvailable(username)); i++) {
      username = base + Math.floor(10000 + Math.random() * 90000)
    }

    // Resolve the inbound referral code (carried through the OAuth `state` param) the
    // same way email/password + Telegram signups do, so an OAuth signup credits the
    // referrer. Invalid/self codes simply produce no binding — never block the signup.
    let referredById: string | undefined
    if (referralCode) {
      const resolved = await resolveReferralOwner(referralCode)
      if (resolved) referredById = resolved.ownerId
    }

    const created = await db.user.create({
      data: {
        email,
        fullName: safeName,
        username,
        passwordHash: randomBytes(32).toString('hex'),
        [idField]: providerId,
        isEmailVerified: true,
        referralCode: randomBytes(8).toString('hex'),
        ...(referredById ? { referredById } : {}),
      },
      select: USER_SELECT,
    })
    user = created
    await reserveUsername(created.id, username)

    // Mirror the signup attribution into the gas referral system (best-effort, idempotent).
    if (referredById) {
      bindReferral(created.id).catch((err) => logger.error({ err, userId: created.id }, `gas referral heal on ${provider} register failed`))
      // The provider proved the identity, so this is a real join — notify the
      // referrer right away (de-duped, best-effort).
      void notifyReferralJoined(referredById, created.id)
    }
  } else if (!user[idField]) {
    // Existing email/password user — link this provider to it.
    const updated = await db.user.update({
      where: { id: user.id },
      data: { [idField]: providerId, isEmailVerified: true },
      select: USER_SELECT,
    })
    user = updated
  } else if (user[idField] !== providerId) {
    // The email matches an account already linked to a DIFFERENT identity at
    // this provider. Never sign one person into another person's account.
    throw new AppError('CONFLICT', `This email is already linked to another ${provider} account`, 409)
  }

  if (user.isSuspended || user.isBanned) {
    const mod = await db.user.findUnique({ where: { id: user.id }, select: { bannedUntil: true, suspendedUntil: true, moderationReason: true } })
    return {
      requiresTwoFa: false,
      restricted: {
        status: user.isBanned ? 'banned' : 'suspended',
        reason: mod?.moderationReason ?? null,
        until: (user.isBanned ? mod?.bannedUntil : mod?.suspendedUntil)?.toISOString() ?? null,
        appealToken: signAppealToken({ userId: user.id, email: user.email }),
      },
    }
  }

  const { accessToken, refreshToken } = await createSession(user.id, user.email, user.role, userAgent, ip)
  return { requiresTwoFa: false, accessToken, refreshToken, user: toSafeUser(user) }
}

// ─── Telegram Mini App ────────────────────────────────────────────────────────

export interface TelegramAuthInput {
  telegramId: number
  firstName: string
  username?: string
  photoUrl?: string
  // Referral code forwarded from the deep link (initData.start_param). When the
  // user is NEW and this is absent, the service falls back to any pending stash
  // recorded by the bot's /start handler (keyed by telegramId).
  referralCode?: string
  userAgent?: string
  ip?: string
}

// Get-or-create an account keyed by Telegram id, then issue a full session.
// Analogous to loginOrRegisterWithGoogle, but identity is proven by the
// caller's HMAC validation of initData (the route validates BEFORE calling
// this), so new accounts are created email-verified and skip the email gate.
export async function loginOrRegisterWithTelegram(
  input: TelegramAuthInput,
): Promise<LoginResult & { isNew: boolean }> {
  const { telegramId, firstName, username, photoUrl, userAgent, ip } = input
  const tgId = BigInt(telegramId)

  const main = await db.user.findUnique({ where: { telegramId: tgId }, select: USER_SELECT })
  // An extra Telegram of a staff member opens that account, but only while they are still on staff.
  const extra = main ? null : await db.staffTelegram.findFirst({
    where: { telegramId: tgId, user: { identityErasedAt: null, mergedIntoId: null, role: { in: ['admin', 'super_admin', 'kyc_reviewer', 'dispute_agent', 'support_agent'] } } },
    select: { user: { select: USER_SELECT } },
  })
  const existing = main ?? extra?.user ?? null

  if (existing) {
    // Banned / suspended Telegram users get the restricted appeal payload, same
    // as every other login path.
    if (existing.isSuspended || existing.isBanned) {
      const mod = await db.user.findUnique({
        where: { id: existing.id },
        select: { bannedUntil: true, suspendedUntil: true, moderationReason: true },
      })
      return {
        isNew: false,
        requiresTwoFa: false,
        restricted: {
          status: existing.isBanned ? 'banned' : 'suspended',
          reason: mod?.moderationReason ?? null,
          until: (existing.isBanned ? mod?.bannedUntil : mod?.suspendedUntil)?.toISOString() ?? null,
          appealToken: signAppealToken({ userId: existing.id, email: existing.email }),
        },
      }
    }
    // Refresh the cached Telegram profile fields (username/photo can change).
    if (extra) await db.staffTelegram.updateMany({ where: { telegramId: tgId }, data: { username: username ?? null, blockedAt: null } })
    else await db.user.update({
      where: { id: existing.id },
      data: {
        telegramAuthAt: new Date(),
        ...(username !== undefined ? { telegramUsername: username } : {}),
        ...(photoUrl !== undefined ? { telegramPhotoUrl: photoUrl } : {}),
      },
    })
    const { accessToken, refreshToken } = await createSession(existing.id, existing.email, existing.role, userAgent, ip)
    return { isNew: false, requiresTwoFa: false, accessToken, refreshToken, user: toSafeUser(existing) }
  }

  // ── New account ──
  // Resolve the referral code: explicit (deep-link start_param) first, then the
  // bot's pending stash. The HMAC already proved identity, so attribution is
  // applied immediately at creation (no email-verify wait) — matching the spec.
  let referralCode = input.referralCode
  if (!referralCode) {
    const pending = await db.telegramPendingReferral.findUnique({ where: { telegramId: tgId } })
    referralCode = pending?.referralCode
  }
  let referredById: string | undefined
  if (referralCode) {
    // Cross-resolve both code namespaces (signup + gas/affiliate); silently ignore an
    // unknown code rather than blocking signup.
    const resolved = await resolveReferralOwner(referralCode)
    if (resolved) referredById = resolved.ownerId
  }

  // Telegram accounts have no email — synthesize a unique, clearly-non-deliverable
  // address on the reserved .invalid TLD. isEmailVerified=true because Telegram's
  // HMAC is the identity proof; these users are exempt from the email gate.
  const syntheticEmail = buildSyntheticEmail(telegramId)
  const base = withoutOfficialName(username ?? firstName, 'tg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 15) || 'tg'
  let desiredUsername = `${base}${Math.floor(1000 + Math.random() * 9000)}`
  // Checked against UsernameHistory, not just the live User table, so a handle
  // someone renamed away from can never be reassigned to a new signup.
  for (let i = 0; i < 5 && !(await isUsernameAvailable(desiredUsername)); i++) {
    desiredUsername = `${base}${Math.floor(100000 + Math.random() * 900000)}`
  }
  const userReferralCode = generateReferralCode()

  const created = await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: syntheticEmail,
        passwordHash: randomBytes(32).toString('hex'), // unusable password — Telegram-only login
        fullName: withoutOfficialName(firstName?.trim() || 'Telegram User', 'Telegram User'),
        username: desiredUsername,
        referralCode: userReferralCode,
        telegramId: tgId,
        ...(username ? { telegramUsername: username } : {}),
        ...(photoUrl ? { telegramPhotoUrl: photoUrl } : {}),
        telegramAuthAt: new Date(),
        isEmailVerified: true,
        ...(referredById ? { referredById } : {}),
        ...(ip ? { registrationIp: ip } : {}),
        termsAcceptedAt: new Date(),
        termsVersion: 'v1.0',
      },
      select: USER_SELECT,
    })

    await tx.tradeStats.create({ data: { userId: user.id } })
    await tx.usernameHistory.create({ data: { userId: user.id, username: desiredUsername } })
    await tx.wallet.create({
      data: { userId: user.id, coin: 'USDT', network: EARNINGS_NETWORK, balance: 0, lockedBalance: 0 },
    })

    // Consume the pending referral stash so it cannot be replayed.
    await tx.telegramPendingReferral.deleteMany({ where: { telegramId: tgId } })

    return user
  })

  // Mirror the signup attribution into the gas referral system (best-effort, idempotent).
  if (referredById) {
    bindReferral(created.id).catch((err) => logger.error({ err, userId: created.id }, 'gas referral heal on telegram register failed'))
    // Telegram identity is proven by the initData HMAC, so this is a real join —
    // notify the referrer right away (de-duped, best-effort).
    void notifyReferralJoined(referredById, created.id)
  }
  // Resolve the signup country from the IP (fire-and-forget; display/analytics only).
  resolveAndStoreCountry(created.id, ip)

  const { accessToken, refreshToken } = await createSession(created.id, created.email, created.role, userAgent, ip)
  return { isNew: true, requiresTwoFa: false, accessToken, refreshToken, user: toSafeUser(created) }
}

// ─── Internal Helpers ─────────────────────────────────────────────────────────

async function createSession(
  userId: string,
  email: string,
  role: string,
  userAgent?: string,
  ip?: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const refreshToken = randomBytes(32).toString('hex')
  const tokenHash = hashToken(refreshToken)

  await db.session.create({
    data: {
      userId,
      token: tokenHash,
      userAgent: userAgent ?? null,
      ip: ip ?? null,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  })

  const accessToken = signAccessToken({ userId, email, role })
  return { accessToken, refreshToken }
}

export { COOKIE_OPTIONS }
