/**
 * Общие правила для контента слайдов теории (Шаг 9).
 *
 * `dataVersion` — константа сервера: клиент её не присылает и не может изменить,
 * но получает в каждом ответе с TheoryContent (см. «Архитектура» п. 2.2).
 */

import { randomUUID } from 'node:crypto';
import { docFromInput, docFromText, docToText, emptyDoc, isTiptapDoc } from './tiptap.js';
import { AUDIO_MIME_ALIASES, AUDIO_MIME_EXT } from './uploads.js';
import { FILL_DEFAULT, normalizeFill } from './fill.js';
import { normalizeBorder } from './border.js';
import { normalizeHex } from './theme.js';

/** Текущая версия формата TheoryContent.data. */
export const CURRENT_DATA_VERSION = 1;

/** Типы фрагментов контента слайда. */
export const CONTENT_TYPES = [
  // Карточка-контейнер (ТЗ «Карточка»): только в «Теории», в меню — первым пунктом
  'card',
  'text',
  'table',
  'image',
  'video',
  'audio',
  'important',
  'checklist',
  'code',
  'replica',
];

/**
 * Блоки, в которых живут фрагменты контента: «Теория» (TheoryContent) и карточки
 * «Памятка»/«Глоссарий» (тело карточки, contentBody v2). У «Теста» фрагментов
 * нет вовсе — только вопросы, поэтому новый тип контента («Аудио») в тест не
 * попадает: 400, как у видео и остальных не-тестовых типов.
 */
export const CONTENT_BLOCK_TYPES = ['theory', 'memo', 'glossary'];

/** Допустимые ширины колонки в ряду (максимум 3 колонки). */
export const CONTENT_WIDTHS = [33, 50, 66, 100];

/** Языки для фрагмента «Код» (совпадает с client/src/utils/helpers.js). */
export const CODE_LANGUAGES = [
  'javascript',
  'typescript',
  'python',
  'java',
  'csharp',
  'sql',
  'html',
  'css',
  'bash',
  'json',
  'plaintext',
];

/** Ограничения размеров для таблиц и чек-листов. */
export const CONTENT_LIMITS = { tableColumns: 6, tableRows: 30, checklistItems: 100 };

/* ------------------------------------------------------------- карточка (ТЗ «Карточка») */

/**
 * Лимиты карточки-контейнера (п. 2, 7 ТЗ «Карточка»): фрагментов внутри одной
 * карточки, карточек на слайд (считая вложенные) и уровней вложенности.
 * Два уровня — карточка и подкарточка; внутри подкарточки других карточек нет.
 */
export const CARD_LIMITS = { contents: 50, perSlide: 20, levels: 2 };

/** Иконки шапки карточки (белый список, п. 2 ТЗ). */
export const CARD_ICONS = ['none', 'book', 'scale', 'doc', 'graduation', 'chart', 'archive'];

/** Название карточки для поиска и «Содержания» — не длиннее 500 символов. */
export const CARD_TITLE_LIMIT = 500;

/**
 * Своё название карточки в «Содержании» (ТЗ «Переименование в содержании»,
 * п. 5) — не длиннее 200 символов. Пустое допустимо: тогда в «Содержании»
 * показывается название из шапки карточки.
 */
export const CARD_OUTLINE_TITLE_LIMIT = 200;

/** Внутренние отступы тела карточки, px (п. 2 ТЗ: 8–32). */
export const CARD_PADDING = { min: 8, max: 32, default: 16 };

/** Идентификатор вложенного фрагмента: клиентский или сгенерированный сервером. */
export const CARD_FRAGMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const cardFragmentId = (value, index) => {
  const id = typeof value === 'string' ? value.trim() : '';
  return CARD_FRAGMENT_ID.test(id) ? id : `card-fragment-${index + 1}`;
};

/** Поля TheoryContent, которые отдаём клиенту (dataVersion обязателен). */
export const CONTENT_SELECT = {
  id: true,
  slideId: true,
  type: true,
  data: true,
  dataVersion: true,
  width: true,
  order: true,
  createdAt: true,
  updatedAt: true,
};

/** Пустой Tiptap-документ: один пустой абзац (общий хелпер Шага 11). */
export { emptyDoc };

/** Данные по умолчанию для нового фрагмента контента. */
export function defaultContentData(type) {
  switch (type) {
    case 'card':
      // Карточка-контейнер: название (Tiptap), шапка, отступы и вложения.
      // Своей панели оформления (data.style) у карточки нет (решение заказчика):
      // заливка и рамка — общие механизмы «Заливка» (data.fill) и «Рамка»
      // (data.border, data.cardBorder) фрагмента.
      //
      // Вид по умолчанию (подзадача 1): шапка залита цветом темы
      // (header.fill пустая — цвет темы, header.color = '' — текст по
      // контрасту), тело — без заливки (fill.color = '') и без рамки
      // (border.color = '' — рамка «Без рамки» на слайде не рисуется).
      return {
        titleDoc: emptyDoc(),
        title: '',
        // Своё название для «Содержания» (п. 5 ТЗ «Переименование в
        // содержании»): по умолчанию пустое — подпись берётся из шапки
        outlineTitle: '',
        collapsed: false,
        header: {
          icon: 'none',
          showToggle: true,
          background: '',
          color: '',
          fill: { ...FILL_DEFAULT },
        },
        padding: CARD_PADDING.default,
        contents: [],
        fill: { ...FILL_DEFAULT },
        border: normalizeBorder(null),
      };
    case 'text':
    case 'important':
      return emptyDoc();
    case 'table':
      // Ячейки — Tiptap-документы (см. normalizeTable ниже), cellFills — заливка ячеек
      return {
        columns: 2,
        rows: 2,
        cells: [
          [emptyDoc(), emptyDoc()],
          [emptyDoc(), emptyDoc()],
        ],
        merges: [],
        headerRow: true,
        cellFills: emptyCellFills(2, 2),
      };
    case 'image':
      return {
        fileId: null,
        url: '',
        alt: '',
        caption: '',
        width: 100,
        align: 'center',
        // aspect — свободные пропорции (высота / ширина), crop — область обрезки (доли 0–1)
        aspect: null,
        crop: null,
        lockAspect: true,
        // shapes — рамки выделения (проценты от видимой области картинки)
        shapes: [],
        notes: [],
        links: [],
        fill: { ...FILL_DEFAULT },
      };
    case 'video':
      return { url: '', caption: '', align: 'center', notes: [], links: [], fill: { ...FILL_DEFAULT } };
    case 'audio':
      // Черновик: url заполняет редактор после загрузки файла или ввода ссылки
      return {
        fileId: null,
        url: '',
        title: '',
        duration: 0,
        mimeType: '',
        size: 0,
        align: 'center',
        fill: { ...FILL_DEFAULT },
      };
    case 'checklist':
      return {
        title: 'Чек-лист',
        columns: 1,
        items: [{ id: '1', text: '', checked: false }],
        notes: [],
        links: [],
        fill: { ...FILL_DEFAULT },
      };
    case 'code':
      return { language: 'javascript', filename: '', code: '', notes: [], links: [], fill: { ...FILL_DEFAULT } };
    case 'replica':
      // Диалог (бывшая «Реплика»): одна пустая реплика и оформление сцены
      return {
        lines: [
          {
            id: 'line-1',
            character: '',
            side: 'left',
            position: 'auto',
            avatar: '',
            avatarFocus: { x: 50, y: 50 },
            avatarZoom: 1,
            text: '',
          },
        ],
        avatarSize: 72,
        bubbleColor: '',
        borderColor: '',
        borderWidth: 2,
        radius: 16,
        showTail: true,
        tail: 'auto',
        textAlign: 'left',
        notes: [],
        links: [],
      };
    default:
      return {};
  }
}

