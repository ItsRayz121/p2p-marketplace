-- Scammer list: an admin checked this account's links and found nothing wrong, so stop suggesting it.
ALTER TABLE "User" ADD COLUMN "linkClearedAt" TIMESTAMP(3);
