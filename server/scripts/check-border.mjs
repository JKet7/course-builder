// Проверки рамки (ТЗ «Рамка»): формат border, «без рамки», рамка фрагментов
// (текст, таблица, чек-лист, код, медиа, диалог), заголовков слайда и термина,
// определения термина, перенос в архиве и печать.
// Чистые функции server/src/utils/border.js и content.js — сервер и БД не нужны.
//
// Запуск: node scripts/check-border.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BORDER_DEFAULT, BORDER_STYLES, hasBorder, normalizeBorder } from '../src/utils/border.js';
import { defaultContentData, normalizeContentData } from '../src/utils/content.js';
import { readBlockManifest } from '../src/utils/courseArchive.js';
import { buildBlockManifest } from '../src/utils/courseExport.js';
import { toPrintCourse } from '../src/utils/coursePrint.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

/**
 * Фрагменты слайда из архива: слайд без карточек при экспорте и импорте
 * оборачивается в одну карточку без названия (ТЗ «Карточка», п. 3.3 и 6),
 * поэтому содержимое слайда ищем внутри неё.
 */
function slideFragments(slide) {
  const list = slide?.contents ?? [];
  const card = list.find((item) => item?.type === 'card');

  return card ? card.data?.contents ?? [] : list;
}

// --- Значения по умолчанию --------------------------------------------------

const empty = normalizeBorder(undefined);
check(
  'border: пустая рамка — «без рамки»',
  empty.color === '' && empty.width === BORDER_DEFAULT.width && empty.radius === BORDER_DEFAULT.radius && empty.style === 'solid',
  JSON.stringify(empty),
);
check('border: пустая рамка не считается рамкой', !hasBorder(empty) && !hasBorder(null) && !hasBorder({}));

// --- Цвет, толщина, скругление, линия ---------------------------------------

const solid = normalizeBorder({ color: '#e03131', width: 2, radius: 12, style: 'dashed' });
check(
  'border: цвет приводится к #RRGGBB, поля сохраняются',
  solid.color === '#E03131' && solid.width === 2 && solid.radius === 12 && solid.style === 'dashed',
  JSON.stringify(solid),
);
check('border: короткий цвет раскрывается', normalizeBorder({ color: '#abc' }).color === '#AABBCC');
check('border: мусор вместо цвета — без рамки', normalizeBorder({ color: 'red' }).color === '' && !hasBorder({ color: 'red' }));
check(
  'border: толщина 1–10 px',
  normalizeBorder({ color: '#FFFFFF', width: 40 }).width === 10 &&
    normalizeBorder({ color: '#FFFFFF', width: 7 }).width === 7 &&
    normalizeBorder({ width: 0 }).width === 1,
);
check('border: скругление 8–12 px', normalizeBorder({ radius: 40 }).radius === 12 && normalizeBorder({ radius: -5 }).radius === 8);
check(
  'border: все типы линии допустимы',
  BORDER_STYLES.every((style) => normalizeBorder({ color: '#FFFFFF', style }).style === style),
);
check('border: неизвестный тип линии — сплошная', normalizeBorder({ style: 'wave' }).style === 'solid');
check(
  'border: мусор в полях — значения по умолчанию',
  normalizeBorder({ color: 'red', width: 'abc', radius: 'abc', style: 7 }).width === 1 &&
    normalizeBorder({ radius: 'abc' }).radius === 10 &&
    normalizeBorder([1, 2]).color === '',
);

// --- Стороны рамки (ТЗ «Рамка по отдельным сторонам») ----------------------

