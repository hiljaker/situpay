-- CreateEnum
CREATE TYPE "SovImportStatus" AS ENUM ('PREVIEWED', 'COMMITTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "sov_imports" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "file_hash" VARCHAR(64) NOT NULL,
    "status" "SovImportStatus" NOT NULL DEFAULT 'PREVIEWED',
    "preview" JSONB NOT NULL,
    "total_rows" INTEGER NOT NULL,
    "valid_rows" INTEGER NOT NULL,
    "error_rows" INTEGER NOT NULL,
    "total_amount" BIGINT NOT NULL DEFAULT 0,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "committed_at" TIMESTAMPTZ(6),

    CONSTRAINT "sov_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sov_imports_contract_id_file_hash_idx" ON "sov_imports"("contract_id", "file_hash");

-- AddForeignKey
ALTER TABLE "sov_imports" ADD CONSTRAINT "sov_imports_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
