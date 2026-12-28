-- CreateEnum
CREATE TYPE "HandoverKind" AS ENUM ('PHO', 'FHO');

-- CreateEnum
CREATE TYPE "HandoverStatus" AS ENUM ('PENDING_OWNER', 'CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "handover_events" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "kind" "HandoverKind" NOT NULL,
    "event_date" DATE NOT NULL,
    "note" VARCHAR(500),
    "status" "HandoverStatus" NOT NULL DEFAULT 'PENDING_OWNER',
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_by_user_id" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "rejection_comment" VARCHAR(2000),

    CONSTRAINT "handover_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "handover_events_contract_id_kind_idx" ON "handover_events"("contract_id", "kind");

-- AddForeignKey
ALTER TABLE "handover_events" ADD CONSTRAINT "handover_events_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hanya boleh ada satu event non-REJECTED per (contract_id, kind).
CREATE UNIQUE INDEX "handover_events_one_active_per_kind" ON "handover_events"("contract_id", "kind") WHERE "status" <> 'REJECTED';

-- Event CONFIRMED bersifat immutable: UPDATE dan DELETE ditolak di level database.
CREATE OR REPLACE FUNCTION prevent_confirmed_handover_mutation()
RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'CONFIRMED' THEN
    RAISE EXCEPTION 'handover_events CONFIRMED is immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER handover_events_confirmed_no_update
BEFORE UPDATE ON handover_events
FOR EACH ROW EXECUTE FUNCTION prevent_confirmed_handover_mutation();

CREATE TRIGGER handover_events_confirmed_no_delete
BEFORE DELETE ON handover_events
FOR EACH ROW EXECUTE FUNCTION prevent_confirmed_handover_mutation();