const partial = normalizeBorder({ color: '#8B8BF0', width: 2, radius: 12, sides: ['left'] });
check(
  'border: одна сторона сохраняется',
  partial.sides.join(',') === 'left' && hasBorder(partial) && partial.color === '#8B8BF0',
  JSON.stringify(partial),
);
check(
  'border: нет sides — все четыре стороны (старые данные)',
  normalizeBorder({ color: '#8B8BF0' }).sides.join(',') === 'top,right,bottom,left' && empty.sides.length === 4,
  JSON.stringify(normalizeBorder({ color: '#8B8BF0' })),
);
check(
  'border: неизвестные стороны отбрасываются, дубли убираются',
  normalizeBorder({ color: '#8B8BF0', sides: ['left', 'left', 'diagonal', 'top', 'left'] }).sides.join(',') === 'top,left',
);
check(
  'border: порядок сторон канонический',
  normalizeBorder({ color: '#8B8BF0', sides: ['left', 'bottom', 'right', 'top'] }).sides.join(',') === 'top,right,bottom,left',
);
const noSides = normalizeBorder({ color: '#8B8BF0', sides: [] });
check(
  'border: пустой sides — рамки нет',
  noSides.color === '' && noSides.sides.length === 0 && !hasBorder(noSides),
  JSON.stringify(noSides),
);
check(
  'border: sides не массив — все четыре стороны',
  normalizeBorder({ color: '#8B8BF0', sides: 'left' }).sides.length === 4 &&
    normalizeBorder({ color: '#8B8BF0', sides: null }).sides.length === 4,
);

// --- Рамка в data контента (server/src/utils/content.js) --------------------

const doc = { type: 'doc', content: [{ type: 'paragraph' }] };
const normalize = (type, data) => normalizeContentData(type, data).data;
const border = { color: '#e03131', width: 40, radius: 40, style: 'dashed' };

const text = normalize('text', { ...doc, border: { color: '#2f71c8', style: 'dotted' } });
check('border: рамка «Текста» сохраняется', text.border.color === '#2F71C8' && text.border.style === 'dotted' && text.type === 'doc');
check('border: «Текст» без рамки — пустая рамка', normalize('text', doc).border.color === '');

const sidesText = normalize('text', { ...doc, border: { color: '#8b8bf0', width: 2, radius: 12, sides: ['left'] } });
check(
  'border: стороны рамки «Текста» сохраняются',
  sidesText.border.sides.join(',') === 'left' && sidesText.border.color === '#8B8BF0' && sidesText.type === 'doc',
  JSON.stringify(sidesText.border),
);
const noSidesText = normalize('text', { ...doc, border: { color: '#8b8bf0', sides: [] } });
check('border: «Текст» с пустым sides — рамки нет', noSidesText.border.color === '' && !hasBorder(noSidesText.border));
check(
  'border: старые данные без sides читаются как полная рамка',
  normalize('text', { ...doc, border: { color: '#2f71c8' } }).border.sides.join(',') === 'top,right,bottom,left',
);

const table = normalize('table', { columns: 1, rows: 1, cells: [['Код']], border });
check(
  'border: рамка таблицы нормализуется и обрезается',
  table.border.color === '#E03131' && table.border.width === 10 && table.border.radius === 12 && table.border.style === 'dashed',
  JSON.stringify(table.border),
);
check('border: таблица без рамки — пустая рамка', normalize('table', { columns: 1, rows: 1, cells: [['x']] }).border.color === '');

const checklist = normalize('checklist', { ...defaultContentData('checklist'), border });
check(
  'border: рамка чек-листа сохраняется',
  checklist.border.color === '#E03131' && checklist.border.style === 'dashed',
  JSON.stringify(checklist.border),
);

const code = normalize('code', { code: 'const a = 1;', border: { color: '#2f71c8', width: 1, radius: 8, style: 'dotted' } });
check(
  'border: рамка кода сохраняется',
  code.border.color === '#2F71C8' && code.border.style === 'dotted' && code.border.radius === 8,
  JSON.stringify(code.border),
);
check(
  'border: мусор в рамке кода — значения по умолчанию',
  normalize('code', { code: '', border: { color: 'red', width: 99, radius: -5, style: 'wave' } }).border.color === '' &&
    normalize('code', { code: '', border: { width: 'abc' } }).border.width === 1,
);

