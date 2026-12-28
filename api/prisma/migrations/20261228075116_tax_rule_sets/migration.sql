-- AlterTable
ALTER TABLE "payment_certificates" ADD COLUMN     "pph_category" VARCHAR(32),
ADD COLUMN     "pph_rate_bp" INTEGER,
ADD COLUMN     "ppn_dpp_factor_den" INTEGER,
ADD COLUMN     "ppn_dpp_factor_num" INTEGER,
ADD COLUMN     "ppn_rate_bp" INTEGER,
ADD COLUMN     "tax_rule_set_id" UUID;

-- CreateTable
CREATE TABLE "tax_rule_sets" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "ppn_rate_bp" INTEGER NOT NULL,
    "ppn_dpp_factor_num" INTEGER NOT NULL,
    "ppn_dpp_factor_den" INTEGER NOT NULL,
    "pph_rates_bp" JSONB NOT NULL,
    "notes" TEXT,
    "source_url" VARCHAR(500),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_rule_sets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_rule_sets_code_key" ON "tax_rule_sets"("code");

-- CreateIndex
CREATE INDEX "tax_rule_sets_effective_from_idx" ON "tax_rule_sets"("effective_from");

-- AddForeignKey
ALTER TABLE "payment_certificates" ADD CONSTRAINT "payment_certificates_tax_rule_set_id_fkey" FOREIGN KEY ("tax_rule_set_id") REFERENCES "tax_rule_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
