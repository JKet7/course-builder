// Проверки типа контента «Таблица»: ячейки-документы, объединения, миграция.
// Чистые функции server/src/utils/content.js — сервер и БД не нужны.
//
// Запуск: node scripts/check-table.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONTENT_LIMITS, defaultContentData, normalizeContentData } from '../src/utils/content.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

const normalize = (data) => normalizeContentData('table', data).data;
const isDoc = (value) => Boolean(value) && typeof value === 'object' && value.type === 'doc';
const text = (doc) =>
  (doc?.content ?? [])
    .flatMap((node) => (node.content ?? []).map((child) => child.text ?? ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

// --- Данные по умолчанию ---------------------------------------------------

const empty = defaultContentData('table');
check(
  'table: по умолчанию 2×2 пустых документа',
  empty.columns === 2 &&
    empty.rows === 2 &&
    empty.cells.length === 2 &&
    empty.cells[0].length === 2 &&
    empty.cells.every((row) => row.every(isDoc)) &&
    empty.merges.length === 0,
  JSON.stringify(empty).slice(0, 160),
);
check('table: шапка включена по умолчанию', empty.headerRow === true);

// --- Старый формат: строки + data.notes/data.links -------------------------

const legacy = normalize({
  columns: 2,
  rows: 1,
  headerRow: false,
  cells: [['Срок хранения', 'Год']],
  notes: [{ id: 'n1', text: 'Из ГОСТ', field: 'cell', ref: '0-0', from: 0, to: 4, word: 'Срок' }],
  links: [
    { id: 'l1', kind: 'internal', field: 'cell', ref: '0-1', href: '/block/b1', word: 'Год', from: 0, to: 3, targetBlockId: 'b1', targetType: 'block' },
  ],
});

check('table: строка стала документом', isDoc(legacy.cells[0][0]) && text(legacy.cells[0][0]) === 'Срок хранения');
check(
  'table: примечание стало меткой inlineNote',
  legacy.cells[0][0].content[0].content[0].marks?.[0]?.type === 'inlineNote' &&
    legacy.cells[0][0].content[0].content[0].marks[0].attrs.noteId === 'n1',
  JSON.stringify(legacy.cells[0][0]).slice(0, 200),
);
check(
  'table: ссылка стала меткой link',
  legacy.cells[0][1].content[0].content[0].marks?.[0]?.type === 'link' &&
    legacy.cells[0][1].content[0].content[0].marks[0].attrs.targetBlockId === 'b1',
  JSON.stringify(legacy.cells[0][1]).slice(0, 200),
);
check(
  'table: отдельные notes/links в data больше не остаются',
  legacy.notes === undefined && legacy.links === undefined,
  JSON.stringify(Object.keys(legacy)),
);

// Диапазон «съехал» после ручной правки — слово ищется заново по word
const drifted = normalize({
  columns: 1,
  rows: 1,
  cells: [['Срочно срок хранения']],
  notes: [{ id: 'n2', text: 'Правка', field: 'cell', ref: '0-0', from: 0, to: 4, word: 'срок' }],
});
check(
  'table: примечание ищет слово заново',
  drifted.cells[0][0].content[0].content.find((node) => node.marks?.length)?.text === 'срок',
  JSON.stringify(drifted.cells[0][0]).slice(0, 200),
);

// --- Объединения -----------------------------------------------------------

const merged = normalize({
  columns: 3,
  rows: 2,
  headerRow: false,
  cells: [['Итог', 'мусор', 'ещё'], ['низ', '', '']],
  merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }],
});
check('table: объединение сохраняется', merged.merges.length === 1 && merged.merges[0].colSpan === 2, JSON.stringify(merged.merges));
check('table: текст в закрытой ячейке очищен', text(merged.cells[0][1]) === '', JSON.stringify(merged.cells[0][1]));
check('table: текст верхней левой ячейки на месте', text(merged.cells[0][0]) === 'Итог');

