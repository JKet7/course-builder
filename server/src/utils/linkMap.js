/**
 * Карта курса для диалога внутренних ссылок (Правка 6).
 *
 * Диалогу нужно дерево «курс → раздел → блок → слайды / вопросы / термины»
 * (ТЗ «Разделы», п. 6.1), чтобы автор выбрал цель. Один запрос возвращает
 * компактные подписи (без контента), поэтому карта грузится быстро и
 * кешируется на клиенте. Плоский список блоков остаётся для старого клиента.
 */
import { BLOCK_ORDER } from './order.js';
import { SECTION_ORDER } from './sections.js';

/** Текст вопроса в одну строку, не длиннее limit. */
function questionTitle(question, limit = 90) {
  const data = question?.data && typeof question.data === 'object' ? question.data : {};
  const text = String(data.text ?? data.front ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

const LINK_SLIDE_SELECT = { id: true, title: true, order: true };
const LINK_QUESTION_SELECT = { id: true, data: true, order: true };
const LINK_TERM_SELECT = { id: true, term: true };

const LINK_BLOCK_SELECT = {
  id: true,
  type: true,
  title: true,
  order: true,
  sectionId: true,
  slides: { orderBy: [{ order: 'asc' }, { id: 'asc' }], select: LINK_SLIDE_SELECT },
  questions: { orderBy: [{ order: 'asc' }], select: LINK_QUESTION_SELECT },
  terms: { orderBy: [{ term: 'asc' }], select: LINK_TERM_SELECT },
};

export const COURSE_LINK_SELECT = {
  id: true,
  title: true,
  sections: {
    orderBy: SECTION_ORDER,
    select: {
      id: true,
      title: true,
      order: true,
      system: true,
      blocks: { orderBy: BLOCK_ORDER, select: LINK_BLOCK_SELECT },
    },
  },
  blocks: { orderBy: BLOCK_ORDER, select: LINK_BLOCK_SELECT },
};

/** Элементы блока: у каждого типа своё содержимое. */
function blockItems(block) {
  switch (block.type) {
    case 'theory':
      return (block.slides ?? []).map((slide, index) => ({ id: slide.id, index, title: slide.title ?? '' }));
    case 'test':
      return (block.questions ?? []).map((question, index) => ({
        id: question.id,
        index,
        title: questionTitle(question),
      }));
    case 'glossary':
      return (block.terms ?? []).map((term, index) => ({ id: term.id, index, title: term.term ?? '' }));
    default:
      return [];
  }
}

/** Блок для дерева ссылок: подпись, тип, раздел и его элементы в порядке показа. */
const toLinkBlock = (block) => ({
  id: block.id,
  type: block.type,
  title: block.title,
  sectionId: block.sectionId ?? null,
  items: blockItems(block),
});

/**
 * Курс из БД в дерево для диалога ссылок.
 * Разделы идут по порядку курса, блоки — по порядку внутри раздела;
 * плоский blocks оставлен для старого клиента (до перехода на разделы).
 */
export function toLinkMap(course) {
  return {
    id: course.id,
    title: course.title,
    sections: (course.sections ?? []).map((section) => ({
      id: section.id,
      title: section.title,
      system: Boolean(section.system),
      blocks: (section.blocks ?? []).map(toLinkBlock),
    })),
    blocks: (course.blocks ?? []).map(toLinkBlock),
  };
}
