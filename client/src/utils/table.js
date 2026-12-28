/**
 * Таблица слайда (правка «Работа с таблицей»).
 *
 * Ячейка — не строка, а Tiptap-документ: внутри работают те же возможности,
 * что и у фрагмента «Текст», — жирный, курсив, цвет, размер шрифта, списки,
 * ссылки и примечания. Примечания и ссылки ячейки живут метками внутри
 * документа, поэтому отдельные массивы data.notes / data.links таблице больше
 * не нужны: старые таблицы переносятся в документы при чтении и сохранении
 * (legacyCellDoc, normalizeTableData, normalizeTable на сервере).
 *
 * Объединённые ячейки хранятся списком { row, col, rowSpan, colSpan } у верхней
 * левой ячейки диапазона; текст остальных ячеек диапазона очищается — как в
 * Google Таблицах. Все операции с выделением, объединением и буфером обмена —
 * чистые функции, их проверяют scripts/editor-check.mjs и scripts/render-check.mjs.
 *
 * Заливка ячеек (ТЗ «Заливка», п. 2, 4.6) — матрица data.cellFills rows × columns
 * (null — «без заливки»). Её формат и правила те же, что на сервере
 * (server/src/utils/content.js): у объединённой ячейки заливка у верхней левой
 * и красит весь диапазон.
 *
 * Рамка таблицы (ТЗ «Рамка», п. 3.1, 4.2) — одна на всю таблицу, в data.border
 * (utils/border.js): к ячейке или диапазону она не применяется.
 */

import { normalizeBorder } from './border.js';
import { FILL_DEFAULT, normalizeFill } from './fill.js';
import { placeTextRanges } from './plainText.js';

/** Пределы таблицы по умолчанию (совпадает с CONTENT_LIMITS в helpers.js). */
export const TABLE_LIMITS = { columns: 6, rows: 30 };

/** Тип метки примечания (см. utils/notes.js — модуль не импортируем, чтобы не было цикла). */
const NOTE_MARK_TYPE = 'inlineNote';

/** Пустой Tiptap-документ ячейки: один пустой абзац. */
export const emptyCellDoc = () => ({ type: 'doc', content: [{ type: 'paragraph' }] });

/** Похоже ли значение на Tiptap-документ. */
export function isCellDoc(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.type === 'doc';
}

/**
 * Буква столбца для заголовка сетки (ТЗ «Перетаскивание»): 0 → «A», 5 → «F»,
 * 26 → «AA». Нумерация как в Google Таблицах, чтобы заголовки столбцов и
 * номера строк были привычными.
 */
export function columnLabel(index) {
  let rest = Math.max(0, Math.trunc(Number(index) || 0));
  let label = '';
  do {
    label = String.fromCharCode(65 + (rest % 26)) + label;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return label;
}

/** Целое число в диапазоне [min, max]; иначе — значение по умолчанию. */
function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}

/** Документ из простого текста: каждая строка — абзац. */
export function docFromText(text) {
  const lines = String(text ?? '').split(/\r?\n/);

  return {
    type: 'doc',
    content: lines.map((line) => ({
      type: 'paragraph',
      ...(line ? { content: [{ type: 'text', text: line }] } : {}),
    })),
  };
}

/** Простой текст документа (для буфера обмена, поиска и подсказок). */
export function docToPlainText(doc, separator = ' ') {
  const collect = (node) => {
    if (!node) return '';
    if (typeof node.text === 'string') return node.text;
    return (node.content ?? []).map(collect).join(separator);
  };

  return collect(doc).replace(/\s+/g, ' ').trim();
}

/** Ячейка из сохранённого значения: документ, строка (старый формат) или пусто. */
export function normalizeCell(value) {
  if (isCellDoc(value)) return value;
  if (typeof value === 'string') return docFromText(value);
  return emptyCellDoc();
}

/** Атрибуты метки link из обычной ссылки — копия utils/links.js linkToMarkAttrs. */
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

/**
 * Документ ячейки старого формата: строка + примечания и ссылки с
 * диапазонами from/to. Текст разбивается по границам аннотаций, поэтому
 * метки ставятся на те же слова, что были подчёркнуты в просмотре.
 * Текст не обрезается: диапазоны остаются смещениями в исходной строке.
 */