const clamped = normalize({
  columns: 3,
  rows: 2,
  cells: [['a', 'b', 'c'], ['d', 'e', 'f']],
  merges: [
    { row: 0, col: 0, rowSpan: 99, colSpan: 99 },
    { row: 1, col: 1, rowSpan: 1, colSpan: 1 },
    { row: 1, col: 2, rowSpan: 1, colSpan: 5 },
    { row: 0, col: 1, rowSpan: 1, colSpan: 2 },
  ],
});
check(
  'table: объединение обрезано по границам',
  clamped.merges[0].rowSpan === 2 && clamped.merges[0].colSpan === 3,
  JSON.stringify(clamped.merges),
);
check('table: пересечения и одиночные ячейки отброшены', clamped.merges.length === 1, JSON.stringify(clamped.merges));

// --- Ограничения размеров --------------------------------------------------

const big = normalize({
  columns: 99,
  rows: 99,
  cells: Array.from({ length: 99 }, () => Array.from({ length: 99 }, () => '')),
});
check(
  'table: размеры в пределах лимитов',
  big.columns === CONTENT_LIMITS.tableColumns && big.rows === CONTENT_LIMITS.tableRows,
  `${big.columns}×${big.rows}`,
);

const docCell = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Жирный', marks: [{ type: 'bold' }] }] }] };
const kept = normalize({ columns: 1, rows: 1, headerRow: true, cells: [[docCell]] });
check(
  'table: готовый документ ячейки не пересобирается',
  kept.cells[0][0] === docCell || JSON.stringify(kept.cells[0][0]) === JSON.stringify(docCell),
  JSON.stringify(kept.cells[0][0]),
);
check('table: не-объект в ячейке становится пустым документом', text(normalize({ columns: 1, rows: 1, cells: [[42]] }).cells[0][0]) === '42');

// --- Пустая таблица после удаления строк (ТЗ «Удалить строку», п. 3.4) -----

const noRows = normalize({
  columns: 3,
  rows: 0,
  headerRow: true,
  cells: [['мусор', 'мусор', 'мусор']],
  cellFills: [[{ color: '#dbeafe' }, null, null]],
  merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }],
});
check(
  'table: rows: 0 принимается и остаётся нулём',
  noRows.rows === 0 && noRows.columns === 3 && noRows.headerRow === true,
  JSON.stringify({ rows: noRows.rows, columns: noRows.columns, headerRow: noRows.headerRow }),
);
check(
  'table: у пустой таблицы cells, cellFills и merges пустые',
  noRows.cells.length === 0 && noRows.cellFills.length === 0 && noRows.merges.length === 0,
  JSON.stringify({ cells: noRows.cells.length, fills: noRows.cellFills.length, merges: noRows.merges.length }),
);
check(
  'table: пустая таблица переживает повторную нормализацию',
  normalize(noRows).rows === 0 && normalize(noRows).cells.length === 0,
  JSON.stringify(normalize(noRows).rows),
);
check(
  'table: отрицательное число строк — тоже пустая таблица',
  normalize({ columns: 2, rows: -5 }).rows === 0,
  JSON.stringify(normalize({ columns: 2, rows: -5 }).rows),
);
check(
  'table: без data.rows остаётся таблица 2×2 по умолчанию',
  normalize({ columns: 2 }).rows === 2 && normalize({ columns: 2 }).cells.length === 2,
  JSON.stringify(normalize({ columns: 2 }).rows),
);

