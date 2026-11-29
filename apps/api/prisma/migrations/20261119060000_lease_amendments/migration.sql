ALTER TABLE "leases"
ADD COLUMN "amends_lease_id" UUID;

CREATE INDEX "leases_amends_lease_id_status_idx"
ON "leases"("amends_lease_id", "status");

ALTER TABLE "leases"
ADD CONSTRAINT "leases_amends_lease_id_fkey"
FOREIGN KEY ("amends_lease_id") REFERENCES "leases"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
