-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('PAYMENT_APPLICATION', 'PAYMENT_CERTIFICATE', 'INVOICE', 'RETENTION_RELEASE_CERTIFICATE', 'RETENTION_RELEASE_INVOICE', 'CHANGE_ORDER');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "document_type" "DocumentType" NOT NULL,
    "document_number" VARCHAR(100) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "previous_revision_document_id" UUID,
    "revision_reason" TEXT,
    "reissued_by_user_id" UUID,
    "entity_type" VARCHAR(64) NOT NULL,
    "entity_id" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshot_sha256" VARCHAR(64) NOT NULL,
    "pdf_sha256" VARCHAR(64),
    "storage_key" VARCHAR(500),
    "size_bytes" INTEGER,
    "status" "DocumentStatus" NOT NULL DEFAULT 'PENDING',
    "verification_code" VARCHAR(32) NOT NULL,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMPTZ(6),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_verification_code_key" ON "documents"("verification_code");

-- CreateIndex
CREATE INDEX "documents_entity_type_entity_id_idx" ON "documents"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "documents_contract_id_idx" ON "documents"("contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_organization_id_document_type_document_number_rev_key" ON "documents"("organization_id", "document_type", "document_number", "revision");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_previous_revision_document_id_fkey" FOREIGN KEY ("previous_revision_document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Dokumen READY immutable: UPDATE dan DELETE ditolak di level database.
CREATE OR REPLACE FUNCTION prevent_ready_document_mutation()
RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'READY' THEN
    RAISE EXCEPTION 'documents READY is immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER documents_ready_no_update
BEFORE UPDATE ON documents
FOR EACH ROW EXECUTE FUNCTION prevent_ready_document_mutation();

CREATE TRIGGER documents_ready_no_delete
BEFORE DELETE ON documents
FOR EACH ROW EXECUTE FUNCTION prevent_ready_document_mutation();
