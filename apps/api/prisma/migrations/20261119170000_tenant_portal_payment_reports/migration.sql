CREATE TYPE "tenant_payment_report_status" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

CREATE TABLE "tenant_payment_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "tenancy_id" UUID NOT NULL,
    "submitted_by_user_id" UUID NOT NULL,
    "reviewed_by_user_id" UUID,
    "proof_file_id" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "rent_period" VARCHAR(7) NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" VARCHAR(160),
    "status" "tenant_payment_report_status" NOT NULL DEFAULT 'PENDING',
    "manager_note" VARCHAR(500),
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_payment_reports_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_payment_reports_proof_file_id_key" ON "tenant_payment_reports"("proof_file_id");
CREATE INDEX "tenant_payment_reports_tenancy_id_created_at_idx" ON "tenant_payment_reports"("tenancy_id", "created_at");
CREATE INDEX "tenant_payment_reports_tenant_id_created_at_idx" ON "tenant_payment_reports"("tenant_id", "created_at");
CREATE INDEX "tenant_payment_reports_status_created_at_idx" ON "tenant_payment_reports"("status", "created_at");

ALTER TABLE "tenant_payment_reports"
ADD CONSTRAINT "tenant_payment_reports_tenant_id_fkey"
FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenant_payment_reports"
ADD CONSTRAINT "tenant_payment_reports_tenancy_id_fkey"
FOREIGN KEY ("tenancy_id") REFERENCES "tenancies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenant_payment_reports"
ADD CONSTRAINT "tenant_payment_reports_submitted_by_user_id_fkey"
FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant_payment_reports"
ADD CONSTRAINT "tenant_payment_reports_reviewed_by_user_id_fkey"
FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tenant_payment_reports"
ADD CONSTRAINT "tenant_payment_reports_proof_file_id_fkey"
FOREIGN KEY ("proof_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
