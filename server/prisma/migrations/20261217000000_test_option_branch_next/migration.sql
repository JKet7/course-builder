-- Переходы варианта ответа: вместо раздела — вопрос этого же блока или итог.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_TestOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "questionId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "branchNextId" TEXT,
    "branchAction" TEXT NOT NULL DEFAULT 'next',
    CONSTRAINT "TestOption_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "TestQuestion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_TestOption" ("id", "isCorrect", "order", "questionId", "text", "branchNextId", "branchAction") SELECT "id", "isCorrect", "order", "questionId", "text", NULL, CASE WHEN "targetType" = 'submit' THEN 'finish' ELSE 'next' END FROM "TestOption";
DROP TABLE "TestOption";
ALTER TABLE "new_TestOption" RENAME TO "TestOption";
CREATE INDEX "TestOption_questionId_idx" ON "TestOption"("questionId");
CREATE INDEX "TestOption_branchNextId_idx" ON "TestOption"("branchNextId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
