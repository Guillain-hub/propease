ALTER TYPE "maintenance_status" ADD VALUE 'COMPLETION_REPORTED';
ALTER TYPE "inspection_status" ADD VALUE 'REPORT_SUBMITTED';

CREATE TYPE "maintenance_media_stage" AS ENUM ('REQUEST', 'COMPLETION');

ALTER TABLE "inspections"
ADD COLUMN "reviewed_by_user_id" UUID,
ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN "review_notes" TEXT,
ADD COLUMN "report_notes" TEXT;

ALTER TABLE "inspections"
ADD CONSTRAINT "inspections_reviewed_by_user_id_fkey"
FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "maintenance_requests"
ADD COLUMN "completion_reported_at" TIMESTAMPTZ(6),
ADD COLUMN "source_inspection_id" UUID,
ADD COLUMN "source_inspection_item_id" UUID;

CREATE UNIQUE INDEX "maintenance_requests_source_inspection_item_id_key"
ON "maintenance_requests"("source_inspection_item_id");

CREATE INDEX "maintenance_requests_source_inspection_id_idx"
ON "maintenance_requests"("source_inspection_id");

ALTER TABLE "maintenance_requests"
ADD CONSTRAINT "maintenance_requests_assigned_to_user_id_fkey"
FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_requests_source_inspection_id_fkey"
FOREIGN KEY ("source_inspection_id") REFERENCES "inspections"("id")
ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_requests_source_inspection_item_id_fkey"
FOREIGN KEY ("source_inspection_item_id") REFERENCES "inspection_items"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "tenant_maintenance_accesses" (
  "id" UUID NOT NULL,
  "tenancy_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "tenant_maintenance_accesses_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_maintenance_accesses_tenancy_id_key"
ON "tenant_maintenance_accesses"("tenancy_id");

CREATE UNIQUE INDEX "tenant_maintenance_accesses_token_hash_key"
ON "tenant_maintenance_accesses"("token_hash");

CREATE INDEX "tenant_maintenance_accesses_expires_at_revoked_at_idx"
ON "tenant_maintenance_accesses"("expires_at", "revoked_at");

ALTER TABLE "tenant_maintenance_accesses"
ADD CONSTRAINT "tenant_maintenance_accesses_tenancy_id_fkey"
FOREIGN KEY ("tenancy_id") REFERENCES "tenancies"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "files"
ADD COLUMN "tenant_maintenance_access_id" UUID;

CREATE INDEX "files_tenant_maintenance_access_id_idx"
ON "files"("tenant_maintenance_access_id");

ALTER TABLE "files"
ADD CONSTRAINT "files_tenant_maintenance_access_id_fkey"
FOREIGN KEY ("tenant_maintenance_access_id") REFERENCES "tenant_maintenance_accesses"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "maintenance_request_media" (
  "id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "stage" "maintenance_media_stage" NOT NULL,
  "caption" VARCHAR(300),
  "uploaded_by_user_id" UUID,
  "uploaded_by_tenant_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "maintenance_request_media_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "maintenance_request_media_request_id_file_id_key"
ON "maintenance_request_media"("request_id", "file_id");

CREATE INDEX "maintenance_request_media_request_id_stage_created_at_idx"
ON "maintenance_request_media"("request_id", "stage", "created_at");

ALTER TABLE "maintenance_request_media"
ADD CONSTRAINT "maintenance_request_media_request_id_fkey"
FOREIGN KEY ("request_id") REFERENCES "maintenance_requests"("id")
ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_request_media_file_id_fkey"
FOREIGN KEY ("file_id") REFERENCES "files"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_request_media_uploaded_by_user_id_fkey"
FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_request_media_uploaded_by_tenant_id_fkey"
FOREIGN KEY ("uploaded_by_tenant_id") REFERENCES "tenants"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "maintenance_activities" (
  "id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "actor_tenant_id" UUID,
  "actor_label" VARCHAR(180) NOT NULL,
  "action" VARCHAR(60) NOT NULL,
  "from_status" "maintenance_status",
  "to_status" "maintenance_status",
  "details" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "maintenance_activities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "maintenance_activities_request_id_created_at_idx"
ON "maintenance_activities"("request_id", "created_at");

ALTER TABLE "maintenance_activities"
ADD CONSTRAINT "maintenance_activities_request_id_fkey"
FOREIGN KEY ("request_id") REFERENCES "maintenance_requests"("id")
ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_activities_actor_user_id_fkey"
FOREIGN KEY ("actor_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "maintenance_activities_actor_tenant_id_fkey"
FOREIGN KEY ("actor_tenant_id") REFERENCES "tenants"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
