-- Итог варианта ответа (режим ветвления): Tiptap JSON, который читатель видит,
-- когда вариант ведёт в «Завершить».
ALTER TABLE "TestOption" ADD COLUMN "finishComment" JSONB;
