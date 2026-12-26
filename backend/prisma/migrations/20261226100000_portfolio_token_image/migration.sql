-- Portfolio: an optional image for a token the user added, and when its details were shared with RupChain (additive).
-- Existing rows keep sharedAt NULL: they were added under the promise that nothing is shared.
ALTER TABLE "PortfolioAsset" ADD COLUMN     "logoUrl" VARCHAR(500),
ADD COLUMN     "sharedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "PortfolioAsset_sharedAt_idx" ON "PortfolioAsset"("sharedAt");
