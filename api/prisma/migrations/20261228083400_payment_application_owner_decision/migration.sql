-- AlterTable
ALTER TABLE "payment_applications" ADD COLUMN     "certified_by_user_id" UUID,
ADD COLUMN     "certified_lines" JSONB,
ADD COLUMN     "owner_decided_at" TIMESTAMPTZ(6),
ADD COLUMN     "owner_decided_by_user_id" UUID,
ADD COLUMN     "owner_decision" VARCHAR(32),
ADD COLUMN     "owner_decision_comment" TEXT;
