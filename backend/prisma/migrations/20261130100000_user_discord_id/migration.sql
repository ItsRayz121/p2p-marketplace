-- Discord sign-in: one nullable, unique provider id per user.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "discordId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "User_discordId_key" ON "User"("discordId");
