-- Hosptic Public: personal workspaces reuse the organisation tenant model, so Row-Level Security
-- and every organisation filter apply unchanged. Additive only.
-- Every existing organisation becomes PROVIDER through the default; no data moves.
--
-- Rollback, only after removing code that writes these values and any PERSONAL workspaces:
--   ALTER TABLE "Organization" DROP COLUMN "kind";
--   DROP TYPE "WorkspaceKind";
-- PostgreSQL cannot drop a single enum value; PERSONAL_OWNER stays unused in "Role" after a rollback.

ALTER TYPE "Role" ADD VALUE 'PERSONAL_OWNER';

CREATE TYPE "WorkspaceKind" AS ENUM ('PROVIDER', 'PERSONAL');
ALTER TABLE "Organization" ADD COLUMN "kind" "WorkspaceKind" NOT NULL DEFAULT 'PROVIDER';
