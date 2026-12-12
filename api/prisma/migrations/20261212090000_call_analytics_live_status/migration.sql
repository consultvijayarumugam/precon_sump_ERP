-- Call analytics, missed-call callbacks and the live status board.
-- CreateEnum
CREATE TYPE "LiveCallState" AS ENUM ('IDLE', 'RINGING', 'ON_CALL');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'MISSED_CALL';

-- AlterEnum
ALTER TYPE "UserAuditAction" ADD VALUE 'CALLS_EXPORTED';

-- AlterTable
ALTER TABLE "follow_ups" ADD COLUMN     "missed_call_id" UUID;

-- CreateTable
CREATE TABLE "live_status" (
    "user_id" UUID NOT NULL,
    "state" "LiveCallState" NOT NULL DEFAULT 'IDLE',
    "state_since" TIMESTAMP(3) NOT NULL,
    "lead_id" UUID,
    "last_report_at" TIMESTAMP(3),
    "last_call_ended_at" TIMESTAMP(3),
    "token_hash" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "device" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_status_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_status_token_hash_key" ON "live_status"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "follow_ups_missed_call_id_key" ON "follow_ups"("missed_call_id");

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_missed_call_id_fkey" FOREIGN KEY ("missed_call_id") REFERENCES "device_calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_status" ADD CONSTRAINT "live_status_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_status" ADD CONSTRAINT "live_status_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The live.view tag: admin only (the seed keeps its text in step with the catalog).
INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (gen_random_uuid(), 'live.view', 'admin',
  'See the live status board: who is on a call, ringing, idle or not reporting, with the current lead')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r, "permissions" p
WHERE r."key" = 'admin' AND p."key" = 'live.view'
ON CONFLICT DO NOTHING;
