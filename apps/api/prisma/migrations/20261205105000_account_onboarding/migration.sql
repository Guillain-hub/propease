CREATE TYPE "account_role" AS ENUM ('TENANT', 'LANDLORD', 'MANAGER');

ALTER TABLE "users"
  ADD COLUMN "role" "account_role",
  ADD COLUMN "onboarding_completed" BOOLEAN NOT NULL DEFAULT false;

UPDATE "users" AS u
SET
  "role" = 'TENANT',
  "onboarding_completed" = true
WHERE EXISTS (
  SELECT 1
  FROM "tenants" t
  WHERE t."user_id" = u."id"
    AND t."archived_at" IS NULL
);

UPDATE "users" AS u
SET
  "role" = 'MANAGER',
  "onboarding_completed" = true
WHERE u."role" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "organisation_members" m
    WHERE m."user_id" = u."id"
      AND m."status" = 'ACTIVE'
      AND m."role" IN ('MANAGER', 'ADMIN', 'ACCOUNTANT', 'MAINTENANCE_STAFF', 'STAFF')
  );

UPDATE "users" AS u
SET
  "role" = 'LANDLORD',
  "onboarding_completed" = true
WHERE u."role" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "organisations" o
    WHERE o."owner_user_id" = u."id"
  );
