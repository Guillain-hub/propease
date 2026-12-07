ALTER TABLE "users"
ADD COLUMN "onboarding_completed" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "users"
ALTER COLUMN "onboarding_completed" SET DEFAULT false;