// Медиа: рамка подложки вместе с подписью (подзадача 7 ТЗ) — data.border у
// картинки, видео и аудио, формат тот же, что у остальных фрагментов.
const image = normalize('image', { url: '/uploads/i.png', caption: 'Схема', border });
check(
  'border: рамка картинки сохраняется вместе с подписью',
  image.border.color === '#E03131' && image.border.style === 'dashed' && image.caption === 'Схема',
  JSON.stringify(image.border),
);
check('border: картинка без рамки — пустая рамка', normalize('image', { url: '/uploads/i.png' }).border.color === '');

const video = normalize('video', { url: 'https://youtu.be/abc', caption: 'Ролик', border });
check(
  'border: рамка видео сохраняется вместе с подписью',
  video.border.color === '#E03131' && video.border.radius === 12 && video.caption === 'Ролик',
  JSON.stringify(video.border),
);
check('border: видео без рамки — пустая рамка', normalize('video', { url: '' }).border.color === '');

const audio = normalize('audio', { url: '/uploads/a.mp3', title: 'Запись', border });
check(
  'border: рамка аудио сохраняется вместе с подписью',
  audio.border.color === '#E03131' && audio.border.style === 'dashed' && audio.title === 'Запись',
  JSON.stringify(audio.border),
);
check('border: аудио без рамки — пустая рамка', normalize('audio', { url: '/uploads/a.mp3' }).border.color === '');

// Диалог: рамка облачка реплики (подзадача 8 ТЗ) — своя у каждой реплики в
// data.lines[].border. Пока рамку реплики не выбирали (border === null),
// облачко рисуется рамкой темы или старой рамкой сцены (borderColor,
// borderWidth, radius) — эти поля остаются в данных как были (п. 3.2, 6.1 ТЗ).
const dialog = normalize('replica', {
  lines: [
    { id: 'line-1', character: 'Клиент', text: 'Привет', border },
    { id: 'line-2', character: 'Менеджер', text: 'Здравствуйте' },
  ],
  borderColor: '#dbeafe',
  borderWidth: 4,
  radius: 20,
});
check(
  'border: рамка реплики диалога нормализуется и обрезается',
  dialog.lines[0].border.color === '#E03131' &&
    dialog.lines[0].border.width === 10 &&
    dialog.lines[0].border.radius === 12 &&
    dialog.lines[0].border.style === 'dashed',
  JSON.stringify(dialog.lines[0].border),
);
check(
  'border: реплика без своей рамки — null, старая рамка сцены сохраняется',
  dialog.lines[1].border === null &&
    dialog.borderColor === '#DBEAFE' &&
    dialog.borderWidth === 4 &&
    dialog.radius === 20,
  JSON.stringify({ border: dialog.lines[1].border, scene: [dialog.borderColor, dialog.borderWidth, dialog.radius] }),
);
const clearedLine = normalize('replica', { lines: [{ id: 'line-1', text: 'Без рамки', border: { color: '' } }] });
check(
  'border: «Без рамки» у реплики — явный выбор, а не null',
  clearedLine.lines[0].border !== null && clearedLine.lines[0].border.color === '',
  JSON.stringify(clearedLine.lines[0].border),
);
check(
  'border: мусор в рамке реплики — значения по умолчанию',
  normalize('replica', { lines: [{ id: 'line-1', border: { color: 'red', width: 99, radius: -5, style: 'wave' } }] })
    .lines[0].border.color === '' &&
    normalize('replica', { lines: [{ id: 'line-1', border: { width: 'abc' } }] }).lines[0].border.width === 1,
);
check(
  'border: новая реплика диалога — рамки ещё нет (null)',
  normalize('replica', defaultContentData('replica')).lines[0].border === null &&
    normalize('replica', defaultContentData('replica')).borderColor === '',
);

const fillAndBorder = normalize('checklist', { ...defaultContentData('checklist'), fill: { color: '#fef3c7' }, border });
check(
  'border: заливка и рамка независимы',
  fillAndBorder.fill.color === '#FEF3C7' && fillAndBorder.border.color === '#E03131',
  JSON.stringify({ fill: fillAndBorder.fill, border: fillAndBorder.border }),
);

