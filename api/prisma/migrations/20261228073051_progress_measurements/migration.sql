-- CreateEnum
CREATE TYPE "MeasurementStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "progress_measurements" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "contract_version_id" UUID NOT NULL,
    "status" "MeasurementStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "entered_by_user_id" UUID,
    "confirmed_by_user_id" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "progress_measurements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "progress_measurement_lines" (
    "id" UUID NOT NULL,
    "measurement_id" UUID NOT NULL,
    "sov_item_id" UUID NOT NULL,
    "cum_qty" DECIMAL(18,4),
    "cum_percent_bp" INTEGER,
    "earned_cum_value" BIGINT NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "progress_measurement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "progress_measurements_contract_id_idx" ON "progress_measurements"("contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "progress_measurements_period_id_revision_no_key" ON "progress_measurements"("period_id", "revision_no");

-- CreateIndex
CREATE UNIQUE INDEX "progress_measurement_lines_measurement_id_sov_item_id_key" ON "progress_measurement_lines"("measurement_id", "sov_item_id");

-- AddForeignKey
ALTER TABLE "payment_application_revisions" ADD CONSTRAINT "payment_application_revisions_measurement_id_fkey" FOREIGN KEY ("measurement_id") REFERENCES "progress_measurements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progress_measurements" ADD CONSTRAINT "progress_measurements_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progress_measurements" ADD CONSTRAINT "progress_measurements_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "billing_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progress_measurements" ADD CONSTRAINT "progress_measurements_contract_version_id_fkey" FOREIGN KEY ("contract_version_id") REFERENCES "contract_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progress_measurement_lines" ADD CONSTRAINT "progress_measurement_lines_measurement_id_fkey" FOREIGN KEY ("measurement_id") REFERENCES "progress_measurements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progress_measurement_lines" ADD CONSTRAINT "progress_measurement_lines_sov_item_id_fkey" FOREIGN KEY ("sov_item_id") REFERENCES "sov_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one CONFIRMED measurement revision per billing period
CREATE UNIQUE INDEX "progress_measurements_one_confirmed_per_period" ON "progress_measurements"("period_id") WHERE "status" = 'CONFIRMED';
