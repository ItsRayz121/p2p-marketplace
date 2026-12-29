-- Custom gas requests: who asked (when signed in) and the last reply sent to them in Support chat.
ALTER TABLE "GasCustomRequest" ADD COLUMN "userId" TEXT;
ALTER TABLE "GasCustomRequest" ADD COLUMN "userReply" TEXT;
ALTER TABLE "GasCustomRequest" ADD COLUMN "repliedAt" TIMESTAMP(3);
