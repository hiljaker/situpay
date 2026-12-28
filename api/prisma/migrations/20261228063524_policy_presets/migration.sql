-- CreateTable
CREATE TABLE "policy_presets" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "organization_id" UUID,
    "is_builtin" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "policy_presets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "policy_presets_code_key" ON "policy_presets"("code");

-- CreateIndex
CREATE INDEX "policy_presets_organization_id_idx" ON "policy_presets"("organization_id");
