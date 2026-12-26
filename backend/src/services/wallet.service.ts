import { db } from '../lib/prisma'
import { Prisma, type SavedAddress } from '@prisma/client'
import { redis } from '../lib/redis'
import { releaseLockedAmount } from '../lib/collateral'
import { AppError } from '../lib/errors'
import { idempotencyKeyFor, normalizeIdempotencyKey, withInFlightLock } from '../lib/idempotency'
import { addressKindForNetwork, validateAddressForNetwork } from '../lib/addressValidation'
import { generateOrderRef } from '../lib/hash'
import { getChainByNetworkLabel, isEvmNetwork } from './chainRegistry.service'
import { getOrCreateEvmDepositAddress, getOrCreateAptosDepositAddress } from './depositAddress.service'
import { recordAuditLog } from '../lib/audit'
import { assertFeatureAllowed } from '../lib/tradingHold'
import { assertAddressAllowed } from '../lib/blockedAddresses'
import { logger } from '../lib/logger'
import { assertPayoutsOpen, checkWithdrawalPattern } from '../lib/payoutGuard'
import { getNumberConfig } from './platformFlags.service'
import { assertAddressNotReceiving, planAddressSync } from './savedAddressSync.service'
import { announceTradeAddressChange, tradeAddressAudit } from './tradeAddressChange.service'
import { assessWithdrawalRisk, getWithdrawalTierConfig } from './withdrawal-risk.service'
import { sendWithdrawalEmail, sendWithdrawalConfirmationEmail } from './email.service'
import { env } from '../lib/env'
import { sendWithdrawalOnChain } from '../lib/withdrawal.sender'
import {
  assertWithdrawalNotLocked,
  storeConfirmationTokens,
  consumeConfirmToken,
  consumeCancelToken,
  incrementResendCount,
  MAX_RESENDS,
  cancelExpiredConfirmations,
} from './withdrawal-security.service'

// ─── Wallet ───────────────────────────────────────────────────────────────────

export async function getUserWallets(userId: string) {
  return db.wallet.findMany({ where: { userId } })
}

/**
 * Resolve a deposit address for {userId, coin, network}:
 *   - EVM networks (ERC20/BEP20/POLYGON/ARBITRUM/OPTIMISM/BASE): HD-derived
 *     per-user address (same address shared across all EVM chains).
 *   - Non-EVM networks (TRC20 today, TON/SUI later): legacy shared address
 *     stored in PlatformConfig under `deposit_address_<COIN>_<NETWORK>`.
 *
 * On any misconfiguration we return 503 ("temporarily unavailable") instead of
 * 404 ("not configured") so the UI never reads as a hard "we don't support
 * this" state.
 */
export async function getDepositAddress(userId: string, coin: string, network: string) {
  // Off unless PlatformConfig 'user_deposits_enabled' is exactly 'true'. This only stops handing out
  // addresses: money sent to an address issued earlier is still detected and credited.
  const depositsSwitch = await db.platformConfig.findUnique({ where: { key: 'user_deposits_enabled' } })
  if (depositsSwitch?.value !== 'true') {
    throw new AppError('DEPOSIT_DISABLED', 'Deposits are turned off. RupChain does not need one to trade or buy gas.', 403)
  }

  if (await isEvmNetwork(network)) {
    const chain = await getChainByNetworkLabel(network)
    if (!chain) {
      throw new AppError('UNSUPPORTED_NETWORK', `Network ${network} is not supported`, 400)
    }
    // Validate that the coin is supported on this chain (or is the chain's native asset).
    const isNative = coin.toUpperCase() === chain.nativeSymbol
    const tokenOk = chain.tokens.some((t) => t.symbol === coin.toUpperCase())
    if (!isNative && !tokenOk) {
      throw new AppError(
        'UNSUPPORTED_ASSET',
        `${coin} is not supported on ${chain.name}`,
        400,
      )
    }
    const { address } = await getOrCreateEvmDepositAddress(userId)
    return {
      address,
      coin,
      network,
      chainId: chain.chainId,
      chainName: chain.name,
      minConfirmations: chain.minConfirmations,
      family: 'EVM',
    }
  }

  // Aptos — per-user HD-derived address, exactly like EVM (NEVER a shared
  // platform address). A dedicated indexer poller credits inbound USDT.
  if (network.toUpperCase() === 'APTOS') {
    if (coin.toUpperCase() !== 'USDT') {
      throw new AppError('UNSUPPORTED_ASSET', `${coin} is not supported on Aptos`, 400)
    }
    const { address } = await getOrCreateAptosDepositAddress(userId)
    return {
      address,
      coin,
      network,
      chainName: 'Aptos',
      // Aptos has deterministic BFT finality — a committed, successful tx is
      // final, so deposits credit at 1 confirmation.
      minConfirmations: 1,
      family: 'APTOS' as const,
    }
  }

  // Non-EVM fallback — shared platform address (legacy; TRC20 etc.).
  // The key MUST be lowercased: admin saves under `deposit_address_<coin>_<network>`
  // lowercased (admin.routes.ts), and instant-buy + webhooks read it lowercased too.
  const key = `deposit_address_${coin.toLowerCase()}_${network.toLowerCase()}`
  const config = await db.platformConfig.findUnique({ where: { key } })
  if (!config || !config.value) {
    throw new AppError(
      'DEPOSIT_UNAVAILABLE',
      'Deposit address temporarily unavailable — please retry shortly',
      503,
    )
  }
  return { address: config.value, coin, network, family: 'NON_EVM' as const }
}

