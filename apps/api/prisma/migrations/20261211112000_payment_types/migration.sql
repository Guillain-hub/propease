CREATE TYPE "payment_type" AS ENUM ('RENT', 'SECURITY_DEPOSIT');

ALTER TABLE "payments"
ADD COLUMN "payment_type" "payment_type" NOT NULL DEFAULT 'RENT',
ADD COLUMN "deposit_id" UUID;

ALTER TABLE "payments"
ADD CONSTRAINT "payments_deposit_id_fkey"
FOREIGN KEY ("deposit_id") REFERENCES "deposits"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "payments_deposit_id_idx" ON "payments"("deposit_id");
