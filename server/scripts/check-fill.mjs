// Проверки заливки (ТЗ «Заливка»): формат fill, направления градиента,
// прозрачность, «без заливки». Чистые функции server/src/utils/fill.js —
// сервер и БД не нужны.
//
// Запуск: node scripts/check-fill.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILL_DEFAULT, FILL_DIRECTIONS, hasFill, normalizeFill } from '../src/utils/fill.js';
import { defaultContentData, normalizeContentData } from '../src/utils/content.js';
import { readBlockManifest } from '../src/utils/courseArchive.js';
import { buildBlockManifest } from '../src/utils/courseExport.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

// --- Значения по умолчанию --------------------------------------------------

const empty = normalizeFill(undefined);
check(
  'fill: пустая заливка — «без заливки»',
  empty.color === '' && empty.color2 === '' && empty.opacity === 100 && empty.direction === FILL_DEFAULT.direction,
  JSON.stringify(empty),
);
check('fill: пустая заливка не считается заливкой', !hasFill(empty) && !hasFill(null) && !hasFill({}));

// --- Цвета -------------------------------------------------------------------

const solid = normalizeFill({ color: '#fde8f3' });
check('fill: цвет приводится к #RRGGBB', solid.color === '#FDE8F3', JSON.stringify(solid));
check('fill: короткий цвет раскрывается', normalizeFill({ color: '#abc' }).color === '#AABBCC');
check('fill: без второго цвета — сплошная заливка', solid.color2 === '' && hasFill(solid));
check('fill: мусор вместо цвета — без заливки', normalizeFill({ color: 'red' }).color === '' && !hasFill({ color: 'red' }));
check('fill: второй цвет без основного отбрасывается', normalizeFill({ color2: '#000000' }).color2 === '');
check(
  'fill: градиент хранит оба цвета',
  normalizeFill({ color: '#FFFFFF', color2: '#8b2332' }).color2 === '#8B2332',
  JSON.stringify(normalizeFill({ color: '#FFFFFF', color2: '#8b2332' })),
);

// --- Направление и прозрачность ---------------------------------------------

check(
  'fill: все направления градиента допустимы',
  FILL_DIRECTIONS.every((direction) => normalizeFill({ color: '#FFFFFF', direction }).direction === direction),
);
check('fill: неизвестное направление — сверху вниз', normalizeFill({ color: '#FFFFFF', direction: 'up' }).direction === 'down');
check('fill: прозрачность 0–100', normalizeFill({ color: '#FFFFFF', opacity: 150 }).opacity === 100);
check('fill: отрицательная прозрачность — 0', normalizeFill({ color: '#FFFFFF', opacity: -10 }).opacity === 0);
check('fill: прозрачность округляется', normalizeFill({ color: '#FFFFFF', opacity: 42.6 }).opacity === 43);
check('fill: нулевая прозрачность — заливки не видно', !hasFill({ color: '#FFFFFF', opacity: 0 }));
check('fill: мусор в прозрачности — 100', normalizeFill({ color: '#FFFFFF', opacity: 'abc' }).opacity === 100);

// --- Заливка в data контента (server/src/utils/content.js) -------------------

const doc = { type: 'doc', content: [{ type: 'paragraph' }] };
const normalize = (type, data) => normalizeContentData(type, data).data;

const text = normalize('text', { ...doc, fill: { color: '#dbeafe' } });
check('fill: заливка фрагмента «Текст» сохраняется', text.fill.color === '#DBEAFE' && text.type === 'doc', JSON.stringify(text.fill));
check('fill: «Текст» без заливки — пустая заливка', normalize('text', doc).fill.color === '');

const important = normalize('important', { ...doc, important: { background: '#fef3c7' } });
check(
  'fill: старый фон «Важного» становится текущей заливкой',
  important.fill.color === '#FEF3C7' && important.important.background === '#FEF3C7',
  JSON.stringify(important.fill),
);
check(
  'fill: своя заливка «Важного» важнее старого фона',
  normalize('important', { ...doc, fill: { color: '#dcfce7' }, important: { background: '#fef3c7' } }).fill.color === '#DCFCE7',
);

