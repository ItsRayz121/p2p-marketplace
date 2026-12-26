-- New accounts were given an empty USDT wallet labelled TRC20, a network RupChain neither shows nor pays out on.
-- Earnings were credited there and stayed invisible. Relabel those wallets BEP20, the payout network. Balances and
-- history (Transaction.walletId) are untouched. Skipped: accounts that already have a BEP20 USDT wallet, and any
-- with a TRC20 withdrawal still open (its refund looks the wallet up by network), or with real on-chain Tron
-- history (its explorer links take the network from the wallet).
UPDATE "Wallet" w
SET "network" = 'BEP20'
WHERE w."coin" = 'USDT'
  AND w."network" = 'TRC20'
  AND NOT EXISTS (
    SELECT 1 FROM "Wallet" b WHERE b."userId" = w."userId" AND b."coin" = 'USDT' AND b."network" = 'BEP20'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Transaction" t WHERE t."walletId" = w."id" AND t."txHash" IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Withdrawal" d
    WHERE d."userId" = w."userId" AND d."coin" = 'USDT' AND d."network" = 'TRC20'
      AND d."status"::text NOT IN ('completed', 'cancelled', 'rejected')
  );