/**
 * Примечания обычного текста (Правка 5): { id, text, field, ref, from, to, word }.
 * Хранятся в data.notes у таблицы, чек-листа, картинки, видео, кода и реплики.
 * У маркера картинки (field = 'marker') вместо диапазона слова — точка x/y в процентах.
 */
export const IMAGE_MARKER_FIELD = 'marker';
export const NOTE_FIELDS = ['title', 'caption', 'code', 'text', 'cell', 'item', IMAGE_MARKER_FIELD];
export const NOTES_LIMIT = 200;
const NOTE_TEXT_LIMIT = 300;
const NOTE_WORD_LIMIT = 300;

/** Координата маркера в процентах от картинки: 0–100, один знак после запятой. */
function normalizeMarkerPoint(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(Math.min(100, Math.max(0, number)) * 10) / 10;
}

function normalizeNotes(value) {
  if (!Array.isArray(value)) return [];

  const notes = [];
  for (const item of value.slice(0, NOTES_LIMIT)) {
    if (!isPlainObject(item)) continue;

    const id = asText(item.id, '').slice(0, 60);
    const text = asText(item.text, '').replace(/\s+/g, ' ').trim().slice(0, NOTE_TEXT_LIMIT);
    const field = asText(item.field, '');
    if (!id || !text || !NOTE_FIELDS.includes(field)) continue;

    notes.push({
      id,
      text,
      field,
      ref: asText(item.ref, '').slice(0, 60),
      from: asInt(item.from, 0, 100000, 0),
      to: asInt(item.to, 0, 100000, 0),
      word: asText(item.word, '').replace(/\s+/g, ' ').trim().slice(0, NOTE_WORD_LIMIT),
      ...(field === IMAGE_MARKER_FIELD
        ? { x: normalizeMarkerPoint(item.x), y: normalizeMarkerPoint(item.y) }
        : {}),
    });
  }

  return notes;
}

/**
 * Ссылки обычного текста (Правка 6): { id, field, ref, from, to, word, kind,
 * href, targetType, targetId, targetBlockId, targetLabel, targetBadge,
 * newTab }. Внутренняя ссылка хранит готовый путь /block/… — так просмотр
 * и печать не зависят от карты курса.
 */
export const LINK_FIELDS = ['title', 'caption', 'code', 'text', 'cell', 'item'];
export const LINKS_LIMIT = 200;
const LINK_HREF_LIMIT = 1000;
const LINK_WORD_LIMIT = 300;
const LINK_LABEL_LIMIT = 300;
const TARGET_TYPES = ['block', 'slide', 'question', 'memo', 'term'];

function normalizeLinks(value) {
  if (!Array.isArray(value)) return [];

  const links = [];
  for (const item of value.slice(0, LINKS_LIMIT)) {
    if (!isPlainObject(item)) continue;

    const id = asText(item.id, '').slice(0, 60);
    const field = asText(item.field, '');
    const kind = item.kind === 'internal' ? 'internal' : 'external';
    const href = asText(item.href, '').slice(0, LINK_HREF_LIMIT).trim();
    if (!id || !href || !LINK_FIELDS.includes(field)) continue;

    const internal = kind === 'internal';

    links.push({
      id,
      field,
      ref: asText(item.ref, '').slice(0, 60),
      from: asInt(item.from, 0, 100000, 0),
      to: asInt(item.to, 0, 100000, 0),
      word: asText(item.word, '').replace(/\s+/g, ' ').trim().slice(0, LINK_WORD_LIMIT),
      kind,
      href,
      targetType: internal ? oneOf(asText(item.targetType, ''), TARGET_TYPES, 'block') : '',
      targetId: internal ? asText(item.targetId, '').slice(0, 60) : '',
      targetBlockId: internal ? asText(item.targetBlockId, '').slice(0, 60) : '',
      targetLabel: internal ? asText(item.targetLabel, '').slice(0, LINK_LABEL_LIMIT) : '',
      targetBadge: internal ? asText(item.targetBadge, '').slice(0, 40) : '',
      newTab: internal ? false : Boolean(item.newTab),
    });
  }

  return links;
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const asText = (value, fallback = '') => {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return fallback;
  return String(value);
};

const asInt = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
};

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

/* --------------------------------------------------- заливка (ТЗ «Заливка») */

/**
 * Заливка фрагмента (ТЗ «Заливка»): лежит рядом с data в ключе `fill`
 * (у таблицы — `cellFills`, у диалога — `lines[i].fill`). Формат и проверки —
 * в server/src/utils/fill.js, клиент считает стили по тем же правилам.
 */

/** Матрица заливки ячеек новой таблицы: null — «без заливки». */
function emptyCellFills(rows, columns) {
  return Array.from({ length: rows }, () => Array.from({ length: columns }, () => null));
}

/** Заливка ячейки: пустая заливка не хранится — вместо неё null. */
function normalizeCellFill(value) {
  const fill = normalizeFill(value);
  return fill.color === '' ? null : fill;
}

/** Матрица заливки ячеек таблицы rows × columns. */
function normalizeCellFills(value, rows, columns) {
  const source = Array.isArray(value) ? value : [];

  return Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) => normalizeCellFill(source[rowIndex]?.[columnIndex])),
  );
}

/**
 * Заливка документа «Текст» и «Важного».
 *
 * До общей кнопки «Заливка» фон «Важного» жил в data.important.background
 * (п. 6.2 ТЗ): пока data.fill пустая, текущей заливкой считается старый фон —
 * цвет сразу виден в новой кнопке, а старые записи не меняются.
 */
function normalizeDocFill(data) {
  const fill = normalizeFill(data.fill);
  if (fill.color !== '') return fill;

  const legacy = normalizeImportantStyle(data.important).background;
  return legacy ? { ...FILL_DEFAULT, color: legacy } : fill;
}

/* -------------------------------------------------- рамка (ТЗ «Рамка», п. 3.1) */

/**
 * Рамка фрагмента (ТЗ «Рамка», п. 3.1): data.border у «Текста», «Важного»,
 * «Чек-листа», «Кода» и таблицы. Формат, пределы и тёмная тема — в
 * server/src/utils/border.js, те же правила на клиенте (utils/border.js).
 *
 * Рамка документа «Текст» и «Важного» (ТЗ «Рамка», п. 3.1, 6.2).
 *
 * До общей кнопки «Рамка» рамка «Важного» жила в data.important
 * (borderColor, borderWidth, radius): пока data.border пустая, текущей рамкой
 * считается старая — цвет сразу виден в новой кнопке, а старые записи не
 * меняются. Те же правила — в client/src/utils/border.js (fragmentBorder).
 */
