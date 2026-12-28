-- CreateEnum
CREATE TYPE "RetentionEntryType" AS ENUM ('WITHHELD', 'RELEASED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('BANK_TRANSFER', 'CHEQUE', 'CASH', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('ACTIVE', 'VOID');

-- CreateEnum
CREATE TYPE "AllocationDirection" AS ENUM ('ALLOCATE', 'REVERSE');

-- AlterTable
ALTER TABLE "payment_certificates" ADD COLUMN     "net_payable" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "application_lines" (
    "id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "sov_item_id" UUID NOT NULL,
    "claimed_cum_qty" DECIMAL(18,4),
    "claimed_cum_bp" INTEGER,
    "claimed_cum_value" BIGINT NOT NULL DEFAULT 0,
    "prev_certified_cum_qty" DECIMAL(18,4),
    "prev_certified_cum_bp" INTEGER,
    "prev_certified_cum_value" BIGINT NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "application_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retention_ledger_entries" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "entry_type" "RetentionEntryType" NOT NULL,
    "amount" BIGINT NOT NULL,
    "certificate_id" UUID,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_user_id" UUID,

    CONSTRAINT "retention_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "paid_at" DATE NOT NULL,
    "reference" VARCHAR(100) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "note" VARCHAR(500),
    "status" "PaymentStatus" NOT NULL DEFAULT 'ACTIVE',
    "recorded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "certificate_id" UUID NOT NULL,
    "direction" "AllocationDirection" NOT NULL,
    "amount" BIGINT NOT NULL,
    "reverses_allocation_id" UUID,
    "reversal_reason" TEXT,
    "allocated_by_user_id" UUID,
    "allocated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "application_lines_revision_id_sov_item_id_key" ON "application_lines"("revision_id", "sov_item_id");

-- CreateIndex
CREATE INDEX "retention_ledger_entries_contract_id_idx" ON "retention_ledger_entries"("contract_id");

-- CreateIndex
CREATE INDEX "payments_contract_id_paid_at_idx" ON "payments"("contract_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_reverses_allocation_id_key" ON "payment_allocations"("reverses_allocation_id");

-- CreateIndex
CREATE INDEX "payment_allocations_certificate_id_idx" ON "payment_allocations"("certificate_id");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- AddForeignKey
ALTER TABLE "application_lines" ADD CONSTRAINT "application_lines_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "payment_application_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_lines" ADD CONSTRAINT "application_lines_sov_item_id_fkey" FOREIGN KEY ("sov_item_id") REFERENCES "sov_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retention_ledger_entries" ADD CONSTRAINT "retention_ledger_entries_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_certificate_id_fkey" FOREIGN KEY ("certificate_id") REFERENCES "payment_certificates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
