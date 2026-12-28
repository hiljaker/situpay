-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('PAYMENT_APPLICATION_SUBMITTED', 'PAYMENT_APPLICATION_OWNER_REVIEW', 'PAYMENT_APPLICATION_CHANGES_REQUESTED', 'PAYMENT_APPLICATION_REJECTED', 'CERTIFICATE_ISSUED', 'CHANGE_ORDER_SUBMITTED', 'CHANGE_ORDER_OWNER_REVIEW', 'CHANGE_ORDER_CHANGES_REQUESTED', 'CHANGE_ORDER_APPROVED', 'CHANGE_ORDER_REJECTED', 'HANDOVER_PENDING_OWNER', 'HANDOVER_CONFIRMED', 'HANDOVER_REJECTED', 'PAYMENT_RECORDED');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "entity_type" VARCHAR(64) NOT NULL,
    "entity_id" UUID NOT NULL,
    "contract_id" UUID,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_organization_id_created_at_idx" ON "notifications"("user_id", "organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