function normalizeDocBorder(data) {
  const border = normalizeBorder(data.border);
  if (border.color !== '') return border;

  const legacy = normalizeImportantStyle(data.important);
  if (!legacy.borderColor) return border;

  return normalizeBorder({
    color: legacy.borderColor,
    width: legacy.borderWidth,
    radius: legacy.radius,
  });
}

/* --------------------------------------------------------- таблица (Шаг 10) */

/**
 * Ячейка таблицы — Tiptap-документ: внутри работают форматирование, списки,
 * ссылки и примечания. Старый формат (строка + data.notes/links с диапазонами
 * from/to) переносится в документ при сохранении: текст разбивается по границам
 * аннотаций, примечание становится меткой inlineNote, ссылка — меткой link.
 *
 * Объединённые ячейки — список { row, col, rowSpan, colSpan } у верхней левой
 * ячейки; текст закрытых ячеек очищается (как в Google Таблицах).
 * Те же правила — в client/src/utils/table.js.
 */

/** Тип метки примечания (совпадает с client/src/utils/notes.js). */
const NOTE_MARK_TYPE = 'inlineNote';

/** Диапазоны аннотаций: при расхождении слово ищется заново, как в plainText.js. */
function placeRanges(text, items) {
  const placed = [];

  for (const item of items) {
    let from = Number(item.from);
    let to = Number(item.to);
    const word = String(item.word ?? '');
    const exact =
      Number.isFinite(from) &&
      Number.isFinite(to) &&
      from >= 0 &&
      to > from &&
      to <= text.length &&
      (!word || text.slice(from, to) === word);

    if (!exact) {
      if (word) {
        const index = text.indexOf(word);
        if (index >= 0) {
          from = index;
          to = index + word.length;
        } else {
          from = text.length;
          to = text.length;
        }
      } else {
        from = 0;
        to = text.length;
      }
    }

    placed.push({ item, from, to });
  }

  return placed.sort((a, b) => a.from - b.from);
}

/** Атрибуты метки link (совпадает с client/src/utils/links.js linkToMarkAttrs). */
function linkMarkAttrs(link) {
  return {
    href: link.href ?? '',
    linkKind: link.kind === 'internal' ? 'internal' : 'external',
    targetType: link.targetType ?? '',
    targetId: link.targetId ?? '',
    targetBlockId: link.targetBlockId ?? '',
    targetLabel: link.targetLabel ?? '',
    targetBadge: link.targetBadge ?? '',
    newTab: Boolean(link.newTab),
  };
}

/** Документ ячейки из строки и аннотаций старого формата. */
function legacyCellDoc(text, notes = [], links = []) {
  if (!text) return emptyDoc();
  if (notes.length === 0 && links.length === 0) return docFromText(text);

  const noteRanges = placeRanges(text, notes);
  const linkRanges = placeRanges(text, links);
  const points = new Set([0, text.length]);

  for (const range of [...noteRanges, ...linkRanges]) {
    points.add(range.from);
    points.add(range.to);
  }

  const sorted = [...points].filter((point) => point >= 0 && point <= text.length).sort((a, b) => a - b);
  const nodes = [];

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const from = sorted[index];
    const to = sorted[index + 1];
    if (to <= from) continue;

    const note = noteRanges.find((range) => range.from <= from && range.to >= to);
    const link = linkRanges.find((range) => range.from <= from && range.to >= to);
    const marks = [];

    if (note) marks.push({ type: NOTE_MARK_TYPE, attrs: { noteId: note.item.id, text: note.item.text } });
    if (link) marks.push({ type: 'link', attrs: linkMarkAttrs(link.item) });

    nodes.push({ type: 'text', text: text.slice(from, to), ...(marks.length > 0 ? { marks } : {}) });
  }

  return { type: 'doc', content: [{ type: 'paragraph', content: nodes }] };
}

/** Ячейка из запроса: документ или строка старого формата. */
function normalizeCell(value, notes, links) {
  if (isTiptapDoc(value)) return value;
  return legacyCellDoc(asText(value), notes, links);
}

/** Объединения после изменения размеров: без пересечений и выходов за границы. */
function normalizeMerges(merges, rows, columns) {
  const list = Array.isArray(merges) ? merges : [];
  const result = [];

  for (const item of list) {
    if (!isPlainObject(item)) continue;

    const row = asInt(item.row, 0, rows - 1, 0);
    const col = asInt(item.col, 0, columns - 1, 0);
    const rowSpan = asInt(item.rowSpan, 1, rows - row, 1);
    const colSpan = asInt(item.colSpan, 1, columns - col, 1);
    if (rowSpan === 1 && colSpan === 1) continue;

    const candidate = { row, col, rowSpan, colSpan };
    const clash = result.some(
      (merge) =>
        merge.row <= candidate.row + candidate.rowSpan - 1 &&
        candidate.row <= merge.row + merge.rowSpan - 1 &&
        merge.col <= candidate.col + candidate.colSpan - 1 &&
        candidate.col <= merge.col + merge.colSpan - 1,
    );
    if (clash) continue;

    result.push(candidate);
  }

  return result;
}

/** Закрытые ячейки объединений не хранят текст: его рисует верхняя левая. */
function clearCoveredCells(cells, merges) {
  for (const merge of merges) {
    for (let row = merge.row; row < merge.row + merge.rowSpan; row += 1) {
      for (let column = merge.col; column < merge.col + merge.colSpan; column += 1) {
        if (row === merge.row && column === merge.col) continue;
        if (cells[row]?.[column] !== undefined) cells[row][column] = emptyDoc();
      }
    }
  }
}

function normalizeTable(data) {
  const columns = asInt(data.columns, 1, CONTENT_LIMITS.tableColumns, 2);
  const rows = asInt(data.rows, 1, CONTENT_LIMITS.tableRows, 2);
  const source = Array.isArray(data.cells) ? data.cells : [];
  // Старый формат: примечания и ссылки лежали рядом с ячейками (data.notes/links)
  const notes = normalizeNotes(data.notes).filter((note) => note.field === 'cell');
  const links = normalizeLinks(data.links).filter((link) => link.field === 'cell');

  const cells = Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) => {
      const ref = `${rowIndex}-${columnIndex}`;
      return normalizeCell(
        source[rowIndex]?.[columnIndex],
        notes.filter((note) => String(note.ref ?? '') === ref),
        links.filter((link) => String(link.ref ?? '') === ref),
      );
    }),
  );

  const merges = normalizeMerges(data.merges, rows, columns);
  clearCoveredCells(cells, merges);

  return {
    columns,
    rows,
    cells,
    merges,
    headerRow: Boolean(data.headerRow),
    cellFills: normalizeCellFills(data.cellFills, rows, columns),
    // Рамка таблицы (ТЗ «Рамка», п. 3.1, 4.2): одна на всю таблицу — к ячейке
    // или диапазону не применяется, поэтому лежит рядом с ячейками
    border: normalizeBorder(data.border),
  };
}

