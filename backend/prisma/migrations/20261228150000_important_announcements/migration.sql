-- An important RupChain Official post is also shown at the top of Messages until the user opens it.
ALTER TABLE "Announcement" ADD COLUMN "isImportant" BOOLEAN NOT NULL DEFAULT false;
