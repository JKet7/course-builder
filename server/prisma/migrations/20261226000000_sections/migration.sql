-- ТЗ «Разделы»: верхний уровень курса — раздел. Блок живёт внутри раздела.
-- CreateTable
CREATE TABLE "Section" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "courseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "coverImage" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Section_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Section_courseId_idx" ON "Section"("courseId");

-- CreateIndex
CREATE INDEX "Section_courseId_order_idx" ON "Section"("courseId", "order");

-- AlterTable: раздел блока (пока пустой — заполняется ниже)
ALTER TABLE "Block" ADD COLUMN "sectionId" TEXT REFERENCES "Section" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "Block_sectionId_idx" ON "Block"("sectionId");

-- Миграция данных: каждый курс, в котором есть блоки, получает служебный
-- раздел «Без раздела», и все его блоки переезжают туда. Автор сам раскладывает
-- их по своим разделам перетаскиванием.
INSERT INTO "Section" ("id", "courseId", "title", "description", "coverImage", "order", "system", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(16))), "Course"."id", 'Без раздела', NULL, NULL, 0, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Course"
WHERE EXISTS (SELECT 1 FROM "Block" WHERE "Block"."courseId" = "Course"."id");

UPDATE "Block"
SET "sectionId" = (
    SELECT "Section"."id"
    FROM "Section"
    WHERE "Section"."courseId" = "Block"."courseId" AND "Section"."system" = true
)
WHERE "Block"."sectionId" IS NULL;