function normalizeChecklist(data) {
  const items = Array.isArray(data.items) ? data.items.slice(0, CONTENT_LIMITS.checklistItems) : [];

  return {
    title: asText(data.title, 'Чек-лист'),
    columns: oneOf(Number(data.columns), [1, 2], 1),
    items: items.map((item, index) => {
      const id = asText(item?.id, '') || String(index + 1);
      return { id, text: asText(item?.text), checked: Boolean(item?.checked) };
    }),
    notes: normalizeNotes(data.notes),
    links: normalizeLinks(data.links),
    fill: normalizeFill(data.fill),
    // Рамка чек-листа (ТЗ «Рамка», п. 3.1) — как у «Текста» и «Важного»
    border: normalizeBorder(data.border),
  };
}

/** Число из data с ограничением диапазона (для обрезки и пропорций картинки). */
function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/**
 * Обрезка картинки: { x, y, w, h } в долях исходника (0–1).
 * null — обрезки нет или она закрывает картинку целиком.
 */
function normalizeImageCrop(value) {
  if (!isPlainObject(value)) return null;

  const x = clampNumber(value.x, 0, 0.95, 0);
  const y = clampNumber(value.y, 0, 0.95, 0);
  const w = clampNumber(value.w, 0.05, 1 - x, 1);
  const h = clampNumber(value.h, 0.05, 1 - y, 1);
  const round = (number) => Math.round(number * 10000) / 10000;

  if (x <= 0.001 && y <= 0.001 && w >= 0.999 && h >= 0.999) return null;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** Свободные пропорции картинки (высота / ширина); null — натуральные пропорции. */
function normalizeImageAspect(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0.05 || number >= 20) return null;
  return Math.round(number * 1000) / 1000;
}

/* ------------------------------------------ рамки выделения (правка 2.5) */

/** Предел числа рамок у одной картинки (совпадает с client/src/utils/image.js). */
export const IMAGE_SHAPES_LIMIT = 20;

/** Фигуры рамок выделения. */
export const IMAGE_SHAPE_TYPES = ['rect', 'ellipse', 'triangle', 'arrow'];

/** Минимальная сторона рамки — 3 % видимой области картинки. */
export const IMAGE_SHAPE_MIN_SIZE = 3;

/** Цвет рамки по умолчанию — «красный» из набора «Цвета системы». */
export const IMAGE_SHAPE_DEFAULT_COLOR = '#E03131';

/** Цвет рамки: HEX в формате #RRGGBB, иначе — красный по умолчанию. */
function normalizeShapeColor(value) {
  const text = asText(value, '').trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) return IMAGE_SHAPE_DEFAULT_COLOR;

  const hex = text.slice(1);
  const full = hex.length === 3 ? hex.split('').map((char) => char + char).join('') : hex;
  return `#${full.toUpperCase()}`;
}

/** Координата или размер рамки в процентах: 0–100, один знак после запятой. */
function normalizeShapeNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.round(Math.min(Math.max(number, min), max) * 10) / 10;
}

/**
 * Рамки выделения картинки: { id, type, x, y, w, h, rotation, color, fill, stroke }.
 * Геометрия — проценты от видимой области (после обрезки), поворот — градусы
 * (−180…180), fill — прозрачность заливки 0–100 %, stroke — контур 0–4 px.
 */
function normalizeImageShapes(value) {
  if (!Array.isArray(value)) return [];

  const shapes = [];
  for (const [index, item] of value.slice(0, IMAGE_SHAPES_LIMIT).entries()) {
    if (!isPlainObject(item)) continue;

    const w = normalizeShapeNumber(item.w, IMAGE_SHAPE_MIN_SIZE, 100, 20);
    const h = normalizeShapeNumber(item.h, IMAGE_SHAPE_MIN_SIZE, 100, 20);

    shapes.push({
      id: asText(item.id, '').slice(0, 60) || `shape-${index + 1}`,
      type: IMAGE_SHAPE_TYPES.includes(item.type) ? item.type : 'rect',
      x: normalizeShapeNumber(item.x, 0, 100 - w, 0),
      y: normalizeShapeNumber(item.y, 0, 100 - h, 0),
      w,
      h,
      rotation: asInt(item.rotation, -180, 180, 0),
      color: normalizeShapeColor(item.color),
      fill: asInt(item.fill, 0, 100, 0),
      stroke: asInt(item.stroke, 0, 4, 2),
    });
  }

  return shapes;
}

function normalizeImage(data) {
  return {
    fileId: typeof data.fileId === 'string' && data.fileId ? data.fileId : null,
    url: asText(data.url),
    alt: asText(data.alt),
    caption: asText(data.caption),
    width: asInt(data.width, 10, 100, 100),
    align: oneOf(data.align, ['left', 'center', 'right'], 'center'),
    aspect: normalizeImageAspect(data.aspect),
    crop: normalizeImageCrop(data.crop),
    lockAspect: data.lockAspect !== false,
    shapes: normalizeImageShapes(data.shapes),
    notes: normalizeNotes(data.notes),
    links: normalizeLinks(data.links),
    fill: normalizeFill(data.fill),
    // Рамка подложки картинки вместе с подписью (ТЗ «Рамка», п. 3.1)
    border: normalizeBorder(data.border),
  };
}

/* ------------------------------------------------------------ диалог (Правка 11) */

/**
 * Диалог: несколько реплик персонажей в одном фрагменте.
 * Совпадает с client/src/utils/dialog.js — пределы и наборы значений те же.
 * Старый формат «Реплики» ({ character, side, text }) становится одной репликой.
 */
export const DIALOG_LIMITS = {
  lines: 20,
  text: 4000,
  character: 120,
  avatar: 1000,
  avatarSize: [40, 240],
  avatarZoom: [1, 3],
  borderWidth: [0, 8],
  radius: [0, 32],
};

export const DIALOG_SIDES = ['left', 'center', 'right'];
export const DIALOG_POSITIONS = ['auto', 'left', 'right', 'top', 'bottom'];
export const DIALOG_TAILS = ['auto', 'left', 'right', 'top', 'bottom'];
export const DIALOG_TEXT_ALIGNS = ['left', 'center'];

/**
 * Куда смотрит кружок аватара: точка картинки в процентах (0–100).
 * По умолчанию — центр, как обрезалась картинка до появления выбора области.
 */
function normalizeDialogFocus(value) {
  const source = isPlainObject(value) ? value : {};

  return {
    x: asInt(source.x, 0, 100, 50),
    y: asInt(source.y, 0, 100, 50),
  };
}

/** Масштаб аватара в кружке: 1–3 с шагом 0.1. */
function normalizeDialogZoom(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;

  const clamped = Math.min(DIALOG_LIMITS.avatarZoom[1], Math.max(DIALOG_LIMITS.avatarZoom[0], number));
  return Math.round(clamped * 10) / 10;
}

