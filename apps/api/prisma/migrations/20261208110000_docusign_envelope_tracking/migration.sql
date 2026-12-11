ALTER TABLE "tenant_lease_onboardings"
ADD COLUMN "docusign_envelope_id" VARCHAR(128),
ADD COLUMN "docusign_status" VARCHAR(32),
ADD COLUMN "docusign_status_updated_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "tenant_lease_onboardings_docusign_envelope_id_key"
ON "tenant_lease_onboardings"("docusign_envelope_id");