const checklist = normalize('checklist', { ...defaultContentData('checklist'), fill: { color: '#e2e8f0', opacity: 80 } });
check(
  'fill: чек-лист хранит заливку с прозрачностью',
  checklist.fill.color === '#E2E8F0' && checklist.fill.opacity === 80,
  JSON.stringify(checklist.fill),
);
check('fill: код хранит заливку', normalize('code', { code: 'x', fill: { color: '#abc' } }).fill.color === '#AABBCC');
check('fill: видео хранит заливку', normalize('video', { url: '', fill: { color: '#FFFFFF' } }).fill.color === '#FFFFFF');
check('fill: картинка хранит заливку', normalize('image', { fill: { color: '#FFFFFF' } }).fill.color === '#FFFFFF');
check(
  'fill: аудио хранит заливку',
  normalize('audio', { url: '/uploads/a.mp3', fill: { color: '#FFFFFF', color2: '#000000' } }).fill.color2 === '#000000',
);
check('fill: мусор вместо цвета — без заливки', normalize('code', { fill: { color: 'зелёный' } }).fill.color === '');

// --- Таблица: заливка ячеек -------------------------------------------------

const table = normalize('table', {
  columns: 3,
  rows: 2,
  cellFills: [
    [{ color: '#DBEAFE' }, null, { color: 'bad' }],
    [],
    [{ color: '#FFFFFF' }],
  ],
});
check(
  'fill: таблица хранит заливку ячеек матрицей rows × columns',
  table.cellFills.length === 2 && table.cellFills[0].length === 3,
  JSON.stringify(table.cellFills),
);
check(
  'fill: заливка ячейки нормализуется, пустая — null',
  table.cellFills[0][0].color === '#DBEAFE' && table.cellFills[0][1] === null && table.cellFills[0][2] === null,
  JSON.stringify(table.cellFills[0]),
);
check(
  'fill: лишние строки заливки отбрасываются, пустая строка — null',
  table.cellFills.length === 2 && table.cellFills[1][0] === null,
  JSON.stringify(table.cellFills[1]),
);
check(
  'fill: у таблицы без заливки — матрица null',
  normalize('table', { columns: 2, rows: 2 }).cellFills.every((row) => row.every((cell) => cell === null)),
);

// --- Диалог: заливка облачка реплики ----------------------------------------

const dialog = normalize('replica', {
  lines: [
    { id: 'line-1', character: 'Аня', text: 'Привет', fill: { color: '#FDE8F3' } },
    { id: 'line-2', character: 'Боря', text: 'Привет!' },
  ],
});
check('fill: заливка реплики диалога сохраняется', dialog.lines[0].fill.color === '#FDE8F3', JSON.stringify(dialog.lines[0].fill));
check('fill: реплика без заливки — пустая заливка', dialog.lines[1].fill.color === '');

const legacyDialog = normalize('replica', {
  bubbleColor: '#dbeafe',
  lines: [
    { id: 'line-1', character: 'Аня', text: 'Привет' },
    { id: 'line-2', character: 'Боря', text: 'Привет!', fill: { color: '#DCFCE7' } },
  ],
});
check(
  'fill: старый цвет облачков становится заливкой реплик',
  legacyDialog.lines[0].fill.color === '#DBEAFE',
  JSON.stringify(legacyDialog.lines[0].fill),
);
check(
  'fill: своя заливка реплики важнее старого цвета облачков',
  legacyDialog.lines[1].fill.color === '#DCFCE7' && legacyDialog.bubbleColor === '#DBEAFE',
  JSON.stringify(legacyDialog.lines[1].fill),
);

// --- Заголовки: заливка заголовка (подзадача 9) ------------------------------
// Заливка заголовка слайда, карточки памятки и термина хранится в titleFill:
// формат тот же, что у data.fill фрагмента. Архив переносит её (п. 7.1 ТЗ).

const noFile = () => null;

const exportMemo = buildBlockManifest(
  {
    type: 'memo',
    title: 'Памятка',
    memoSlides: [
      {
        title: 'Слайд 1',
        titleFill: { color: '#AABBCC' },
        cells: [{ title: 'Карточка', titleDoc: null, titleFill: { color: '#DBEAFE' }, body: { version: 2, contents: [] } }],
      },
    ],
  },
  noFile,
);
check(
  'заголовок: заливка заголовка слайда памятки едет в архив',
  exportMemo.memoSlides[0].titleFill?.color === '#AABBCC',
  JSON.stringify(exportMemo.memoSlides[0].titleFill ?? null),
);
check(
  'заголовок: заливка заголовка карточки памятки едет в архив',
  exportMemo.memoSlides[0].cells[0].titleFill?.color === '#DBEAFE',
  JSON.stringify(exportMemo.memoSlides[0].cells[0].titleFill ?? null),
);