// Карточка фрагмента на слайде (п. 3.1 ТЗ, подзадача 10): рамка карточки —
// своя у любого фрагмента в data.cardBorder. Она обводит карточку целиком и с
// рамкой тела (data.border) не связана.
const cardBorder = { color: '#0ca678', width: 1, radius: 8, style: 'dotted' };

const textCardBorder = normalize('text', { ...doc, border, cardBorder });
check(
  'border: рамка карточки «Текста» сохраняется отдельно от рамки тела',
  textCardBorder.cardBorder.color === '#0CA678' &&
    textCardBorder.cardBorder.width === 1 &&
    textCardBorder.cardBorder.radius === 8 &&
    textCardBorder.cardBorder.style === 'dotted' &&
    textCardBorder.border.color === '#E03131',
  JSON.stringify({ border: textCardBorder.border, cardBorder: textCardBorder.cardBorder }),
);
check(
  'border: «Текст» без рамки карточки — пустая рамка карточки',
  normalize('text', doc).cardBorder.color === '',
  JSON.stringify(normalize('text', doc).cardBorder),
);
check(
  'border: рамка карточки есть у всех типов фрагментов',
  ['text', 'table', 'checklist', 'code', 'image', 'video', 'audio', 'replica'].every((type) => {
    // Аудио — единственный тип, который проверяет ссылку строго: даём файл
    const base = type === 'text' ? doc : type === 'audio' ? { url: '/uploads/a.mp3' } : defaultContentData(type);
    return normalize(type, { ...base, cardBorder }).cardBorder.color === '#0CA678';
  }),
);
check(
  'border: мусор в рамке карточки — значения по умолчанию',
  normalize('video', { url: '', cardBorder: { color: 'red', width: 99, radius: -5, style: 'wave' } }).cardBorder.color === '' &&
    normalize('video', { url: '', cardBorder: { color: 'red', width: 99, radius: -5, style: 'wave' } }).cardBorder.width === 10 &&
    normalize('video', { url: '', cardBorder: { color: 'red', width: 99, radius: -5, style: 'wave' } }).cardBorder.radius === 8 &&
    normalize('video', { url: '', cardBorder: { width: 'abc' } }).cardBorder.width === 1 &&
    normalize('video', { url: '', cardBorder: [1, 2] }).cardBorder.color === '',
  JSON.stringify(normalize('video', { url: '', cardBorder: { color: 'red', width: 99, radius: -5, style: 'wave' } }).cardBorder),
);
check(
  'border: «Без рамки» у карточки — явная пустая рамка',
  normalize('checklist', { ...defaultContentData('checklist'), border, cardBorder: { color: '' } }).cardBorder.color === '' &&
    normalize('checklist', { ...defaultContentData('checklist'), border, cardBorder: { color: '' } }).border.color === '#E03131',
);
check(
  'border: новый фрагмент без рамки карточки — пустая рамка карточки',
  normalize('image', defaultContentData('image')).cardBorder.color === '' &&
    normalize('replica', defaultContentData('replica')).cardBorder.color === '',
);

// --- Архив (п. 7.1 ТЗ) ------------------------------------------------------

const noFile = () => null;

const exportTheory = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      {
        title: 'Слайд',
        contents: [
          { type: 'image', data: { url: '', caption: 'Схема', border }, width: 100 },
          { type: 'video', data: { url: '', caption: 'Ролик', border: { color: '#2f71c8', style: 'dotted' } }, width: 100 },
          { type: 'audio', data: { url: '/uploads/a.mp3', title: 'Запись', border }, width: 100 },
        ],
      },
    ],
  },
  noFile,
);
const importedTheory = readBlockManifest(exportTheory, new Set(['/uploads/a.mp3']));
const importedTheoryFragments = importedTheory.ok ? slideFragments(importedTheory.block.slides[0]) : [];

check(
  'border: архив переносит рамку медиа',
  importedTheory.ok &&
    importedTheoryFragments[0].data.border.color === '#E03131' &&
    importedTheoryFragments[1].data.border.style === 'dotted' &&
    importedTheoryFragments[2].data.border.style === 'dashed',
  JSON.stringify(importedTheory.ok ? importedTheoryFragments.map((item) => item.data.border) : importedTheory),
);