/** Цвет облака или рамки: пустая строка — «как в теме», иначе #RRGGBB. */
function normalizeDialogColor(value) {
  const text = asText(value, '').trim();
  if (!text) return '';
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) return '';
  return normalizeShapeColor(text);
}

/** Реплика диалога: кто говорит, где стоит и что говорит. */
function normalizeDialogLine(item, index) {
  const source = isPlainObject(item) ? item : {};

  return {
    id: asText(source.id, '').slice(0, 60) || `line-${index + 1}`,
    character: asText(source.character, '')
      .replace(/\s+/g, ' ')
      .trimStart()
      .slice(0, DIALOG_LIMITS.character),
    side: oneOf(source.side, DIALOG_SIDES, 'left'),
    position: oneOf(source.position, DIALOG_POSITIONS, 'auto'),
    avatar: asText(source.avatar, '').trim().slice(0, DIALOG_LIMITS.avatar),
    // Кружок аватара: какая часть картинки видна и насколько крупно
    avatarFocus: normalizeDialogFocus(source.avatarFocus),
    avatarZoom: normalizeDialogZoom(source.avatarZoom),
    // NUL недопустим в DOM, но позиции примечаний должны остаться на месте
    text: asText(source.text, '').replace(/\u0000/g, ' ').slice(0, DIALOG_LIMITS.text),
    // Заливка облачка реплики (ТЗ «Заливка»): была общей настройкой сцены, стала у реплики
    fill: normalizeFill(source.fill),
    // Рамка облачка реплики (ТЗ «Рамка», п. 3.2): тоже была общей настройкой
    // сцены. null — автор её ещё не выбирал: облачко рисуется рамкой темы или
    // старой рамкой сцены (data.borderColor, borderWidth, radius), а пустая
    // рамка — это явное «Без рамки» (п. 2.3 ТЗ). Те же правила на клиенте —
    // client/src/utils/dialog.js (dialogLineBorder).
    border: source.border === undefined || source.border === null ? null : normalizeBorder(source.border),
  };
}

function normalizeDialog(data) {
  const rawLines = Array.isArray(data.lines) ? data.lines : [];
  let lines = rawLines
    .slice(0, DIALOG_LIMITS.lines)
    .map((line, index) => (isPlainObject(line) ? normalizeDialogLine(line, index) : null))
    .filter(Boolean);

  if (lines.length === 0) {
    // Совместимость: «Реплика» старого формата — одна реплика
    lines = [normalizeDialogLine({ character: data.character, side: data.side, text: data.text }, 0)];
  }

  // Старый общий цвет облачков сцены (data.bubbleColor) становится заливкой
  // реплик без своей заливки — цвет сразу виден в кнопке «Заливка» (п. 6.2 ТЗ)
  const bubbleColor = normalizeDialogColor(data.bubbleColor);
  if (bubbleColor) {
    lines = lines.map((line) =>
      line.fill.color === '' ? { ...line, fill: { ...FILL_DEFAULT, color: bubbleColor } } : line,
    );
  }

  return {
    lines,
    avatarSize: asInt(data.avatarSize, ...DIALOG_LIMITS.avatarSize, 72),
    bubbleColor: normalizeDialogColor(data.bubbleColor),
    // Старые настройки рамки сцены (ТЗ «Рамка», п. 3.2, 6.1): остаются в данных
    // как были — пока у реплики своей рамки нет (line.border === null), облачко
    // рисуется ими, как до общей кнопки «Рамка». Пределы 0–8 и 0–32 — тоже
    // старые: у выбора в «Рамке» свои 1–2 и 8–12 (server/src/utils/border.js).
    borderColor: normalizeDialogColor(data.borderColor),
    borderWidth: asInt(data.borderWidth, ...DIALOG_LIMITS.borderWidth, 2),
    radius: asInt(data.radius, ...DIALOG_LIMITS.radius, 16),
    showTail: data.showTail !== false,
    tail: oneOf(data.tail, DIALOG_TAILS, 'auto'),
    textAlign: oneOf(data.textAlign, DIALOG_TEXT_ALIGNS, 'left'),
    notes: normalizeNotes(data.notes),
    links: normalizeLinks(data.links),
  };
}

const CONTENT_NORMALIZERS = {
  table: normalizeTable,
  checklist: normalizeChecklist,
  image: normalizeImage,
  video: (data) => ({
    url: asText(data.url).trim(),
    caption: asText(data.caption),
    // Положение блока на слайде; ширина колонки — TheoryContent.width
    align: oneOf(data.align, ['left', 'center', 'right'], 'center'),
    notes: normalizeNotes(data.notes),
    links: normalizeLinks(data.links),
    fill: normalizeFill(data.fill),
    // Рамка подложки видео вместе с подписью (ТЗ «Рамка», п. 3.1)
    border: normalizeBorder(data.border),
  }),
  code: (data) => ({
    language: oneOf(asText(data.language, 'javascript'), CODE_LANGUAGES, 'javascript'),
    filename: asText(data.filename),
    // NUL недопустим в DOM и буфере обмена; меняем на пробел той же длины,
    // чтобы позиции примечаний и ссылок остались на месте.
    code: asText(data.code).replace(/\u0000/g, ' '),
    notes: normalizeNotes(data.notes),
    links: normalizeLinks(data.links),
    fill: normalizeFill(data.fill),
    // Рамка кода (ТЗ «Рамка», п. 3.1) — как у «Текста» и «Важного»
    border: normalizeBorder(data.border),
  }),
  replica: normalizeDialog,
};

/* ------------------------------------------------------------ аудио (ТЗ «Аудио») */

/** Выравнивание аудио внутри колонки (как у видео). */
export const AUDIO_ALIGNS = ['left', 'center', 'right'];

/** Подпись аудио — не длиннее 200 символов. */
export const AUDIO_TITLE_LIMIT = 200;

/** Белый список MIME фрагмента «Аудио»: те же форматы, что принимает загрузка файлов. */
export const AUDIO_MIME_TYPES = Object.keys(AUDIO_MIME_EXT).filter(
  (mime) => !AUDIO_MIME_ALIASES[mime],
);

/** Потолки duration и size — защита от мусора в JSON (40 минут и 200 МБ — в пределах). */
export const AUDIO_LIMITS = { duration: 24 * 60 * 60, size: 10 * 1024 * 1024 * 1024 };

/** Ссылка на аудио: только свой файл (/uploads/…) или прямой http(s)-адрес. */
const AUDIO_URL_PATTERN = /^(\/uploads\/\S+|https?:\/\/\S+)$/i;

/** Секунды с шагом 0.1; 0 — длительность ещё неизвестна (до loadedmetadata). */
function normalizeAudioDuration(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(Math.round(number * 10) / 10, AUDIO_LIMITS.duration);
}

