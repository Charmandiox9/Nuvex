-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "contentHash" TEXT;

-- CreateIndex
CREATE INDEX "Entry_ownerId_contentHash_idx" ON "Entry"("ownerId", "contentHash");
