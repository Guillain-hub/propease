ALTER TABLE "users"
    ADD COLUMN "profile_image_key" TEXT,
    ADD COLUMN "pending_profile_image_key" TEXT,
    ADD COLUMN "pending_profile_image_size_bytes" INTEGER;