export function legacyCellDoc(value, notes = [], links = []) {
  const text = String(value ?? '');
  if (!text) return emptyCellDoc();
  if (notes.length === 0 && links.length === 0) return docFromText(text);

  const noteRanges = placeTextRanges(text, notes);
  const linkRanges = placeTextRanges(text, links);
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

/* ------------------------------------------------------- объединённые ячейки */

/** Прямоугольник объединения в координатах сетки. */
export function mergeRect(merge) {
  return {
    top: merge.row,
    left: merge.col,
    bottom: merge.row + merge.rowSpan - 1,
    right: merge.col + merge.colSpan - 1,
  };
}

/** Пересекаются ли два прямоугольника. */
function rectsIntersect(a, b) {
  return a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
}

/** Ячейка входит в прямоугольник. */
export function isInRect(rect, row, column) {
  return row >= rect.top && row <= rect.bottom && column >= rect.left && column <= rect.right;
}

/** Объединение покрывает ячейку. */
function insideMerge(merge, row, column) {
  return (
    row >= merge.row && row < merge.row + merge.rowSpan && column >= merge.col && column < merge.col + merge.colSpan
  );
}

/** Объединение, накрывающее ячейку, или null. */
export function mergeAt(merges, row, column) {
  return (merges ?? []).find((merge) => insideMerge(merge, row, column)) ?? null;
}

/** Ячейка скрыта объединением (её рисует верхняя левая). */
export function isCovered(merges, row, column) {
  const merge = mergeAt(merges, row, column);
  return Boolean(merge) && (merge.row !== row || merge.col !== column);
}

/** Верхняя левая ячейка, которая рисует данную: { row, col }. */
export function anchorOf(merges, row, column) {
  const merge = mergeAt(merges, row, column);
  return merge ? { row: merge.row, col: merge.col } : { row, col: column };
}

/**
 * Объединения после изменения размера таблицы: обрезаются по границам,
 * пересечения отбрасываются, одиночные ячейки в список не попадают.
 */
export function normalizeMerges(merges, rows, columns) {
  const list = Array.isArray(merges) ? merges : [];
  const result = [];
  // Пустая таблица (rows: 0 — ТЗ «Удалить строку», п. 3.4): объединений нет
  if (rows <= 0 || columns <= 0) return result;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;

    const row = clampInt(item.row, 0, rows - 1, 0);
    const col = clampInt(item.col, 0, columns - 1, 0);
    const rowSpan = clampInt(item.rowSpan, 1, rows - row, 1);
    const colSpan = clampInt(item.colSpan, 1, columns - col, 1);
    if (rowSpan === 1 && colSpan === 1) continue;

    const candidate = { row, col, rowSpan, colSpan };
    if (result.some((merge) => rectsIntersect(mergeRect(merge), mergeRect(candidate)))) continue;

    result.push(candidate);
  }

  return result;
}

/** Текст закрытых ячеек объединений не нужен: его рисует верхняя левая. */
function clearCovered(cells, merges) {
  if (merges.length === 0) return cells;

  return cells.map((row, rowIndex) =>
    row.map((doc, columnIndex) => (isCovered(merges, rowIndex, columnIndex) ? emptyCellDoc() : doc)),
  );
}

/**
 * Полная нормализация data таблицы: размеры, ячейки-документы, объединения,
 * заливка ячеек (data.cellFills). Старый формат (строки + data.notes /
 * data.links) переносится в документы.
 */
export function normalizeTableData(data, limits = TABLE_LIMITS) {
  const source = data && typeof data === 'object' ? data : {};
  const columns = clampInt(source.columns, 1, limits.columns, 2);
  // 0 строк — пустая таблица (ТЗ «Удалить строку», п. 3.4): последнюю строку удалить можно
  const rows = clampInt(source.rows, 0, limits.rows, 2);

  const legacyNotes = (Array.isArray(source.notes) ? source.notes : []).filter((note) => note?.field === 'cell');
  const legacyLinks = (Array.isArray(source.links) ? source.links : []).filter((link) => link?.field === 'cell');
  const rawCells = Array.isArray(source.cells) ? source.cells : [];

  let cells = Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) => {
      const value = rawCells[rowIndex]?.[columnIndex];
      if (typeof value === 'string') {
        const ref = `${rowIndex}-${columnIndex}`;
        return legacyCellDoc(
          value,
          legacyNotes.filter((note) => String(note.ref ?? '') === ref),
          legacyLinks.filter((link) => String(link.ref ?? '') === ref),
        );
      }

      return normalizeCell(value);
    }),
  );

  const merges = normalizeMerges(source.merges, rows, columns);
  cells = clearCovered(cells, merges);
  const cellFills = clearCoveredFills(normalizeCellFills(source.cellFills, rows, columns), merges);

  return {
    columns,
    rows,
    cells,
    merges,
    // У новой таблицы первая строка — заголовок (совпадает с data по умолчанию)
    headerRow: source.headerRow === undefined ? true : Boolean(source.headerRow),
    cellFills,
    // Рамка вокруг всей таблицы (п. 3.1, 4.2 ТЗ) — те же правила, что на сервере
    border: normalizeBorder(source.border),
    // Рамка карточки фрагмента на слайде (подзадача 10 ТЗ): у таблицы в
    // определении термина она тоже своя
    cardBorder: normalizeBorder(source.cardBorder),
    notes: [],
    links: [],
  };
}

/** Таблица с новыми размерами: недостающие ячейки пустые, лишние отбрасываются. */
export function resizeTable(data, rows, columns) {
  const cells = Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) =>
      isCellDoc(data.cells?.[rowIndex]?.[columnIndex]) ? data.cells[rowIndex][columnIndex] : emptyCellDoc(),
    ),
  );

  const merges = normalizeMerges(data.merges, rows, columns);
  const cellFills = clearCoveredFills(normalizeCellFills(data.cellFills, rows, columns), merges);
  return { ...data, rows, columns, cells: clearCovered(cells, merges), merges, cellFills };
}

/* --------------------------------------- вставка строки и столбца (ТЗ «Строка выше») */

/** Строка ячейки нужной ширины: недостающие и битые — пустые документы. */
function rowCells(data, row, columns) {
  return Array.from({ length: columns }, (_, column) => {
    const value = data.cells?.[row]?.[column];
    return isCellDoc(value) ? value : emptyCellDoc();
  });
}

