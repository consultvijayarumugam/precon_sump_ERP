-- 1. When each person's phone last checked in for call sync. The app asks for its lead
--    numbers on every sync, and only while call tracking is on, so this moves even on a
--    day with no calls: "Last synced" no longer looks stale just because nobody rang.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "call_sync_seen_at" TIMESTAMP(3);

-- 2. Site-visit and talk-time exports are recorded in the account history.
ALTER TYPE "UserAuditAction" ADD VALUE IF NOT EXISTS 'SITE_VISITS_EXPORTED';
ALTER TYPE "UserAuditAction" ADD VALUE IF NOT EXISTS 'TALK_TIME_EXPORTED';

-- 3. Day-by-day site-visit counts per person.
CREATE INDEX IF NOT EXISTS "site_visits_person_id_visit_date_idx" ON "site_visits"("person_id", "visit_date");

-- 4. The reports.export tag: admin only (the seed keeps its text in step with the catalog).
INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (gen_random_uuid(), 'reports.export', 'crm',
  'Download the site-visit and talk-time reports as Excel or CSV. Every export is logged in the account history')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r, "permissions" p
WHERE r."key" = 'admin' AND p."key" = 'reports.export'
ON CONFLICT DO NOTHING;
