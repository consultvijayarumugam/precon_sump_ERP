-- 1. Who handed each lead to sales: leads.qualified_by_id is already written by every
--    "Qualify & hand over". Backfill any handed-over lead that is missing it (or its date)
--    from the lead's history: the latest HANDED_OVER entry says who and when.
--    Safe to run again; touches only rows that are still missing the values.
UPDATE "leads" l
SET "qualified_by_id" = COALESCE(l."qualified_by_id", h."user_id"),
    "qualified_at"    = COALESCE(l."qualified_at", h."created_at")
FROM (
  SELECT DISTINCT ON ("lead_id") "lead_id", "user_id", "created_at"
  FROM "lead_activities"
  WHERE "type" = 'HANDED_OVER'
  ORDER BY "lead_id", "created_at" DESC
) h
WHERE h."lead_id" = l."id"
  AND (l."qualified_by_id" IS NULL OR l."qualified_at" IS NULL);

CREATE INDEX IF NOT EXISTS "leads_qualified_by_id_qualified_at_idx" ON "leads"("qualified_by_id", "qualified_at");

-- 2. Lead exports are recorded in the account history.
ALTER TYPE "UserAuditAction" ADD VALUE IF NOT EXISTS 'LEADS_EXPORTED';

-- 3. The leads.export tag: admin only (the seed keeps its text in step with the catalog).
INSERT INTO "permissions" ("id", "key", "module", "description")
VALUES (gen_random_uuid(), 'leads.export', 'crm',
  'Download leads as Excel or CSV from the Leads list (the current filters or ticked rows, chosen columns). Every export is logged in the account history')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r, "permissions" p
WHERE r."key" = 'admin' AND p."key" = 'leads.export'
ON CONFLICT DO NOTHING;