const dialogArchive = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      {
        title: 'Слайд',
        contents: [
          {
            type: 'replica',
            data: {
              lines: [
                { id: 'line-1', character: 'Клиент', text: 'Привет', border },
                { id: 'line-2', character: 'Менеджер', text: 'Здравствуйте' },
              ],
              avatarSize: 72,
              bubbleColor: '',
              borderColor: '#dbeafe',
              borderWidth: 4,
              radius: 20,
              showTail: true,
              tail: 'auto',
              textAlign: 'left',
            },
            width: 100,
          },
        ],
      },
    ],
  },
  noFile,
);
const importedDialog = readBlockManifest(dialogArchive, new Set());
const importedDialogFragments = importedDialog.ok ? slideFragments(importedDialog.block.slides[0]) : [];
const importedDialogData = importedDialogFragments[0]?.data;

check(
  'border: архив переносит рамку реплики диалога, старые поля сцены на месте',
  importedDialog.ok &&
    importedDialogData.lines[0].border.color === '#E03131' &&
    importedDialogData.lines[0].border.style === 'dashed' &&
    importedDialogData.lines[1].border === null &&
    importedDialogData.borderColor === '#DBEAFE' &&
    importedDialogData.borderWidth === 4,
  JSON.stringify(
    importedDialog.ok
      ? {
          lines: importedDialogData.lines.map((line) => line.border),
          scene: [importedDialogData.borderColor, importedDialogData.borderWidth, importedDialogData.radius],
        }
      : importedDialog,
  ),
);

const oldArchive = readBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [{ title: 'Старый слайд', contents: [{ type: 'image', data: { url: '' }, width: 100 }] }],
  },
  new Set(),
);
const oldArchiveFragments = oldArchive.ok ? slideFragments(oldArchive.block.slides[0]) : [];

check(
  'border: старый архив без рамки читается (рамка пустая)',
  oldArchive.ok && oldArchiveFragments[0].data.border.color === '',
  JSON.stringify(oldArchive.ok ? oldArchiveFragments[0].data.border : oldArchive),
);
check(
  'border: старый архив без рамки заголовка — titleBorder пустой (null)',
  oldArchive.ok && oldArchive.block.slides[0].titleBorder === null,
  JSON.stringify(oldArchive.ok ? oldArchive.block.slides[0].titleBorder : oldArchive),
);

// Карточка фрагмента на слайде (подзадача 10 ТЗ): рамка карточки едет в
// архиве вместе с фрагментом (data.cardBorder), старые архивы без неё читаются
// с пустой рамкой.
const cardArchive = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      {
        title: 'Слайд',
        contents: [
          { type: 'image', data: { url: '', caption: 'Схема', border, cardBorder }, width: 100 },
          { type: 'audio', data: { url: '/uploads/a.mp3', title: 'Запись', cardBorder }, width: 100 },
          { type: 'replica', data: { lines: [{ id: 'line-1', character: 'Клиент', text: 'Привет' }] }, width: 100 },
        ],
      },
    ],
  },
  noFile,
);
const importedCardBorders = readBlockManifest(cardArchive, new Set(['/uploads/a.mp3']));
const importedCardBorderFragments = importedCardBorders.ok ? slideFragments(importedCardBorders.block.slides[0]) : [];

check(
  'border: архив переносит рамку карточки фрагмента',
  importedCardBorders.ok &&
    importedCardBorderFragments[0].data.cardBorder.color === '#0CA678' &&
    importedCardBorderFragments[0].data.cardBorder.style === 'dotted' &&
    importedCardBorderFragments[0].data.border.color === '#E03131' &&
    importedCardBorderFragments[1].data.cardBorder.width === 1 &&
    importedCardBorderFragments[2].data.cardBorder.color === '',
  JSON.stringify(
    importedCardBorders.ok ? importedCardBorderFragments.map((item) => item.data.cardBorder) : importedCardBorders,
  ),
);
check(
  'border: старый архив без рамки карточки — карточка без рамки',
  oldArchive.ok && oldArchiveFragments[0].data.cardBorder.color === '',
  JSON.stringify(oldArchive.ok ? oldArchiveFragments[0].data.cardBorder : oldArchive),
);

