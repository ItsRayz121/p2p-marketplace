-- Per-feature account restrictions set by admins (post_ads, trade, withdraw).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictedFeatures" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictionReason" VARCHAR(1000);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictedBy" TEXT;
