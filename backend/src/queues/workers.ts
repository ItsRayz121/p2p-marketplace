import { runLedgerVerify } from '../lib/gas/ledgerVerify'
import { fixedInterval } from './intervals'
import { runTopicDigest } from '../services/topicIdeas.service'
import { Worker, type Processor } from 'bullmq'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { reportError } from '../lib/errorReporting'
import { QUEUE_NAMES, queues } from './definitions'
import { scheduleSweep } from './scheduler'
import { runTelegramMessageCleanup } from '../lib/telegram.messageLog'
import { processOcrVerification } from '../jobs/ocrVerification.job'
import { updateRates } from '../jobs/rateUpdater.job'
import { runTradeEscalation } from '../jobs/tradeEscalation.job'
import { recalculateUserBadge } from '../jobs/badgeRecalculate.job'
import { processReferralPayout } from '../jobs/referralPayout.job'
import { processGasFeeOrder, processGasDeliveryRetry, processGasAutoRefund, processGasDeliveryVerify } from '../jobs/gasFee.job'
import { runGasExpiryJob } from '../jobs/gasExpiry.job'
import { checkGasDelivery } from '../jobs/gasDeliveryCheck.job'
import { runGasMonitorBalances } from '../jobs/gasMonitorBalances.job'
import { processGasRefund } from '../jobs/gasRefund.job'
import { fireGasWebhook } from '../jobs/gasWebhook.job'
import { runRefillJob } from '../lib/gas/gas.refill'
import { runReconciliation } from '../lib/gas/gas.reconciliation'
import { runMerchantSettlementJob } from '../jobs/gasMerchantSettlement.job'
import { createAdminNotif } from '../services/adminNotification.service'
import { processSubscription } from '../services/moralisStreams.service'
import { runReconcileTick } from '../services/depositReconcile.service'
import { runCtmTradeExpiry, runCtmProofDeadline, runCtmDisputeEscalation, runCtmMerchantTierUpgrade, runCtmEscrowMonitor, runCtmBidExpiry, runCtmConfirmReminder, runCtmConfirmFinalWarning } from '../ctm/ctm.jobs'
import { runUsdtConfirmReminder, runUsdtConfirmAdminWarning, runUsdtConfirmDeadline, runUsdtConfirmFinalWarning } from '../jobs/usdtTradeDeadline.job'
import { runAdBidExpiry } from '../jobs/adBidExpiry.job'
import { runGasPaymentPoller } from '../jobs/gasPaymentPoller.job'
import { runAptosDepositPoller } from '../jobs/aptosDepositPoller.job'
import { runAptosDepositSweepStragglers } from '../jobs/aptosDepositSweep.job'
import { EVM_DEPOSIT_POLL_INTERVAL_MS, runEvmDepositPoller } from '../jobs/evmDepositPoller.job'
import { runHotWalletDepositPoller } from '../jobs/gasHotWalletDepositPoller.job'
import { runWithdrawalConfirmationWatcher } from '../jobs/withdrawalConfirmationWatcher.job'
import { runModerationExpiry } from '../jobs/moderationExpiry.job'
import { runDisputeAutoHold } from '../jobs/disputeAutoHold.job'
import { runPhotoReminders } from '../jobs/photoReminder.job'
import { runSupportIdleClose } from '../jobs/supportIdleClose.job'
import { runUrgentReminders } from '../services/supportUrgent.service'
import { runMediaRetention } from '../jobs/mediaRetention.job'
import { runChannelRetention } from '../jobs/channelRetention.job'
import { runUserMediaRetention } from '../jobs/userMediaRetention.job'
import { runPortfolioSnapshotJob } from '../jobs/portfolioSnapshot.job'
import { runAnnouncementBroadcast } from '../services/announcement.service'
import { env } from '../lib/env'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createWorker(queueName: string, processor: Processor<any, any, string>, options?: { max?: number; duration?: number }) {
  const worker = new Worker(queueName, processor, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    connection: redis as any, // bullmq bundles its own ioredis — types diverge but runtime is compatible
    settings: { repeatStrategy: fixedInterval },
    limiter: { max: options?.max ?? 10, duration: options?.duration ?? 1000 },
  })

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, queue: queueName, err, attemptsMade: job?.attemptsMade },
      `Job failed in queue: ${queueName}`,
    )

    if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
      reportError(err, `job ${queueName}`)
      // Only include safe, non-sensitive fields from job.data in the alert email.
      // Never serialize the full data object — it may contain private keys or credentials.
      const rawOrderId = (job.data as Record<string, unknown>)?.orderId
      const safeData = { orderId: typeof rawOrderId === 'string' || typeof rawOrderId === 'number' ? String(rawOrderId) : '(none)' }
      void createAdminNotif({
        category: 'SYSTEM',
        title: `Background job failed permanently: ${queueName}/${job.id}`,
        repeatKey: `job:${queueName}:${job.name}:${safeData.orderId}:${(err?.message ?? '').replace(/\d+/g, '#').slice(0, 120)}`,
        body: `Queue: ${queueName}\nJob ID: ${job.id}\nJob name: ${job.name}\nAttempts: ${job.attemptsMade}\nOrder ID: ${safeData.orderId}\nError: ${err?.message ?? 'Unknown error'}`,
        href: '/admin',
        telegram: true,
      })
    }
  })

  worker.on('completed', (job) => {
    logger.debug({ jobId: job.id, queue: queueName }, 'Job completed')
  })

  return worker
}