// Заголовки (подзадача 9 ТЗ): рамка заголовка слайда теории и термина —
// titleBorder; рамка определения термина — border. В архиве те же поля, формат
// тот же, что у data.border фрагмента; старые записи без полей — null.

const titleArchive = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      { title: 'Слайд с рамкой', titleBorder: border, contents: [] },
      { title: 'Слайд без рамки', contents: [] },
    ],
  },
  noFile,
);
const importedTitles = readBlockManifest(titleArchive, new Set());
check(
  'border: архив переносит рамку заголовка слайда теории',
  importedTitles.ok &&
    importedTitles.block.slides[0].titleBorder.color === '#E03131' &&
    importedTitles.block.slides[0].titleBorder.width === 10 &&
    importedTitles.block.slides[0].titleBorder.radius === 12 &&
    importedTitles.block.slides[0].titleBorder.style === 'dashed' &&
    importedTitles.block.slides[1].titleBorder === null,
  JSON.stringify(
    importedTitles.ok ? importedTitles.block.slides.map((slide) => slide.titleBorder) : importedTitles,
  ),
);

const glossaryBorderArchive = buildBlockManifest(
  {
    type: 'glossary',
    title: 'Термины',
    glossarySections: [
      {
        title: 'Раздел',
        terms: [
          {
            id: 'term-1',
            term: 'Термин',
            titleBorder: border,
            border: { color: '#0ca678', width: 1, radius: 8, style: 'dotted' },
            definition: { version: 2, contents: [] },
            related: [],
          },
        ],
      },
    ],
  },
  noFile,
);
const importedGlossaryBorders = readBlockManifest(glossaryBorderArchive, new Set());
const glossaryTerm = importedGlossaryBorders.ok
  ? importedGlossaryBorders.block.glossarySections[0]?.terms?.[0]
  : null;
check(
  'border: архив переносит рамку заголовка и определения термина',
  Boolean(glossaryTerm) &&
    glossaryTerm.titleBorder.color === '#E03131' &&
    glossaryTerm.titleBorder.width === 10 &&
    glossaryTerm.border.color === '#0CA678' &&
    glossaryTerm.border.style === 'dotted',
  JSON.stringify(
    glossaryTerm
      ? { title: glossaryTerm.titleBorder, definition: glossaryTerm.border }
      : importedGlossaryBorders,
  ),
);

const junkBorderArchive = readBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      {
        title: 'Мусорная рамка',
        titleBorder: { color: 'red', width: 99, radius: -5, style: 'wave' },
        contents: [],
      },
    ],
  },
  new Set(),
);
check(
  'border: мусор в рамке заголовка из архива — «без рамки», пределы по умолчанию',
  junkBorderArchive.ok &&
    junkBorderArchive.block.slides[0].titleBorder.color === '' &&
    junkBorderArchive.block.slides[0].titleBorder.width === 10 &&
    junkBorderArchive.block.slides[0].titleBorder.radius === 8 &&
    junkBorderArchive.block.slides[0].titleBorder.style === 'solid',
  JSON.stringify(junkBorderArchive.ok ? junkBorderArchive.block.slides[0].titleBorder : junkBorderArchive),
);

// Стороны рамки (ТЗ «Рамка по отдельным сторонам»): sides едет в архив как есть,
// старый архив без sides читается как полная рамка.
const sidesBorder = { color: '#8b8bf0', width: 2, radius: 12, sides: ['left'] };
const sidesArchive = buildBlockManifest(
  {
    type: 'theory',
    title: 'Теория',
    slides: [
      {
        title: 'Слайд',
        contents: [
          { type: 'image', data: { url: '', caption: 'Схема', border: sidesBorder, cardBorder: sidesBorder }, width: 100 },
          { type: 'image', data: { url: '', caption: 'Старая', border: { color: '#2f71c8' } }, width: 100 },
        ],
      },
    ],
  },
  noFile,
);
const exportedSides = slideFragments(sidesArchive.slides[0]);
const importedSides = readBlockManifest(sidesArchive, new Set());
const importedSidesFragments = importedSides.ok ? slideFragments(importedSides.block.slides[0]) : [];