/**
 * Фрагмент «Аудио»: ссылка, подпись, длительность, выравнивание.
 *
 * В отличие от картинки и видео, неверный url или align — ошибка 400: запись
 * должна ссылаться на файл, а черновик без ссылки редактор не отправляет
 * (п. 6.5 ТЗ). Пустые данные (POST /api/contents без data) дают черновик
 * с url: '' — их возвращает defaultContentData.
 */
function normalizeAudio(data) {
  const url = asText(data.url).trim();

  if (!AUDIO_URL_PATTERN.test(url)) {
    return { ok: false, message: 'Ссылка на аудио: нужен адрес /uploads/… или http(s)://…' };
  }

  const align = asText(data.align, 'center');

  if (!AUDIO_ALIGNS.includes(align)) {
    return { ok: false, message: `Выравнивание: допустимые значения — ${AUDIO_ALIGNS.join(', ')}` };
  }

  const mimeType = asText(data.mimeType);
  const fileId = asText(data.fileId).trim();

  return {
    ok: true,
    data: {
      fileId: fileId || null,
      url,
      title: asText(data.title).slice(0, AUDIO_TITLE_LIMIT),
      duration: normalizeAudioDuration(data.duration),
      mimeType: AUDIO_MIME_TYPES.includes(mimeType) ? mimeType : '',
      size: asInt(data.size, 0, AUDIO_LIMITS.size, 0),
      align,
      fill: normalizeFill(data.fill),
      // Рамка подложки записи вместе с подписью (ТЗ «Рамка», п. 3.1)
      border: normalizeBorder(data.border),
    },
  };
}

/* --------------------------------------------------------- «Важное» (оформление) */

/** Пределы оформления блока «Важное» (совпадает с client/src/utils/important.js). */
const IMPORTANT_LIMITS = { borderWidth: [1, 2], radius: [8, 12] };

/**
 * Оформление блока «Важное».
 *
 * Текст «Важного» — Tiptap-документ, а цвета и рамка лежат рядом с ним в
 * data.important: так документ остаётся валидным (data.type === 'doc'), а
 * старые записи без оформления получают значения по умолчанию. Пустой цвет —
 * «как в теме», пустой borderColor — рамка на 18 % темнее фона (клиент).
 */
export function normalizeImportantStyle(value) {
  const source = isPlainObject(value) ? value : {};

  return {
    background: normalizeDialogColor(source.background),
    borderColor: normalizeDialogColor(source.borderColor),
    borderWidth: asInt(source.borderWidth, ...IMPORTANT_LIMITS.borderWidth, 1),
    radius: asInt(source.radius, ...IMPORTANT_LIMITS.radius, 10),
  };
}

/* ------------------------------------------------------------- карточка (нормализация) */

/**
 * Шапка карточки: иконка из белого списка, стрелка сворачивания (п. 2 ТЗ) и
 * заливка шапки (подзадача 1 ТЗ) общей кнопкой «Заливка».
 *
 * fill — заливка шапки в том же формате, что data.fill у фрагмента: цвет,
 * второй цвет градиента, направление и прозрачность. background и color —
 * старые поля одного цвета ('' — цвет темы и текст по контрасту); их читают
 * карточки, сохранённые до появления градиента, пока fill пустая.
 */
function normalizeCardHeader(value) {
  const source = isPlainObject(value) ? value : {};

  return {
    icon: oneOf(source.icon, CARD_ICONS, 'none'),
    showToggle: source.showToggle !== false,
    background: normalizeHex(source.background) ?? '',
    color: normalizeHex(source.color) ?? '',
    fill: normalizeFill(source.fill),
  };
}

/** Пустой Tiptap-документ (одни пустые абзацы) — названия ещё нет. */
function isBlankDoc(doc) {
  const nodes = Array.isArray(doc?.content) ? doc.content : [];
  return nodes.every((node) => node?.type === 'paragraph' && (node.content?.length ?? 0) === 0);
}

/**
 * Название карточки — Tiptap-документ (titleDoc) и простой текст из него.
 * Пустое название допустимо (п. 9 ТЗ): тогда title — пустая строка.
 * Если документа нет (или он пустой), а title пришёл строкой — документ собирается
 * из строки, как у памятки: так работают ручной ввод и старые архивы.
 */
function normalizeCardTitleDoc(data) {
  const given =
    data.titleDoc !== undefined &&
    data.titleDoc !== null &&
    data.titleDoc !== '' &&
    !(isTiptapDoc(data.titleDoc) && isBlankDoc(data.titleDoc));

  return docFromInput(given ? data.titleDoc : data.title);
}

/**
 * Своё название карточки для «Содержания» (ТЗ «Переименование в содержании»,
 * п. 5): одна строка, до 200 символов. Пустая строка допустима (п. 6 ТЗ) —
 * тогда «Содержание» показывает название из шапки. Шапку карточки это поле не
 * меняет и наоборот: titleDoc остаётся прежним.
 */
function normalizeCardOutlineTitle(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, CARD_OUTLINE_TITLE_LIMIT);
}

/**
 * Подпись карточки для «Содержания», поиска и справки (п. 5 ТЗ): приоритет —
 * своё название пункта (data.outlineTitle), затем название из шапки (data.title).
 * Пустая строка — своей подписи нет; «Карточка без названия» рисует клиент.
 */
export function cardOutlineTitle(data) {
  const outline = normalizeCardOutlineTitle(data?.outlineTitle);
  if (outline) return outline;
  return typeof data?.title === 'string' ? data.title : '';
}

/**
 * Карточка-контейнер (ТЗ «Карточка», п. 2): название, шапка, отступы и вложенные
 * фрагменты. Уровней два: во вложенной карточке (depth = 2) других карточек быть
 * не может — 400 «Вложенная карточка не допускается». Вложенная карточка всегда
 * во всю ширину внешней (width = 100), её содержимое нормализуется теми же
 * правилами, что и у обычного фрагмента слайда.
 *
 * Оформление самой карточки — общие поля фрагмента: data.fill (заливка карточки
 * целиком: шапка и тело), data.border (её рамка) и data.cardBorder (рамка
 * карточки фрагмента). Вложенные фрагменты сохраняют своё оформление: заливку,
 * рамку и у «Важного» — data.important (п. 4.2 ТЗ) — карточка его не переписывает.
 */
