CREATE TYPE "maintenance_cost_payer" AS ENUM ('OWNER_EXPENSE', 'TENANT_CHARGEABLE');

ALTER TABLE "maintenance_requests"
ADD COLUMN "share_technician_with_tenant" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "visit_date_window" VARCHAR(180),
ADD COLUMN "priority_overridden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "actual_cost_payer" "maintenance_cost_payer";
