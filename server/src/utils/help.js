/**
 * Справка о блоке (Правка 7).
 *
 * Собирает по курсу две вещи, не загружая карту ссылок:
 * - сноски (примечания) самого блока — с номером, текстом и местом
 *   («слайд 2», «вопрос 3», «слайд 1», «глоссарий «…», термин «…»»),
 *   чтобы автор видел все пояснения сразу и мог перейти к нужному месту;
 * - обратные ссылки — где этот блок упоминается (внутренние ссылки
 *   из других блоков курса, поставленные в Правке 6).
 *
 * Модуль чистый: работает с объектами Prisma (или их копиями), в базу не
 * ходит. Поэтому его проверяет server/scripts/check-help.mjs без сервера.
 *
 * Фрагмент «Аудио» (ТЗ «Аудио», п. 3.1) сносок не даёт: в его data нет notes и
 * links, поэтому collectPlainNotes/collectPlainLinks возвращают пустые списки.
 * При этом он учитывается в blockUpdatedAt (перебор contents по updatedAt) и в
 * проверке «блок не пустой» (блок с таким фрагментом уже считается заполненным).
 *
 * Карточка-контейнер (ТЗ «Карточка», п. 3.5): обход заходит в data.contents
 * карточки и подкарточки, а место сноски показывает путь — «слайд 2 → карточка
 * «Название»», у вложенной карточки цепочка продолжается: «слайд 2 → карточка
 * «Название» → карточка «Пример»». Ссылки из карточек дают те же упоминания,
 * что и раньше.
 */

import { contentBodyItems } from './contentBody.js';
import { cardOutlineTitle } from './content.js';

/** Сколько примечаний и упоминаний отдаём в одном ответе. */
export const HELP_LIMIT = 300;

/** Предел длины текста примечания или названия в ответе. */
const TEXT_LIMIT = 300;

/** Однострочный текст: без переводов строк и лишних пробелов. */
function clip(value, max = TEXT_LIMIT) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Обход Tiptap JSON в порядке документа. */
function walkDoc(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  if (!Array.isArray(node.content)) return;
  for (const child of node.content) walkDoc(child, visit);
}

/**
 * Примечания из Tiptap-документа (метка inlineNote, Правка 5).
 * Одно примечание может стоять на нескольких словах — берём первое.
 */
export function collectDocNotes(doc) {
  const notes = [];
  const seen = new Set();

  walkDoc(doc, (node) => {
    const marks = Array.isArray(node?.marks) ? node.marks : [];
    for (const mark of marks) {
      if (mark?.type !== 'inlineNote') continue;

      const noteId = String(mark.attrs?.noteId ?? '').trim();
      const text = clip(mark.attrs?.text);
      if (!noteId || !text || seen.has(noteId)) continue;

      seen.add(noteId);
      notes.push({ noteId, text });
    }
  });

  return notes;
}

/** Внутренние ссылки из Tiptap-документа (метка link, Правка 6). */
export function collectDocLinks(doc) {
  const links = [];
  const seen = new Set();

  walkDoc(doc, (node) => {
    const marks = Array.isArray(node?.marks) ? node.marks : [];
    for (const mark of marks) {
      if (mark?.type !== 'link') continue;

      const attrs = mark.attrs ?? {};
      if (attrs.linkKind !== 'internal' || !attrs.targetBlockId) continue;

      const key = [attrs.targetBlockId, attrs.targetType ?? '', attrs.targetId ?? '', attrs.targetLabel ?? ''].join('|');
      if (seen.has(key)) continue;

      seen.add(key);
      links.push({
        targetType: attrs.targetType || 'block',
        targetId: attrs.targetId ?? '',
        targetBlockId: attrs.targetBlockId,
        targetLabel: clip(attrs.targetLabel, 200),
      });
    }
  });

  return links;
}

/** Примечания обычного текста: data.notes у таблицы, чек-листа, кода и т. д. */
export function collectPlainNotes(data) {
  const notes = Array.isArray(data?.notes) ? data.notes : [];

  return notes
    .map((note) => ({ noteId: String(note?.id ?? '').trim(), text: clip(note?.text) }))
    .filter((note) => note.noteId && note.text);
}

/** Внутренние ссылки обычного текста: data.links. */
export function collectPlainLinks(data) {
  const links = Array.isArray(data?.links) ? data.links : [];

  return links
    .filter((link) => link?.kind === 'internal' && link?.targetBlockId)
    .map((link) => ({
      targetType: link.targetType || 'block',
      targetId: link.targetId ?? '',
      targetBlockId: link.targetBlockId,
      targetLabel: clip(link.targetLabel, 200),
    }));
}

/**
 * Данные фрагмента и документы ячеек таблицы: примечания и ссылки ячейки
 * живут метками внутри документа (data.cells), а у таблиц старого формата —
 * в data.notes/data.links, поэтому в список попадают оба.
 */