function normalizeCard(data, depth = 1) {
  const title = normalizeCardTitleDoc(data);
  if (!title.ok) return { ok: false, message: `Карточка: название — ${title.message}` };

  const items = Array.isArray(data.contents) ? data.contents : [];

  if (items.length > CARD_LIMITS.contents) {
    return { ok: false, message: `Карточка: не более ${CARD_LIMITS.contents} фрагментов` };
  }

  const contents = [];

  for (const [index, item] of items.entries()) {
    const label = `Карточка: фрагмент ${index + 1}`;

    if (!isPlainObject(item)) return { ok: false, message: `${label} — ожидается объект` };

    if (!CONTENT_TYPES.includes(item.type)) {
      return {
        ok: false,
        message: `${label} — тип: допустимые значения ${CONTENT_TYPES.join(', ')}`,
      };
    }

    if (item.type === 'card' && depth >= CARD_LIMITS.levels) {
      return { ok: false, message: 'Вложенная карточка не допускается' };
    }

    if (item.type !== 'card' && item.width !== undefined && !CONTENT_WIDTHS.includes(item.width)) {
      return {
        ok: false,
        message: `${label} — ширина: допустимые значения ${CONTENT_WIDTHS.join(', ')}`,
      };
    }

    const nested = normalizeContentData(
      item.type,
      item.data,
      item.type === 'card' ? depth + 1 : depth,
    );
    if (!nested.ok) return { ok: false, message: `${label} — ${nested.message}` };

    contents.push({
      id: cardFragmentId(item.id, index),
      type: item.type,
      // Вложенная карточка всегда во всю ширину внешней (п. 2 ТЗ)
      width: item.type === 'card' ? 100 : item.width ?? 100,
      data: nested.data,
    });
  }

  return {
    ok: true,
    data: {
      titleDoc: title.doc,
      title: docToText(title.doc).slice(0, CARD_TITLE_LIMIT),
      // Своё название для «Содержания» (п. 5 ТЗ «Переименование в
      // содержании»): подпись пункта, а не заголовок в шапке карточки
      outlineTitle: normalizeCardOutlineTitle(data.outlineTitle),
      // Свёрнутость — только вид (п. 2 ТЗ): на печать и поиск не влияет
      collapsed: data.collapsed === true,
      header: normalizeCardHeader(data.header),
      padding: asInt(data.padding, CARD_PADDING.min, CARD_PADDING.max, CARD_PADDING.default),
      contents,
      // «Заливка» и «Рамка» — общие механизмы фрагментов (решение заказчика:
      // своей панели style у карточки нет): fill красит карточку целиком
      // (шапку и тело), border — её рамка, cardBorder — рамка карточки фрагмента
      fill: normalizeFill(data.fill),
      border: normalizeBorder(data.border),
    },
  };
}

/**
 * Карточки на слайде (п. 2, 7 ТЗ «Карточка»): каждая карточка верхнего уровня
 * плюс вложенные в неё подкарточки. Остальные фрагменты не считаются.
 *
 * contents — фрагменты слайда (или тела памятки) в виде { type, data }; лимит
 * 20 карточек проверяют слайд и импорт (contentController, courseArchive).
 */
export function countSlideCards(contents) {
  const list = Array.isArray(contents) ? contents : [];

  return list.reduce((total, item) => {
    if (!isPlainObject(item) || item.type !== 'card') return total;

    const nested = Array.isArray(item.data?.contents) ? item.data.contents : [];
    return total + 1 + nested.filter((child) => isPlainObject(child) && child.type === 'card').length;
  }, 0);
}

/**
 * Плоский список карточек слайда для «Содержания» (п. 3.2 ТЗ «Карточка»):
 * { id, title, parentId, order }.
 *
 * - id — id фрагмента: у карточки слайда это id TheoryContent (он же
 *   data-content-id на странице), у подкарточки — id внутри data.contents;
 * - title — простой текст названия, '' у карточки без названия (подпись
 *   «Карточка без названия» рисует клиент);
 * - parentId — id внешней карточки или null;
 * - order — позиция в списке (0, 1, 2…): подкарточки идут сразу за своей
 *   внешней карточкой, поэтому клиенту не нужен обход дерева.
 *
 * contents — фрагменты слайда в виде { id, type, data }, как их отдаёт
 * GET /api/slides.
 */
export function flattenSlideCards(contents) {
  const list = Array.isArray(contents) ? contents : [];
  const cards = [];

  // Подпись карточки: своё название пункта «Содержания» (п. 5 ТЗ
  // «Переименование в содержании») главнее названия из шапки
  const titleOf = (data) => cardOutlineTitle(data);

  for (const item of list) {
    if (!isPlainObject(item) || item.type !== 'card') continue;

    const id = typeof item.id === 'string' ? item.id : '';
    cards.push({ id, title: titleOf(item.data), parentId: null, order: cards.length });

    const nested = Array.isArray(item.data?.contents) ? item.data.contents : [];

    for (const child of nested) {
      if (!isPlainObject(child) || child.type !== 'card') continue;

      cards.push({
        id: typeof child.id === 'string' ? child.id : '',
        title: titleOf(child.data),
        parentId: id,
        order: cards.length,
      });
    }
  }

  return cards;
}

/* --------------------------------------------- дублирование (ТЗ «Дублирование фрагментов») */

/**
 * Новый id вложенного фрагмента для копии: латиница, цифры и «-» (CARD_FRAGMENT_ID).
 * Формат тот же, что у клиента (CardEditor → utils/card.js), — id уникален в
 * пределах карточки и годится для data-content-id.
 */
