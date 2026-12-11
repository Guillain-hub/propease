ALTER TABLE "organisations"
    ADD COLUMN "landlord_approval_email" VARCHAR(320),
    ADD COLUMN "landlord_payment_method" VARCHAR(20),
    ADD COLUMN "landlord_bank_name" VARCHAR(160),
    ADD COLUMN "landlord_bank_account" VARCHAR(80),
    ADD COLUMN "landlord_bank_account_owner" VARCHAR(160);
