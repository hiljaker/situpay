-- CreateEnum
CREATE TYPE "ChangeOrderStatus" AS ENUM ('DRAFT', 'INTERNAL_REVIEW', 'OWNER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "change_orders" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "number" VARCHAR(100) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ChangeOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "revision_no" INTEGER NOT NULL DEFAULT 1,
    "effective_date" DATE,
    "created_by_user_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "rejected_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "change_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_order_lines" (
    "id" UUID NOT NULL,
    "change_order_id" UUID NOT NULL,
    "sov_code" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "category" VARCHAR(100),
    "measurement_mode" "MeasurementMode" NOT NULL,
    "unit" VARCHAR(32),
    "quantity" DECIMAL(18,4),
    "unit_rate" DECIMAL(18,2),
    "amount" BIGINT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "change_orders_contract_id_status_idx" ON "change_orders"("contract_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "change_orders_contract_id_number_key" ON "change_orders"("contract_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "change_order_lines_change_order_id_sov_code_key" ON "change_order_lines"("change_order_id", "sov_code");

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_change_order_id_fkey" FOREIGN KEY ("change_order_id") REFERENCES "change_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