export function newFragmentId() {
  return `cf-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** Глубокая копия data фрагмента: JSON-совместимые поля как есть. */
const cloneContentData = (data) => (isPlainObject(data) ? JSON.parse(JSON.stringify(data)) : {});

/**
 * Название копии карточки: к документу шапки дописывается « (копия)» (п. 4 ТЗ).
 * Приписка — отдельный узел без меток: выделение в названии оригинала её не
 * красит. Пустое название копии не дописывается (безымянная карточка остаётся
 * безымянной) — это решает duplicateCardData.
 */
export function appendDocText(doc, suffix) {
  const copy = cloneContentData(doc);
  if (copy.type !== 'doc') return docFromInput(suffix);
  if (typeof suffix !== 'string' || suffix === '') return copy;

  const nodes = Array.isArray(copy.content) ? copy.content : [];
  const last = nodes[nodes.length - 1];

  if (isPlainObject(last) && last.type === 'paragraph') {
    last.content = [...(Array.isArray(last.content) ? last.content : []), { type: 'text', text: suffix }];
  } else {
    nodes.push({ type: 'paragraph', content: [{ type: 'text', text: suffix }] });
  }

  copy.content = nodes;
  return copy;
}

/**
 * Копия вложенных фрагментов карточки (п. 3, 5 ТЗ): у каждого новый id, data как
 * есть — оформление, примечания и ссылки сохраняются. Подкарточка копируется
 * целиком: её содержимое тоже получает новые id, collapsed сбрасывается в
 * false, а название остаётся прежним — « (копия)» дописывает только внешняя
 * карточка (п. 4 ТЗ).
 */
export function duplicateNestedContents(contents) {
  const list = Array.isArray(contents) ? contents : [];

  return list.filter(isPlainObject).map((item) => {
    const copy = {
      id: newFragmentId(),
      type: item.type,
      // Вложенная карточка всегда во всю ширину внешней (п. 2 ТЗ «Карточка»)
      width: item.type === 'card' ? 100 : item.width,
      data: cloneContentData(item.data),
    };

    if (item.type === 'card') {
      copy.data.collapsed = false;
      copy.data.contents = duplicateNestedContents(item.data?.contents);
    }

    return copy;
  });
}

/**
 * Копия карточки слайда (п. 3–4 ТЗ): всё содержимое, включая подкарточки, с
 * новыми id; collapsed — false; к названию внешней карточки дописывается
 * « (копия)» (suffix). Шапка, отступы, заливка и рамка остаются как у оригинала.
 */
export function duplicateCardData(data, { suffix = '' } = {}) {
  const source = isPlainObject(data) ? data : {};
  const copy = cloneContentData(source);
  // Приписка только к непустому названию: у безымянной карточки её нет
  const titleDoc = suffix && docToText(source.titleDoc) !== ''
    ? appendDocText(source.titleDoc, suffix)
    : copy.titleDoc;

  copy.collapsed = false;
  copy.contents = duplicateNestedContents(source.contents);
  copy.titleDoc = titleDoc;
  copy.title = docToText(titleDoc).slice(0, CARD_TITLE_LIMIT);

  // Своё название пункта «Содержания» (п. 5 ТЗ «Переименование в содержании»):
  // у копии та же приписка, что у названия в шапке, — иначе в «Содержании»
  // две карточки выглядели бы одинаково. Пустое остаётся пустым (п. 6 ТЗ)
  const outline = normalizeCardOutlineTitle(source.outlineTitle);
  copy.outlineTitle = outline && suffix
    ? `${outline}${suffix}`.slice(0, CARD_OUTLINE_TITLE_LIMIT)
    : outline;

  return copy;
}

/**
 * Копия вложенного фрагмента или подкарточки внутри data.contents (п. 2, 6 ТЗ):
 * копия встаёт сразу после оригинала — в той же карточке или в той же
 * подкарточке.
 *
 * Возвращает новый список contents, копию и причину отказа: copy = null —
 * фрагмент не найден, limit = 'contents' — в списке уже 50 фрагментов, копия не
 * создаётся (п. 7 ТЗ).
 */
export function duplicateNestedFragment(contents, fragmentId) {
  const list = Array.isArray(contents) ? contents : [];
  const result = [];
  let copy = null;
  let limit = null;

  for (const item of list) {
    if (copy || limit || !isPlainObject(item)) {
      result.push(item);
      continue;
    }

    if (item.id === fragmentId) {
      if (list.length >= CARD_LIMITS.contents) {
        limit = 'contents';
        result.push(item);
        continue;
      }

      [copy] = duplicateNestedContents([item]);
      result.push(item, copy);
      continue;
    }

    if (item.type === 'card') {
      const nested = duplicateNestedFragment(item.data?.contents, fragmentId);

      if (nested.copy || nested.limit) {
        copy = nested.copy;
        limit = nested.limit;
        result.push({ ...item, data: { ...item.data, contents: nested.contents } });
        continue;
      }
    }

    result.push(item);
  }

  return { contents: result, copy, limit };
}

/**
 * Карточка по умолчанию вокруг фрагментов старого слайда (ТЗ «Карточка», п. 6):
 * старые курсы ломаем осознанно — все фрагменты слайда, где нет ни одной
 * карточки, оборачиваются в одну карточку без названия (width 100, оформление
 * по умолчанию), порядок и ширины фрагментов сохраняются.
 *
 * Хелпер один для импорта архива и файла блока (courseArchive) и для экспорта
 * с дублированием блока (courseExport), поэтому экспорт → импорт round-trip
 * даёт одинаковый манифест. Пустой слайд остаётся пустым: оборачивать нечего.
 */
export function wrapContentsInCard(contents) {
  const list = Array.isArray(contents) ? contents : [];
  if (list.length === 0) return [];
  if (list.some((item) => isPlainObject(item) && item.type === 'card')) return list;

  const nested = list.map((item, index) => ({
    // id вложенных фрагментов: клиентский или сгенерированный, как в normalizeCard
    id: cardFragmentId(item?.id, index),
    type: item.type,
    width: CONTENT_WIDTHS.includes(Number(item?.width)) ? Number(item.width) : 100,
    data: item.data,
  }));

  return [
    {
      type: 'card',
      width: 100,
      data: {
        titleDoc: emptyDoc(),
        title: '',
        // Своё название для «Содержания» (п. 5 ТЗ «Переименование в
        // содержании»): у новой карточки его нет — подпись из шапки
        outlineTitle: '',
        collapsed: false,
        // Шапка по умолчанию (подзадача 1): залита цветом темы, текст по контрасту
        header: {
          icon: 'none',
          showToggle: true,
          background: '',
          color: '',
          fill: { ...FILL_DEFAULT },
        },
        padding: CARD_PADDING.default,
        contents: nested,
        fill: normalizeFill(null),
        border: normalizeBorder(null),
        cardBorder: normalizeBorder(null),
      },
    },
  ];
}

/**
 * Проверка и нормализация data для указанного типа.
 * Возвращает { ok: true, data } либо { ok: false, message }.
 *
 * depth — уровень вложенности для карточки: 1 — на слайде, 2 — внутри карточки
 * (третий уровень запрещён, п. 2 ТЗ «Карточка»). Наружу параметр не выходит:
 * контроллеры и архивы зовут normalizeContentData(type, data).
 *
 * Рамка карточки фрагмента (ТЗ «Рамка», п. 3.1, подзадача 10) — своя у любого
 * фрагмента: data.cardBorder, независимо от рамки его тела (data.border).
 * Карточка обводится целиком, поэтому поле есть у всех типов, старые записи
 * без него получают пустую рамку («Без рамки»).
 */
export function normalizeContentData(type, data, depth = 1) {
  const result = normalizeContentDataBody(type, data, depth);
  if (!result.ok) return result;

  return {
    ok: true,
    data: { ...result.data, cardBorder: normalizeBorder(isPlainObject(data) ? data.cardBorder : null) },
  };
}

/** Тело normalizeContentData: проверка и нормализация data по типу фрагмента. */
function normalizeContentDataBody(type, data, depth = 1) {
  if (data === undefined || data === null) {
    return { ok: true, data: defaultContentData(type) };
  }

  if (!isPlainObject(data)) {
    return { ok: false, message: 'Поле data должно быть объектом' };
  }

  if (type === 'text' || type === 'important') {
    if (data.type !== 'doc') {
      return { ok: false, message: 'Для текста ожидается Tiptap-документ (data.type = "doc")' };
    }

    const fill = normalizeDocFill(data);
    const border = normalizeDocBorder(data);

    if (type === 'important') {
      return {
        ok: true,
        data: { ...data, important: normalizeImportantStyle(data.important), fill, border },
      };
    }

    return { ok: true, data: { ...data, fill, border } };
  }

  const merged = { ...defaultContentData(type), ...data };
  const normalize = CONTENT_NORMALIZERS[type];

  // Аудио — единственный тип, который проверяет ссылку и выравнивание строго
  // (400 вместо подстановки значения по умолчанию).
  if (type === 'audio') return normalizeAudio(merged);

  // Карточка сама проверяет вложения (лимиты, уровни, ширину) и передаёт уровень
  // вложенности внутрь, поэтому depth идёт параметром, а не через merged.
  if (type === 'card') return normalizeCard(merged, depth);

  return { ok: true, data: normalize ? normalize(merged) : merged };
}
