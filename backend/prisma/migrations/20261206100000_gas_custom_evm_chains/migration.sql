-- Admin-added EVM gas chains (no code change per chain).
--
-- 1) The fixed "GasChain" enum is replaced by TEXT on every gas table, so an order,
--    hot wallet, ledger row or refill row can carry the slug of a chain an admin
--    added at runtime (e.g. 'PHAROS'). Existing values are kept as-is
--    ('TRON', 'BSC', 'ETH', ...) — this is an in-place type change, no data moves.
-- 2) GasChainConfig gains the EIP-155 chain id and native decimals needed to build
--    the chain definition at runtime.

ALTER TABLE "GasFeeOrder"          ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasHotWallet"         ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasTreasuryWallet"    ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasLedgerEntry"       ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasRefillThreshold"   ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasRefillRequest"     ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;
ALTER TABLE "GasReconciliationRun" ALTER COLUMN "chain" TYPE TEXT USING "chain"::text;

DROP TYPE "GasChain";

ALTER TABLE "GasChainConfig" ADD COLUMN "evmChainId" INTEGER;
ALTER TABLE "GasChainConfig" ADD COLUMN "nativeDecimals" INTEGER NOT NULL DEFAULT 18;
