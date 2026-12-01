-- After-call update sheet: when the dialer was opened for a logged call, and the phone's own
-- record of that call (direction, duration) once call sync finds it. Nullable; no data changes.
-- AlterTable
ALTER TABLE "call_logs" ADD COLUMN     "placed_at" TIMESTAMP(3),
ADD COLUMN     "synced_call_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "call_logs_synced_call_id_key" ON "call_logs"("synced_call_id");

-- AddForeignKey
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_synced_call_id_fkey" FOREIGN KEY ("synced_call_id") REFERENCES "device_calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

