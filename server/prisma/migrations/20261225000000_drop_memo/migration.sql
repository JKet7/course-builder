-- ТЗ «Удаление блока «Памятка» и типа контента «Важное»», п. 3.2: таблицы
-- памятки больше не нужны — модели MemoSlide и MemoCell убраны из схемы.
-- Индексы и внешние ключи уходят вместе с таблицами.

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "MemoCell";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "MemoSlide";
PRAGMA foreign_keys=on;
