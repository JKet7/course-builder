// Проверки карточки-контейнера (ТЗ «Карточка»): нормализация, название,
// шапка, отступы, вложения и лимиты, запрет вложенной карточки, оформление
// (общие «Заливка» и «Рамка»), лимит 20 карточек на
// слайд при импорте, плоский список карточек слайда (cards) для «Содержания»
// и миграция старого слайда в одну карточку.
// Чистые функции server/src/utils/content.js, contentBody.js и courseArchive.js
// — сервер и БД не нужны. Из scripts/migrate-cards.mjs берутся только чистые
// pendingSlides и cardForSlide: клиент Prisma создаётся модулем, но к базе не
// подключается (ни одного запроса скрипт не делает).
//
// Запуск: node scripts/check-card.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CARD_ICONS,
  CARD_LIMITS,
  CARD_OUTLINE_TITLE_LIMIT,
  CARD_PADDING,
  CARD_TITLE_LIMIT,
  CONTENT_TYPES,
  cardOutlineTitle,
  countSlideCards,
  defaultContentData,
  flattenSlideCards,
  normalizeContentData,
  wrapContentsInCard,
} from '../src/utils/content.js';
import { normalizeContentBody } from '../src/utils/contentBody.js';
import { readBlockManifest } from '../src/utils/courseArchive.js';
import { cardForSlide, pendingSlides } from './migrate-cards.mjs';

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

// --- Заливка шапки и вид по умолчанию (подзадача 1 ТЗ) -------------------------------

check(
  'вид по умолчанию: шапка залита цветом темы, текст — по контрасту',
  emptyCard.header.background === '' &&
    emptyCard.header.color === '' &&
    emptyCard.header.fill.color === '' &&
    emptyCard.header.fill.color2 === '',
  JSON.stringify(emptyCard.header),
);

