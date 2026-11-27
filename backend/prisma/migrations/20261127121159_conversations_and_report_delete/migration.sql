-- AlterTable
ALTER TABLE "Analysis" ADD COLUMN     "conversationId" UUID,
ADD COLUMN     "followUpOfId" UUID;

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "datasetId" UUID NOT NULL,
    "title" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Conversation_organizationId_userId_updatedAt_idx" ON "Conversation"("organizationId", "userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Analysis_conversationId_createdAt_idx" ON "Analysis"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_followUpOfId_fkey" FOREIGN KEY ("followUpOfId") REFERENCES "Analysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-Level Security for conversations: the current organisation AND the current user.
-- A conversation is private to its creator. Administrators of the same organisation cannot read it.
ALTER TABLE "Conversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Conversation" FORCE ROW LEVEL SECURITY;
CREATE POLICY conversation_select ON "Conversation" FOR SELECT
  USING ("organizationId" = app_current_org() AND "userId" = app_current_user());
CREATE POLICY conversation_insert ON "Conversation" FOR INSERT
  WITH CHECK ("organizationId" = app_current_org() AND "userId" = app_current_user());
CREATE POLICY conversation_update ON "Conversation" FOR UPDATE
  USING ("organizationId" = app_current_org() AND "userId" = app_current_user())
  WITH CHECK ("organizationId" = app_current_org() AND "userId" = app_current_user());
CREATE POLICY conversation_delete ON "Conversation" FOR DELETE
  USING ("organizationId" = app_current_org() AND "userId" = app_current_user());

-- Reports can now be deleted, but only inside the current organisation.
-- Role and ownership checks happen in the application before the delete.
DROP POLICY IF EXISTS report_delete ON "Report";
CREATE POLICY report_delete ON "Report" FOR DELETE USING ("organizationId" = app_current_org());

-- The runtime role needs table privileges on the new table. Default privileges only apply
-- when the role that ran sql/create-app-role.sql also runs this migration, so grant explicitly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hosptic_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "Conversation" TO hosptic_app;
  END IF;
END
$$;
