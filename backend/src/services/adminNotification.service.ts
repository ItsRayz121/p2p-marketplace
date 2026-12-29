import { db } from '../lib/prisma'
import type { AdminNotifCategory, UserRole } from '@prisma/client'
import { logger } from '../lib/logger'
import { Prisma } from '@prisma/client'
import { sendPushToUser } from '../lib/push.service'
import { redis } from '../lib/redis'
import { classifyNotification, type NotifGroup } from '../lib/adminNotifGroups'
import { getPrefsForUsers } from './adminNotificationPrefs.service'
import { sendTelegramAdminAlert } from '../lib/telegram.notify'
import { recordTelegramMessage } from '../lib/telegram.messageLog'
import { buildGasKeyboard } from './telegramGasActions.service'
import { sendAdminAlertEmail } from './email.service'
import { FLAGS, isFlagEnabled } from './platformFlags.service'
import { claimRepeatSlot } from '../lib/notifRepeat'

export interface AdminNotifPayload {
  category: AdminNotifCategory
  title: string
  body: string
  href?: string
  metadata?: Record<string, unknown>
  /** A gas order this alert is about: the Telegram message then carries the buttons that fit its state. */
  gasOrderId?: string
  /**
   * Staff roles that should receive this externally (push + Telegram). Defaults
   * to a per-category map so sub-admins only get their own domain's events
   * (e.g. kyc_reviewer → KYC only). super_admin + admin are ALWAYS included.
   */
  roles?: UserRole[]
  /**
   * Force the Telegram DM channel on/off. When omitted, defaults from the
   * category (action-required categories DM; high-volume routine ones do not).
   */
  telegram?: boolean
  /**
   * Mark this as email-eligible. Even when true, an email is only sent if the
   * `admin_email_notifs_enabled` flag is ON — so email stays OFF (free) by
   * default and is reserved for critical events. Emails go to ADMIN_ALERT_EMAIL.
   */
  email?: boolean
  /**
   * Set this on anything a job re-detects on every run. It names the PROBLEM (e.g. one stuck
   * withdrawal), not the wording. The same key alerts at most 5 times, spread over 3 days.
   */
  repeatKey?: string
  /**
   * Someone is waiting for an admin right now: goes to push and Telegram whatever this admin's channel
   * settings say. A `reminder` buzzes again without adding another row to the bell.
   */
  urgent?: { reminder: boolean }
}

/**
 * Which staff roles receive each category by default. super_admin + admin see
 * everything (added below); sub-admins are scoped to their own domain so they
 * are not buzzed for irrelevant events.
 */
const CATEGORY_ROLES: Record<AdminNotifCategory, UserRole[]> = {
  KYC:        ['kyc_reviewer'],
  DISPUTE:    ['dispute_agent'],
  TRADE:      ['dispute_agent'],
  CTM:        ['dispute_agent'],
  WITHDRAWAL: [],
  DEPOSIT:    [],
  GAS:        [],
  SYSTEM:     [],
}

/**
 * Categories that DM staff on Telegram by default. Action-required / money /
 * security events DM; high-volume routine ones (TRADE ratings, DEPOSIT credited,
 * generic SYSTEM ticks) stay bell + web-push only. Any call may override with
 * `telegram: true|false`. Keeps Telegram volume low (ban-safe).
 */
const TELEGRAM_CATEGORIES = new Set<AdminNotifCategory>(['KYC', 'DISPUTE', 'WITHDRAWAL', 'GAS', 'CTM'])

function targetRoles(payload: AdminNotifPayload): UserRole[] {
  const base = payload.roles ?? CATEGORY_ROLES[payload.category]
  return Array.from(new Set<UserRole>([...base, 'admin', 'super_admin']))
}

/**
 * Fire-and-forget helper — writes an admin notification row, then fans it out to
 * the in-app bell (row), OS-level web push, and (for important categories) a
 * Telegram DM to every targeted staff member who linked Telegram. Critical
 * payloads may also email ADMIN_ALERT_EMAIL when the email flag is enabled.
 *
 * Never throws; logs errors so callers don't need try/catch.
 */
