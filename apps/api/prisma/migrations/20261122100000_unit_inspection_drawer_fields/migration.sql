ALTER TABLE "inspections"
  ADD COLUMN "inspector_name" VARCHAR(160),
  ADD COLUMN "inspector_phone" VARCHAR(40),
  ADD COLUMN "tenant_note" TEXT;