function contentItems(content) {
  const data = content?.data;
  if (content?.type !== 'table') return [data];

  const cells = Array.isArray(data?.cells) ? data.cells : [];
  return [data, ...cells.flatMap((row) => (Array.isArray(row) ? row : []))];
}

/**
 * Подпись карточки в месте сноски: «карточка «Название»», без названия — «Без
 * названия». Название берётся тем же правилом, что в «Содержании» и поиске
 * (п. 5 ТЗ «Переименование в содержании»): своё название пункта
 * (data.outlineTitle), иначе название из шапки карточки.
 */
function cardPlace(data) {
  return `карточка «${clip(cardOutlineTitle(data), 60) || 'Без названия'}»`;
}

/**
 * Места карточки и её подкарточек (ТЗ «Карточка», п. 3.5).
 *
 * Фрагменты карточки получают своё место — «слайд 2 → карточка «Название»», а у
 * вложенной карточки цепочка продолжается от внешней: «слайд 2 → карточка
 * «Название» → карточка «Пример»». Заголовок карточки — такой же Tiptap-документ,
 * как тело памятки, поэтому примечания и ссылки из шапки тоже попадают в справку.
 * Ссылка ведёт на слайд: карточка — его часть. Места идут в порядке документа,
 * чтобы нумерация сносок совпадала с порядком чтения.
 */
function cardSpots(card, { place, href, spots }) {
  const data = card?.data ?? {};
  const own = `${place} → ${cardPlace(data)}`;

  let items = data.titleDoc?.type === 'doc' ? [data.titleDoc] : [];
  const flush = () => {
    if (items.length > 0) spots.push({ place: own, href, items });
    items = [];
  };

  for (const item of Array.isArray(data.contents) ? data.contents : []) {
    if (item?.type === 'card') {
      // Подкарточка — своё место, цепочка продолжается от внешней карточки
      flush();
      cardSpots(item, { place: own, href, spots });
      continue;
    }

    items.push(...contentItems(item));
  }

  flush();
  return spots;
}

/** Места блока, где могут стоять примечания и ссылки: место + адрес перехода. */
function blockPlaces(block) {
  const blockId = String(block?.id ?? '');

  if (block?.type === 'theory') {
    const spots = [];

    for (const [index, slide] of (block.slides ?? []).entries()) {
      const place = `слайд ${index + 1}`;
      const href = `/block/${blockId}?slide=${encodeURIComponent(slide.id)}`;

      // Фрагменты слайда и карточки разбираются в порядке документа: у карточки
      // своё место, у вложенной — цепочка мест (см. cardSpots).
      let items = [];
      const flush = () => {
        if (items.length > 0) spots.push({ place, href, items });
        items = [];
      };

      for (const content of slide.contents ?? []) {
        if (content?.type === 'card') {
          flush();
          cardSpots(content, { place, href, spots });
          continue;
        }

        items.push(...contentItems(content));
      }

      flush();
    }

    return spots;
  }

  if (block?.type === 'test') {
    return (block.questions ?? []).map((question, index) => ({
      place: `вопрос ${index + 1}`,
      href: `/block/${blockId}?question=${encodeURIComponent(question.id)}`,
      items: [question.explanation],
    }));
  }

  if (block?.type === 'memo') {
    return (block.memoSlides ?? []).flatMap((slide, slideIndex) =>
      (slide.cells ?? []).map((cell, cellIndex) => ({
        place: `слайд ${slideIndex + 1}, карточка ${cellIndex + 1}`,
        href: `/block/${blockId}?memo=${encodeURIComponent(cell.id)}`,
        items: [
          // Заголовок карточки — тоже Tiptap-документ: ссылки и примечания
          // в нём должны попадать в справку наравне с телом.
          ...(cell.titleDoc?.type === 'doc' ? [cell.titleDoc] : []),
          ...contentBodyItems(cell.body).flatMap(contentItems),
        ],
      })),
    );
  }

  if (block?.type === 'glossary') {
    const spots = [];
    const seen = new Set();
    const collect = (term, place) => {
      if (!term) return;
      if (term.id && seen.has(term.id)) return;
      if (term.id) seen.add(term.id);

      spots.push({
        place,
        href: `/block/${blockId}?term=${encodeURIComponent(term.id)}`,
        items: [
          // Заголовок термина — тоже Tiptap-документ: ссылки и примечания
          // в нём попадают в справку наравне с описанием.
          ...(term.titleDoc?.type === 'doc' ? [term.titleDoc] : []),
          ...contentBodyItems(term.definition).flatMap(contentItems),
        ],
      });
    };

    // Разделы глоссария (переработка): термин называется вместе со своим
    // глоссарием, чтобы в «Содержании» справки было видно, где он лежит.
    for (const section of block.glossarySections ?? []) {
      const sectionTitle = clip(section.title, 60) || 'Без названия';
      for (const term of section.terms ?? []) {
        collect(term, `глоссарий «${sectionTitle}», термин «${clip(term.term, 60)}»`);
      }
    }

    // Старый блок без разделов: плоский список терминов — как раньше.
    for (const term of block.terms ?? []) {
      collect(term, `термин «${clip(term.term, 60)}»`);
    }

    return spots;
  }

  return [];
}

