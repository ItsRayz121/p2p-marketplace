-- "Add a profile photo" task, checked automatically against the member's own profile (verifyMode profile_photo).
INSERT INTO "PlatformTask" ("id", "title", "description", "instructions", "verifyMode", "rewardType", "rewardPoints", "updatedAt")
VALUES (
  'task_profile_photo',
  'Add a profile photo',
  'Traders trust a profile with a photo.',
  'Upload a clear photo or logo. It shows on your listings, trades and messages.',
  'profile_photo',
  'points',
  5,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;