/**
 * Вставка пустой строки на позицию `at` (ТЗ «Добавление строки выше выделения»,
 * п. 3.2): новая строка становится строкой `at`, прежние строки сдвигаются вниз.
 *
 * Объединения ниже вставки сдвигаются на +1, объединение, пересекающее место
 * вставки (rowSpan > 1), растягивается на строку — как в Google Таблицах, новая
 * строка попадает внутрь него. Заголовок (`headerRow`) — свойство нулевой
 * строки: вставка на 0 делает заголовком новую строку, старая шапка уходит в
 * тело (п. 3.2 ТЗ). Пустая таблица (rows: 0) получает первую строку; на лимите
 * строк возвращается та же таблица — кнопка в панели при этом заблокирована.
 */
export function insertTableRow(data, at = 0, limits = TABLE_LIMITS) {
  if (!data) return data;

  const rows = Math.max(0, Number(data.rows) || 0);
  const columns = Number(data.columns) || 0;
  const max = Number(limits?.rows) || TABLE_LIMITS.rows;
  if (columns < 1 || rows >= max) return data;

  const index = clampInt(at, 0, rows, rows);
  const total = rows + 1;

  const cells = [];
  const fills = normalizeCellFills(data.cellFills, rows, columns);
  const cellFills = [];
  for (let row = 0; row < total; row += 1) {
    if (row === index) {
      cells.push(Array.from({ length: columns }, () => emptyCellDoc()));
      cellFills.push(Array.from({ length: columns }, () => null));
      continue;
    }
    const from = row > index ? row - 1 : row;
    cells.push(rowCells(data, from, columns));
    cellFills.push(fills[from].slice());
  }

  const merges = [];
  for (const merge of data.merges ?? []) {
    const bottom = merge.row + merge.rowSpan - 1;
    if (merge.row >= index) merges.push({ ...merge, row: merge.row + 1 });
    else if (bottom >= index) merges.push({ ...merge, rowSpan: merge.rowSpan + 1 });
    else merges.push({ ...merge });
  }

  const normalized = normalizeMerges(merges, total, columns);
  return {
    ...data,
    rows: total,
    cells: clearCovered(cells, normalized),
    merges: normalized,
    cellFills: clearCoveredFills(cellFills, normalized),
  };
}

/**
 * Вставка пустого столбца на позицию `at` (ТЗ, п. 3.3: «Добавить столбец» —
 * слева от активного, как «Вставить столбец слева» в Google Таблицах).
 * Правила те же, что у строки: ячейки и заливка сдвигаются, объединения правее
 * вставки сдвигаются на +1, пересекающие место вставки растягиваются на столбец.
 */
export function insertTableColumn(data, at = 0, limits = TABLE_LIMITS) {
  if (!data) return data;

  const rows = Math.max(0, Number(data.rows) || 0);
  const columns = Number(data.columns) || 0;
  const max = Number(limits?.columns) || TABLE_LIMITS.columns;
  if (columns < 1 || columns >= max) return data;

  const index = clampInt(at, 0, columns - 1, columns - 1);
  const total = columns + 1;

  const fills = normalizeCellFills(data.cellFills, rows, columns);
  const cells = [];
  const cellFills = [];
  for (let row = 0; row < rows; row += 1) {
    const line = [];
    const lineFills = [];
    for (let column = 0; column < total; column += 1) {
      if (column === index) {
        line.push(emptyCellDoc());
        lineFills.push(null);
        continue;
      }
      const from = column > index ? column - 1 : column;
      const value = data.cells?.[row]?.[from];
      line.push(isCellDoc(value) ? value : emptyCellDoc());
      lineFills.push(fills[row][from] ?? null);
    }
    cells.push(line);
    cellFills.push(lineFills);
  }

  const merges = [];
  for (const merge of data.merges ?? []) {
    const right = merge.col + merge.colSpan - 1;
    if (merge.col >= index) merges.push({ ...merge, col: merge.col + 1 });
    else if (right >= index) merges.push({ ...merge, colSpan: merge.colSpan + 1 });
    else merges.push({ ...merge });
  }

  const normalized = normalizeMerges(merges, rows, total);
  return {
    ...data,
    columns: total,
    cells: clearCovered(cells, normalized),
    merges: normalized,
    cellFills: clearCoveredFills(cellFills, normalized),
  };
}

/* ------------------------------------ перестановка строк и столбцов (ТЗ «Перетаскивание») */

/**
 * Проверка порядка перестановки: массив длины `size`, в котором каждое число
 * 0…size-1 встречается ровно один раз (order[newIndex] = oldIndex). Битый
 * порядок — null: перестановка с ним не делается, таблица остаётся прежней.
 */
function orderIndices(order, size) {
  if (!Array.isArray(order) || order.length !== size) return null;

  const seen = new Set();
  const result = [];
  for (const value of order) {
    const index = Number(value);
    if (!Number.isInteger(index) || index < 0 || index >= size || seen.has(index)) return null;
    seen.add(index);
    result.push(index);
  }

  return result;
}

/**
 * Объединения после перестановки строк (`axis: 'row'`) или столбцов
 * (`axis: 'col'`): объединение сохраняется, если все его ряды (столбцы)
 * остались соседними, — тогда оно просто переезжает на новое место. Если
 * перестановка разорвала объединение (его ряды разъехались), оно рвётся:
 * ячейки становятся обычными, текст остаётся там, куда переехал бывший
 * верхний левый угол. Возвращаются новые объединения и переносы содержимого
 * (`from*` → `to*`) для случая, когда верхний левый угол объединения оказался
 * не первым его рядом (например, ряды объединения поменялись местами).
 */
