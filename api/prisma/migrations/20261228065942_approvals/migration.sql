-- CreateEnum
CREATE TYPE "ApprovalEntityType" AS ENUM ('PAYMENT_APPLICATION', 'CHANGE_ORDER');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('IN_PROGRESS', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalStepRole" AS ENUM ('PROJECT_MANAGER', 'FINANCE_AR');

-- CreateEnum
CREATE TYPE "ApprovalStepStatus" AS ENUM ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'SKIPPED');

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" "ApprovalEntityType" NOT NULL,
    "entity_id" UUID NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "current_step_no" INTEGER NOT NULL DEFAULT 1,
    "revision_no" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "required_role" "ApprovalStepRole" NOT NULL,
    "status" "ApprovalStepStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "comment" TEXT,

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_requests_organization_id_status_idx" ON "approval_requests"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_entity_type_entity_id_revision_no_key" ON "approval_requests"("entity_type", "entity_id", "revision_no");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_request_id_step_no_key" ON "approval_steps"("request_id", "step_no");

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