check(
  'border: архив переносит стороны рамки и рамки карточки (round-trip)',
  importedSides.ok &&
    exportedSides[0].data.border.sides.join(',') === 'left' &&
    exportedSides[0].data.cardBorder.sides.join(',') === 'left' &&
    importedSidesFragments[0].data.border.sides.join(',') === 'left' &&
    importedSidesFragments[0].data.cardBorder.sides.join(',') === 'left' &&
    importedSidesFragments[0].data.border.color === '#8B8BF0',
  JSON.stringify(
    importedSides.ok
      ? importedSidesFragments.map((item) => [item.data.border, item.data.cardBorder])
      : importedSides,
  ),
);
check(
  'border: архив без sides читается как полная рамка',
  importedSides.ok && importedSidesFragments[1].data.border.sides.join(',') === 'top,right,bottom,left',
  JSON.stringify(importedSides.ok ? importedSidesFragments[1].data.border : importedSides),
);

// --- Печать (п. 5.2 ТЗ) ------------------------------------------------------
// Печатная модель отдаёт те же поля: заголовки слайда и термина — titleBorder,
// определение термина — border. Лист белый, поэтому клиент печатает рамку как
// выбрана (BorderDarkContext = false).

const printModel = toPrintCourse({
  id: 'course-border',
  title: 'Курс с рамкой',
  description: '',
  updatedAt: new Date('2026-12-23T10:00:00.000Z'),
  blocks: [
    {
      id: 'pb-theory',
      type: 'theory',
      title: 'Теория',
      description: '',
      coverImage: '',
      order: 0,
      slides: [{ id: 'pb-slide', title: 'Слайд', titleBorder: border, order: 0, contents: [] }],
    },
    {
      id: 'pb-glossary',
      type: 'glossary',
      title: 'Глоссарий',
      description: '',
      coverImage: '',
      order: 1,
      glossarySections: [
        {
          id: 'pb-gs',
          title: 'Раздел',
          order: 0,
          terms: [
            {
              id: 'pb-term',
              term: 'Термин',
              titleBorder: border,
              border,
              definition: { version: 2, contents: [] },
              related: [],
              order: 0,
            },
          ],
        },
      ],
    },
  ],
});
check(
  'border: печать получает рамку заголовков слайда и термина, определения термина',
  printModel.blocks[0].slides[0].titleBorder.color === '#e03131' &&
    printModel.blocks[1].glossarySections[0].terms[0].titleBorder.color === '#e03131' &&
    printModel.blocks[1].glossarySections[0].terms[0].border.style === 'dashed',
  JSON.stringify(
    printModel.blocks.map((block) => ({
      type: block.type,
      slide: block.slides?.[0]?.titleBorder ?? null,
      term: block.glossarySections?.[0]?.terms?.[0]?.border ?? null,
    })),
  ),
);

// Карточка фрагмента на слайде (подзадача 10 ТЗ): рамка карточки печатается
// как в редакторе и чтении, в том числе у аудио — его данные в печатной
// модели обрезаны до подписи, длительности и ссылки.
const printCardModel = toPrintCourse({
  id: 'course-card-border',
  title: 'Курс с рамкой карточки',
  description: '',
  updatedAt: new Date('2026-12-23T10:00:00.000Z'),
  blocks: [
    {
      id: 'pc-theory',
      type: 'theory',
      title: 'Теория',
      description: '',
      coverImage: '',
      order: 0,
      slides: [
        {
          id: 'pc-slide',
          title: 'Слайд',
          titleFill: null,
          titleBorder: null,
          order: 0,
          contents: [
            { id: 'pc-text', type: 'text', data: { ...doc, cardBorder }, width: 100 },
            {
              id: 'pc-audio',
              type: 'audio',
              data: { fileId: null, url: '/uploads/a.mp3', title: 'Запись', duration: 12, mimeType: '', size: 0, cardBorder },
              width: 100,
            },
          ],
        },
      ],
    },
  ],
});
check(
  'border: печать получает рамку карточки фрагмента (в том числе у аудио)',
  printCardModel.blocks[0].slides[0].contents[0].data.cardBorder.color.toLowerCase() === '#0ca678' &&
    printCardModel.blocks[0].slides[0].contents[0].data.cardBorder.style === 'dotted' &&
    printCardModel.blocks[0].slides[0].contents[1].data.cardBorder.color.toLowerCase() === '#0ca678' &&
    printCardModel.blocks[0].slides[0].contents[1].data.url === '/uploads/a.mp3' &&
    printCardModel.blocks[0].slides[0].contents[1].data.title === 'Запись' &&
    printCardModel.blocks[0].slides[0].contents[1].data.fileId === undefined,
  JSON.stringify(printCardModel.blocks[0].slides[0].contents.map((item) => item.data)),
);