function permuteMerges(merges, order, axis) {
  const positions = new Map();
  order.forEach((from, to) => positions.set(from, to));

  const list = [];
  const moves = [];

  for (const merge of merges) {
    if (!merge || typeof merge !== 'object') continue;

    const start = axis === 'row' ? merge.row : merge.col;
    const span = axis === 'row' ? merge.rowSpan : merge.colSpan;

    let first = Infinity;
    let last = -Infinity;
    let broken = false;
    for (let offset = 0; offset < span; offset += 1) {
      const to = positions.get(start + offset);
      if (to === undefined) {
        broken = true;
        break;
      }
      if (to < first) first = to;
      if (to > last) last = to;
    }
    if (broken || last - first + 1 !== span) continue;

    list.push(axis === 'row' ? { ...merge, row: first } : { ...merge, col: first });

    const anchor = positions.get(start);
    const fromRow = axis === 'row' ? anchor : merge.row;
    const fromCol = axis === 'row' ? merge.col : anchor;
    const toRow = axis === 'row' ? first : merge.row;
    const toCol = axis === 'row' ? merge.col : first;
    if (fromRow !== toRow || fromCol !== toCol) moves.push({ fromRow, fromCol, toRow, toCol });
  }

  return { merges: list, moves };
}

/** Перенос содержимого и заливки верхнего левого угла объединения на новое место. */
function applyMergeMoves(cells, cellFills, moves) {
  for (const move of moves) {
    if (cells[move.toRow] && cellFills[move.toRow]) {
      const source = cells[move.fromRow]?.[move.fromCol];
      cells[move.toRow][move.toCol] = isCellDoc(source) ? source : emptyCellDoc();
      cellFills[move.toRow][move.toCol] = cellFills[move.fromRow]?.[move.fromCol] ?? null;
    }
    if (cells[move.fromRow]) cells[move.fromRow][move.fromCol] = emptyCellDoc();
    if (cellFills[move.fromRow]) cellFills[move.fromRow][move.fromCol] = null;
  }
}

/**
 * Перестановка строк таблицы (`order[newRow] = oldRow`) — ТЗ «Перетаскивание»:
 * строку тянут за заголовок, порядок cells / merges / cellFills меняется.
 * Объединения пересчитываются по границам (permuteMerges): остались соседними —
 * переезжают целиком, разъехались — рвутся. Закрытые ячейки объединений
 * очищаются как обычно. `headerRow` — свойство таблицы, а не строки, поэтому
 * флаг не меняется. Тот же порядок (или битый) — та же таблица: лишнего шага
 * истории и перерисовки нет; пустая таблица (rows: 0) тоже не меняется.
 */
export function permuteRows(data, order) {
  if (!data) return data;

  const rows = Math.max(0, Number(data.rows) || 0);
  const columns = Number(data.columns) || 0;
  if (rows < 1 || columns < 1) return data;

  const indices = orderIndices(order, rows);
  if (!indices) return data;
  if (indices.every((value, index) => value === index)) return data;

  const fills = normalizeCellFills(data.cellFills, rows, columns);
  const cells = indices.map((from) => rowCells(data, from, columns));
  const cellFills = indices.map((from) => fills[from].slice());

  const { merges, moves } = permuteMerges(data.merges ?? [], indices, 'row');
  const normalized = normalizeMerges(merges, rows, columns);
  applyMergeMoves(cells, cellFills, moves);

  return {
    ...data,
    cells: clearCovered(cells, normalized),
    merges: normalized,
    cellFills: clearCoveredFills(cellFills, normalized),
  };
}

/**
 * Перестановка столбцов таблицы (`order[newCol] = oldCol`) — то же, что
 * permuteRows, по другой оси: cells / cellFills переставляются внутри каждой
 * строки, объединения пересчитываются по границам столбцов. Ширина таблицы
 * (`columns`) не меняется.
 */
export function permuteColumns(data, order) {
  if (!data) return data;

  const rows = Math.max(0, Number(data.rows) || 0);
  const columns = Number(data.columns) || 0;
  if (rows < 1 || columns < 1) return data;

  const indices = orderIndices(order, columns);
  if (!indices) return data;
  if (indices.every((value, index) => value === index)) return data;

  const fills = normalizeCellFills(data.cellFills, rows, columns);
  const cells = Array.from({ length: rows }, (_, row) =>
    indices.map((from) => {
      const value = data.cells?.[row]?.[from];
      return isCellDoc(value) ? value : emptyCellDoc();
    }),
  );
  const cellFills = Array.from({ length: rows }, (_, row) => indices.map((from) => fills[row][from] ?? null));

  const { merges, moves } = permuteMerges(data.merges ?? [], indices, 'col');
  const normalized = normalizeMerges(merges, rows, columns);
  applyMergeMoves(cells, cellFills, moves);

  return {
    ...data,
    cells: clearCovered(cells, normalized),
    merges: normalized,
    cellFills: clearCoveredFills(cellFills, normalized),
  };
}

/** Записать документ в ячейку (объединённая ячейка пишется в верхнюю левую). */
export function setCellDoc(data, row, column, doc) {
  const anchor = anchorOf(data.merges, row, column);
  const cells = data.cells.map((line, rowIndex) =>
    line.map((cell, columnIndex) => (rowIndex === anchor.row && columnIndex === anchor.col ? doc : cell)),
  );

  return { ...data, cells };
}

/* ---------------------------------------------------------- выделение ячеек */

/** Прямоугольник выделения по двум ячейкам (якорь и текущая). */
export function selectionRect(anchor, focus) {
  return {
    top: Math.min(anchor.row, focus.row),
    left: Math.min(anchor.col, focus.col),
    bottom: Math.max(anchor.row, focus.row),
    right: Math.max(anchor.col, focus.col),
  };
}