// ─── Fees ─────────────────────────────────────────────────────────────────────

/** Most of a coin one withdrawal may take out, rounded down to 8 decimals. 0 for a coin we have no price for. */
export async function getMaxWithdrawalAmount(coin: string, prices?: Record<string, number>): Promise<number> {
  const price = (prices ?? (await getWithdrawalTierConfig(db)).coinPricesUsd)[coin.toUpperCase()] ?? 0
  if (!(price > 0)) return 0
  const maxUsd = await getNumberConfig('withdrawal_max_usd', 3)
  return new Prisma.Decimal(maxUsd).div(price).toDecimalPlaces(8, Prisma.Decimal.ROUND_DOWN).toNumber()
}

export async function getLiveFee(coin: string, network: string) {
  const net = network.toUpperCase()
  const [maxAmount, networkFeeRow, platformFeeRow, gasFeeRow, wdPlatformFeeRow] = await Promise.all([
    getMaxWithdrawalAmount(coin),
    db.platformConfig.findUnique({ where: { key: `network_fee_${coin}_${network}` } }),
    db.platformConfig.findUnique({ where: { key: `platform_fee_${coin}` } }),
    db.platformConfig.findUnique({ where: { key: `withdrawal_gas_fee_${net}` } }),
    db.platformConfig.findUnique({ where: { key: `withdrawal_platform_fee_${net}` } }),
  ])
  // New per-network withdrawal fee keys take precedence; fall back to legacy keys
  const gasFee = gasFeeRow?.value ?? networkFeeRow?.value ?? '0'
  const platformFee = wdPlatformFeeRow?.value ?? platformFeeRow?.value ?? '0'
  return {
    networkFee: gasFee,   // backward-compat alias
    platformFee,
    gasFee,
    coin,
    network,
    maxAmount,
  }
}

export async function getFeeSchedule() {
  const configs = await db.platformConfig.findMany({
    where: {
      OR: [
        { key: { startsWith: 'network_fee_' } },
        { key: { startsWith: 'platform_fee_' } },
      ],
    },
    select: { key: true, value: true },
  })
  return configs
}

// ─── Withdrawals ──────────────────────────────────────────────────────────────

export async function requestWithdrawal(
  userId: string,
  data: {
    coin: string
    network: string
    amount: number
    toAddress: string
    idempotencyKey: string
  },
) {
  // The key is scoped to the user (one account can never replay another's cached
  // withdrawal) and held under an atomic in-flight lock, so two concurrent requests
  // with the same key cannot both pass the check and both debit the wallet.
  const key = normalizeIdempotencyKey(data.idempotencyKey)
  const redisKey = idempotencyKeyFor('withdrawal', userId, key)
  try {
    return await withInFlightLock(redis, redisKey, () =>
      requestWithdrawalLocked(userId, { ...data, idempotencyKey: key }),
    )
  } catch (err) {
    // The client retries a timed-out request with the same key while the first one may still be
    // running. Give the first request a moment to finish and hand back ITS result, so a flaky
    // network produces one withdrawal and one success instead of a confusing 409.
    if (err instanceof AppError && err.code === 'IDEMPOTENCY_IN_PROGRESS') {
      const deadline = Date.now() + 8_000
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250))
        const cached = await redis.get(redisKey)
        if (cached) {
          try {
            return JSON.parse(cached)
          } catch {
            break
          }
        }
      }
    }
    throw err
  }
}