export async function createAdminNotif(input: AdminNotifPayload): Promise<void> {
  if (input.urgent?.reminder) {
    void dispatchExternal(input)
    return
  }
  const slot = await claimRepeatSlot(input)
  if (!slot.send) {
    logger.info({ title: input.title, repeatKey: input.repeatKey }, 'Admin notification held back: already alerted for this problem')
    return
  }
  const payload = slot.note ? { ...input, body: `${input.body}\n\n${slot.note}` } : input

  try {
    await db.adminNotification.create({
      data: {
        category: payload.category,
        prefGroup: classifyNotification({ category: payload.category, title: payload.title, href: payload.href ?? null }),
        title:    payload.title,
        body:     payload.body,
        href:     payload.href ?? null,
        metadata: (payload.metadata ?? {}) as Prisma.InputJsonValue,
      },
    })
  } catch (err) {
    logger.error({ err, category: payload.category, title: payload.title }, 'Failed to create admin notification')
  }

  // External fan-out — fully fire-and-forget so callers never block on it.
  void dispatchExternal(payload)
}

/** Identical events inside this window fan out to push/Telegram once (the in-app record is still written for each). */
const EXTERNAL_DEDUPE_SECONDS = 90

async function claimExternalSlot(group: NotifGroup, payload: AdminNotifPayload): Promise<boolean> {
  try {
    const key = `adminnotif:ext:${group}:${payload.title}:${payload.href ?? ''}`.slice(0, 250)
    const res = await redis.set(key, '1', 'EX', EXTERNAL_DEDUPE_SECONDS, 'NX')
    return res === 'OK'
  } catch {
    return true // Redis down: better a duplicate buzz than a missed alert
  }
}

async function dispatchExternal(payload: AdminNotifPayload): Promise<void> {
  const roles = targetRoles(payload)
  const href  = payload.href ?? '/admin'
  const group = classifyNotification({ category: payload.category, title: payload.title, href: payload.href ?? null })

  // Alert-storm guard: a burst of identical events (e.g. a failing job retrying) buzzes devices once.
  const claimed = await claimExternalSlot(group, payload)

  if (claimed) {
    try {
      // Preferences are per admin account: only deliver to the staff who want this group on that channel.
      const staff = await db.user.findMany({
        where: { role: { in: roles } },
        select: { id: true, telegramId: true, telegramBlockedAt: true, staffTelegrams: { select: { telegramId: true, blockedAt: true } } },
      })
      const prefs = await getPrefsForUsers(staff.map((s) => s.id))

      // 1) OS-level web push.
      for (const s of staff) {
        if (payload.urgent || prefs.get(s.id)![group].push) void sendPushToUser(s.id, { title: payload.title, body: payload.body, url: href })
      }

      // 2) Telegram DM (important categories by default; an admin can still turn it off for themselves).
      const wantsTelegram = !!payload.urgent || (payload.telegram ?? TELEGRAM_CATEGORIES.has(payload.category))
      if (wantsTelegram) {
        for (const s of staff) {
          if (!payload.urgent && !prefs.get(s.id)![group].telegram) continue
          const main = s.telegramId && !s.telegramBlockedAt ? [s.telegramId] : []
          for (const tgId of [...main, ...s.staffTelegrams.filter((t) => !t.blockedAt).map((t) => t.telegramId)]) {
          const rows = payload.gasOrderId ? await buildGasKeyboard(payload.gasOrderId, tgId).catch(() => []) : []
          sendTelegramAdminAlert(tgId, payload.title, payload.body, href, rows)
            .then((r) => {
              // Gas-order alerts are remembered so they can be deleted once the order is delivered.
              if (r.ok && payload.gasOrderId) void recordTelegramMessage(tgId, r, { kind: 'gas', refKey: payload.gasOrderId })
              if (r.blocked) {
                db.user.updateMany({ where: { telegramId: tgId }, data: { telegramBlockedAt: new Date() } }).catch(() => {})
                db.staffTelegram.updateMany({ where: { telegramId: tgId }, data: { blockedAt: new Date() } }).catch(() => {})
              }
            })
            .catch(() => {})
          }
        }
      }
    } catch (err) {
      logger.warn({ err, title: payload.title }, 'Admin notification fan-out failed')
    }
  }

  // 3) Email — critical, opt-in, single inbox. Only when the payload is marked
  //    email-eligible AND the flag is ON (so it stays free by default).
  if (claimed && payload.email) {
    try {
      if (await isFlagEnabled(FLAGS.ADMIN_EMAIL_NOTIFS)) {
        // The platform alert inbox, plus the extra addresses of the staff this alert is meant for.
        const extra = await db.staffAlertEmail.findMany({ where: { user: { role: { in: roles }, isBanned: false, isSuspended: false } }, select: { email: true }, distinct: ['email'] })
        await sendAdminAlertEmail(payload.title, payload.body, extra.map((e) => e.email))
      }
    } catch (err) {
      logger.warn({ err, title: payload.title }, 'Admin alert email failed')
    }
  }
}