export function startWorkers() {
  logger.info('Starting BullMQ workers...')

  // Rate updater repeatable job (every 5 minutes)
  queues.rateUpdater.add('update-rates', {}, { repeat: { every: 5 * 60 * 1000 } }).catch((err) =>
    logger.error({ err }, 'Failed to schedule rate-updater repeatable job'),
  )

  // Trade escalation repeatable job (every 30 minutes)
  queues.tradeEscalation
    .add('escalate', {}, { repeat: { every: 30 * 60 * 1000 } })
    .catch((err) =>
      logger.error({ err }, 'Failed to schedule trade-escalation repeatable job'),
    )

  // Moderation expiry sweep — auto-lift elapsed suspensions / temp bans (every 60s).
  // Plain-interval sweep (see scheduler.ts) — ran with BullMQ attempts:1, so no
  // retry behavior is lost by moving it off the queue.
  scheduleSweep('moderation-expiry', runModerationExpiry, 60_000)

  // Hold anyone who has ignored an open dispute for 24h (checked every 10 minutes).
  scheduleSweep('dispute-auto-hold', runDisputeAutoHold, 10 * 60_000)

  // Active workers
  createWorker(QUEUE_NAMES.OCR, async (job) => {
    await processOcrVerification(job as Parameters<typeof processOcrVerification>[0])
  })

  createWorker(QUEUE_NAMES.RATE_UPDATER, async () => {
    await updateRates()
  })

  createWorker(QUEUE_NAMES.TRADE_ESCALATION, async () => {
    await runTradeEscalation()
  })

  // Support-chat idle-close sweep — auto-close conversations idle > 10 min so
  // the next user message starts a fresh session divider (every 60s).
  // Plain-interval sweep — ran with BullMQ attempts:1.
  scheduleSweep('support-idle-close', runSupportIdleClose, 60_000)

  // Repeats an unanswered "Need urgent help" to the staff, 5 alerts at most. One Redis read when idle.
  scheduleSweep('support-urgent-reminders', () => runUrgentReminders(), 60_000)

  // Media-retention sweep — daily. Purges payment proofs + trade-chat images for
  // long-settled trades to reclaim Cloudinary storage. Gated OFF by default
  // (`media_retention_enabled`); KYC media is never touched.
  // Plain-interval sweep — ran with BullMQ attempts:1.
  scheduleSweep('media-retention', () => runMediaRetention(), 24 * 60 * 60 * 1000)

  // Seed the retention config keys at startup (safe: gated OFF, so this only
  // creates `media_retention_enabled` / `media_retention_days` in Platform Config
  // for the admin to flip — it deletes nothing while disabled).
  void runMediaRetention().catch((err) => logger.error({ err }, 'Media-retention startup seed failed'))

  // Channel-retention sweep — daily. Deletes channel broadcasts (row + any
  // attached image) from before the start of the current calendar month, so
  // each channel's history resets monthly. ON by default — see
  // channelRetention.job.ts.
  scheduleSweep('channel-retention', () => runChannelRetention(), 24 * 60 * 60 * 1000)
  void runChannelRetention().catch((err) => logger.error({ err }, 'Channel-retention startup seed failed'))

  // User-media retention sweep — daily. Destroys the Cloudinary asset, then clears the
  // DB reference, for DM photos/voice notes, support attachments, task proofs and
  // appeal/dispute/token-request evidence older than `user_media_retention_days`
  // (default 30). Admin-uploaded media and KYC are never touched — see
  // userMediaRetention.job.ts.
  scheduleSweep('user-media-retention', () => runUserMediaRetention(), 24 * 60 * 60 * 1000)
  void runUserMediaRetention().catch((err) => logger.error({ err }, 'User-media retention startup run failed'))

  // Portfolio value snapshots — every 6 hours, one stored point per user with an active tracking period
  // (the chart's series). Analytical tables only; a failure for one user never stops the others.
  scheduleSweep('portfolio-snapshots', runPortfolioSnapshotJob, 6 * 60 * 60 * 1000)

  // At most three "add a photo" notifications per member; see the job for the spacing rule.
  scheduleSweep('photo-reminders', async () => { await runPhotoReminders() }, 6 * 60 * 60 * 1000)

  createWorker(QUEUE_NAMES.BADGE_RECALCULATE, async (job) => {
    await recalculateUserBadge(job.data.userId as string)
  })

  createWorker(QUEUE_NAMES.REFERRAL_PAYOUT, async (job) => {
    await processReferralPayout(job)
  })

  // Gas fee repeatable jobs
  queues.gasFee
    .add('expire-sweep', {}, { repeat: { every: 60_000 }, jobId: 'gas-expire-sweep-repeatable' })
    .catch((err) => logger.error({ err }, 'Failed to schedule gas expiry sweep'))

  queues.gasFee
    .add('monitor-balances', {}, { repeat: { every: 5 * 60 * 1000 }, jobId: 'gas-monitor-balances-repeatable' })
    .catch((err) => logger.error({ err }, 'Failed to schedule gas balance monitor'))

  // Hot-wallet refill check — every 15 minutes. Plain-interval sweep — ran with
  // BullMQ attempts:1 (idempotent, no auto-retry on failure).
  scheduleSweep('gas-refill', runRefillJob, 15 * 60 * 1000)

  // Wallet activity check. Not part of the gas queue: slow public nodes would hold up paid deliveries.
  scheduleSweep('ledger-verify', runLedgerVerify, 5 * 60 * 1000)

  // Gas fee dispatcher — routes to the correct handler by job name.
  // Rate-limited to 2 concurrent to avoid TRON RPC saturation.
  createWorker(
    QUEUE_NAMES.GAS_FEE,
    async (job) => {
      switch (job.name) {
        case 'deliver':
          return processGasFeeOrder(job as Parameters<typeof processGasFeeOrder>[0])
        case 'retry-delivery':
          return processGasDeliveryRetry(job as Parameters<typeof processGasDeliveryRetry>[0])
        case 'verify-delivery':
          return processGasDeliveryVerify(job as Parameters<typeof processGasDeliveryVerify>[0])
        case 'auto-refund':
          return processGasAutoRefund(job as Parameters<typeof processGasAutoRefund>[0])
        case 'expire-order':
        case 'expire-sweep':
          return runGasExpiryJob(job as Parameters<typeof runGasExpiryJob>[0])
        case 'check-delivery':
          return checkGasDelivery(job as Parameters<typeof checkGasDelivery>[0])
        case 'monitor-balances':
          return runGasMonitorBalances()
        case 'process-refund':
          return processGasRefund(job as Parameters<typeof processGasRefund>[0])
        default:
          logger.warn({ jobName: job.name }, 'Unknown gas fee job name — skipping')
      }
    },
    { max: 2, duration: 1000 },
  )

  // Merchant webhook dispatcher
  createWorker(
    QUEUE_NAMES.GAS_WEBHOOK,
    async (job) => {
      await fireGasWebhook(job as Parameters<typeof fireGasWebhook>[0])
    },
    { max: 10, duration: 1000 },
  )

  // Deposit reconciler: defence-in-depth against missed Moralis Stream events.
  // Repeats every DEPOSIT_RECONCILE_INTERVAL_SECONDS (default 60s).
  // Plain-interval sweep — ran with BullMQ attempts:1.
  scheduleSweep('deposit-reconcile', runReconcileTick, env.DEPOSIT_RECONCILE_INTERVAL_SECONDS * 1000)

  // Moralis Streams subscriber. Conservative rate limit — Moralis free-tier
  // accepts a few RPS comfortably. If the result says `retryable`, throw so
  // BullMQ schedules an exponential-backoff retry; otherwise return normally.
  createWorker(
    QUEUE_NAMES.MORALIS_SUBSCRIBE,
    async (job) => {
      const subscriptionId = (job.data as { subscriptionId?: string }).subscriptionId
      if (!subscriptionId) throw new Error('subscriptionId missing in job data')
      const result = await processSubscription(subscriptionId)
      if (result.retryable) {
        throw new Error('moralis_subscription_retryable')
      }
    },
    { max: 3, duration: 1000 }, // 3 req/sec ceiling
  )

  // Gas reconciliation — runs daily at 02:00 UTC (every 24h from first fire).
  // Also backs the admin "trigger reconciliation now" button, which enqueues
  // a manual-trigger job with a chain payload — event-driven, stays on BullMQ.
  queues.gasReconciliation
    .add('daily-recon', {}, { repeat: { every: 24 * 60 * 60 * 1000 }, jobId: 'gas-recon-daily-repeatable' })
    .catch((err) => logger.error({ err }, 'Failed to schedule gas reconciliation daily job'))

  createWorker(
    QUEUE_NAMES.GAS_RECONCILIATION,
    async () => { await runReconciliation() },
    { max: 1, duration: 60_000 },
  )

  // Merchant settlement — runs daily
  queues.gasMerchantSettlement
    .add('daily-settlements', {}, { repeat: { every: 24 * 60 * 60 * 1000 }, jobId: 'gas-merchant-settlement-daily' })
    .catch((err) => logger.error({ err }, 'Failed to schedule merchant settlement daily job'))

  createWorker(
    QUEUE_NAMES.GAS_MERCHANT_SETTLEMENT,
    async () => { await runMerchantSettlementJob() },
    { max: 1, duration: 60_000 },
  )

  // CTM repeatable jobs. Expiry/proof-deadline/tier-upgrade/escrow-monitor/
  // bid-expiry all ran with BullMQ attempts:1 — plain-interval
  // sweeps below. Dispute-escalation retains real BullMQ retry/backoff
  // (default attempts:3), so it stays a Queue+Worker.
  // Deletes the bot's Telegram DMs for cleanly finished trades (see lib/telegram.messageLog.ts).
  scheduleSweep('telegram-message-cleanup', () => runTelegramMessageCleanup(), 5 * 60 * 1000)

  // Blog topics for admins, Monday and Thursday morning. Exits at once at any other hour.
  scheduleSweep('blog-topic-digest', () => runTopicDigest(), 60 * 60 * 1000)

  scheduleSweep('ctm-trade-expiry', runCtmTradeExpiry, 5 * 60 * 1000)
  scheduleSweep('ctm-proof-deadline', runCtmProofDeadline, 5 * 60 * 1000)
  // CTM's terminal confirm window is a fixed 30 minutes (much shorter than USDT's
  // 24h), so its reminder/warning sweeps run on a tighter cadence to actually catch
  // the narrow pre-deadline windows.
  scheduleSweep('ctm-confirm-reminder', runCtmConfirmReminder, 2 * 60 * 1000)
  scheduleSweep('ctm-confirm-final-warning', runCtmConfirmFinalWarning, 2 * 60 * 1000)

  // USDT final-confirmation deadline (crypto_sent stuck forever otherwise — see
  // usdtTradeDeadline.job.ts). Halfway nudge to the confirmer, a pre-deadline
  // admin heads-up for non-trusted sellers, a final user-facing warning, then the
  // deadline sweep itself (CTM cadence).
  scheduleSweep('usdt-confirm-reminder', runUsdtConfirmReminder, 15 * 60 * 1000)
  scheduleSweep('usdt-confirm-admin-warning', runUsdtConfirmAdminWarning, 30 * 60 * 1000)
  scheduleSweep('usdt-confirm-final-warning', runUsdtConfirmFinalWarning, 15 * 60 * 1000)
  scheduleSweep('usdt-confirm-deadline', runUsdtConfirmDeadline, 5 * 60 * 1000)

  // USDT ad-bid expiry — mirrors ctm-bid-expiry below (CTM already had this; the
  // USDT/PKR ad-bid side never did, letting accepted-but-unconfirmed bids lock
  // ad inventory forever with no release path).
  scheduleSweep('ad-bid-expiry', runAdBidExpiry, 5 * 60 * 1000)

  queues.ctmDisputeEscalation
    .add('ctm-dispute-escalation', {}, { repeat: { every: 30 * 60 * 1000 }, jobId: 'ctm-dispute-escalation-repeatable' })
    .catch((err) => logger.error({ err }, 'Failed to schedule CTM dispute escalation job'))

  createWorker(QUEUE_NAMES.CTM_DISPUTE_ESCALATION, async () => { await runCtmDisputeEscalation() }, { max: 1, duration: 60_000 })

  scheduleSweep('ctm-tier-upgrade', runCtmMerchantTierUpgrade, 24 * 60 * 60 * 1000)
  scheduleSweep('ctm-escrow-monitor', runCtmEscrowMonitor, 5 * 60 * 1000)
  scheduleSweep('ctm-bid-expiry', runCtmBidExpiry, 5 * 60 * 1000)

  // Gas payment poller — fallback RPC-based detection when Moralis misses a webhook.
  // Cadence is operator-tunable via POLLER_INTERVAL_SECONDS (default 60s); it
  // skips quickly when no pending orders exist. Plain-interval sweep — ran with
  // BullMQ attempts:1.
  scheduleSweep('gas-payment-poller', runGasPaymentPoller, env.POLLER_INTERVAL_SECONDS * 1000)

  // Aptos USER deposit poller — credits inbound USDT to per-user Aptos deposit
  // addresses (the Aptos analogue of the EVM Moralis stream + reconciler).
  // Idempotent crediting makes the cadence safe; default 60s. Plain-interval
  // sweep — ran with BullMQ attempts:1.
  scheduleSweep('aptos-deposit-poller', runAptosDepositPoller, env.POLLER_INTERVAL_SECONDS * 1000)

  // Aptos deposit → hot-wallet straggler sweep — moves USDT sitting on per-user
  // Aptos deposit addresses into the hot wallet so auto-withdrawals can pay from
  // one funded place (EVM parity). The poller fires a per-user sweep right after
  // each credited deposit; this 10-min pass is the backstop for pre-existing
  // deposits and any the hook missed. Idempotent + batch-capped. Plain-interval
  // sweep — ran with BullMQ attempts:1.
  scheduleSweep('aptos-deposit-sweep', runAptosDepositSweepStragglers, 10 * 60 * 1000)

  // EVM USER deposit poller — Moralis-independent backstop. Scans ERC20
  // Transfer logs to per-user deposit addresses via RPC and feeds hits through
  // the same idempotent processDepositEvent pipeline the webhook uses, so a
  // paused/broken Moralis stream can no longer silently swallow deposits.
  // Plain-interval sweep — ran with BullMQ attempts:1.
  scheduleSweep('evm-deposit-poller', runEvmDepositPoller, EVM_DEPOSIT_POLL_INTERVAL_MS)

  // Hot-wallet deposit poller — runs every 2 minutes, detects direct balance
  // increases (top-ups) even when Moralis webhooks don't fire. Plain-interval
  // sweep — ran with BullMQ attempts:1.
  scheduleSweep('gas-hot-wallet-deposit-poll', runHotWalletDepositPoller, 2 * 60_000)

  // Withdrawal confirmation watcher — runs every 2 minutes, checks sent EVM
  // withdrawals for on-chain confirmation and alerts on reverted/stuck txs.
  // Plain-interval sweep — ran with BullMQ attempts:1.
  scheduleSweep('withdrawal-confirmation-watcher', runWithdrawalConfirmationWatcher, 2 * 60_000)

  // Announcement broadcast — one job per announcement; concurrency 1 so two
  // broadcasts never contend, and the job self-throttles Telegram internally.
  createWorker(
    QUEUE_NAMES.ANNOUNCEMENT_BROADCAST,
    async (job) => {
      const announcementId = (job.data as { announcementId?: string }).announcementId
      if (!announcementId) throw new Error('announcementId missing in job data')
      await runAnnouncementBroadcast(announcementId)
    },
    { max: 1, duration: 1000 },
  )

  logger.info('BullMQ workers ready')
}

// Run as standalone process: npm run workers
if (require.main === module) {
  void import('../lib/env')
  startWorkers()
  logger.info('Worker process started')
}
