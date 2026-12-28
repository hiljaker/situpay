-- CreateEnum
CREATE TYPE "AdjustmentCategory" AS ENUM ('CORRECTION', 'PENALTY', 'OTHER');

-- CreateTable
CREATE TABLE "application_adjustments" (
    "id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "category" "AdjustmentCategory" NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "amount" BIGINT NOT NULL,
    "affects_invoice_dpp" BOOLEAN NOT NULL,
    "reference_certificate_id" UUID,
    "metadata" JSONB,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "application_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "application_adjustments_revision_id_idx" ON "application_adjustments"("revision_id");

-- AddForeignKey
ALTER TABLE "application_adjustments" ADD CONSTRAINT "application_adjustments_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "payment_application_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_adjustments" ADD CONSTRAINT "application_adjustments_reference_certificate_id_fkey" FOREIGN KEY ("reference_certificate_id") REFERENCES "payment_certificates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- BL-05: at most one active payment application per contract + period + kind
CREATE UNIQUE INDEX "payment_applications_one_active_per_period" ON "payment_applications"("contract_id", "period_id", "kind") WHERE "status" IN ('DRAFT', 'INTERNAL_REVIEW', 'CHANGES_REQUESTED', 'OWNER_REVIEW', 'CERTIFIED');
