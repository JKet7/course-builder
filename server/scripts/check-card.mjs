// Проверки карточки-контейнера (ТЗ «Карточка»): нормализация, название,
// шапка, отступы, вложения и лимиты, запрет вложенной карточки, оформление
// (общие «Заливка» и «Рамка», «Важное» сохраняет своё), лимит 20 карточек на
// слайд при импорте, плоский список карточек слайда (cards) для «Содержания».
// Чистые функции server/src/utils/content.js, contentBody.js и courseArchive.js
// — сервер и БД не нужны.
//
// Запуск: node scripts/check-card.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CARD_ICONS,
  CARD_LIMITS,
  CARD_PADDING,
  CARD_TITLE_LIMIT,
  CONTENT_TYPES,
  countSlideCards,
  defaultContentData,
  flattenSlideCards,
  normalizeContentData,
} from '../src/utils/content.js';
import { normalizeContentBody } from '../src/utils/contentBody.js';
import { readBlockManifest } from '../src/utils/courseArchive.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

const doc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const fragment = (id, type, width = 100) => ({ id, type, width, data: doc('Текст') });

// --- Тип и данные по умолчанию ------------------------------------------------------

check('тип card есть в CONTENT_TYPES (первым пунктом)', CONTENT_TYPES[0] === 'card', CONTENT_TYPES.join(', '));

const emptyCard = defaultContentData('card');
check(
  'card: данные по умолчанию — пустое название, шапка, отступы и пустые contents',
  emptyCard.title === '' &&
    emptyCard.collapsed === false &&
    emptyCard.header.icon === 'none' &&
    emptyCard.header.showToggle === true &&
    emptyCard.padding === CARD_PADDING.default &&
    Array.isArray(emptyCard.contents) &&
    emptyCard.contents.length === 0,
  JSON.stringify(emptyCard),
);

const empty = normalizeContentData('card', {});
check(
  'card: пустая карточка допустима (п. 9 ТЗ)',
  empty.ok && empty.data.title === '' && empty.data.contents.length === 0,
  JSON.stringify(empty),
);

// --- Название ----------------------------------------------------------------------

const titled = normalizeContentData('card', { titleDoc: doc('Суть за 30 секунд'), contents: [] });
check(
  'название: title — простой текст из titleDoc',
  titled.ok && titled.data.title === 'Суть за 30 секунд',
  JSON.stringify(titled.ok ? titled.data.title : titled),
);

const fromString = normalizeContentData('card', { title: 'Название строкой', contents: [] });
check(
  'название: строка вместо titleDoc собирает документ',
  fromString.ok && fromString.data.title === 'Название строкой' && fromString.data.titleDoc?.type === 'doc',
  JSON.stringify(fromString.ok ? fromString.data.titleDoc : fromString),
);

const longTitle = normalizeContentData('card', { title: 'я'.repeat(CARD_TITLE_LIMIT + 50), contents: [] });
check(
  `название: обрезка до ${CARD_TITLE_LIMIT} символов`,
  longTitle.ok && longTitle.data.title.length === CARD_TITLE_LIMIT,
  String(longTitle.ok ? longTitle.data.title.length : ''),
);

const brokenTitle = normalizeContentData('card', { titleDoc: { type: 'paragraph' }, contents: [] });
check('название: не документ и не строка — 400', !brokenTitle.ok, brokenTitle.message);

// --- Шапка -------------------------------------------------------------------------

const header = normalizeContentData('card', { header: { icon: 'book', showToggle: false }, contents: [] });
check(
  'шапка: иконка из белого списка и стрелка сворачивания',
  header.data.header.icon === 'book' && header.data.header.showToggle === false,
  JSON.stringify(header.data.header),
);

const strangerIcon = normalizeContentData('card', { header: { icon: 'чужое' }, contents: [] });
check(
  'шапка: неизвестная иконка — none, стрелка по умолчанию включена',
  strangerIcon.data.header.icon === 'none' && strangerIcon.data.header.showToggle === true,
  JSON.stringify(strangerIcon.data.header),
);

check(
  `шапка: белый список иконок (${CARD_ICONS.length})`,
  CARD_ICONS[0] === 'none' && CARD_ICONS.includes('graduation') && CARD_ICONS.includes('archive'),
  CARD_ICONS.join(', '),
);

