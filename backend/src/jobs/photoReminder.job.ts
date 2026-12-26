import { db } from '../lib/prisma'
import { logger } from '../lib/logger'

export const MAX_PHOTO_REMINDERS = 3
export const PHOTO_REMINDER_GAP_DAYS = 3
const TYPE = 'photo_reminder'
const DAY = 86_400_000

/**
 * Ask members without a profile photo to add one: at most three bell notifications each, three days apart.
 * Only people seen in the last two days, so dormant accounts are left alone. Bell only: no push, email or
 * Telegram. The reminders already sent are the record of how many there were, so a restart cannot repeat one.
 */
export async function runPhotoReminders(now = new Date()): Promise<number> {
  // The reminder promises points, so it stops when an admin ends or removes the task.
  const task = await db.platformTask.findFirst({
    where: {
      verifyMode: 'profile_photo', isActive: true, isDraft: false, archivedAt: null,
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
    },
    select: { id: true },
  })
  if (!task) return 0

  const seenSince = new Date(now.getTime() - 2 * DAY)
  const joinedBefore = new Date(now.getTime() - DAY)
  const users = await db.user.findMany({
    where: {
      OR: [{ avatarUrl: null }, { avatarUrl: '' }],
      isBanned: false,
      isSuspended: false,
      lastSeenAt: { gte: seenSince },
      createdAt: { lte: joinedBefore },
    },
    select: { id: true },
    take: 500,
  })
  if (users.length === 0) return 0

  const sent = await db.notification.groupBy({
    by: ['userId'],
    where: { userId: { in: users.map((u) => u.id) }, type: TYPE },
    _count: { _all: true },
    _max: { createdAt: true },
  })
  const history = new Map(sent.map((s) => [s.userId, s]))
  const gapStart = now.getTime() - PHOTO_REMINDER_GAP_DAYS * DAY
  const due = users.filter((u) => {
    const h = history.get(u.id)
    return !h || (h._count._all < MAX_PHOTO_REMINDERS && (h._max.createdAt?.getTime() ?? 0) <= gapStart)
  })
  if (due.length === 0) return 0

  await db.notification.createMany({
    data: due.map((u) => ({
      userId: u.id,
      type: TYPE,
      title: 'Add a profile photo',
      body: 'Traders trust a profile with a photo. Add yours in the Tasks section to earn points.',
    })),
  })
  logger.info({ count: due.length }, 'Profile photo reminders sent')
  return due.length
}