// Таблица после удаления строки: сервер пересчитывает границы сам
const afterDelete = normalize({
  columns: 3,
  rows: 2,
  headerRow: true,
  cells: [['Итог', '', 'C'], ['A4', 'B4', 'C4']],
  merges: [
    { row: 0, col: 0, rowSpan: 2, colSpan: 2 },
    { row: 1, col: 2, rowSpan: 9, colSpan: 9 },
  ],
  cellFills: [[{ color: '#dbeafe' }, null, null], [null, null, { color: '#fef3c7' }]],
});
check(
  'table: cells после удаления строки имеют размер rows × columns',
  afterDelete.cells.length === afterDelete.rows &&
    afterDelete.cells.every((row) => row.length === afterDelete.columns) &&
    afterDelete.cellFills.length === afterDelete.rows,
  JSON.stringify({ rows: afterDelete.rows, cells: afterDelete.cells.length }),
);
check(
  'table: объединение после удаления строки обрезано по новым границам',
  afterDelete.merges.length === 1 &&
    afterDelete.merges.every((merge) => merge.row + merge.rowSpan <= afterDelete.rows) &&
    afterDelete.merges.every((merge) => merge.col + merge.colSpan <= afterDelete.columns),
  JSON.stringify(afterDelete.merges),
);
check(
  'table: верхняя левая ячейка объединения сохраняет текст, закрытая — пустая',
  text(afterDelete.cells[0][0]) === 'Итог' &&
    text(afterDelete.cells[1][0]) === '' &&
    text(afterDelete.cells[1][2]) === 'C4',
  JSON.stringify(afterDelete.cells.map((row) => text(row[1]))),
);
check(
  'table: лимит строк по-прежнему действует',
  normalize({ columns: 2, rows: CONTENT_LIMITS.tableRows + 10 }).rows === CONTENT_LIMITS.tableRows,
  JSON.stringify(normalize({ columns: 2, rows: CONTENT_LIMITS.tableRows + 10 }).rows),
);

// --- Вставка строки/столбца и перестановка: сервер проверяет результат ------
// Клиент присылает таблицу уже пересобранной (ТЗ «Добавление строки выше
// выделения + перетаскивание строк и столбцов»). Сервер сам обрезает
// объединения по границам, отбрасывает пересечения, чистит закрытые ячейки и
// держит заливку матрицей rows × columns.

const afterInsert = normalize({
  columns: 4,
  rows: 3,
  headerRow: true,
  cells: [
    ['Шаг', '', '', 'Кто'],
    ['', '', '', ''],
    ['Первый', '', '1 день', 'Инженер'],
  ],
  cellFills: [
    [null, null, null, null],
    [null, null, null, null],
    [{ color: '#dbeafe' }, null, null, null],
  ],
  merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 3 }],
});
check(
  'table: после вставки столбца сетка 3 × 4 и объединение на три колонки',
  afterInsert.rows === 3 &&
    afterInsert.columns === 4 &&
    afterInsert.cells.length === 3 &&
    afterInsert.cells.every((row) => row.length === 4) &&
    afterInsert.merges.length === 1 &&
    afterInsert.merges[0].colSpan === 3 &&
    afterInsert.cellFills.length === 3 &&
    afterInsert.cellFills.every((row) => row.length === 4),
  JSON.stringify({ rows: afterInsert.rows, columns: afterInsert.columns, merges: afterInsert.merges }),
);
check(
  'table: после вставки столбца текст и заливка остаются в своих ячейках',
  text(afterInsert.cells[0][0]) === 'Шаг' &&
    text(afterInsert.cells[0][3]) === 'Кто' &&
    text(afterInsert.cells[2][2]) === '1 день' &&
    afterInsert.cellFills[2][0]?.color === '#DBEAFE' &&
    afterInsert.cellFills[2][1] === null,
  JSON.stringify(afterInsert.cells.map((row) => text(row[0]))),
);

