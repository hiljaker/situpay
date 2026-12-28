-- CreateEnum
CREATE TYPE "PaymentCertificateKind" AS ENUM ('PROGRESS', 'RETENTION_RELEASE');

-- CreateTable
CREATE TABLE "payment_certificates" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "contract_version_id" UUID,
    "kind" "PaymentCertificateKind" NOT NULL DEFAULT 'PROGRESS',
    "certificate_no" VARCHAR(80) NOT NULL,
    "issue_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_lines" (
    "id" UUID NOT NULL,
    "certificate_id" UUID NOT NULL,
    "sov_item_id" UUID NOT NULL,
    "certified_cum_qty" DECIMAL(18,4),
    "certified_cum_bp" INTEGER,
    "certified_cum_value" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "certificate_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_certificates_contract_id_kind_issue_date_idx" ON "payment_certificates"("contract_id", "kind", "issue_date");

-- CreateIndex
CREATE UNIQUE INDEX "payment_certificates_contract_id_certificate_no_key" ON "payment_certificates"("contract_id", "certificate_no");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_lines_certificate_id_sov_item_id_key" ON "certificate_lines"("certificate_id", "sov_item_id");

-- AddForeignKey
ALTER TABLE "payment_certificates" ADD CONSTRAINT "payment_certificates_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_lines" ADD CONSTRAINT "certificate_lines_certificate_id_fkey" FOREIGN KEY ("certificate_id") REFERENCES "payment_certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_lines" ADD CONSTRAINT "certificate_lines_sov_item_id_fkey" FOREIGN KEY ("sov_item_id") REFERENCES "sov_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