async function requestWithdrawalLocked(
  userId: string,
  data: {
    coin: string
    network: string
    amount: number
    toAddress: string
    idempotencyKey: string
  },
) {
  // Phase 1: hard-block if account is under a security lock
  await assertWithdrawalNotLocked(userId)
  await assertFeatureAllowed(userId, 'withdraw')

  // A real on-chain network needs a well-formed destination. Without this a typo
  // is only discovered after the balance was debited and the broadcast failed.
  if (addressKindForNetwork(data.network) !== 'unknown') {
    const addrCheck = validateAddressForNetwork(data.toAddress, data.network)
    if (!addrCheck.valid) {
      throw new AppError('VALIDATION_ERROR', addrCheck.reason ?? 'Invalid withdrawal address', 400)
    }
  }

  // Idempotency check in Redis (24h TTL)
  const idempKey = idempotencyKeyFor('withdrawal', userId, data.idempotencyKey)
  const existing = await redis.get(idempKey)
  if (existing) {
    try {
      return JSON.parse(existing)
    } catch {
      // fall through to create
    }
  }

  await assertPayoutsOpen('Withdrawals')
  await assertAddressAllowed(data.toAddress, userId, 'A withdrawal')

  // Load tier config — needed for email confirmation setting + address activation check
  const cfg = await getWithdrawalTierConfig(db)

  const maxAmount = await getMaxWithdrawalAmount(data.coin, cfg.coinPricesUsd)
  if (data.amount > maxAmount) {
    throw new AppError('WITHDRAWAL_LIMIT', maxAmount > 0
      ? `The most you can withdraw at a time is ${maxAmount} ${data.coin.toUpperCase()}.`
      : `${data.coin.toUpperCase()} withdrawals need our help. Please contact support.`, 400)
  }

  // Phase 3 pre-flight: block withdrawals to addresses pending activation.
  // This runs before creating email_pending so the user gets an immediate error
  // rather than a confirmation email that will always fail.
  const pendingActivation = await db.trustedWithdrawalAddress.findFirst({
    where: {
      userId,
      address: data.toAddress,
      removedAt: null,
      activatesAt: { gt: new Date() },
    },
  })
  if (pendingActivation) {
    throw new AppError(
      'ADDRESS_PENDING_ACTIVATION',
      `This address is in its ${cfg.addressActivationHours}h activation period. It will be ready to use at ${pendingActivation.activatesAt.toISOString()}.`,
      403,
    )
  }

  // Read withdrawal fees from PlatformConfig (new per-network keys take precedence over legacy)
  const net = data.network.toUpperCase()
  const [gasFeeConfig, platformFeeConfig, legacyFeeConfig] = await Promise.all([
    db.platformConfig.findUnique({ where: { key: `withdrawal_gas_fee_${net}` } }),
    db.platformConfig.findUnique({ where: { key: `withdrawal_platform_fee_${net}` } }),
    db.platformConfig.findUnique({ where: { key: `network_fee_${data.coin}_${data.network}` } }),
  ])
  const gasFee = parseFloat(gasFeeConfig?.value ?? legacyFeeConfig?.value ?? '0')
  const platformFee = parseFloat(platformFeeConfig?.value ?? '0')
  if (!Number.isFinite(gasFee) || !Number.isFinite(platformFee) || gasFee < 0 || platformFee < 0) {
    // A corrupted fee setting must stop the withdrawal, not silently charge NaN or 0.
    throw new AppError('FEE_UNAVAILABLE', 'Withdrawal fee is temporarily unavailable', 503)
  }
  // Add in Decimal space so 0.1 + 0.2 style float artefacts never reach the ledger.
  const fee = new Prisma.Decimal(gasFee).add(platformFee).toNumber()

  // Determine USD value to decide whether to skip email confirmation
  const coinPrice = cfg.coinPricesUsd[data.coin.toUpperCase()] ?? 0
  const amountUsd = coinPrice > 0 ? data.amount * coinPrice : 999999
  const isSmallAmount = coinPrice > 0 && amountUsd < cfg.tier1MaxUsd

  // Sub-$100: skip email confirmation. Sent immediately only when auto-approve is on; otherwise it
  // waits for an admin like any other withdrawal.
  if (isSmallAmount) {
    const autoSend = cfg.autoApproveEnabled
    const tier = autoSend ? 1 : 2
    const totalDeduct = new Prisma.Decimal(data.amount).add(fee)
    const result = await db.$transaction(async (tx) => {
      const wallets = await tx.$queryRaw<
        Array<{ id: string; balance: string; lockedBalance: string }>
      >`
        SELECT id, balance, "lockedBalance"
        FROM "Wallet"
        WHERE "userId" = ${userId} AND coin = ${data.coin} AND network = ${data.network}
        FOR UPDATE
      `
      const w = wallets[0]
      if (!w) throw new AppError('NOT_FOUND', 'Wallet not found', 404)

      // Compare in Decimal space — never coerce money to IEEE-754 float.
      const available = new Prisma.Decimal(w.balance).sub(w.lockedBalance)
      if (available.lt(totalDeduct)) {
        throw new AppError('INSUFFICIENT_BALANCE', 'Insufficient balance', 400)
      }

      await tx.wallet.update({
        where: { id: w.id },
        data: { balance: { decrement: totalDeduct } },
      })

      const orderRef = generateOrderRef('WDR')
      const withdrawal = await tx.withdrawal.create({
        data: {
          orderRef,
          userId,
          coin: data.coin,
          network: data.network,
          amount: data.amount,
          fee,
          toAddress: data.toAddress,
          status: autoSend ? 'auto_approved' : 'pending',
          tier,
          riskScore: 0,
          riskFlags: [],
          amountUsd,
        },
      })

      await tx.transaction.create({
        data: {
          walletId: w.id,
          type: 'withdrawal',
          amount: data.amount,
          fee,
          status: 'pending',
          metadata: {
            withdrawalId: withdrawal.id,
            orderRef,
            toAddress: data.toAddress,
            network: data.network,
            coin: data.coin,
            tier,
          } as Prisma.InputJsonValue,
        },
      })

      return withdrawal
    })

    await redis.set(idempKey, JSON.stringify(result), 'EX', 86400)
    void recordAuditLog(userId, autoSend ? 'WITHDRAWAL_AUTO_APPROVED' : 'WITHDRAWAL_REQUESTED', 'Withdrawal', result.id, {
      coin: data.coin,
      network: data.network,
      amount: data.amount,
      fee,
      toAddress: data.toAddress,
      orderRef: result.orderRef,
      amountUsd,
    })
    if (!autoSend) {
      await checkWithdrawalPattern()
      void db.user
        .findUnique({ where: { id: userId }, select: { email: true } })
        .then((u) => u?.email
          ? sendWithdrawalEmail('requested', u.email, { amount: data.amount.toString(), coin: data.coin })
          : undefined)
        .catch(() => {})
      return result
    }
    // Fire-and-forget: broadcast the on-chain transaction from the hot wallet.
    // On failure the withdrawal stays auto_approved and an admin alert is sent.
    // The sender runs the pause, blocked address and pattern checks itself, and moves the row to
    // review when one fails, so the recovery job goes through the same gate.
    void sendWithdrawalOnChain({
      id: result.id,
      userId,
      coin: data.coin,
      network: data.network,
      amount: data.amount,
      fee,
      toAddress: data.toAddress,
    }).catch((err: unknown) => logger.error({ err, withdrawalId: result.id }, 'withdrawal not sent, the recovery job will try again'))
    return result
  }

  // $100+: email confirmation required before admin review
  if (cfg.emailConfirmationEnabled) {
    // The balance is only deducted once the email link is clicked, but a request the wallet
    // cannot cover must be refused now: otherwise anyone can file a $1,000 request from an
    // empty wallet and it sits in the queue as if it were real. confirmWithdrawal re-checks
    // under a row lock, so this early check never replaces the authoritative one.
    const wallet = await db.wallet.findUnique({
      where: { userId_coin_network: { userId, coin: data.coin, network: data.network } },
      select: { balance: true, lockedBalance: true },
    })
    const needed = new Prisma.Decimal(data.amount).add(fee)
    if (!wallet || new Prisma.Decimal(wallet.balance).sub(wallet.lockedBalance).lt(needed)) {
      throw new AppError('INSUFFICIENT_BALANCE', 'Insufficient balance', 400)
    }

    const orderRef = generateOrderRef('WDR')
    const withdrawal = await db.withdrawal.create({
      data: {
        orderRef,
        userId,
        coin: data.coin,
        network: data.network,
        amount: data.amount,
        fee,
        toAddress: data.toAddress,
        status: 'email_pending',
        // tier/riskScore/riskFlags will be populated on confirmation
        tier: 3,
        confirmationChannel: 'email',
        confirmationSentAt: new Date(),
      },
    })

    // Store confirmation tokens in Redis
    const ttlSecs = cfg.emailConfirmationTtlMins * 60
    const { confirmToken, cancelToken } = await storeConfirmationTokens(withdrawal.id, ttlSecs)

    // Cache idempotency result pointing to this email_pending withdrawal
    await redis.set(idempKey, JSON.stringify(withdrawal), 'EX', 86400)

    // Send confirmation email — fire-and-forget but log errors
    void db.user
      .findUnique({ where: { id: userId }, select: { email: true } })
      .then((u) => {
        if (!u?.email) return
        const confirmUrl = `${env.FRONTEND_URL}/confirm-withdrawal?wid=${withdrawal.id}&token=${confirmToken}`
        const cancelUrl = `${env.FRONTEND_URL}/confirm-withdrawal?wid=${withdrawal.id}&cancel=${cancelToken}`
        return sendWithdrawalConfirmationEmail(u.email, {
          amount: data.amount.toString(),
          coin: data.coin,
          network: data.network,
          toAddress: data.toAddress,
          confirmUrl,
          cancelUrl,
          expiresInMins: cfg.emailConfirmationTtlMins,
          userId,
        })
      })
      .catch(() => {})

    void recordAuditLog(userId, 'WITHDRAWAL_CONFIRMATION_SENT', 'Withdrawal', withdrawal.id, {
      coin: data.coin,
      network: data.network,
      amount: data.amount,
      fee,
      toAddress: data.toAddress,
      orderRef,
      ttlMins: cfg.emailConfirmationTtlMins,
    })

    return withdrawal
  }

  // ── Legacy path (emailConfirmationEnabled = false) ──────────────────────────
  // Risk assessment (runs outside transaction — read-only queries)
  const risk = await assessWithdrawalRisk(userId, data.amount, data.coin, data.toAddress, db, cfg)
  const initialStatus = deriveInitialStatus(risk)
  const totalDeduct = new Prisma.Decimal(data.amount).add(fee)

  const result = await db.$transaction(async (tx) => {
    const wallets = await tx.$queryRaw<
      Array<{ id: string; balance: string; lockedBalance: string }>
    >`
      SELECT id, balance, "lockedBalance"
      FROM "Wallet"
      WHERE "userId" = ${userId} AND coin = ${data.coin} AND network = ${data.network}
      FOR UPDATE
    `
    const w = wallets[0]
    if (!w) throw new AppError('NOT_FOUND', 'Wallet not found', 404)

    // Compare in Decimal space — never coerce money to IEEE-754 float.
    const available = new Prisma.Decimal(w.balance).sub(w.lockedBalance)
    if (available.lt(totalDeduct)) {
      throw new AppError('INSUFFICIENT_BALANCE', 'Insufficient balance', 400)
    }

    await tx.wallet.update({
      where: { id: w.id },
      data: { balance: { decrement: totalDeduct } },
    })

    const orderRef = generateOrderRef('WDR')
    const withdrawal = await tx.withdrawal.create({
      data: {
        orderRef,
        userId,
        coin: data.coin,
        network: data.network,
        amount: data.amount,
        fee,
        toAddress: data.toAddress,
        status: initialStatus,
        tier: risk.tier,
        riskScore: risk.riskScore,
        riskFlags: risk.riskFlags,
        ...(risk.amountUsd > 0 ? { amountUsd: risk.amountUsd } : {}),
      },
    })

    await tx.transaction.create({
      data: {
        walletId: w.id,
        type: 'withdrawal',
        amount: data.amount,
        fee,
        status: 'pending',
        metadata: {
          withdrawalId: withdrawal.id,
          orderRef,
          toAddress: data.toAddress,
          network: data.network,
          coin: data.coin,
          tier: risk.tier,
        } as Prisma.InputJsonValue,
      },
    })

    return withdrawal
  })

  await redis.set(idempKey, JSON.stringify(result), 'EX', 86400)

  void recordAuditLog(userId, 'WITHDRAWAL_REQUESTED', 'Withdrawal', result.id, {
    coin: data.coin,
    network: data.network,
    amount: data.amount,
    fee,
    toAddress: data.toAddress,
    orderRef: result.orderRef,
    tier: risk.tier,
    riskScore: risk.riskScore,
    riskFlags: risk.riskFlags,
    initialStatus,
  })
  await checkWithdrawalPattern()

  void db.user
    .findUnique({ where: { id: userId }, select: { email: true } })
    .then((u) => {
      if (!u?.email) return
      return sendWithdrawalEmail('requested', u.email, {
        amount: data.amount.toString(),
        coin: data.coin,
      })
    })
    .catch(() => {})

  return result
}

