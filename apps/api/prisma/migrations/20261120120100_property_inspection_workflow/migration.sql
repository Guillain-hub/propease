ALTER TABLE "inspections"
  ADD COLUMN "lease_id" UUID,
  ADD COLUMN "scheduled_at" TIMESTAMPTZ(6),
  ADD COLUMN "lifecycle_key" VARCHAR(240);

UPDATE "inspections"
SET "scheduled_at" = "inspected_at",
    "inspected_at" = NULL
WHERE "status" = 'SCHEDULED'
  AND "inspected_at" IS NOT NULL;

ALTER TABLE "inspections"
  ALTER COLUMN "status" SET DEFAULT 'PENDING',
  ADD CONSTRAINT "inspections_lease_id_fkey"
    FOREIGN KEY ("lease_id") REFERENCES "leases"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "inspections_lifecycle_key_key"
  ON "inspections"("lifecycle_key");
CREATE INDEX "inspections_unit_id_scheduled_at_idx"
  ON "inspections"("unit_id", "scheduled_at");
CREATE INDEX "inspections_lease_id_type_idx"
  ON "inspections"("lease_id", "type");

CREATE TABLE "inspection_tenant_comments" (
  "id" UUID NOT NULL,
  "inspection_id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "inspection_item_id" UUID,
  "comment" TEXT NOT NULL,
  "is_dispute" BOOLEAN NOT NULL DEFAULT false,
  "resolved_at" TIMESTAMPTZ(6),
  "resolved_by_user_id" UUID,
  "resolution_note" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inspection_tenant_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inspection_tenant_comments_inspection_id_fkey"
    FOREIGN KEY ("inspection_id") REFERENCES "inspections"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "inspection_tenant_comments_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inspection_tenant_comments_inspection_item_id_fkey"
    FOREIGN KEY ("inspection_item_id") REFERENCES "inspection_items"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "inspection_tenant_comments_resolved_by_user_id_fkey"
    FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "inspection_tenant_comments_inspection_id_is_dispute_resolved_at_idx"
  ON "inspection_tenant_comments"("inspection_id", "is_dispute", "resolved_at");
CREATE INDEX "inspection_tenant_comments_tenant_id_created_at_idx"
  ON "inspection_tenant_comments"("tenant_id", "created_at");

ALTER TABLE "inspection_media"
  ADD COLUMN "uploaded_by_tenant_id" UUID,
  ADD COLUMN "tenant_comment_id" UUID,
  ADD CONSTRAINT "inspection_media_uploaded_by_tenant_id_fkey"
    FOREIGN KEY ("uploaded_by_tenant_id") REFERENCES "tenants"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "inspection_media_tenant_comment_id_fkey"
    FOREIGN KEY ("tenant_comment_id") REFERENCES "inspection_tenant_comments"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
