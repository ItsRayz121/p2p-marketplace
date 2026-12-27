import type { Job } from 'bullmq'
import { db } from '../lib/prisma'
import { logger } from '../lib/logger'

export async function processOcrVerification(job: Job<{ orderId: string }>) {
  const { orderId } = job.data

  // Receipt images are only supporting evidence. Until an actual reader is
  // configured, leave both extracted values unknown. A retry must never reopen
  // an order already settled or rejected by a reviewer.
  const result = await db.instantBuyOrder.updateMany({
    where: { id: orderId, status: 'payment_uploaded', verificationStatus: 'pending_layer1' },
    data: {
      status: 'admin_review',
      verificationStatus: 'layer1_failed',
      ocrConfidence: null,
      ocrExtractedAmount: null,
    },
  })
  if (result.count) logger.info({ orderId }, 'Receipt queued for manual review')
}
