-- Where a new user first came from ("google", "telegram", a site's domain, or "direct"). Null = signed up before this was recorded.
ALTER TABLE "User" ADD COLUMN "signupSource" TEXT;
