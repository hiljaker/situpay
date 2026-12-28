-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "MeasurementMode" AS ENUM ('QUANTITY', 'WEIGHT');

-- CreateEnum
CREATE TYPE "AdvanceEntryType" AS ENUM ('ESTABLISHED', 'RECOVERED');

-- CreateTable
CREATE TABLE "contracts" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "contractor_org_id" UUID NOT NULL,
    "number" VARCHAR(64) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "baseline_contract_sum" BIGINT NOT NULL,
    "current_version_id" UUID,
    "current_version_no" INTEGER NOT NULL DEFAULT 0,
    "start_date" DATE NOT NULL,
    "planned_completion_date" DATE NOT NULL,
    "defect_liability_months" INTEGER NOT NULL DEFAULT 0,
    "activated_at" TIMESTAMPTZ(6),
    "activated_by_user_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_versions" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "contract_sum" BIGINT NOT NULL,
    "policy" JSONB NOT NULL,
    "source_change_order_id" UUID,
    "effective_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMPTZ(6),

    CONSTRAINT "contract_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sov_items" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "category" VARCHAR(100),
    "measurement_mode" "MeasurementMode" NOT NULL,
    "unit" VARCHAR(32),
    "quantity" DECIMAL(18,4),
    "unit_rate" DECIMAL(18,2),
    "amount" BIGINT NOT NULL,
    "added_in_version_no" INTEGER NOT NULL DEFAULT 0,
    "source_change_order_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sov_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advance_ledger_entries" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "entry_type" "AdvanceEntryType" NOT NULL,
    "amount" BIGINT NOT NULL,
    "certificate_id" UUID,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_user_id" UUID,

    CONSTRAINT "advance_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contracts_project_id_idx" ON "contracts"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_contractor_org_id_number_key" ON "contracts"("contractor_org_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "contract_versions_contract_id_version_no_key" ON "contract_versions"("contract_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "sov_items_contract_id_code_key" ON "sov_items"("contract_id", "code");

-- CreateIndex
CREATE INDEX "advance_ledger_entries_contract_id_idx" ON "advance_ledger_entries"("contract_id");

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_versions" ADD CONSTRAINT "contract_versions_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sov_items" ADD CONSTRAINT "sov_items_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_ledger_entries" ADD CONSTRAINT "advance_ledger_entries_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
