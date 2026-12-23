-- Рамка заголовков и карточек (ТЗ «Рамка», подзадача 9): заголовок слайда
-- теории, слайда памятки, карточки памятки и термина глоссария, а также рамка
-- самой карточки памятки и определения термина.
-- Формат тот же, что у data.border фрагмента: { color, width, radius, style }.
-- Старые записи остаются с NULL — рамка по умолчанию (у карточки и термина —
-- рамка темы).
ALTER TABLE "TheorySlide" ADD COLUMN "titleBorder" JSONB;
ALTER TABLE "MemoSlide" ADD COLUMN "titleBorder" JSONB;
ALTER TABLE "MemoCell" ADD COLUMN "titleBorder" JSONB;
ALTER TABLE "MemoCell" ADD COLUMN "border" JSONB;
ALTER TABLE "GlossaryTerm" ADD COLUMN "titleBorder" JSONB;
ALTER TABLE "GlossaryTerm" ADD COLUMN "border" JSONB;
