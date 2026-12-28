-- Result of the one-time on-chain check of a wallet activity row (additive, all nullable or defaulted).
ALTER TABLE "GasLedgerEntry" ADD COLUMN     "chainStatus" TEXT,
ADD COLUMN     "chainNote" VARCHAR(400),
ADD COLUMN     "chainCheckedAt" TIMESTAMP(3),
ADD COLUMN     "chainAttempts" INTEGER NOT NULL DEFAULT 0;

-- "RupChain Official" inbox: one stored announcement read by everyone, plus when each user last opened it.
ALTER TABLE "Announcement" ADD COLUMN     "allowReplies" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN     "officialInboxSeenAt" TIMESTAMP(3);

-- Extra Telegram accounts of a staff member (alerts, gas buttons and Mini App sign-in).
CREATE TABLE "StaffTelegram" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramId" BIGINT NOT NULL,
    "username" TEXT,
    "blockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffTelegram_pkey" PRIMARY KEY ("id")
);

-- Extra addresses that receive admin alert emails. They cannot be used to sign in.
CREATE TABLE "StaffAlertEmail" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffAlertEmail_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffTelegram_telegramId_key" ON "StaffTelegram"("telegramId");
CREATE INDEX "StaffTelegram_userId_idx" ON "StaffTelegram"("userId");
CREATE UNIQUE INDEX "StaffAlertEmail_userId_email_key" ON "StaffAlertEmail"("userId", "email");

ALTER TABLE "StaffTelegram" ADD CONSTRAINT "StaffTelegram_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAlertEmail" ADD CONSTRAINT "StaffAlertEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
