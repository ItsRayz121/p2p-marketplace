-- Channels the user does not want in their list. A hidden one they never joined is not offered again.
ALTER TABLE "User" ADD COLUMN "hiddenChannelIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
