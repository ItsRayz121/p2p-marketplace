import { httpUrl } from '../lib/httpUrl'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { v2 as cloudinary } from 'cloudinary'
import { authenticate } from '../middleware/auth.middleware'
import { AppError } from '../lib/errors'
import { assertCloudinaryUrl } from '../lib/upload'
import { env } from '../lib/env'
import { CLOUDINARY_FOLDERS } from '../lib/cloudinary'
import { FLAGS, isFlagEnabled } from '../services/platformFlags.service'
import { db } from '../lib/prisma'
import { getMe } from '../services/auth.service'

// Import cloudinary so it's already configured (cloudinary.ts does the config)
import '../lib/cloudinary'

const presignSchema = z
  .object({
    type: z.enum(['kyc-front', 'kyc-back', 'kyc-selfie', 'payment-proof', 'avatar', 'kyc-video', 'chat-image', 'blog-image', 'giveaway-image', 'channel-image', 'task-proof', 'voice-note', 'token-image']),
    mimeType: z.string(),
  })
  .refine(
    (d) =>
      d.type === 'kyc-video'
        ? /^video\/(mp4|quicktime|webm)$/.test(d.mimeType)
        : d.type === 'voice-note'
          ? /^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a)(;.*)?$/.test(d.mimeType)
          : /^image\/(jpeg|png|webp)$/.test(d.mimeType),
    { message: 'Unsupported file type for this upload' },
  )

const folderMap: Record<string, string> = {
  'kyc-front': CLOUDINARY_FOLDERS.KYC_FRONT,
  'kyc-back': CLOUDINARY_FOLDERS.KYC_BACK,
  'kyc-selfie': CLOUDINARY_FOLDERS.KYC_SELFIE,
  'kyc-video': CLOUDINARY_FOLDERS.KYC_VIDEO,
  'payment-proof': CLOUDINARY_FOLDERS.PAYMENT_PROOF,
  'avatar': CLOUDINARY_FOLDERS.AVATAR,
  'chat-image': CLOUDINARY_FOLDERS.CHAT_IMAGE,
  'channel-image': CLOUDINARY_FOLDERS.CHANNEL_IMAGE,
  'blog-image': CLOUDINARY_FOLDERS.BLOG_IMAGE,
  'giveaway-image': CLOUDINARY_FOLDERS.GIVEAWAY_IMAGE,
  'task-proof': CLOUDINARY_FOLDERS.TASK_PROOF,
  'voice-note': CLOUDINARY_FOLDERS.VOICE_NOTE,
  'token-image': CLOUDINARY_FOLDERS.PORTFOLIO_TOKEN_IMAGE,
}

export async function uploadRoutes(app: FastifyInstance) {
  // POST /api/upload/presign
  app.post('/upload/presign', { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = presignSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    }

    if (!env.CLOUDINARY_API_SECRET || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_CLOUD_NAME) {
      throw new AppError('CONFIG_ERROR', 'File upload is not configured', 503)
    }

    const { type } = parsed.data

    // Admin kill-switch (Admin → Config → New & Beta Features). Default ON.
    if (type === 'voice-note' && !(await isFlagEnabled(FLAGS.VOICE_MESSAGES, true))) {
      throw new AppError('FEATURE_DISABLED', 'Voice messages are currently disabled', 403)
    }

    // Blog images are an admin-authoring concern — don't let any logged-in user
    // mint Cloudinary upload signatures for the blog folder.
    if (type === 'blog-image' && req.user?.role !== 'admin' && req.user?.role !== 'super_admin') {
      throw new AppError('FORBIDDEN', 'Admin access required', 403)
    }

    const folder = folderMap[type]!
    // Cloudinary stores audio under the `video` resource type (no transcode is requested — the clip is kept as recorded).
    const resourceType = type === 'kyc-video' || type === 'voice-note' ? 'video' : 'image'
    const publicId = randomUUID()
    const timestamp = Math.round(Date.now() / 1000)

    // KYC documents (CNIC, selfie, video) are uploaded as `authenticated`
    // assets: the bare delivery URL 404s without a server-generated signature
    // (see signCloudinaryDeliveryUrl). Everything else stays public `upload`.
    // Task proof screenshots are private too: only admins reviewing the submission get a signed URL.
    const isKycDoc = type.startsWith('kyc-') || type === 'task-proof'
    const deliveryType = isKycDoc ? 'authenticated' : 'upload'

    const paramsToSign = isKycDoc
      ? { timestamp, public_id: publicId, folder, type: deliveryType }
      : { timestamp, public_id: publicId, folder }
    const signature = cloudinary.utils.api_sign_request(paramsToSign, env.CLOUDINARY_API_SECRET)

    return reply.send({
      success: true,
      data: {
        url: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`,
        fields: {
          api_key: env.CLOUDINARY_API_KEY,
          timestamp,
          public_id: publicId,
          folder,
          signature,
          ...(isKycDoc ? { type: deliveryType } : {}),
        },
        publicUrl: `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/${deliveryType}/${folder}/${publicId}`,
      },
    })
  })

  // PATCH /api/upload/avatar — save confirmed avatar URL to user profile
  const avatarSchema = z.object({ avatarUrl: httpUrl().max(500) })
  app.patch('/upload/avatar', { preHandler: [authenticate] }, async (req, reply) => {
    const { avatarUrl } = avatarSchema.parse(req.body)
    // Only our own Cloudinary uploads — same rule as payment proofs. Prevents
    // storing arbitrary third-party image URLs (tracking pixels, phishing).
    assertCloudinaryUrl(avatarUrl, 'avatarUrl')
    await db.user.update({ where: { id: req.user!.id }, data: { avatarUrl } })
    const user = await getMe(req.user!.id)
    return reply.send({ success: true, data: user })
  })
}