// Стороны рамки в печати (ТЗ «Рамка по отдельным сторонам»): sides доезжает и у
// фрагмента (data.border), и у карточки фрагмента (data.cardBorder, в том числе
// у аудио), и у карточки-контейнера.
const printSidesModel = toPrintCourse({
  id: 'course-border-sides',
  title: 'Курс с рамкой по сторонам',
  description: '',
  updatedAt: new Date('2026-12-26T10:00:00.000Z'),
  blocks: [
    {
      id: 'ps-theory',
      type: 'theory',
      title: 'Теория',
      description: '',
      coverImage: '',
      order: 0,
      slides: [
        {
          id: 'ps-slide',
          title: 'Слайд',
          titleFill: null,
          titleBorder: { color: '#8b8bf0', width: 2, radius: 12, sides: ['top', 'bottom'] },
          order: 0,
          contents: [
            { id: 'ps-text', type: 'text', data: { ...doc, border: sidesBorder, cardBorder: sidesBorder }, width: 100 },
            {
              id: 'ps-audio',
              type: 'audio',
              data: { fileId: null, url: '/uploads/a.mp3', title: 'Запись', duration: 12, mimeType: '', size: 0, cardBorder: sidesBorder },
              width: 100,
            },
            {
              id: 'ps-card',
              type: 'card',
              data: {
                ...defaultContentData('card'),
                border: sidesBorder,
                cardBorder: sidesBorder,
                contents: [{ id: 'ps-inner', type: 'text', data: { ...doc, border: sidesBorder }, width: 100 }],
              },
              width: 100,
            },
          ],
        },
      ],
    },
  ],
});
const printSidesSlide = printSidesModel.blocks[0].slides[0];

check(
  'border: печать получает стороны рамки фрагмента и его карточки',
  printSidesSlide.contents[0].data.border.sides.join(',') === 'left' &&
    printSidesSlide.contents[0].data.cardBorder.sides.join(',') === 'left',
  JSON.stringify(printSidesSlide.contents[0].data),
);
check(
  'border: печать получает стороны рамки карточки у аудио',
  printSidesSlide.contents[1].data.cardBorder.sides.join(',') === 'left' &&
    printSidesSlide.contents[1].data.url === '/uploads/a.mp3' &&
    printSidesSlide.contents[1].data.fileId === undefined,
  JSON.stringify(printSidesSlide.contents[1].data),
);
check(
  'border: печать получает стороны рамки карточки-контейнера и вложенного фрагмента',
  printSidesSlide.contents[2].data.border.sides.join(',') === 'left' &&
    printSidesSlide.contents[2].data.cardBorder.sides.join(',') === 'left' &&
    printSidesSlide.contents[2].data.contents[0].data.border.sides.join(',') === 'left',
  JSON.stringify(printSidesSlide.contents[2].data),
);
check(
  'border: печать получает стороны рамки заголовка слайда',
  printSidesSlide.titleBorder.sides.join(',') === 'top,bottom',
  JSON.stringify(printSidesSlide.titleBorder),
);

// --- Отчёт -------------------------------------------------------------------

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-border-report.txt');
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