/** Ячейки прямоугольника: [{ row, col }]. */
export function rectCells(rect) {
  const cells = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    for (let column = rect.left; column <= rect.right; column += 1) cells.push({ row, col: column });
  }
  return cells;
}

/** Сколько ячеек рисует выделение (объединённые считаются один раз). */
export function selectionAnchors(merges, rect) {
  const seen = new Map();

  for (const cell of rectCells(rect)) {
    const anchor = anchorOf(merges, cell.row, cell.col);
    seen.set(`${anchor.row}-${anchor.col}`, anchor);
  }

  return [...seen.values()];
}

/* ---------------------------------- несмежное выделение (Ctrl+клик, п. 2.2 ТЗ) */

/**
 * ТЗ «Общее редактирование нескольких ячеек таблицы», п. 2.2.
 *
 * Выделение ячеек — прямоугольник anchor→focus и, если он есть, набор
 * несмежных ячеек `keys` (ключи "row:col"). Пока keys === null, выделение
 * прямоугольное, как раньше: его рисует isInRect. Ctrl+клик «растворяет»
 * прямоугольник в наборе — в нём те же ячейки плюс/минус нажатая, — и дальше
 * подсвечиваются только ячейки набора. Anchor и focus не меняются: Shift+клик
 * по-прежнему отсчитывает прямоугольник от прежнего якоря, а Ctrl-набор при
 * этом сбрасывается (keys: null).
 */

/** Ключ ячейки в наборе выделения. */
export function cellKey(row, column) {
  return `${row}:${column}`;
}

/** Ячейка по ключу набора: { row, col } или null (битый ключ). */
export function keyCell(key) {
  const [row, column] = String(key ?? '').split(':');
  const rowIndex = Number(row);
  const columnIndex = Number(column);
  if (!Number.isInteger(rowIndex) || !Number.isInteger(columnIndex)) return null;
  if (rowIndex < 0 || columnIndex < 0) return null;

  return { row: rowIndex, col: columnIndex };
}

/** Ключи всех ячеек прямоугольника. */
export function rectKeys(rect) {
  return rectCells(rect).map((cell) => cellKey(cell.row, cell.col));
}

/**
 * Набор ключей без повторов и без ячеек, закрытых объединением: у объединённой
 * ячейки в наборе только её верхняя левая (п. 5 ТЗ) — текста у закрытых нет.
 */
export function normalizeKeys(merges, keys) {
  const seen = new Set();
  const result = [];

  for (const key of Array.isArray(keys) ? keys : []) {
    const cell = keyCell(key);
    if (!cell) continue;

    const anchor = anchorOf(merges, cell.row, cell.col);
    const anchorKey = cellKey(anchor.row, anchor.col);
    if (seen.has(anchorKey)) continue;

    seen.add(anchorKey);
    result.push(anchorKey);
  }

  return result;
}

/** Ключи выделения: прямоугольник (keys === null) или набор несмежных ячеек. */
export function selectionKeys(data, selection) {
  const merges = data?.merges;
  if (Array.isArray(selection?.keys)) return normalizeKeys(merges, selection.keys);
  if (!selection?.anchor || !selection?.focus) return [];

  return normalizeKeys(merges, rectKeys(selectionRect(selection.anchor, selection.focus)));
}

/** Ячейки выделения по порядку: [{ row, col }] — верхние левые, без повторов. */
export function selectionCellList(data, selection) {
  return selectionKeys(data, selection)
    .map(keyCell)
    .filter(Boolean);
}

/** Сколько ячеек выделено (объединённая считается один раз, п. 5 ТЗ). */
export function selectionCount(data, selection) {
  return selectionKeys(data, selection).length;
}

/** Входит ли ячейка в выделение (у объединённой — по верхней левой). */
export function isCellSelected(data, selection, row, column) {
  const anchor = anchorOf(data?.merges, row, column);
  return selectionKeys(data, selection).includes(cellKey(anchor.row, anchor.col));
}

/**
 * Ctrl+клик (Cmd+клик): ячейка добавляется в набор или убирается из него
 * (п. 2.2 ТЗ). Прямоугольник при этом растворяется в наборе: в нём те же
 * ячейки плюс/минус нажатая, поэтому клик по ячейке внутри диапазона
 * разбивает сплошную подсветку на отдельные ячейки. Anchor и focus остаются
 * прежними — от них Shift+клик строит новый прямоугольник.
 */
export function toggleCellSelection(data, selection, row, column) {
  const anchor = anchorOf(data?.merges, row, column);
  const key = cellKey(anchor.row, anchor.col);
  const keys = selectionKeys(data, selection);

  return {
    ...selection,
    keys: keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key],
  };
}

/** Shift+клик: прямоугольник от прежнего якоря, Ctrl-набор сбрасывается (п. 2.2 ТЗ). */
export function extendCellSelection(data, selection, row, column) {
  const anchor = anchorOf(data?.merges, row, column);
  return { anchor: selection?.anchor ?? anchor, focus: anchor, keys: null };
}

/** Можно ли объединить выделение: минимум две ячейки и ни одного «выхода» за границы. */
export function canMerge(data, rect) {
  const merges = data.merges ?? [];
  if (selectionAnchors(merges, rect).length < 2) return false;

  // Объединение, которое не помещается в выделение, разорвалось бы
  return !merges.some((merge) => {
    const area = mergeRect(merge);
    if (!rectsIntersect(area, rect)) return false;
    return area.top < rect.top || area.left < rect.left || area.bottom > rect.bottom || area.right > rect.right;
  });
}

