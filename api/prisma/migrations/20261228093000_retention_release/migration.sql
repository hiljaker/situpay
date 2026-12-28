-- AlterTable
ALTER TABLE "payment_certificates" ADD COLUMN     "release_amount" BIGINT,
ADD COLUMN     "release_milestone" "HandoverKind";


-- Satu sertifikat pelepasan retensi per milestone per kontrak.
CREATE UNIQUE INDEX "payment_certificates_one_release_per_milestone" ON "payment_certificates"("contract_id", "release_milestone") WHERE "kind" = 'RETENTION_RELEASE';