// --- Отступы и вложения ------------------------------------------------------------

check(
  'отступы: 8–32 px, значение вне диапазона поджимается',
  normalizeContentData('card', { padding: 2 }).data.padding === CARD_PADDING.min &&
    normalizeContentData('card', { padding: 999 }).data.padding === CARD_PADDING.max &&
    normalizeContentData('card', { padding: 'мусор' }).data.padding === CARD_PADDING.default,
);

const withContents = normalizeContentData('card', {
  contents: [fragment('t1', 'text', 50), fragment('t2', 'checklist', 33)],
});
check(
  'вложения: фрагменты нормализуются и сохраняют ширину',
  withContents.ok &&
    withContents.data.contents.length === 2 &&
    withContents.data.contents[0].width === 50 &&
    withContents.data.contents[1].width === 33,
  JSON.stringify(
    withContents.ok ? withContents.data.contents.map((item) => [item.id, item.type, item.width]) : withContents,
  ),
);

const badFragment = normalizeContentData('card', { contents: [{ id: 'x', type: 'чужой', data: {} }] });
check('вложения: неизвестный тип фрагмента — 400', !badFragment.ok, badFragment.message);

const badWidth = normalizeContentData('card', { contents: [fragment('t1', 'text', 50.5)] });
check('вложения: ширина вне 33/50/66/100 — 400', !badWidth.ok, badWidth.message);

const tooMany = normalizeContentData('card', {
  contents: Array.from({ length: CARD_LIMITS.contents + 1 }, (_, index) => fragment(`t${index}`, 'text')),
});
check(
  `вложения: не более ${CARD_LIMITS.contents} фрагментов`,
  !tooMany.ok && tooMany.message.includes(`не более ${CARD_LIMITS.contents}`),
  tooMany.message,
);

const nested = normalizeContentData('card', {
  contents: [
    {
      id: 'c2',
      type: 'card',
      width: 33,
      data: { title: 'Подкарточка', contents: [fragment('t1', 'text', 66)] },
    },
  ],
});
check(
  'подкарточка: ширина сбрасывается в 100, содержимое нормализуется',
  nested.ok &&
    nested.data.contents[0].width === 100 &&
    nested.data.contents[0].data.title === 'Подкарточка' &&
    nested.data.contents[0].data.contents[0].width === 66,
  JSON.stringify(nested.ok ? nested.data.contents[0] : nested),
);

const thirdLevel = normalizeContentData('card', {
  contents: [
    {
      id: 'c2',
      type: 'card',
      data: { contents: [{ id: 'c3', type: 'card', data: { contents: [] } }] },
    },
  ],
});
check(
  'подкарточка: вложенная карточка не допускается — 400',
  !thirdLevel.ok && thirdLevel.message.endsWith('Вложенная карточка не допускается'),
  thirdLevel.message,
);

// --- Только «Теория» ---------------------------------------------------------------

const body = normalizeContentBody({
  version: 2,
  contents: [{ id: 'c1', type: 'card', data: { contents: [] } }],
});
check(
  'памятка и глоссарий: card запрещён — 400',
  !body.ok && body.message.includes('только в блоке «Теория»'),
  body.message,
);

// --- Оформление: общие «Заливка» и «Рамка» -----------------------------------------

const FILL = { color: '#123', color2: '#456', direction: 'right', opacity: 80 };
const BORDER = { color: '#8b2332', width: 2, radius: 12, style: 'dashed' };
const CARD_BORDER = { color: '#e03131', width: 1, radius: 8, style: 'dotted' };

/** Вложение каждого типа со своим оформлением — как на слайде. */
const styled = (type) => {
  const base = defaultContentData(type);
  const data = typeof base?.type === 'string' && base.type === 'doc' && type !== 'replica'
    ? doc('Текст')
    : { ...base };

  if (type === 'image' || type === 'video') data.url = 'https://example.com/file';
  if (type === 'audio') data.url = 'https://example.com/file.mp3';
  if (type === 'replica') {
    data.lines = [{ character: 'Автор', side: 'left', text: 'Реплика', fill: FILL, border: BORDER }];
  }
  if (type === 'table') data.cellFills = [[{ ...FILL, color: '#abc' }]];

  data.fill = { ...FILL };
  data.border = { ...BORDER };
  data.cardBorder = { ...CARD_BORDER };
  if (type === 'important') data.important = { background: '#4b3f9e', borderColor: '', borderWidth: 2, radius: 8 };
  return { id: `f-${type}`, type, width: 50, data };
};

