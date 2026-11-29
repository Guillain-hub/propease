ALTER TABLE "organisations"
    ADD COLUMN "landlord_legal_name" VARCHAR(180),
    ADD COLUMN "landlord_id" VARCHAR(80),
    ADD COLUMN "landlord_id_place" VARCHAR(120),
    ADD COLUMN "landlord_tel" VARCHAR(32);