/** Есть ли в выделении объединённая ячейка (кнопка «Разделить»). */
export function canUnmerge(data, rect) {
  return (data.merges ?? []).some((merge) => rectsIntersect(mergeRect(merge), rect));
}

/** Есть ли текст в выделенных ячейках, кроме верхней левой (предупреждение при объединении). */
export function hasTextOutsideAnchor(data, rect) {
  return (data.cells ?? []).some((line, rowIndex) =>
    line.some((doc, columnIndex) => {
      if (!isInRect(rect, rowIndex, columnIndex)) return false;
      if (rowIndex === rect.top && columnIndex === rect.left) return false;
      return docToPlainText(doc) !== '';
    }),
  );
}

/** Объединить выделение: текст остаётся только в верхней левой ячейке. */
export function mergeRectCells(data, rect) {
  const merges = [
    ...(data.merges ?? []).filter((merge) => !rectsIntersect(mergeRect(merge), rect)),
    { row: rect.top, col: rect.left, rowSpan: rect.bottom - rect.top + 1, colSpan: rect.right - rect.left + 1 },
  ];

  const cells = data.cells.map((line, rowIndex) =>
    line.map((doc, columnIndex) => {
      if (!isInRect(rect, rowIndex, columnIndex)) return doc;
      return rowIndex === rect.top && columnIndex === rect.left ? doc : emptyCellDoc();
    }),
  );

  // Как в Google Таблицах: заливка остаётся у верхней левой ячейки и красит
  // весь объединённый диапазон, у закрытых ячеек она больше не нужна
  const normalized = normalizeMerges(merges, data.rows, data.columns);
  const cellFills = clearCoveredFills(normalizeCellFills(data.cellFills, data.rows, data.columns), normalized);

  return { ...data, cells, merges: normalized, cellFills };
}

/** Разделить объединённые ячейки в выделении: текст остаётся в верхней левой. */
export function unmergeRectCells(data, rect) {
  const merges = (data.merges ?? []).filter((merge) => !rectsIntersect(mergeRect(merge), rect));
  return { ...data, merges };
}

/** Очистить текст выделенных ячеек (Delete). */
export function clearRect(data, rect) {
  const cells = data.cells.map((line, rowIndex) =>
    line.map((doc, columnIndex) => {
      if (!isInRect(rect, rowIndex, columnIndex)) return doc;
      if (isCovered(data.merges, rowIndex, columnIndex)) return doc;
      return emptyCellDoc();
    }),
  );

  return { ...data, cells };
}

/**
 * Очистить перечисленные ячейки: Delete по несмежному выделению (п. 2.2 ТЗ).
 * Ключи — как в наборе выделения ("row:col"); ячейки, закрытые объединением,
 * не трогаем, у объединённой чистится верхняя левая.
 */
export function clearCells(data, keys) {
  const targets = new Set(normalizeKeys(data?.merges, keys));
  if (targets.size === 0) return data;

  const cells = data.cells.map((line, rowIndex) =>
    line.map((doc, columnIndex) =>
      targets.has(cellKey(rowIndex, columnIndex)) && !isCovered(data.merges, rowIndex, columnIndex)
        ? emptyCellDoc()
        : doc,
    ),
  );

  return { ...data, cells };
}

/* -------------------------------------- удаление строк (ТЗ «Удалить строку») */

/**
 * Строки, которые удалит команда «Удалить строку» (ТЗ «Удалить строку», п. 3).
 *
 * Диапазон (anchor→focus) удаляет все строки, которые накрывает, — даже если
 * выделение не целиком в этих строках (п. 3.2, как в Google Таблицах).
 * Несмежный набор (Ctrl+клик, `keys`) — строки своих ячеек: у объединённой
 * ячейки это строка её верхней левой, закрытых строк у набора нет.
 */
export function selectedRows(data, selection) {
  const rows = new Set();
  if (!data) return [];

  if (Array.isArray(selection?.keys)) {
    for (const cell of selectionCellList(data, selection)) {
      if (cell.row >= 0 && cell.row < data.rows) rows.add(cell.row);
    }
  } else if (selection?.anchor && selection?.focus) {
    const rect = selectionRect(selection.anchor, selection.focus);
    for (let row = rect.top; row <= rect.bottom; row += 1) {
      if (row >= 0 && row < data.rows) rows.add(row);
    }
  }

  return [...rows].sort((a, b) => a - b);
}

/** Номера строк в пределах таблицы: [2, 0, 99] → [0, 2] (без повторов). */
function rowIndexes(data, rows) {
  const list = Array.isArray(rows) ? rows : [rows];
  const result = new Set();

  for (const value of list) {
    const row = Number(value);
    if (Number.isInteger(row) && row >= 0 && row < data.rows) result.add(row);
  }

  return [...result].sort((a, b) => a - b);
}

/**
 * Удалить строки таблицы (ТЗ «Удалить строку», п. 3.2–3.6).
 *
 * Строки уходят целиком, оставшиеся сдвигаются вверх. Объединения
 * пересчитываются: строка внутри объединения сжимает его, объединение без
 * живых строк и одиночная ячейка 1×1 в список не попадают (как normalizeMerges).
 * Если удалена верхняя строка объединения, а сам диапазон остался, текст и
 * заливка переезжают на новую верхнюю строку — как в Google Таблицах.
 * Строка заголовка — обычная: после удаления строки 0 заголовок переезжает на
 * следующую (заголовок — всегда первая строка, п. 3.5). Пустой список строк
 * возвращает ту же таблицу, удаление всех строк даёт rows: 0 (п. 3.4).
 */
