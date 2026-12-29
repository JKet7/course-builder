import { BLOCK_ORDER } from './order.js';
import { QUESTION_SELECT } from './questions.js';
import { SECTION_ORDER } from './sections.js';

/**
 * Данные курса для печатной версии (Шаг 15, ТЗ «Разделы», п. 7.2).
 *
 * Это read-model: тот же порядок, что у CRUD-эндпоинтов (массивы вместо `order`),
 * без `_count`, а у блока — только содержимое его типа. Клиент рендерит документ
 * целиком, поэтому содержимое всех блоков приходит одним запросом — без N+1
 * на слайды, вопросы и глоссарий.
 *
 * Уровень разделов: `sections` — разделы курса по порядку, у каждого заголовок
 * группы (название, описание) и его блоки по порядку цепочки. Плоский `blocks`
 * остаётся для старого клиента и для печатной модели, где разделов ещё нет.
 */

/** Только то, что реально печатается: тип, ширина и данные фрагмента. */
const PRINT_CONTENT_SELECT = {
  id: true,
  type: true,
  data: true,
  dataVersion: true,
  width: true,
  order: true,
};

const PRINT_SLIDE_SELECT = {
  id: true,
  title: true,
  titleFill: true,
  titleBorder: true,
  order: true,
  contents: {
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: PRINT_CONTENT_SELECT,
  },
};

const PRINT_TERM_SELECT = {
  id: true,
  term: true,
  titleDoc: true,
  titleFill: true,
  titleBorder: true,
  border: true,
  definition: true,
  related: true,
  order: true,
};

// Раздел глоссария (глоссарий) — верхний уровень блока; термины внутри
// печатаются по алфавиту, поэтому клиент сортирует их сам.
const PRINT_GLOSSARY_SECTION_SELECT = {
  id: true,
  title: true,
  order: true,
  terms: {
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: PRINT_TERM_SELECT,
  },
};

const PRINT_BLOCK_SELECT = {
  id: true,
  type: true,
  title: true,
  description: true,
  coverImage: true,
  order: true,
  slides: { orderBy: [{ order: 'asc' }, { id: 'asc' }], select: PRINT_SLIDE_SELECT },
  questions: { orderBy: [{ order: 'asc' }], select: QUESTION_SELECT },
  glossarySections: {
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: PRINT_GLOSSARY_SECTION_SELECT,
  },
};

// Раздел печати: только то, что печатается как заголовок группы (п. 7.2 ТЗ), —
// название и описание; блоки идут по порядку цепочки.
const PRINT_SECTION_SELECT = {
  id: true,
  title: true,
  description: true,
  order: true,
  blocks: { orderBy: BLOCK_ORDER, select: PRINT_BLOCK_SELECT },
};

export const COURSE_PRINT_SELECT = {
  id: true,
  title: true,
  description: true,
  updatedAt: true,
  sections: { orderBy: SECTION_ORDER, select: PRINT_SECTION_SELECT },
  blocks: { orderBy: BLOCK_ORDER, select: PRINT_BLOCK_SELECT },
};

/**
 * Данные карточки для печати (ТЗ «Карточка», п. 3.4): оформление и содержимое
 * едут как в редакторе, а состояние вида срезано:
 * - `collapsed` — свёрнутость карточки: только вид, на печать не влияет
 *   (п. 2 ТЗ), поэтому в печати карточка всегда раскрыта, а самого поля в
 *   модели нет;
 * - `header.showToggle` — стрелка сворачивания: в печати её не рисуют (п. 3.4),
 *   так что и настройка не нужна.
 * Вложенные фрагменты проходят ту же функцию, что и фрагменты слайда: аудио
 * внутри карточки тоже печатается строкой, подкарточка — вложенно (её ширина
 * уже 100).
 */
function toPrintCardData(data) {
  const source = data && typeof data === 'object' ? data : {};
  const header = source.header && typeof source.header === 'object' ? source.header : {};

  const cardData = { ...source, header: { ...header } };
  delete cardData.collapsed;
  delete cardData.header.showToggle;
  cardData.contents = (Array.isArray(source.contents) ? source.contents : []).map(toPrintContent);

  return cardData;
}

/**
 * Фрагмент печатной модели.
 * Аудио (ТЗ «Аудио», п. 9.1) печатается строкой — подпись, длительность и
 * ссылка: в печатную модель уходят только эти поля (`url`, `title`, `duration`),
 * без `fileId`/`mimeType`/`size` и без плеера. Карточка (ТЗ «Карточка», п. 3.4)
 * едет фрагментом с `data.contents` — без лишних полей и с вложениями внутри.
 * Остальные типы едут как есть.
 *
 * Рамка (`data.border`, `data.cardBorder`, `titleBorder`) едет без изменений,
 * поэтому `sides` — рамка по отдельным сторонам (ТЗ «Рамка по отдельным
 * сторонам») — попадает в печатную модель так же, как в редактор.
 */
function toPrintContent(content) {
  if (content?.type === 'card') {
    return { ...content, data: toPrintCardData(content.data) };
  }

  if (content?.type !== 'audio') return content;

  const data = content.data ?? {};
  return {
    ...content,
    // Рамка карточки фрагмента (ТЗ «Рамка», подзадача 10) печатается как в
    // редакторе, поэтому едет в печать и у аудио — вместе с подписью и ссылкой.
    data: { url: data.url ?? '', title: data.title ?? '', duration: data.duration ?? 0, cardBorder: data.cardBorder ?? null },
  };
}

/** Блок печати: оставляем только содержимое своего типа. */
function toPrintBlock(block) {
  const base = {
    id: block.id,
    type: block.type,
    title: block.title,
    description: block.description,
    coverImage: block.coverImage,
    order: block.order,
  };

  switch (block.type) {
    case 'theory':
      return {
        ...base,
        slides: (block.slides ?? []).map((slide) => ({
          id: slide.id,
          title: slide.title,
          titleFill: slide.titleFill ?? null,
          titleBorder: slide.titleBorder ?? null,
          order: slide.order,
          contents: (slide.contents ?? []).map(toPrintContent),
        })),
      };
    case 'test':
      return { ...base, questions: block.questions ?? [] };
    case 'glossary':
      return {
        ...base,
        glossarySections: (block.glossarySections ?? []).map((section) => ({
          id: section.id,
          title: section.title,
          order: section.order,
          terms: section.terms ?? [],
        })),
      };
    default:
      return base;
  }
}

/** Раздел печати: заголовок группы и его блоки по порядку цепочки (п. 7.2 ТЗ). */
function toPrintSection(section) {
  return {
    id: section.id,
    title: section.title,
    description: section.description,
    order: section.order,
    blocks: (section.blocks ?? []).map(toPrintBlock),
  };
}

/** Курс из БД в форму, которую рендерит страница печати. */
export function toPrintCourse(course) {
  return {
    id: course.id,
    title: course.title,
    description: course.description,
    updatedAt: course.updatedAt,
    sections: (course.sections ?? []).map(toPrintSection),
    blocks: (course.blocks ?? []).map(toPrintBlock),
  };
}
