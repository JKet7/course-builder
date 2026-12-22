-- Заливка заголовков (ТЗ «Заливка», подзадача 9): заголовок слайда теории,
-- слайда памятки, карточки памятки и термина глоссария.
-- Формат тот же, что у data.fill фрагмента: { color, color2, direction, opacity }.
-- Старые записи остаются с titleFill = NULL — заголовок без заливки.
ALTER TABLE "TheorySlide" ADD COLUMN "titleFill" JSONB;
ALTER TABLE "MemoSlide" ADD COLUMN "titleFill" JSONB;
ALTER TABLE "MemoCell" ADD COLUMN "titleFill" JSONB;
ALTER TABLE "GlossaryTerm" ADD COLUMN "titleFill" JSONB;