/**
 * Примечания блока по порядку: слайды и фрагменты, вопросы, слайды памятки, термины.
 * Возвращает [{ noteId, text, place, href }] — href ведёт к месту примечания.
 */
export function collectBlockNotes(block) {
  const notes = [];
  const seen = new Set();

  for (const spot of blockPlaces(block)) {
    for (const data of spot.items) {
      const found = [...collectDocNotes(data), ...collectPlainNotes(data)];

      for (const note of found) {
        if (seen.has(note.noteId)) continue;
        seen.add(note.noteId);
        notes.push({ noteId: note.noteId, text: note.text, place: spot.place, href: spot.href });
      }
    }
  }

  return notes;
}

/**
 * Где блок упоминается: внутренние ссылки из других блоков курса.
 * Ссылки из самого блока не считаются — «упоминается в себе» бесполезно.
 * Возвращает [{ blockId, blockTitle, blockType, place, href }].
 */
export function collectBlockMentions(course, targetBlockId) {
  const target = String(targetBlockId ?? '');
  if (!target) return [];

  const mentions = [];
  const seen = new Set();

  for (const block of course?.blocks ?? []) {
    if (!block || block.id === target) continue;

    for (const spot of blockPlaces(block)) {
      const links = spot.items.flatMap((data) => [...collectDocLinks(data), ...collectPlainLinks(data)]);
      if (!links.some((link) => link.targetBlockId === target)) continue;

      const key = `${block.id}|${spot.place}`;
      if (seen.has(key)) continue;

      seen.add(key);
      mentions.push({
        blockId: block.id,
        blockTitle: clip(block.title, 200),
        blockType: block.type,
        place: spot.place,
        href: spot.href,
      });
    }
  }

  return mentions;
}

/**
 * Дата последнего изменения блока.
 * У фрагментов теории есть updatedAt, поэтому для неё берём максимум
 * из блока и его контента; у теста, памятки и глоссария — дату блока.
 * Вложенные фрагменты карточки лежат в data.contents (своей даты у них нет),
 * поэтому карточка учитывается датой самого фрагмента.
 */
export function blockUpdatedAt(block) {
  const stamps = [block?.updatedAt];

  for (const slide of block?.slides ?? []) {
    for (const content of slide.contents ?? []) stamps.push(content?.updatedAt);
  }

  const times = stamps
    .filter(Boolean)
    .map((value) => new Date(value).getTime())
    .filter((time) => Number.isFinite(time));

  if (times.length === 0) return null;
  return new Date(Math.max(...times)).toISOString();
}

/** Ответ GET /api/blocks/:id/help. */
export function buildBlockHelp(block, course) {
  if (!block) return null;

  const notes = collectBlockNotes(block);
  const mentions = collectBlockMentions(course, block.id);

  return {
    block: { id: block.id, title: block.title, type: block.type },
    updatedAt: blockUpdatedAt(block),
    notes: notes.slice(0, HELP_LIMIT).map((note, index) => ({ number: index + 1, ...note })),
    mentions: mentions.slice(0, HELP_LIMIT),
    totals: { notes: notes.length, mentions: mentions.length },
  };
}

/**
 * Что выбрать из курса для справки: все блоки с местами примечаний и ссылок.
 * По смыслу совпадает с картой ссылок (utils/linkMap.js), но там только
 * заголовки, а здесь нужны ещё примечания и обратные ссылки.
 */
export const HELP_COURSE_SELECT = {
  id: true,
  title: true,
  blocks: {
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      type: true,
      title: true,
      order: true,
      updatedAt: true,
      slides: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          order: true,
          contents: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { id: true, type: true, data: true, order: true, updatedAt: true },
          },
        },
      },
      questions: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true, explanation: true, order: true },
      },
      memoSlides: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          order: true,
          cells: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { id: true, title: true, titleDoc: true, body: true, order: true },
          },
        },
      },
      // Разделы глоссария (переработка): примечания и ссылки терминов
      glossarySections: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          order: true,
          terms: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { id: true, term: true, titleDoc: true, definition: true },
          },
        },
      },
      // Старые блоки без разделов: плоский список терминов
      terms: {
        orderBy: [{ term: 'asc' }, { id: 'asc' }],
        select: { id: true, term: true, titleDoc: true, definition: true },
      },
    },
  },
};