const types = ['text', 'important', 'checklist', 'code', 'table', 'image', 'video', 'audio', 'replica'];
const styledCard = normalizeContentData('card', {
  title: 'Карточка',
  fill: FILL,
  border: BORDER,
  cardBorder: CARD_BORDER,
  contents: types.map(styled),
});

check(
  'оформление карточки: «Заливка» и «Рамка» — общие data.fill / data.border / data.cardBorder',
  styledCard.ok &&
    styledCard.data.fill.color === '#112233' &&
    styledCard.data.fill.color2 === '#445566' &&
    styledCard.data.fill.direction === 'right' &&
    styledCard.data.fill.opacity === 80 &&
    styledCard.data.border.style === 'dashed' &&
    styledCard.data.border.width === 2 &&
    styledCard.data.cardBorder.style === 'dotted',
  JSON.stringify(styledCard.ok ? { fill: styledCard.data.fill, border: styledCard.data.border } : styledCard),
);

const withStyle = normalizeContentData('card', { style: { background: '#fff' }, contents: [] });
check(
  'оформление карточки: своей панели style нет (решение заказчика)',
  withStyle.ok && !('style' in withStyle.data),
  JSON.stringify(withStyle.ok ? Object.keys(withStyle.data) : withStyle),
);

const styledTypes = styledCard.data.contents.map((item) => {
  if (item.type === 'replica') {
    const line = item.data.lines[0];
    return { type: item.type, ok: line.fill.color === '#112233' && line.border.style === 'dashed' };
  }

  // У таблицы заливка своя у каждой ячейки (cellFills) — как на слайде
  const fillOk = item.type === 'table'
    ? item.data.fill === undefined &&
      item.data.cellFills[0][0].color === '#AABBCC' &&
      item.data.cellFills[0][0].opacity === 80
    : item.data.fill.color === '#112233' && item.data.fill.color2 === '#445566';

  return {
    type: item.type,
    ok: fillOk &&
      item.data.border.color === '#8B2332' &&
      item.data.border.style === 'dashed' &&
      item.data.cardBorder.style === 'dotted',
  };
});
check(
  'оформление вложенных: заливка, рамка и рамка карточки фрагмента сохраняются у всех типов',
  styledTypes.every((item) => item.ok),
  styledTypes.filter((item) => !item.ok).map((item) => item.type).join(', '),
);

const importantInCard = styledCard.data.contents.find((item) => item.type === 'important');
check(
  '«Важное» внутри карточки сохраняет своё оформление (п. 4.2 ТЗ)',
  JSON.stringify(importantInCard.data.important) ===
    JSON.stringify({ background: '#4B3F9E', borderColor: '', borderWidth: 2, radius: 8 }),
  JSON.stringify(importantInCard.data.important),
);

const legacyImportant = normalizeContentData('important', {
  ...doc('Текст'),
  important: { background: '#8b2332', borderColor: '#000', borderWidth: 1, radius: 10 },
});
check(
  'старое «Важное»: фон и рамка переезжают в «Заливку» и «Рамку»',
  legacyImportant.ok &&
    legacyImportant.data.fill.color === '#8B2332' &&
    legacyImportant.data.border.color === '#000000' &&
    legacyImportant.data.important.background === '#8B2332',
  JSON.stringify(
    legacyImportant.ok ? { fill: legacyImportant.data.fill, border: legacyImportant.data.border } : legacyImportant,
  ),
);

const nestedStyled = normalizeContentData('card', {
  contents: [
    { type: 'card', data: { title: 'Подкарточка', fill: FILL, border: BORDER, contents: [styled('text')] } },
  ],
});
const innerCard = nestedStyled.data.contents[0];
check(
  'подкарточка: своё оформление и оформление вложенных в неё фрагментов',
  nestedStyled.ok &&
    innerCard.data.fill.color === '#112233' &&
    innerCard.data.border.style === 'dashed' &&
    innerCard.data.contents[0].data.fill.color === '#112233' &&
    innerCard.data.contents[0].data.border.color === '#8B2332',
  JSON.stringify(nestedStyled.ok ? innerCard.data : nestedStyled),
);

