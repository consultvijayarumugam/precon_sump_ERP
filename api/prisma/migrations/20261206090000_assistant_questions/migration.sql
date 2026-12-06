-- The "Precon" voice assistant: questions it couldn't answer, for an admin to review.
CREATE TABLE IF NOT EXISTS "assistant_questions" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "role_key" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assistant_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "assistant_questions_created_at_idx" ON "assistant_questions"("created_at");

DO $$ BEGIN
  ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- The assistant.review tag: admin only (the seed keeps its text in step with the catalog).
INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (gen_random_uuid(), 'assistant.review', 'admin',
  'See the questions the Precon voice assistant could not answer (text, language, role and time)')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r, "permissions" p
WHERE r."key" = 'admin' AND p."key" = 'assistant.review'
ON CONFLICT DO NOTHING;
