-- Precon assistant: keep how each unanswered question was read, and the meaning an admin
-- teaches for it (the same words in any order are then read that way).
ALTER TABLE "assistant_questions" ADD COLUMN "key" TEXT,
ADD COLUMN "meaning" TEXT,
ADD COLUMN "meaning_set_at" TIMESTAMP(3),
ADD COLUMN "meaning_set_by_id" UUID,
ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'unknown',
ADD COLUMN "understood" JSONB;

CREATE INDEX "assistant_questions_key_idx" ON "assistant_questions"("key");

ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_meaning_set_by_id_fkey" FOREIGN KEY ("meaning_set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
