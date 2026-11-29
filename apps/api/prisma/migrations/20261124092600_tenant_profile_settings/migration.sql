ALTER TABLE "tenants"
ADD COLUMN "profile_photo_file_id" UUID;

CREATE UNIQUE INDEX "tenants_profile_photo_file_id_key"
ON "tenants"("profile_photo_file_id");

ALTER TABLE "tenants"
ADD CONSTRAINT "tenants_profile_photo_file_id_fkey"
FOREIGN KEY ("profile_photo_file_id") REFERENCES "files"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
