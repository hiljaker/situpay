-- CreateEnum
CREATE TYPE "PaymentApplicationKind" AS ENUM ('PROGRESS');

-- CreateEnum
CREATE TYPE "PaymentApplicationStatus" AS ENUM ('DRAFT', 'INTERNAL_REVIEW', 'CHANGES_REQUESTED', 'OWNER_REVIEW', 'CERTIFIED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "change_orders" ADD COLUMN     "owner_decided_at" TIMESTAMPTZ(6),
ADD COLUMN     "owner_decided_by_user_id" UUID,
ADD COLUMN     "owner_decision_comment" TEXT;

-- CreateTable
CREATE TABLE "payment_applications" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "number" VARCHAR(80) NOT NULL,
    "kind" "PaymentApplicationKind" NOT NULL DEFAULT 'PROGRESS',
    "status" "PaymentApplicationStatus" NOT NULL DEFAULT 'DRAFT',
    "current_revision_id" UUID,
    "current_revision_no" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "submitted_at" TIMESTAMPTZ(6),
    "certified_at" TIMESTAMPTZ(6),

    CONSTRAINT "payment_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_application_revisions" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "contract_version_id" UUID NOT NULL,
    "measurement_id" UUID NOT NULL,
    "change_reason" TEXT,
    "stale_flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "engine_summary" JSONB,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_application_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_applications_contract_id_period_id_status_idx" ON "payment_applications"("contract_id", "period_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_applications_contract_id_number_key" ON "payment_applications"("contract_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_application_revisions_application_id_revision_no_key" ON "payment_application_revisions"("application_id", "revision_no");

-- AddForeignKey
ALTER TABLE "payment_applications" ADD CONSTRAINT "payment_applications_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_application_revisions" ADD CONSTRAINT "payment_application_revisions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "payment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_application_revisions" ADD CONSTRAINT "payment_application_revisions_contract_version_id_fkey" FOREIGN KEY ("contract_version_id") REFERENCES "contract_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
