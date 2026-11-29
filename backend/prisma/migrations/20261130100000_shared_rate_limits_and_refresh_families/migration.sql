-- Stage 11.1. Additive only: one new table, two new columns with safe defaults, two indexes.
-- Existing refresh tokens each get their own family id, so no existing session is affected.
--
-- Rollback (not destructive to other data):
--   DROP TABLE "RateLimitCounter";
--   DROP INDEX "RefreshToken_familyId_idx";
--   ALTER TABLE "RefreshToken" DROP COLUMN "rotatedAt", DROP COLUMN "familyId";
-- Code from before Stage 11.1 ignores the new columns, so it keeps working if rolled back first.

CREATE TABLE "RateLimitCounter" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RateLimitCounter_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "RateLimitCounter_expiresAt_idx" ON "RateLimitCounter"("expiresAt");

ALTER TABLE "RefreshToken" ADD COLUMN "familyId" UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "RefreshToken" ADD COLUMN "rotatedAt" TIMESTAMP(3);
CREATE INDEX "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");

-- The runtime role reads and writes counters. It is created outside migrations (sql/create-app-role.sql).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hosptic_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "RateLimitCounter" TO hosptic_app;
  END IF;
END
$$;