check(
  'вид по умолчанию: тело карточки без заливки и без рамки',
  emptyCard.fill.color === '' &&
    emptyCard.fill.color2 === '' &&
    emptyCard.fill.opacity === 100 &&
    emptyCard.border.color === '',
  JSON.stringify({ fill: emptyCard.fill, border: emptyCard.border }),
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

// Заливка шапки (подзадача 1 ТЗ): цвета шапки — HEX или пусто (цвет темы /
// текст по контрасту); у вложенной карточки те же правила
const headerFill = normalizeContentData('card', {
  header: { background: '#abcdef', color: '#123' },
  contents: [],
});
check(
  'шапка: цвета заливки и текста нормализуются в #RRGGBB',
  headerFill.data.header.background === '#ABCDEF' && headerFill.data.header.color === '#112233',
  JSON.stringify(headerFill.data.header),
);

const headerJunk = normalizeContentData('card', {
  header: { background: 'мусор', color: 'нет' },
  contents: [],
});
check(
  'шапка: нецвет — пусто (фон темы, текст по контрасту)',
  headerJunk.data.header.background === '' && headerJunk.data.header.color === '',
  JSON.stringify(headerJunk.data.header),
);

// Градиент и прозрачность шапки (подзадача 1 ТЗ): заливка шапки — тот же
// формат, что data.fill фрагмента: цвет, второй цвет, направление, прозрачность
const headerGradient = normalizeContentData('card', {
  header: { fill: { color: '#2f71c8', color2: '#ffeecc', direction: 'downRight', opacity: 60 } },
  contents: [],
});
check(
  'шапка: градиент и прозрачность заливки нормализуются как data.fill',
  headerGradient.data.header.fill.color === '#2F71C8' &&
    headerGradient.data.header.fill.color2 === '#FFEECC' &&
    headerGradient.data.header.fill.direction === 'downRight' &&
    headerGradient.data.header.fill.opacity === 60,
  JSON.stringify(headerGradient.data.header),
);

const headerFillJunk = normalizeContentData('card', {
  header: { fill: { color: '#2f71c8', color2: 'нет', direction: 'вбок', opacity: 500 } },
  contents: [],
});
check(
  'шапка: мусор в заливке — значения по умолчанию',
  headerFillJunk.data.header.fill.color === '#2F71C8' &&
    headerFillJunk.data.header.fill.color2 === '' &&
    headerFillJunk.data.header.fill.direction === 'down' &&
    headerFillJunk.data.header.fill.opacity === 100,
  JSON.stringify(headerFillJunk.data.header.fill),
);

const headerFillNoColor = normalizeContentData('card', {
  header: { fill: { color: '', color2: '#ffeecc' } },
  contents: [],
});
check(
  'шапка: второй цвет градиента без основного отбрасывается',
  headerFillNoColor.data.header.fill.color === '' && headerFillNoColor.data.header.fill.color2 === '',
  JSON.stringify(headerFillNoColor.data.header.fill),
);

const nestedHeader = normalizeContentData('card', {
  contents: [{ type: 'card', width: 100, data: { header: { background: '#2f71c8' }, contents: [] } }],
});
check(
  'вложенная карточка: заливка шапки и пустое тело — те же правила',
  nestedHeader.ok &&
    nestedHeader.data.contents[0].data.header.background === '#2F71C8' &&
    nestedHeader.data.contents[0].data.header.color === '' &&
    nestedHeader.data.contents[0].data.fill.color === '' &&
    nestedHeader.data.contents[0].data.border.color === '',
  JSON.stringify(nestedHeader.ok ? nestedHeader.data.contents[0].data : nestedHeader),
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
  'глоссарий: card запрещён — 400',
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
  return { id: `f-${type}`, type, width: 50, data };
};

const types = ['text', 'checklist', 'code', 'table', 'image', 'video', 'audio', 'replica'];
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

// Стороны рамки (ТЗ «Рамка по отдельным сторонам»): sides едет и у карточки, и у
// подкарточки, и у рамки карточки фрагмента (data.cardBorder) — со своим sides.
const SIDES_BORDER = { color: '#8b8bf0', width: 2, radius: 12, style: 'solid', sides: ['left'] };
const sidesCard = normalizeContentData('card', {
  border: SIDES_BORDER,
  cardBorder: SIDES_BORDER,
  contents: [
    { type: 'card', data: { title: 'Подкарточка', border: SIDES_BORDER, cardBorder: SIDES_BORDER, contents: [] } },
    { id: 'f-sides', type: 'text', data: { ...doc('Текст'), cardBorder: SIDES_BORDER }, width: 100 },
  ],
});
const sidesInner = sidesCard.ok ? sidesCard.data.contents[0] : null;
check(
  'стороны рамки: карточка, подкарточка и рамка карточки фрагмента сохраняют sides',
  sidesCard.ok &&
    sidesCard.data.border.sides.join(',') === 'left' &&
    sidesCard.data.cardBorder.sides.join(',') === 'left' &&
    sidesInner.data.border.sides.join(',') === 'left' &&
    sidesInner.data.cardBorder.sides.join(',') === 'left' &&
    sidesCard.data.contents[1].data.cardBorder.sides.join(',') === 'left',
  JSON.stringify(sidesCard.ok ? [sidesCard.data.border, sidesInner?.data.cardBorder] : sidesCard),
);
const sidesJunkCard = normalizeContentData('card', {
  border: { color: '#8b8bf0', sides: ['left', 'left', 'диагональ'] },
  contents: [],
});
check(
  'стороны рамки: мусор и дубли в sides карточки отбрасываются, старые данные — полная рамка',
  sidesJunkCard.ok &&
    sidesJunkCard.data.border.sides.join(',') === 'left' &&
    sidesJunkCard.data.cardBorder.sides.join(',') === 'top,right,bottom,left',
  JSON.stringify(sidesJunkCard.ok ? [sidesJunkCard.data.border, sidesJunkCard.data.cardBorder] : sidesJunkCard),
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

// --- Миграция старого слайда в одну карточку (п. 6 ТЗ) -----------------------------

const legacySlide = [
  { id: 'clx1', type: 'text', width: 66, data: doc('Первый слайд') },
  { id: 'clx2', type: 'checklist', width: 33, data: { title: 'Чек-лист', columns: 1, items: [] } },
];
const wrapped = wrapContentsInCard(legacySlide);

check(
  'миграция: старый слайд — одна карточка без названия, порядок и ширины фрагментов сохранены',
  wrapped.length === 1 &&
    wrapped[0].type === 'card' &&
    wrapped[0].width === 100 &&
    wrapped[0].data.title === '' &&
    wrapped[0].data.header.icon === 'none' &&
    wrapped[0].data.header.showToggle === true &&
    wrapped[0].data.padding === CARD_PADDING.default &&
    wrapped[0].data.contents.map((item) => `${item.id}:${item.type}:${item.width}`).join(',') ===
      'clx1:text:66,clx2:checklist:33',
  JSON.stringify(wrapped),
);

const migratedCard = normalizeContentData('card', wrapped[0]?.data);
check(
  'миграция: обёртка проходит нормализацию карточки (как при импорте архива)',
  migratedCard.ok &&
    migratedCard.data.contents.map((item) => item.type).join(',') === 'text,checklist' &&
    migratedCard.data.contents[0].width === 66,
  migratedCard.ok ? '' : migratedCard.message,
);

const cardSlide = [
  { id: 'c1', type: 'card', width: 100, data: { title: 'Уже карточка', contents: [] } },
  fragment('t1', 'text'),
];
check(
  'миграция: слайд с карточкой не оборачивается повторно (идемпотентность)',
  wrapContentsInCard(cardSlide).length === 2 &&
    wrapContentsInCard(cardSlide)[0].type === 'card' &&
    wrapContentsInCard(cardSlide)[0].data.title === 'Уже карточка',
);

check('миграция: пустой слайд остаётся пустым', wrapContentsInCard([]).length === 0);

const toMigrate = pendingSlides([
  { id: 's1', contents: [{ id: 'c1', type: 'text', order: 0, data: doc('Текст') }] },
  { id: 's2', contents: [] },
  { id: 's3', contents: [{ id: 'c2', type: 'card', order: 0, data: { title: 'Карточка', contents: [] } }] },
  { id: 's4', contents: [{ id: 'c3', type: 'card', data: { contents: [] } }, fragment('t2', 'text')] },
]);
check(
  'миграция: к миграции только слайды с фрагментами и без карточки',
  toMigrate.map((slide) => slide.id).join(',') === 's1',
  toMigrate.map((slide) => slide.id).join(', '),
);

const prepared = cardForSlide([
  { id: 'clx1', type: 'text', width: 66, order: 0, data: doc('Текст') },
  { id: 'clx2', type: 'text', width: 100, order: 1, data: doc('Второй текст') },
]);
check(
  'миграция: cardForSlide отдаёт готовые data карточки с фрагментами внутри',
  prepared.ok &&
    prepared.data.title === '' &&
    prepared.data.contents.map((item) => `${item.id}:${item.type}:${item.width}`).join(',') ===
      'clx1:text:66,clx2:text:100',
  prepared.ok ? JSON.stringify(prepared.data.contents) : prepared.message,
);

// --- Своё название пункта «Содержания» (ТЗ «Переименование в содержании») ----------

check(
  'outlineTitle: по умолчанию пустая строка (п. 5 ТЗ)',
  emptyCard.outlineTitle === '' && empty.ok && empty.data.outlineTitle === '',
  JSON.stringify({ byDefault: emptyCard.outlineTitle, normalized: empty.data?.outlineTitle ?? null }),
);

const outlineCard = normalizeContentData('card', { title: 'Карточка A', outlineTitle: '  Своё   имя  ' });
check(
  'outlineTitle: пробелы схлопываются, название в шапке не меняется (п. 4, 5 ТЗ)',
  outlineCard.ok &&
    outlineCard.data.outlineTitle === 'Своё имя' &&
    outlineCard.data.title === 'Карточка A' &&
    outlineCard.data.titleDoc.content[0].content[0].text === 'Карточка A',
  outlineCard.ok
    ? JSON.stringify({ outlineTitle: outlineCard.data.outlineTitle, title: outlineCard.data.title })
    : outlineCard.message,
);

const longOutline = normalizeContentData('card', { outlineTitle: 'я'.repeat(CARD_OUTLINE_TITLE_LIMIT + 50) });
check(
  'outlineTitle: длина обрезается до 200 символов (п. 5 ТЗ)',
  longOutline.ok && longOutline.data.outlineTitle.length === CARD_OUTLINE_TITLE_LIMIT,
  longOutline.ok ? String(longOutline.data.outlineTitle.length) : longOutline.message,
);

const outlineEmpty = normalizeContentData('card', { title: 'Из шапки', outlineTitle: '   ' });
check(
  'outlineTitle: пустое имя допустимо и не мешает названию из шапки (п. 6 ТЗ)',
  outlineEmpty.ok && outlineEmpty.data.outlineTitle === '' && outlineEmpty.data.title === 'Из шапки',
  outlineEmpty.ok
    ? JSON.stringify({ outlineTitle: outlineEmpty.data.outlineTitle, title: outlineEmpty.data.title })
    : outlineEmpty.message,
);

check(
  'outlineTitle: подпись «Содержания» — своё имя, иначе название из шапки (п. 5 ТЗ)',
  cardOutlineTitle({ outlineTitle: 'Своё имя', title: 'Из шапки' }) === 'Своё имя' &&
    cardOutlineTitle({ outlineTitle: '', title: 'Из шапки' }) === 'Из шапки' &&
    cardOutlineTitle({ outlineTitle: '  ', title: '' }) === '',
  JSON.stringify({
    own: cardOutlineTitle({ outlineTitle: 'Своё имя', title: 'Из шапки' }),
    header: cardOutlineTitle({ outlineTitle: '', title: 'Из шапки' }),
    blank: cardOutlineTitle({ outlineTitle: '  ', title: '' }),
  }),
);

const outlineNested = normalizeContentData('card', {
  title: 'Внешняя',
  contents: [
    { id: 'sub-1', type: 'card', data: { title: 'Внутренняя', outlineTitle: 'Своё имя подкарточки' } },
  ],
});
check(
  'outlineTitle: подкарточка хранит своё название пункта (п. 8 ТЗ)',
  outlineNested.ok &&
    outlineNested.data.contents[0].data.outlineTitle === 'Своё имя подкарточки' &&
    outlineNested.data.contents[0].data.title === 'Внутренняя',
  outlineNested.ok
    ? JSON.stringify({
      outlineTitle: outlineNested.data.contents[0].data.outlineTitle,
      title: outlineNested.data.contents[0].data.title,
    })
    : outlineNested.message,
);

const outlineCards = flattenSlideCards([
  { id: 'c1', type: 'card', data: { outlineTitle: 'Пункт 1', title: 'Шапка 1', contents: [] } },
  { id: 'c2', type: 'card', data: { outlineTitle: '', title: 'Шапка 2', contents: [] } },
]);
check(
  'outlineTitle: список карточек слайда отдаёт подпись «Содержания» (п. 5 ТЗ)',
  outlineCards.map((card) => card.title).join('|') === 'Пункт 1|Шапка 2',
  outlineCards.map((card) => card.title).join('|'),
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
