-- Remember which wallet a collateral lock sits in, so releasing it frees that wallet only. Additive.
ALTER TABLE "CollateralLock" ADD COLUMN "walletId" TEXT;
