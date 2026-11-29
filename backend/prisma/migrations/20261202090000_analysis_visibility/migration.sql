-- Stage 11.2: analysis privacy.
--
-- 1. A persistent "visibility" on every analysis. The column default is PRIVATE, so any code path
--    that forgets to set it fails closed.
-- 2. Existing rows: ORGANIZATION only when nothing suggests a private conversation. PRIVATE when
--    - it is still linked to a conversation, or
--    - it is a follow-up (only conversations have follow-ups), or
--    - it is in a personal (Hosptic Public) workspace, or
--    - its conversation was deleted earlier. A deleted conversation leaves conversationId NULL, so
--      this is recovered from the audit log: the same member created a conversation on the same
--      dataset before the analysis, that conversation no longer exists, and it had not been deleted
--      before the analysis was made. Standalone analyses made in that window are also marked
--      PRIVATE: the rule errs towards privacy, never towards exposure.
-- 3. Row-Level Security reads the same rule, so a missing application filter cannot leak a private
--    analysis or its results.
--
-- Statistical results, reports, conversations, organisations and owners are not changed.
--
-- Rollback (restores organisation-wide reads; data is untouched):
--   DROP POLICY analysis_select ON "Analysis";
--   CREATE POLICY analysis_select ON "Analysis" FOR SELECT USING ("organizationId" = app_current_org());
--   DROP POLICY analysis_update ON "Analysis";
--   CREATE POLICY analysis_update ON "Analysis" FOR UPDATE USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
--   DROP POLICY analysis_result_select ON "AnalysisResult";
--   CREATE POLICY analysis_result_select ON "AnalysisResult" FOR SELECT USING ("organizationId" = app_current_org());
--   DROP INDEX "Analysis_organizationId_visibility_createdAt_idx";
--   ALTER TABLE "Analysis" DROP COLUMN "visibility";
--   DROP TYPE "AnalysisVisibility";

CREATE TYPE "AnalysisVisibility" AS ENUM ('PRIVATE', 'ORGANIZATION');
ALTER TABLE "Analysis" ADD COLUMN "visibility" "AnalysisVisibility" NOT NULL DEFAULT 'PRIVATE';
CREATE INDEX "Analysis_organizationId_visibility_createdAt_idx" ON "Analysis"("organizationId", "visibility", "createdAt");

-- The tables force Row-Level Security even for their owner, and no tenant is set during a
-- migration, so without this the backfill would see no rows. Lifted for this transaction only.
ALTER TABLE "Analysis" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "Organization" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "Conversation" NO FORCE ROW LEVEL SECURITY;

UPDATE "Analysis" a
SET "visibility" = 'ORGANIZATION'
WHERE a."conversationId" IS NULL
  AND a."followUpOfId" IS NULL
  AND EXISTS (SELECT 1 FROM "Organization" o WHERE o."id" = a."organizationId" AND o."kind" = 'PROVIDER')
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" c
    WHERE c."action" = 'conversation.created'
      AND c."organizationId" = a."organizationId"
      AND c."userId" = a."userId"
      AND c."metadata"->>'datasetId' = a."datasetId"::text
      AND c."createdAt" <= a."createdAt"
      AND NOT EXISTS (SELECT 1 FROM "Conversation" cv WHERE cv."id"::text = c."resourceId")
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" d
        WHERE d."action" = 'conversation.deleted' AND d."resourceId" = c."resourceId" AND d."createdAt" < a."createdAt"
      )
  );

ALTER TABLE "Analysis" FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Conversation" FORCE ROW LEVEL SECURITY;

-- Reads: organisation-wide analyses, your own, and analyses a report was made from. The last case
-- lets any member who may manage a report re-render its PDF (rename); the report already shares that
-- content with the organisation. The API is stricter: it returns a private analysis to its creator only.
DROP POLICY analysis_select ON "Analysis";
CREATE POLICY analysis_select ON "Analysis" FOR SELECT USING (
  "organizationId" = app_current_org()
  AND ("visibility" = 'ORGANIZATION' OR "userId" = app_current_user()
       OR EXISTS (SELECT 1 FROM "Report" r WHERE r."analysisId" = "Analysis"."id"))
);

-- Changes (status, retries): organisation-wide analyses or your own. A conversation's deletion
-- unlinks its analyses through the foreign key, which Row-Level Security does not apply to.
DROP POLICY analysis_update ON "Analysis";
CREATE POLICY analysis_update ON "Analysis" FOR UPDATE
  USING ("organizationId" = app_current_org() AND ("visibility" = 'ORGANIZATION' OR "userId" = app_current_user()))
  WITH CHECK ("organizationId" = app_current_org() AND ("visibility" = 'ORGANIZATION' OR "userId" = app_current_user()));

-- Results follow their analysis: readable only when the analysis row is.
DROP POLICY analysis_result_select ON "AnalysisResult";
CREATE POLICY analysis_result_select ON "AnalysisResult" FOR SELECT USING (
  "organizationId" = app_current_org()
  AND EXISTS (SELECT 1 FROM "Analysis" a WHERE a."id" = "AnalysisResult"."analysisId")
);