export function deleteTableRows(data, rows) {
  const doomed = rowIndexes(data, rows);
  if (doomed.length === 0) return data;

  const total = data.rows - doomed.length;
  const kept = [];
  for (let row = 0; row < data.rows; row += 1) if (!doomed.includes(row)) kept.push(row);
  const moved = (row) => kept.filter((item) => item < row).length;

  const cells = kept.map((row) => (data.cells?.[row] ?? []).slice());
  const fills = normalizeCellFills(data.cellFills, data.rows, data.columns);
  const cellFills = kept.map((row) => fills[row].slice());

  const merges = [];
  for (const merge of data.merges ?? []) {
    const alive = [];
    for (let row = merge.row; row < merge.row + merge.rowSpan; row += 1) {
      if (!doomed.includes(row)) alive.push(row);
    }
    if (alive.length === 0) continue;
    if (alive.length === 1 && merge.colSpan === 1) continue;

    const row = moved(alive[0]);
    merges.push({ row, col: merge.col, rowSpan: alive.length, colSpan: merge.colSpan });

    if (!alive.includes(merge.row)) {
      cells[row][merge.col] = data.cells[merge.row][merge.col];
      cellFills[row][merge.col] = fills[merge.row][merge.col];
    }
  }

  const normalized = normalizeMerges(merges, total, data.columns);
  return {
    ...data,
    rows: total,
    cells: clearCovered(cells, normalized),
    merges: normalized,
    cellFills: clearCoveredFills(cellFills, normalized),
  };
}

/**
 * Строка, на которой окажется курсор после удаления (ТЗ «Удалить строку»,
 * п. 3.3): строка выше удалённых, а если удалена верхняя — первая оставшаяся.
 * null — строк не осталось (п. 3.4, пустая таблица).
 */
export function cursorRowAfterDelete(data, rows) {
  const doomed = rowIndexes(data, rows);
  if (doomed.length === 0) return null;

  const total = data.rows - doomed.length;
  if (total <= 0) return null;

  // Строки выше первой удалённой остались на месте — она и есть «строка выше»
  return Math.max(0, Math.min(doomed[0] - 1, total - 1));
}

/* ------------------------------------------- заливка ячеек (ТЗ «Заливка») */

/**
 * Заливка ячеек таблицы (п. 2, 4.6 ТЗ) — матрица data.cellFills rows × columns:
 * cellFills[row][col] — заливка ячейки (utils/fill.js) или null, «без заливки».
 * Формат совпадает с server/src/utils/content.js: пустая заливка не хранится,
 * у объединённой ячейки заливка лежит у верхней левой и красит весь диапазон.
 */

/** Матрица заливки новой таблицы: null — «без заливки» (как на сервере). */
export function emptyCellFills(rows, columns) {
  return Array.from({ length: rows }, () => Array.from({ length: columns }, () => null));
}

/** Заливка ячейки: пустая заливка не хранится — вместо неё null. */
export function normalizeCellFill(value) {
  const fill = normalizeFill(value);
  return fill.color === '' ? null : fill;
}

/** Матрица заливки ячеек rows × columns: недостающие — null, лишние отбрасываются. */
export function normalizeCellFills(value, rows, columns) {
  const source = Array.isArray(value) ? value : [];

  return Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) => normalizeCellFill(source[rowIndex]?.[columnIndex])),
  );
}

/** Закрытые объединением ячейки не рисуются — их заливка не нужна. */
function clearCoveredFills(fills, merges) {
  if (!merges || merges.length === 0) return fills;

  return fills.map((row, rowIndex) =>
    row.map((fill, columnIndex) => (isCovered(merges, rowIndex, columnIndex) ? null : fill)),
  );
}

/** Заливка ячейки (у объединённой — у верхней левой) или null. */
export function cellFillAt(data, row, column) {
  const anchor = anchorOf(data?.merges, row, column);
  return normalizeCellFill(data?.cellFills?.[anchor.row]?.[anchor.col]);
}

/** Одна и та же заливка: та же запись в data.cellFills и та же метка кнопки. */
export function sameFill(a, b) {
  const left = normalizeFill(a);
  const right = normalizeFill(b);
  return (
    left.color === right.color &&
    left.color2 === right.color2 &&
    left.direction === right.direction &&
    left.opacity === right.opacity
  );
}

/**
 * Текущая заливка выделения — её показывает кнопка «Заливка» (п. 1.5 ТЗ).
 * Если выделенные ячейки покрашены по-разному, заливки нет: следующий выбор
 * цвета ляжет на весь диапазон.
 */
export function selectionFill(data, rect) {
  const anchors = selectionAnchors(data?.merges, rect);
  if (anchors.length === 0) return FILL_DEFAULT;

  const first = cellFillAt(data, anchors[0].row, anchors[0].col) ?? FILL_DEFAULT;
  const common = anchors.every((cell) =>
    sameFill(cellFillAt(data, cell.row, cell.col) ?? FILL_DEFAULT, first),
  );

  return common ? first : FILL_DEFAULT;
}

/**
 * Залить выделение: одна ячейка, диапазон, строка, столбец или вся таблица
 * (протяжкой / Shift+клик / Shift+стрелки / Ctrl+A). Пустая заливка снимает фон
 * выбранных ячеек (п. 4.3 ТЗ).
 */
