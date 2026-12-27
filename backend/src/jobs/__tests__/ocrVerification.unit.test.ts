import { expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import { processOcrVerification } from '../ocrVerification.job'

const update = vi.hoisted(() => vi.fn(async () => ({ count: 0 })))
vi.mock('../../lib/prisma', () => ({ db: { instantBuyOrder: { updateMany: update } } }))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn() } }))

it('a delayed receipt job never reopens a settled order or invents an OCR result', async () => {
  await processOcrVerification({ data: { orderId: 'demo' } } as Job<{ orderId: string }>)
  expect(update).toHaveBeenCalledWith({
    where: { id: 'demo', status: 'payment_uploaded', verificationStatus: 'pending_layer1' },
    data: { status: 'admin_review', verificationStatus: 'layer1_failed', ocrConfidence: null, ocrExtractedAmount: null },
  })
})
