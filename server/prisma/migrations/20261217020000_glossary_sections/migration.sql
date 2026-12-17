-- CreateTable
CREATE TABLE "GlossarySection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "blockId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "GlossarySection_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "GlossarySection_blockId_idx" ON "GlossarySection"("blockId");

-- CreateIndex
CREATE INDEX "GlossarySection_blockId_order_idx" ON "GlossarySection"("blockId", "order");

-- Каждый существующий блок «Глоссарий» получает один раздел «Раздел 1»:
-- раньше все термины были одним списком, теперь они лежат внутри раздела.
INSERT INTO "GlossarySection" ("id", "blockId", "title", "order")
SELECT lower(hex(randomblob(16))), "Block"."id", 'Раздел 1', 0
FROM "Block"
WHERE "Block"."type" = 'glossary';

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_GlossaryTerm" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "blockId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "titleDoc" JSONB,
    "definition" JSONB NOT NULL,
    "related" JSONB,
    "order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "GlossaryTerm_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "Block" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GlossaryTerm_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "GlossarySection" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_GlossaryTerm" ("id", "blockId", "sectionId", "term", "definition", "order")
SELECT "GlossaryTerm"."id", "GlossaryTerm"."blockId", "GlossarySection"."id", "GlossaryTerm"."term", "GlossaryTerm"."definition", 0
FROM "GlossaryTerm"
JOIN "GlossarySection" ON "GlossarySection"."blockId" = "GlossaryTerm"."blockId";
DROP TABLE "GlossaryTerm";
ALTER TABLE "new_GlossaryTerm" RENAME TO "GlossaryTerm";
CREATE INDEX "GlossaryTerm_blockId_idx" ON "GlossaryTerm"("blockId");
CREATE INDEX "GlossaryTerm_sectionId_idx" ON "GlossaryTerm"("sectionId");
CREATE INDEX "GlossaryTerm_sectionId_order_idx" ON "GlossaryTerm"("sectionId", "order");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
