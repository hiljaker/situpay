-- AlterTable
ALTER TABLE "certificate_lines" ADD COLUMN     "current_value" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "note" VARCHAR(500),
ADD COLUMN     "prev_certified_cum_bp" INTEGER,
ADD COLUMN     "prev_certified_cum_qty" DECIMAL(18,4),
ADD COLUMN     "prev_certified_cum_value" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "payment_certificates" ADD COLUMN     "adjustments_in_dpp" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "adjustments_post_tax" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "advance_recovery" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "application_id" UUID,
ADD COLUMN     "application_revision_id" UUID,
ADD COLUMN     "certified_by_user_id" UUID,
ADD COLUMN     "current_work_value" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "due_date" DATE,
ADD COLUMN     "invoice_dpp" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "invoice_no" VARCHAR(80),
ADD COLUMN     "issued_by_user_id" UUID,
ADD COLUMN     "period_id" UUID,
ADD COLUMN     "pph_amount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "pph_base" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "pph_deducted" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "ppn_amount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "ppn_base" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "ppn_charged_to_owner" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "previous_certificate_id" UUID,
ADD COLUMN     "retention_cap_amount" BIGINT,
ADD COLUMN     "retention_cap_basis_contract_sum" BIGINT,
ADD COLUMN     "retention_withheld" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "snapshot" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "payment_certificates_application_revision_id_key" ON "payment_certificates"("application_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_certificates_contract_id_invoice_no_key" ON "payment_certificates"("contract_id", "invoice_no");

-- AddForeignKey
ALTER TABLE "payment_certificates" ADD CONSTRAINT "payment_certificates_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "payment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_certificates" ADD CONSTRAINT "payment_certificates_application_revision_id_fkey" FOREIGN KEY ("application_revision_id") REFERENCES "payment_application_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Certificates and ledger entries are immutable: UPDATE and DELETE are denied at database level.
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is immutable (append-only)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payment_certificates_no_update
BEFORE UPDATE ON payment_certificates
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER payment_certificates_no_delete
BEFORE DELETE ON payment_certificates
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER certificate_lines_no_update
BEFORE UPDATE ON certificate_lines
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER certificate_lines_no_delete
BEFORE DELETE ON certificate_lines
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER advance_ledger_entries_no_update
BEFORE UPDATE ON advance_ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER advance_ledger_entries_no_delete
BEFORE DELETE ON advance_ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER retention_ledger_entries_no_update
BEFORE UPDATE ON retention_ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TRIGGER retention_ledger_entries_no_delete
BEFORE DELETE ON retention_ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