export function applyRectFill(data, rect, fill) {
  const next = normalizeCellFill(fill);
  const anchors = selectionAnchors(data?.merges, rect);
  const isAnchor = (row, column) => anchors.some((cell) => cell.row === row && cell.col === column);

  const fills = normalizeCellFills(data?.cellFills, data.rows, data.columns).map((row, rowIndex) =>
    row.map((cell, columnIndex) => (isAnchor(rowIndex, columnIndex) ? next : cell)),
  );

  return { ...data, cellFills: clearCoveredFills(fills, data.merges ?? []) };
}

/**
 * Текущая заливка набора ячеек (ТЗ «Общее редактирование нескольких ячеек
 * таблицы», п. 4): набор — не обязательно прямоугольник (Ctrl+клик), поэтому
 * заливка считается по ключам, а не по охватывающему диапазону. Если ячейки
 * покрашены по-разному, заливки нет — следующий цвет ляжет на весь набор.
 */
export function cellsFill(data, keys) {
  const anchors = normalizeKeys(data?.merges, keys)
    .map(keyCell)
    .filter(Boolean);
  if (anchors.length === 0) return FILL_DEFAULT;

  const first = cellFillAt(data, anchors[0].row, anchors[0].col) ?? FILL_DEFAULT;
  const common = anchors.every((cell) => sameFill(cellFillAt(data, cell.row, cell.col) ?? FILL_DEFAULT, first));

  return common ? first : FILL_DEFAULT;
}

/**
 * Залить набор ячеек (п. 3, 4 ТЗ): каждая выделенная ячейка целиком, у
 * объединённой заливка остаётся у верхней левой и красит всю её область
 * (п. 5 ТЗ). Пустая заливка снимает фон (п. 4.3 ТЗ «Заливка»).
 */
export function applyCellsFill(data, keys, fill) {
  const next = normalizeCellFill(fill);
  const targets = new Set(normalizeKeys(data?.merges, keys));
  if (targets.size === 0) return data;

  const fills = normalizeCellFills(data?.cellFills, data.rows, data.columns).map((row, rowIndex) =>
    row.map((cell, columnIndex) => (targets.has(cellKey(rowIndex, columnIndex)) ? next : cell)),
  );

  return { ...data, cellFills: clearCoveredFills(fills, data.merges ?? []) };
}

/* --------------------------------------------------------- буфер обмена (TSV) */


/** Таблица в текст с табуляцией и переводами строк — формат Excel и Google Таблиц. */
export function tableToTsv(data) {
  return (data.cells ?? [])
    .map((line) => line.map((doc) => docToPlainText(doc).replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n');
}

/**
 * Вставить матрицу из буфера обмена начиная с ячейки start.
 * Таблица расширяется до нужного размера, но не больше limits.
 * Возвращает { data, rows, columns }: rows/columns — сколько влезло.
 */
export function pasteMatrix(data, start, matrix, limits = TABLE_LIMITS) {
  const source = Array.isArray(matrix) ? matrix : [];
  if (source.length === 0) return { data, rows: 0, columns: 0 };

  const startRow = Math.max(0, Number(start?.row) || 0);
  const startColumn = Math.max(0, Number(start?.col) || 0);
  const width = Math.max(...source.map((line) => (Array.isArray(line) ? line.length : 0)));
  const rows = Math.min(Math.max(data.rows, startRow + source.length), limits.rows);
  const columns = Math.min(Math.max(data.columns, startColumn + width), limits.columns);
  const resized = resizeTable(data, rows, columns);
  let pastedRows = 0;
  let pastedColumns = 0;

  const cells = resized.cells.map((line, rowIndex) =>
    line.map((doc, columnIndex) => {
      const localRow = rowIndex - startRow;
      const localColumn = columnIndex - startColumn;
      if (localRow < 0 || localColumn < 0) return doc;

      const sourceLine = source[localRow];
      if (!Array.isArray(sourceLine) || localColumn >= sourceLine.length) return doc;
      if (isCovered(resized.merges, rowIndex, columnIndex)) return doc;

      pastedRows = Math.max(pastedRows, localRow + 1);
      pastedColumns = Math.max(pastedColumns, localColumn + 1);
      return docFromText(String(sourceLine[localColumn] ?? ''));
    }),
  );

  return { data: { ...resized, cells }, rows: pastedRows, columns: pastedColumns };
}

/** Следующая ячейка в направлении стрелки (объединённые пропускаются). */
export function nextAnchor(data, from, direction) {
  const step = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[direction];
  if (!step) return from;

  let row = from.row + step[0];
  let column = from.col + step[1];

  while (row >= 0 && row < data.rows && column >= 0 && column < data.columns) {
    const anchor = anchorOf(data.merges, row, column);
    if (anchor.row !== from.row || anchor.col !== from.col) return anchor;
    row += step[0];
    column += step[1];
  }

  return from;
}

/** Соседняя ячейка по порядку обхода (Tab / Shift+Tab). */
export function nextInOrder(data, from, delta) {
  const anchors = [];
  for (let row = 0; row < data.rows; row += 1) {
    for (let column = 0; column < data.columns; column += 1) {
      if (!isCovered(data.merges, row, column)) anchors.push({ row, col: column });
    }
  }

  const index = anchors.findIndex((cell) => cell.row === from.row && cell.col === from.col);
  if (index < 0) return from;

  return anchors[Math.min(Math.max(index + delta, 0), anchors.length - 1)];
}