// Недосчитанная матрица: клиент прислал 3 колонки при columns: 4 — сервер
// добирает пустые ячейки и заливку, а объединения обрезает по границам
const staleInsert = normalize({
  columns: 4,
  rows: 4,
  headerRow: true,
  cells: [
    ['Шаг', 'Срок', 'Кто'],
    ['', '', ''],
    ['Первый', '1 день', 'Инженер'],
  ],
  cellFills: [[{ color: '#dbeafe' }, null, null]],
  merges: [
    { row: 3, col: 2, rowSpan: 4, colSpan: 4 },
    { row: 0, col: 1, rowSpan: 1, colSpan: 9 },
  ],
});
check(
  'table: недосчитанная матрица после вставки добирается до rows × columns',
  staleInsert.cells.length === 4 &&
    staleInsert.cells.every((row) => row.length === 4) &&
    staleInsert.cellFills.length === 4 &&
    staleInsert.cellFills.every((row) => row.length === 4),
  JSON.stringify({ cells: staleInsert.cells.length, fills: staleInsert.cellFills.length }),
);
check(
  'table: объединения после вставки обрезаны по границам и не пересекаются',
  staleInsert.merges.length === 2 &&
    staleInsert.merges.every((merge) => merge.row + merge.rowSpan <= staleInsert.rows) &&
    staleInsert.merges.every((merge) => merge.col + merge.colSpan <= staleInsert.columns),
  JSON.stringify(staleInsert.merges),
);
check(
  'table: текст остаётся в верхней левой ячейке объединения, закрытые — пустые',
  text(staleInsert.cells[0][0]) === 'Шаг' &&
    text(staleInsert.cells[0][1]) === 'Срок' &&
    text(staleInsert.cells[0][2]) === '' &&
    text(staleInsert.cells[0][3]) === '',
  JSON.stringify(staleInsert.cells[0].map((doc) => text(doc))),
);

// Перестановка строк: объединение переехало целиком — сервер оставляет текст
// в верхнем левом углу, а закрытую ячейку чистит, даже если клиент прислал
// в ней остатки текста
const afterPermute = normalize({
  columns: 3,
  rows: 3,
  headerRow: true,
  cells: [
    ['Шаг', 'Срок', 'Кто'],
    ['Второй', '2 дня', 'Мастер'],
    ['мусор', '1 день', ''],
  ],
  cellFills: [
    [null, null, { color: '#dbeafe' }],
    [{ color: '#fef3c7' }, null, null],
    [null, null, null],
  ],
  merges: [{ row: 1, col: 0, rowSpan: 2, colSpan: 1 }],
});
check(
  'table: перестановка с объединением — текст в верхней левой, закрытая очищена',
  afterPermute.merges.length === 1 &&
    text(afterPermute.cells[1][0]) === 'Второй' &&
    text(afterPermute.cells[2][0]) === '' &&
    text(afterPermute.cells[2][1]) === '1 день',
  JSON.stringify(afterPermute.merges),
);
check(
  'table: заливка после перестановки остаётся у своей ячейки',
  afterPermute.cellFills[0][2]?.color === '#DBEAFE' &&
    afterPermute.cellFills[1][0]?.color === '#FEF3C7' &&
    afterPermute.cellFills[2][0] === null,
  JSON.stringify(afterPermute.cellFills),
);

// Разъехавшиеся ряды: клиент прислал merges: [] — объединение не возвращается
const tornPermute = normalize({
  columns: 3,
  rows: 3,
  headerRow: true,
  cells: [
    ['Второй', '2 дня', 'Мастер'],
    ['Шаг', 'Срок', 'Кто'],
    ['', '1 день', ''],
  ],
  merges: [],
});
check(
  'table: разорванное при перестановке объединение не появляется снова',
  tornPermute.merges.length === 0 &&
    tornPermute.cells.length === 3 &&
    tornPermute.cells.every((row) => row.length === 3) &&
    text(tornPermute.cells[0][0]) === 'Второй' &&
    text(tornPermute.cells[1][0]) === 'Шаг',
  JSON.stringify(tornPermute.merges),
);

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-table-report.txt');
const report = results
  .map((item) => `${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? `\n        ${item.detail}` : ''}`)
  .join('\n');
writeFileSync(reportPath, `${report}\n\n${results.length - failed.length}/${results.length} проверок пройдено\n`, 'utf8');

for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.ok || !item.detail ? '' : ` (${item.detail})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(`Отчёт: ${reportPath}`);
process.exitCode = failed.length ? 1 : 0;
