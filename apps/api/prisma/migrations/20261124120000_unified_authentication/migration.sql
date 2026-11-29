CREATE TYPE "auth_provider" AS ENUM ('EMAIL_PASSWORD', 'EMAIL_OTP', 'GOOGLE');
CREATE TYPE "email_login_code_purpose" AS ENUM ('SIGN_IN', 'GOOGLE_LINK');

ALTER TABLE "users"
ADD COLUMN "email_verified_at" TIMESTAMPTZ(6),
ADD COLUMN "last_login_at" TIMESTAMPTZ(6);

CREATE TABLE "user_auth_providers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "provider" "auth_provider" NOT NULL,
    "provider_subject" VARCHAR(255),
    "provider_email" VARCHAR(320),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_auth_providers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_auth_providers_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "user_auth_providers_user_id_provider_key"
ON "user_auth_providers"("user_id", "provider");
CREATE UNIQUE INDEX "user_auth_providers_provider_provider_subject_key"
ON "user_auth_providers"("provider", "provider_subject");
CREATE INDEX "user_auth_providers_provider_email_idx"
ON "user_auth_providers"("provider_email");

ALTER TABLE "tenant_login_codes" RENAME TO "email_login_codes";
ALTER TABLE "email_login_codes"
RENAME CONSTRAINT "tenant_login_codes_pkey" TO "email_login_codes_pkey";
ALTER INDEX "tenant_login_codes_email_created_at_idx"
RENAME TO "email_login_codes_email_created_at_idx";
UPDATE "email_login_codes"
SET "consumed_at" = CURRENT_TIMESTAMP
WHERE "consumed_at" IS NULL;

ALTER TABLE "email_login_codes"
ADD COLUMN "purpose" "email_login_code_purpose" NOT NULL DEFAULT 'SIGN_IN',
ADD COLUMN "google_subject" VARCHAR(255),
ADD COLUMN "invitation_id" UUID,
ADD COLUMN "tenant_flow" BOOLEAN NOT NULL DEFAULT false;