const exportTheory = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [{ title: 'Слайд', titleFill: { color: '#FEF3C7' }, contents: [] }],
  },
  noFile,
);
check(
  'заголовок: заливка заголовка слайда теории едет в архив',
  exportTheory.slides[0].titleFill?.color === '#FEF3C7',
  JSON.stringify(exportTheory.slides[0].titleFill ?? null),
);

const exportGlossary = buildBlockManifest(
  {
    type: 'glossary',
    title: 'Глоссарий',
    glossarySections: [
      {
        title: 'Раздел 1',
        terms: [{ id: 't1', term: 'Термин', titleDoc: null, titleFill: { color: '#DCFCE7' }, definition: { version: 2, contents: [] }, related: [] }],
      },
    ],
  },
  noFile,
);
check(
  'заголовок: заливка заголовка термина едет в архив',
  exportGlossary.glossarySections[0].terms[0].titleFill?.color === '#DCFCE7',
  JSON.stringify(exportGlossary.glossarySections[0].terms[0].titleFill ?? null),
);

const importedMemo = readBlockManifest(exportMemo, new Set());
check(
  'заголовок: импорт архива сохраняет заливку заголовков памятки',
  importedMemo.ok &&
    importedMemo.block.memoSlides[0].titleFill?.color === '#AABBCC' &&
    importedMemo.block.memoSlides[0].cells[0].titleFill?.color === '#DBEAFE',
  JSON.stringify(importedMemo.ok ? importedMemo.block.memoSlides[0] : importedMemo),
);

const importedTheory = readBlockManifest(exportTheory, new Set());
check(
  'заголовок: импорт архива сохраняет заливку заголовка слайда',
  importedTheory.ok && importedTheory.block.slides[0].titleFill?.color === '#FEF3C7',
  JSON.stringify(importedTheory.ok ? importedTheory.block.slides[0] : importedTheory),
);

const importedGlossary = readBlockManifest(exportGlossary, new Set());
check(
  'заголовок: импорт архива сохраняет заливку заголовка термина',
  importedGlossary.ok && importedGlossary.block.glossarySections[0].terms[0].titleFill?.color === '#DCFCE7',
  JSON.stringify(importedGlossary.ok ? importedGlossary.block.glossarySections[0].terms[0] : importedGlossary),
);

const rawArchive = readBlockManifest(
  {
    type: 'memo',
    title: 'Памятка',
    memoSlides: [
      {
        title: 'Слайд',
        titleFill: { color: 'мусор', direction: 'вверх' },
        cells: [{ title: 'Карточка', titleFill: { color: '#FFFFFF', color2: '#000000' }, body: { version: 2, contents: [] } }],
      },
    ],
  },
  new Set(),
);
check(
  'заголовок: мусор в заливке заголовка — без заливки',
  rawArchive.ok && rawArchive.block.memoSlides[0].titleFill.color === '' && rawArchive.block.memoSlides[0].titleFill.direction === 'down',
  JSON.stringify(rawArchive.ok ? rawArchive.block.memoSlides[0].titleFill : rawArchive),
);
check(
  'заголовок: градиент заголовка сохраняется при импорте',
  rawArchive.ok &&
    rawArchive.block.memoSlides[0].cells[0].titleFill.color === '#FFFFFF' &&
    rawArchive.block.memoSlides[0].cells[0].titleFill.color2 === '#000000',
  JSON.stringify(rawArchive.ok ? rawArchive.block.memoSlides[0].cells[0].titleFill : rawArchive),
);

const oldArchive = readBlockManifest(
  {
    type: 'memo',
    title: 'Памятка',
    memoSlides: [{ title: 'Старый слайд', cells: [{ title: 'Старая карточка', body: { version: 2, contents: [] } }] }],
  },
  new Set(),
);
check(
  'заголовок: старый архив без заливки заголовков читается (titleFill = null)',
  oldArchive.ok &&
    oldArchive.block.memoSlides[0].titleFill === null &&
    oldArchive.block.memoSlides[0].cells[0].titleFill === null,
  JSON.stringify(oldArchive.ok ? oldArchive.block.memoSlides[0] : oldArchive),
);

// --- Отчёт -------------------------------------------------------------------

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-fill-report.txt');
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
