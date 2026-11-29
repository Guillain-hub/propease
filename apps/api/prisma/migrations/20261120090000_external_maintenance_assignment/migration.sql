ALTER TABLE "maintenance_requests"
ADD COLUMN "assigned_person_name" VARCHAR(160),
ADD COLUMN "assigned_person_phone" VARCHAR(40),
ADD COLUMN "manager_note" VARCHAR(500);