// --- Лимит карточек на слайд: 20, считая вложенные (п. 2, 7 ТЗ) ---------------------

const slideCard = () => ({
  type: 'card',
  width: 100,
  data: { title: 'Карточка', contents: [] },
});

check(
  'лимит: счётчик карточек считает карточки и подкарточки, прочие фрагменты — нет',
  countSlideCards([
    { type: 'card', data: { contents: [{ type: 'card', data: {} }, fragment('t1', 'text')] } },
    fragment('t2', 'text'),
    { type: 'card', data: { contents: [] } },
  ]) === 3,
);

const theoryBlock = (slides) => ({ type: 'theory', title: 'Теория', slides });

/** Слайд с карточками: cards — число карточек, nestedTotal — сколько из них подкарточки. */
const slideWithCards = (total, nestedTotal = 0) => {
  const cards = Array.from({ length: total - nestedTotal }, () => slideCard(0));
  let left = nestedTotal;

  for (const card of cards) {
    if (left === 0) break;
    card.data.contents.push({ type: 'card', data: { title: 'Подкарточка', contents: [] } });
    left -= 1;
  }

  return { title: 'Слайд', contents: cards };
};

const exactly20 = readBlockManifest(
  theoryBlock([slideWithCards(20, 10)]),
  new Set(),
);
check(
  `лимит: 20 карточек на слайде (10 + 10 подкарточек) — импорт проходит`,
  exactly20.ok && exactly20.block.slides[0].contents.length === 10,
  JSON.stringify(exactly20.ok ? exactly20.block.slides[0].contents.length : exactly20),
);

const over20 = readBlockManifest(theoryBlock([slideWithCards(21, 1)]), new Set());
check(
  `лимит: 21 карточка (20 + 1 подкарточка) — 400 с путём до слайда`,
  !over20.ok &&
    over20.message === 'block.slides[0].contents: не более 20 карточек на слайде (считая вложенные)',
  over20.message,
);

const twoSlides = readBlockManifest(
  theoryBlock([slideWithCards(12), slideWithCards(9)]),
  new Set(),
);
check(
  'лимит: считается каждый слайд отдельно (12 + 9 карточек — импорт проходит)',
  twoSlides.ok &&
    twoSlides.block.slides[0].contents.length === 12 &&
    twoSlides.block.slides[1].contents.length === 9,
  JSON.stringify(twoSlides.ok ? twoSlides.block.slides.map((slide) => slide.contents.length) : twoSlides),
);

// --- Плоский список карточек слайда для «Содержания» (п. 3.2 ТЗ) --------------------

const flatCards = flattenSlideCards([
  { id: 'clx1', type: 'text', data: doc('Текст') },
  {
    id: 'clx2',
    type: 'card',
    data: {
      title: 'Внешняя',
      contents: [
        fragment('t1', 'text'),
        { id: 'sub-1', type: 'card', width: 100, data: { title: 'Первая подкарточка', contents: [] } },
        { id: 'sub-2', type: 'card', width: 100, data: { title: '', contents: [] } },
      ],
    },
  },
  { id: 'clx3', type: 'card', data: { title: 'Вторая', contents: [] } },
]);

check(
  'содержание: плоский список — карточки слайда и подкарточки с parentId и порядком',
  JSON.stringify(flatCards) ===
    JSON.stringify([
      { id: 'clx2', title: 'Внешняя', parentId: null, order: 0 },
      { id: 'sub-1', title: 'Первая подкарточка', parentId: 'clx2', order: 1 },
      { id: 'sub-2', title: '', parentId: 'clx2', order: 2 },
      { id: 'clx3', title: 'Вторая', parentId: null, order: 3 },
    ]),
  JSON.stringify(flatCards),
);

check(
  'содержание: на слайде без карточек список пуст',
  flattenSlideCards([fragment('t1', 'text'), fragment('t2', 'table')]).length === 0,
);

// --- Отчёт -------------------------------------------------------------------------

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-card-report.txt');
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