// ─── Confirm a withdrawal (Phase 2) ───────────────────────────────────────────

export async function confirmWithdrawal(
  withdrawalId: string,
  userId: string,
  rawToken: string,
) {
  // A limit added after the request was made must still stop the withdrawal.
  await assertFeatureAllowed(userId, 'withdraw')
  await assertPayoutsOpen('Withdrawals')

  // Verify and consume the token (replay-safe)
  const valid = await consumeConfirmToken(withdrawalId, rawToken)
  if (!valid) {
    throw new AppError('INVALID_TOKEN', 'Confirmation link is invalid or has expired', 400)
  }

  // Reload withdrawal — must still be email_pending and belong to this user
  const wd = await db.withdrawal.findUnique({ where: { id: withdrawalId } })
  if (!wd) throw new AppError('NOT_FOUND', 'Withdrawal not found', 404)
  if (wd.userId !== userId) throw new AppError('FORBIDDEN', 'Forbidden', 403)
  if (wd.status !== 'email_pending') {
    throw new AppError(
      'INVALID_STATUS',
      `Withdrawal cannot be confirmed (current status: ${wd.status})`,
      409,
    )
  }

  // The address may have been blocked after the request was made.
  await assertAddressAllowed(wd.toAddress, userId, `Withdrawal ${wd.orderRef ?? wd.id}`)

  // Run risk assessment now that the user has confirmed intent
  const risk = await assessWithdrawalRisk(
    userId,
    parseFloat(wd.amount.toString()),
    wd.coin,
    wd.toAddress,
    db,
  )
  const initialStatus = deriveInitialStatus(risk)
  const fee = parseFloat(wd.fee.toString())
  const amount = parseFloat(wd.amount.toString())
  const totalDeduct = new Prisma.Decimal(wd.amount).add(wd.fee)

  const updated = await db.$transaction(async (tx) => {
    // SELECT FOR UPDATE — deduct balance atomically
    const wallets = await tx.$queryRaw<
      Array<{ id: string; balance: string; lockedBalance: string }>
    >`
      SELECT id, balance, "lockedBalance"
      FROM "Wallet"
      WHERE "userId" = ${userId} AND coin = ${wd.coin} AND network = ${wd.network}
      FOR UPDATE
    `
    const w = wallets[0]
    if (!w) throw new AppError('NOT_FOUND', 'Wallet not found', 404)

    // Compare in Decimal space — never coerce money to IEEE-754 float.
    const available = new Prisma.Decimal(w.balance).sub(w.lockedBalance)
    if (available.lt(totalDeduct)) {
      throw new AppError('INSUFFICIENT_BALANCE', 'Insufficient balance', 400)
    }

    await tx.wallet.update({
      where: { id: w.id },
      data: { balance: { decrement: totalDeduct } },
    })

    // Optimistic lock: only flip if still email_pending.
    // Guards against an admin cancelling the withdrawal between the status
    // check above and this update.
    const flipped = await tx.withdrawal.updateMany({
      where: { id: withdrawalId, status: 'email_pending' },
      data: {
        status: initialStatus,
        tier: risk.tier,
        riskScore: risk.riskScore,
        riskFlags: risk.riskFlags,
        ...(risk.amountUsd > 0 ? { amountUsd: risk.amountUsd } : {}),
      },
    })
    if (flipped.count === 0) {
      // Withdrawal was cancelled or already confirmed by another request
      throw new AppError('CONFLICT', 'Withdrawal is no longer pending confirmation', 409)
    }
    const withdrawal = await tx.withdrawal.findUniqueOrThrow({ where: { id: withdrawalId } })

    // Pending transaction row so user sees it immediately in history
    await tx.transaction.create({
      data: {
        walletId: w.id,
        type: 'withdrawal',
        amount,
        fee,
        status: 'pending',
        metadata: {
          withdrawalId: withdrawal.id,
          orderRef: wd.orderRef,
          toAddress: wd.toAddress,
          network: wd.network,
          coin: wd.coin,
          tier: risk.tier,
        } as Prisma.InputJsonValue,
      },
    })

    return withdrawal
  })

  void recordAuditLog(userId, 'WITHDRAWAL_CONFIRMED', 'Withdrawal', withdrawalId, {
    coin: wd.coin,
    network: wd.network,
    amount,
    fee,
    toAddress: wd.toAddress,
    orderRef: wd.orderRef,
    tier: risk.tier,
    riskScore: risk.riskScore,
    riskFlags: risk.riskFlags,
    initialStatus,
  })
  await checkWithdrawalPattern()

  // Update lastUsedAt on the trusted address if it exists
  void db.trustedWithdrawalAddress
    .updateMany({
      where: { userId, address: wd.toAddress, removedAt: null },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {})

  // Notify user — fire-and-forget
  void db.user
    .findUnique({ where: { id: userId }, select: { email: true } })
    .then((u) => {
      if (!u?.email) return
      return sendWithdrawalEmail('requested', u.email, {
        amount: amount.toString(),
        coin: wd.coin,
      })
    })
    .catch(() => {})

  return updated
}

// ─── Cancel a withdrawal via email cancel link ────────────────────────────────

export async function cancelWithdrawalByToken(
  withdrawalId: string,
  userId: string,
  rawCancelToken: string,
) {
  const valid = await consumeCancelToken(withdrawalId, rawCancelToken)
  if (!valid) {
    throw new AppError('INVALID_TOKEN', 'Cancel link is invalid or has expired', 400)
  }

  const wd = await db.withdrawal.findUnique({ where: { id: withdrawalId } })
  if (!wd) throw new AppError('NOT_FOUND', 'Withdrawal not found', 404)
  if (wd.userId !== userId) throw new AppError('FORBIDDEN', 'Forbidden', 403)
  if (wd.status !== 'email_pending') {
    // Already cancelled or confirmed — idempotent, just return
    return wd
  }

  const updated = await db.withdrawal.update({
    where: { id: withdrawalId },
    data: { status: 'cancelled' },
  })

  void recordAuditLog(userId, 'WITHDRAWAL_CANCELLED_BY_USER', 'Withdrawal', withdrawalId, {
    orderRef: wd.orderRef,
    reason: 'user_cancelled_via_email_link',
  })

  return updated
}

// ─── Resend confirmation email ────────────────────────────────────────────────

export async function resendWithdrawalConfirmation(withdrawalId: string, userId: string) {
  const wd = await db.withdrawal.findUnique({ where: { id: withdrawalId } })
  if (!wd) throw new AppError('NOT_FOUND', 'Withdrawal not found', 404)
  if (wd.userId !== userId) throw new AppError('FORBIDDEN', 'Forbidden', 403)
  if (wd.status !== 'email_pending') {
    throw new AppError(
      'INVALID_STATUS',
      `Cannot resend confirmation for withdrawal in status: ${wd.status}`,
      400,
    )
  }

  const count = await incrementResendCount(withdrawalId)
  if (count > MAX_RESENDS) {
    throw new AppError(
      'RESEND_LIMIT',
      `Maximum ${MAX_RESENDS} resend attempts reached. Please wait and try again.`,
      429,
    )
  }

  const cfg = await getWithdrawalTierConfig(db)
  const ttlSecs = cfg.emailConfirmationTtlMins * 60

  // Rotate tokens — old links are invalidated
  const { confirmToken, cancelToken } = await storeConfirmationTokens(withdrawalId, ttlSecs)

  await db.withdrawal.update({
    where: { id: withdrawalId },
    data: { confirmationSentAt: new Date() },
  })

  void db.user
    .findUnique({ where: { id: userId }, select: { email: true } })
    .then((u) => {
      if (!u?.email) return
      const confirmUrl = `${env.FRONTEND_URL}/confirm-withdrawal?wid=${withdrawalId}&token=${confirmToken}`
      const cancelUrl = `${env.FRONTEND_URL}/confirm-withdrawal?wid=${withdrawalId}&cancel=${cancelToken}`
      return sendWithdrawalConfirmationEmail(u.email, {
        amount: wd.amount.toString(),
        coin: wd.coin,
        network: wd.network,
        toAddress: wd.toAddress,
        confirmUrl,
        cancelUrl,
        expiresInMins: cfg.emailConfirmationTtlMins,
        userId,
      })
    })
    .catch(() => {})

  return { resendCount: count, maxResends: MAX_RESENDS }
}

function deriveInitialStatus(
  risk: import('./withdrawal-risk.service').RiskAssessment,
): import('@prisma/client').WithdrawalStatus {
  if (risk.requiresHold) return 'on_hold'
  // Tier 1 with no flags and auto-approve enabled → skip admin queue entirely
  if (risk.tier === 1) return 'auto_approved'
  return 'pending'
}

export async function getUserWithdrawals(userId: string, params: { page: number; limit: number }) {
  // Lazily cancel email_pending withdrawals whose confirmation window expired
  const cfg = await getWithdrawalTierConfig(db)
  await cancelExpiredConfirmations(userId, cfg.emailConfirmationTtlMins)

  const skip = (params.page - 1) * params.limit
  const [items, total] = await Promise.all([
    db.withdrawal.findMany({
      where: { userId },
      skip,
      take: params.limit,
      orderBy: { createdAt: 'desc' },
    }),
    db.withdrawal.count({ where: { userId } }),
  ])
  return { items, total, page: params.page, limit: params.limit }
}

// ─── Trusted Withdrawal Addresses (Phase 3) ───────────────────────────────────

export async function getTrustedAddresses(userId: string) {
  return db.trustedWithdrawalAddress.findMany({
    where: { userId, removedAt: null },
    orderBy: { addedAt: 'desc' },
  })
}

export async function addTrustedAddress(
  userId: string,
  data: { coin: string; network: string; address: string; label: string },
) {
  const cfg = await getWithdrawalTierConfig(db)
  const activatesAt = new Date(Date.now() + cfg.addressActivationHours * 60 * 60 * 1000)

  // Normalize coin and network to uppercase so the unique constraint is consistent
  const coin = data.coin.toUpperCase()
  const network = data.network.toUpperCase()
  const normalized = { ...data, coin, network }

  // Upsert: if the address was previously soft-deleted, restore it with a new activation period
  const existing = await db.trustedWithdrawalAddress.findFirst({
    where: { userId, coin, network, address: data.address },
  })

  if (existing) {
    if (!existing.removedAt) {
      throw new AppError('CONFLICT', 'This address is already in your trusted list', 409)
    }
    const restored = await db.trustedWithdrawalAddress.update({
      where: { id: existing.id },
      data: {
        label: normalized.label,
        activatesAt,
        addedAt: new Date(),
        removedAt: null,
        lastUsedAt: null,
      },
    })
    void recordAuditLog(userId, 'TRUSTED_ADDRESS_RESTORED', 'TrustedWithdrawalAddress', restored.id, {
      coin,
      network,
      address: data.address,
      label: normalized.label,
      activatesAt: activatesAt.toISOString(),
    })
    return restored
  }

  const trusted = await db.trustedWithdrawalAddress.create({
    data: {
      userId,
      coin,
      network,
      address: data.address,
      label: normalized.label,
      activatesAt,
    },
  })

  void recordAuditLog(userId, 'TRUSTED_ADDRESS_ADDED', 'TrustedWithdrawalAddress', trusted.id, {
    coin,
    network,
    address: data.address,
    label: normalized.label,
    activatesAt: activatesAt.toISOString(),
    activationHours: cfg.addressActivationHours,
  })

  return trusted
}

export async function removeTrustedAddress(userId: string, id: string) {
  const addr = await db.trustedWithdrawalAddress.findFirst({
    where: { id, userId, removedAt: null },
  })
  if (!addr) throw new AppError('NOT_FOUND', 'Trusted address not found', 404)

  const updated = await db.trustedWithdrawalAddress.update({
    where: { id },
    data: { removedAt: new Date() },
  })

  void recordAuditLog(userId, 'TRUSTED_ADDRESS_REMOVED', 'TrustedWithdrawalAddress', id, {
    coin: addr.coin,
    network: addr.network,
    address: addr.address,
  })

  return updated
}

// ─── Collateral ───────────────────────────────────────────────────────────────

export async function lockCollateral(userId: string, data: { coin: string; amount: number }) {
  return db.$transaction(async (tx) => {
    const wallets = await tx.$queryRaw<
      Array<{ id: string; balance: string; lockedBalance: string }>
    >`
      SELECT id, balance, "lockedBalance"
      FROM "Wallet"
      WHERE "userId" = ${userId} AND coin = ${data.coin}
      FOR UPDATE
    `
    if (wallets.length === 0) throw new AppError('NOT_FOUND', 'Wallet not found', 404)

    // A coin can sit in wallets on more than one network: use one that covers the amount.
    const w = wallets.find((x) => new Prisma.Decimal(x.balance).sub(x.lockedBalance).gte(data.amount))
    if (!w) {
      throw new AppError('INSUFFICIENT_BALANCE', 'Insufficient balance for collateral', 400)
    }

    await tx.wallet.update({
      where: { id: w.id },
      data: { lockedBalance: { increment: data.amount } },
    })

    const lock = await tx.collateralLock.create({
      data: {
        userId,
        coin: data.coin,
        walletId: w.id,
        amount: data.amount,
        status: 'locked',
        lockedAt: new Date(),
      },
    })
    return lock
  })
}

export async function unlockCollateral(userId: string, lockId: string) {
  // Block unlock if user has active sell trades
  const activeTrades = await db.trade.count({
    where: {
      sellerId: userId,
      status: {
        in: ['payment_pending', 'payment_uploaded', 'payment_confirmed', 'crypto_sent'],
      },
    },
  })
  if (activeTrades > 0) {
    throw new AppError('ACTIVE_TRADES', 'Cannot unlock collateral while you have active trades', 400)
  }

  return db.$transaction(async (tx) => {
    // Claim the lock atomically: the status filter makes this a compare-and-set, so two
    // concurrent unlock requests cannot both pass and both release the same amount (the old
    // read-then-decrement let the second one free funds that other locks still hold).
    const claimed = await tx.collateralLock.updateMany({
      where: { id: lockId, userId, status: 'locked' },
      data: { status: 'unlocked', unlockedAt: new Date() },
    })
    if (claimed.count === 0) throw new AppError('NOT_FOUND', 'Active collateral lock not found', 404)

    const lock = await tx.collateralLock.findUniqueOrThrow({ where: { id: lockId } })
    await releaseLockedAmount(tx, lock)
    return lock
  })
}

export async function getCollateralStatus(userId: string) {
  const activeTrades = await db.trade.count({
    where: {
      sellerId: userId,
      status: {
        in: ['payment_pending', 'payment_uploaded', 'payment_confirmed', 'crypto_sent'],
      },
    },
  })
  const lock = await db.collateralLock.findFirst({ where: { userId, status: 'locked' } })
  return {
    locked: !!lock,
    amount: lock ? Number(lock.amount) : 0,
    lockId: lock?.id ?? null,
    coin: lock?.coin ?? null,
    canUnlock: activeTrades === 0,
    activeTradesCount: activeTrades,
  }
}

// ─── Payment Methods ──────────────────────────────────────────────────────────

export async function getPaymentMethods(userId: string, opts?: { includeHidden?: boolean }) {
  return db.paymentMethod.findMany({
    where: { userId, isActive: true, ...(opts?.includeHidden ? {} : { hidden: false }) },
    orderBy: { createdAt: 'desc' },
  })
}

export async function addPaymentMethod(
  userId: string,
  data: {
    type: string
    displayName: string
    accountName: string
    mobileNumber?: string
    bankName?: string
    ibanNumber?: string
    accountNumber?: string
  },
) {
  return db.paymentMethod.create({
    data: {
      userId,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type: data.type as any,
      displayName: data.displayName,
      accountName: data.accountName,
      mobileNumber: data.mobileNumber ?? null,
      bankName: data.bankName ?? null,
      ibanNumber: data.ibanNumber ?? null,
      accountNumber: data.accountNumber ?? null,
      isActive: true,
    },
  })
}

export async function deletePaymentMethod(userId: string, id: string) {
  const pm = await db.paymentMethod.findFirst({ where: { id, userId } })
  if (!pm) throw new AppError('NOT_FOUND', 'Payment method not found', 404)
  void recordAuditLog(userId, 'PAYMENT_METHOD_REMOVED', 'PaymentMethod', id, {
    type: pm.type, accountName: pm.accountName, bankName: pm.bankName,
    accountNumber: pm.accountNumber, mobileNumber: pm.mobileNumber, ibanNumber: pm.ibanNumber,
  })
  // shared=false so a removed method can never reappear on the owner's public payment page.
  return db.paymentMethod.update({ where: { id }, data: { isActive: false, shared: false } })
}

// ─── Saved Addresses ──────────────────────────────────────────────────────────

export async function getSavedAddresses(userId: string, opts?: { includeHidden?: boolean }) {
  return db.savedAddress.findMany({
    where: { userId, ...(opts?.includeHidden ? {} : { hidden: false }) },
  })
}

/** Save the address with everything that follows it, then tell the other side of each open trade it affects. */
async function saveWithSync(
  userId: string,
  next: string,
  save: Prisma.PrismaPromise<SavedAddress>,
  sync: Awaited<ReturnType<typeof planAddressSync>>,
) {
  const moves = sync.trades.flatMap((t) => (t.move ? [t.move] : []))
  const [saved, ...rest] = await db.$transaction([save, ...moves, ...sync.writes, ...tradeAddressAudit(userId, next, sync.trades)])
  const moved = rest.slice(0, moves.length) as Prisma.BatchPayload[]
  let i = 0
  let updatedTrades = 0
  for (const t of sync.trades) {
    // A count of 0 means the sender pressed "sending" in the same moment: treat it as already being sent.
    const didMove = !!t.move && moved[i++]!.count > 0
    if (didMove) updatedTrades++
    await announceTradeAddressChange(userId, next, t, didMove)
  }
  return { saved: saved as SavedAddress, updatedTrades, warnedTrades: sync.trades.length - updatedTrades }
}

// Edit a saved delivery address (label / address). The owner's live listings and open bids that use the old
// address move to the new one in the same transaction. Audited.
export async function updateSavedAddress(
  userId: string,
  id: string,
  data: { label?: string | undefined; address?: string | undefined },
) {
  const addr = await db.savedAddress.findFirst({ where: { id, userId } })
  if (!addr) throw new AppError('NOT_FOUND', 'Address not found', 404)
  const next = {
    label: data.label?.trim() || addr.label,
    address: data.address?.trim() || addr.address,
  }
  // This address is copied into live listings, so it gets the same check as when it was added. Community
  // token addresses are checked per listing in planAddressSync.
  if (next.address !== addr.address && addr.network !== 'CTM') {
    const check = validateAddressForNetwork(next.address, addr.network)
    if (!check.valid) throw new AppError('VALIDATION_ERROR', check.reason ?? 'Invalid address for this network', 400)
  }
  const sync = await planAddressSync(userId, addr, next.address)
  const { saved: updated, updatedTrades, warnedTrades } = await saveWithSync(userId, next.address, db.savedAddress.update({ where: { id }, data: next }), sync)
  void recordAuditLog(userId, 'SAVED_ADDRESS_EDITED', 'SavedAddress', id, {
    coin: addr.coin, network: addr.network,
    before: { label: addr.label, address: addr.address },
    after: next,
    updatedListings: sync.listings, updatedBids: sync.bids, updatedTrades, warnedTrades,
  })
  return { ...updated, updatedListings: sync.listings, updatedBids: sync.bids, updatedTrades, warnedTrades }
}

export async function setSavedAddressHidden(userId: string, id: string, hidden: boolean) {
  const addr = await db.savedAddress.findFirst({ where: { id, userId } })
  if (!addr) throw new AppError('NOT_FOUND', 'Address not found', 404)
  const updated = await db.savedAddress.update({ where: { id }, data: { hidden } })
  void recordAuditLog(userId, hidden ? 'SAVED_ADDRESS_HIDDEN' : 'SAVED_ADDRESS_UNHIDDEN', 'SavedAddress', id, {
    coin: addr.coin, network: addr.network, label: addr.label,
  })
  return updated
}

export async function addSavedAddress(
  userId: string,
  data: { coin: string; network: string; address: string; label: string },
) {
  const sync = await planAddressSync(userId, data, data.address)
  const { saved, updatedTrades, warnedTrades } = await saveWithSync(userId, data.address, db.savedAddress.create({ data: { userId, ...data } }), sync)
  // Audit trail: keep a record of every delivery-address change for admin history.
  void recordAuditLog(userId, 'SAVED_ADDRESS_ADDED', 'SavedAddress', saved.id, {
    coin: saved.coin, network: saved.network, label: saved.label, address: saved.address,
    updatedListings: sync.listings, updatedBids: sync.bids, updatedTrades, warnedTrades,
  })
  return { ...saved, updatedListings: sync.listings, updatedBids: sync.bids, updatedTrades, warnedTrades }
}

export async function deleteSavedAddress(userId: string, id: string) {
  const addr = await db.savedAddress.findFirst({ where: { id, userId } })
  if (!addr) throw new AppError('NOT_FOUND', 'Address not found', 404)
  await assertAddressNotReceiving(userId, addr)
  // Capture the address details before the hard delete so the change history
  // survives in the audit log even though the row itself is removed.
  void recordAuditLog(userId, 'SAVED_ADDRESS_REMOVED', 'SavedAddress', id, {
    coin: addr.coin, network: addr.network, label: addr.label, address: addr.address,
  })
  return db.savedAddress.delete({ where: { id } })
}
