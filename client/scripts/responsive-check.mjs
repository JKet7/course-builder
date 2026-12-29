/**
 * Шаг 16: статическая проверка адаптивности.
 *
 * Читает index.html и CSS (globals.css, print.css) и проверяет, что у каждой
 * сетки есть правило для планшета (900), телефона (640) и узкого телефона
 * (480): сетки сводятся к одной колонке, панели глоссария на планшете уходят
 * в общий поток и открываются кнопкой «Список терминов», длинные строки не
 * растягивают страницу.
 *
 * Запуск: node scripts/responsive-check.mjs
 */
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

const html = read('index.html');
const globals = read('src/styles/globals.css');
const print = read('src/styles/print.css');
const glossarySource = read('src/components/editor/GlossaryBlock.jsx');
const termListSource = read('src/components/glossary/TermList.jsx');
const sectionsSource = read('src/components/glossary/SectionsPanel.jsx');
const printSource = read('src/pages/PrintCoursePage.jsx');

/** Все @media-блоки файла: { query, body }. Вложенных @media в стилях нет. */
function mediaBlocks(css) {
  const blocks = [];
  let from = 0;

  for (;;) {
    const at = css.indexOf('@media', from);
    if (at === -1) break;

    const open = css.indexOf('{', at);
    if (open === -1) break;

    let depth = 1;
    let index = open + 1;

    while (index < css.length && depth > 0) {
      const char = css[index];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      index += 1;
    }

    blocks.push({ query: css.slice(at + 6, open).trim(), body: css.slice(open + 1, index - 1) });
    from = index;
  }

  return blocks;
}

/** Склеенное тело всех блоков с указанной максимальной шириной. */
const atWidth = (blocks, width) =>
  blocks
    .filter((block) => block.query.includes(`max-width: ${width}px`))
    .map((block) => block.body)
    .join('\n');

/** Тело первого правила с точным селектором или null. */
function rule(css, selector) {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) return null;

  const end = css.indexOf('}', at);
  return end === -1 ? null : css.slice(at + selector.length + 2, end).trim();
}

/** Значение свойства в теле правила или null. */
function valueOf(body, property) {
  if (!body) return null;

  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    if (part.slice(0, colon).trim() === property) return part.slice(colon + 1).trim();
  }

  return null;
}

/** Есть ли свойство с ожидаемым значением (подстрокой). */
function has(body, property, expected) {
  const value = valueOf(body, property);
  return value !== null && value.includes(expected);
}

const globalsMedia = mediaBlocks(globals);
const printMedia = mediaBlocks(print);

const tablet = atWidth(globalsMedia, 900);
const phone = atWidth(globalsMedia, 640);
const narrow = atWidth(globalsMedia, 480);

// 1. Основа: мобильный viewport и все три брейкпоинта
check(
  'viewport: страница масштабируется по ширине устройства',
  html.includes('name="viewport"') && html.includes('width=device-width'),
);

for (const width of [900, 640, 480]) {
  check(
    `брейкпоинт ${width}px объявлен`,
    globalsMedia.some((block) => block.query.includes(`max-width: ${width}px`)),
    globalsMedia.map((block) => block.query).join(' | '),
  );
}

// 2. Сетки: одна колонка на своей ширине
const gridColumns = [
  ['теория: контент и панель слайдов', tablet, '.theory__layout'],
  ['тест: панель групп над вопросами', tablet, '.test-layout'],
  ['глоссарий: термины, термин и содержание в одну колонку', tablet, '.glossary-layout'],
  ['курсы: карточки в одну колонку', phone, '.course-grid'],
  ['курс: список блоков и превью в одну колонку', tablet, '.course-layout'],
];

/** Одна колонка: `1fr` или `minmax(0, 1fr)`, но не `repeat(...)`. */
function isOneColumn(body) {
  const value = valueOf(body, 'grid-template-columns');
  return value !== null && value.includes('1fr') && !value.includes('repeat(');
}

for (const [name, scope, selector] of gridColumns) {
  const body = rule(scope, selector);
  check(
    `сетка — ${name}`,
    isOneColumn(body),
    body === null ? `правило ${selector} не найдено` : `grid-template-columns: ${valueOf(body, 'grid-template-columns')}`,
  );
}

check(
  'чек-лист: две колонки складываются в одну',
  has(rule(phone, '.content-checklist--two .content-checklist__list'), 'grid-template-columns', 'minmax(0, 1fr)'),
);

// Ряд слайда — сетка: на телефоне одна колонка, блок 33 % занимает всю ширину
check(
  'слайд: ряды становятся колонкой',
  isOneColumn(rule(phone, '.slide-row')),
  valueOf(rule(phone, '.slide-row'), 'grid-template-columns'),
);

check(
  'слайд: блок 33 % на телефоне на всю ширину',
  has(rule(phone, '.content-card'), 'grid-column', '1 / -1'),
  valueOf(rule(phone, '.content-card'), 'grid-column'),
);

// Карточка-контейнер (ТЗ «Карточка», п. 4.5): вложенные фрагменты на телефоне
// идут друг под другом при любой своей ширине, как ряды слайда
check(
  'карточка: вложенные фрагменты на телефоне — колонкой',
  isOneColumn(rule(phone, '.card-block__row')),
  valueOf(rule(phone, '.card-block__row'), 'grid-template-columns'),
);

check(
  'карточка: ячейка тела на телефоне на всю ширину',
  has(rule(phone, '.card-block__cell'), 'grid-column', '1 / -1'),
  valueOf(rule(phone, '.card-block__cell'), 'grid-column'),
);

check(
  'карточка: длинное название переносится, а не растягивает слайд',
  has(rule(globals, '.card-block__title'), 'overflow-wrap', 'anywhere'),
  rule(globals, '.card-block__title'),
);

check('панель инструментов: горизонтальная прокрутка', has(rule(phone, '.toolbar'), 'overflow-x', 'auto'));

// 3. Глоссарий: три колонки на десктопе, на планшете одна колонка и
// кнопка «Список терминов» вместо постоянной левой панели
const glossaryLayout = rule(globals, '.glossary-layout');
const glossaryPanel = rule(globals, '.glossary-panel');

check(
  'глоссарий: раскладка в три колонки — термины, термин, содержание',
  has(glossaryLayout, 'grid-template-columns', '240px') &&
    has(glossaryLayout, 'grid-template-columns', 'minmax(0, 1fr)') &&
    has(glossaryLayout, 'grid-template-columns', '260px'),
  glossaryLayout,
);

check(
  'глоссарий: панели закреплены под шапкой и тулбаром',
  has(glossaryPanel, 'position', 'sticky') &&
    has(glossaryPanel, 'top', 'var(--toolbar-h)') &&
    has(glossaryPanel, 'max-height', '100vh') &&
    has(glossaryPanel, 'overflow-y', 'auto'),
  glossaryPanel,
);

check(
  'глоссарий: кнопка «Список терминов» скрыта на десктопе',
  has(rule(globals, '.glossary-toggle'), 'display', 'none'),
  rule(globals, '.glossary-toggle'),
);

check(
  'глоссарий: на планшете панели в общем потоке',
  has(rule(tablet, '.glossary-panel'), 'position', 'static') &&
    has(rule(tablet, '.glossary-panel'), 'max-height', 'none'),
  rule(tablet, '.glossary-panel'),
);

check(
  'глоссарий: на планшете список терминов открывается кнопкой',
  has(rule(tablet, '.glossary-toggle'), 'display', 'inline-flex') &&
    has(rule(tablet, '.glossary-panel--terms'), 'display', 'none') &&
    has(rule(tablet, '.glossary-panel--terms.is-open'), 'display', 'flex'),
  `${rule(tablet, '.glossary-toggle')} | ${rule(tablet, '.glossary-panel--terms')}`,
);

check(
  'глоссарий: разметка панелей в компонентах',
  glossarySource.includes('glossary-layout') &&
    glossarySource.includes('glossary-toggle') &&
    glossarySource.includes('glossary__main') &&
    termListSource.includes('glossary-panel glossary-panel--terms') &&
    termListSource.includes('glossary-terms') &&
    sectionsSource.includes('glossary-panel glossary-panel--sections') &&
    sectionsSource.includes('glossary-sections'),
);

check(
  'глоссарий: указатель букв — только при ручном порядке',
  termListSource.includes("const letters = alphabetical ? []") &&
    termListSource.includes('glossary-letters') &&
    termListSource.includes('glossary-letter') &&
    termListSource.includes('scrollIntoView'),
);

check(
  'глоссарий: поиск занимает строку целиком на телефоне',
  has(rule(phone, '.glossary-search .input'), 'width', 'auto') &&
    has(rule(phone, '.glossary-search .input'), 'flex', '1'),
);

// 4. Шапка приложения на телефоне
check('шапка: роль скрыта на телефоне', has(rule(phone, '.app-header__role'), 'display', 'none'));

check(
  'шапка: логин обрезается на узком экране',
  has(rule(narrow, '.app-header__user'), 'text-overflow', 'ellipsis'),
);

// 5. Закрепление шапки и панелей содержания
const headerSource = read('src/components/layout/Header.jsx');
const headerRule = rule(globals, '.app-header');

check(
  'шапка: закреплена вверху окна',
  has(headerRule, 'position', 'sticky') && valueOf(headerRule, 'top') === '0',
  headerRule,
);

const headerZ = Number(valueOf(headerRule, 'z-index'));

check(
  'шапка: выше контента и панели инструментов, ниже модалок',
  headerZ > 20 && headerZ < 100,
  `z-index: ${headerZ}`,
);

check(
  'шапка: высоту измеряет Header и пишет в --app-header-h',
  headerSource.includes('ResizeObserver') &&
    headerSource.includes("setProperty('--app-header-h'") &&
    globals.includes('--app-header-h: 64px'),
);

const stickyPanels = [
  ['теория: содержание', '.theory__side'],
  ['тест: группы вопросов', '.test-side'],
  ['курс: список блоков', '.course-layout__side'],
  ['курс: превью блока', '.course-layout__preview'],
  ['глоссарий: панели терминов и содержания', '.glossary-panel'],
  ['редактор: панель инструментов', '.toolbar'],
];

for (const [name, selector] of stickyPanels) {
  const body = rule(globals, selector);
  check(
    `закреплено — ${name}`,
    has(body, 'position', 'sticky') && String(valueOf(body, 'top')).includes('var(--app-header-h)'),
    body,
  );
}

// Тулбар идёт во всю ширину над содержанием, поэтому его высота входит в отступ
// панелей: иначе при прокрутке он перекрывает верх «Содержания».
const toolbarSource = read('src/components/editor/toolbar/Toolbar.jsx');

check(
  'панель инструментов: высоту измеряет Toolbar и пишет в --toolbar-h',
  toolbarSource.includes("setProperty('--toolbar-h'") &&
    toolbarSource.includes("removeProperty('--toolbar-h')") &&
    globals.includes('--toolbar-h: 0px'),
);

check(
  'содержание не уезжает под панель инструментов',
  ['.theory__side', '.test-side', '.glossary-panel'].every((selector) =>
    String(valueOf(rule(globals, selector), 'top')).includes('var(--toolbar-h)'),
  ),
);

const sideRule = rule(globals, '.theory__side');

check(
  'содержание: прокручивается внутри закреплённой панели',
  has(sideRule, 'max-height', '100vh') && has(sideRule, 'overflow-y', 'auto'),
  sideRule,
);

check(
  'планшет: закрепление панелей снято, они идут в общем потоке',
  has(rule(atWidth(globalsMedia, 900), '.theory__side'), 'position', 'static') &&
    has(rule(atWidth(globalsMedia, 900), '.test-side'), 'position', 'static') &&
    has(rule(atWidth(globalsMedia, 900), '.course-layout__side'), 'position', 'static') &&
    has(rule(atWidth(globalsMedia, 900), '.glossary-panel'), 'position', 'static'),
);

const headerMargins =
  globals.match(/scroll-margin-top: calc\(var\(--app-header-h\) \+ var\(--toolbar-h\) \+ 16px\)/g) ?? [];

check(
  'внутренние переходы: цель не прячется под шапкой и тулбаром',
  headerMargins.length >= 1 &&
    globals.includes('[data-content-id],') &&
    globals.includes('[data-term-id]'),
  `scroll-margin-top с var(--app-header-h) и var(--toolbar-h): ${headerMargins.length}`,
);

check(
  'глоссарий: переход по букве прокручивает список внутри панели',
  termListSource.includes("querySelectorAll('li[data-term-id]')") &&
    termListSource.includes("block: 'nearest'"),
);

// 6. Медиа и длинные строки не создают горизонтальный скролл
const mediaRule = (() => {
  let at = globals.indexOf('iframe {');

  while (at !== -1) {
    if (globals.slice(Math.max(0, at - 40), at).includes('video,')) {
      const end = globals.indexOf('}', at);
      return end === -1 ? null : globals.slice(at + 8, end).trim();
    }

    at = globals.indexOf('iframe {', at + 1);
  }

  return null;
})();
check('картинки и видео не шире контейнера', has(mediaRule, 'max-width', '100%'), mediaRule);

const bodyRule = rule(globals, 'body');
check(
  'body без overflow-x: hidden — sticky-панели продолжают работать',
  bodyRule !== null && !bodyRule.includes('overflow-x'),
  bodyRule,
);

const minWidths = [...globals.matchAll(/min-width: (\d+)px/g)].map((match) => Number(match[1]));
const wide = minWidths.filter((value) => value > 320);
check('нет min-width больше 320px', wide.length === 0, wide.join(', ') || 'ок');

// Окно настройки многоуровневого списка (Правка 4): 9 уровней прокручиваются по горизонтали
const listLevelsRule = rule(globals, '.list-levels');
const listRowRule = rule(globals, '.list-levels__row');
check(
  'списки: таблица уровней прокручивается, а не ломает окно',
  has(listLevelsRule, 'overflow-x', 'auto') && has(listRowRule, 'min-width', '100%'),
  `${listLevelsRule} | ${listRowRule}`,
);

// 7. Печатная версия на узком экране
const printTablet = atWidth(printMedia, 900);
const printPhone = atWidth(printMedia, 640);

check('печать: страница A4', print.includes('size: A4'));
check('печать: правила @media print на месте', print.includes('@media print'));

check(
  'печать: на планшете поля документа уже',
  has(rule(printTablet, '.print-doc'), 'padding', '32px 28px'),
  rule(printTablet, '.print-doc'),
);

check(
  'печать: ряды слайда в колонку',
  isOneColumn(rule(printPhone, '.print-row')),
  rule(printPhone, '.print-row'),
);

check(
  'печать: фрагмент занимает всю ширину',
  has(rule(printPhone, '.print-cell'), 'grid-column', '1 / -1'),
  rule(printPhone, '.print-cell'),
);

// Карточка-контейнер в печати (ТЗ «Карточка», п. 3.4, 4.5): вложенные
// фрагменты идут одной колонкой, стрелки сворачивания нет, а цвета карточки
// печатаются своими (print-color-adjust)
check(
  'печать: вложенные фрагменты карточки — в одну колонку',
  isOneColumn(rule(print, '.print-doc .card-block__row')),
  rule(print, '.print-doc .card-block__row'),
);

check(
  'печать: ячейка тела карточки на всю ширину листа',
  has(rule(print, '.print-doc .card-block__cell'), 'grid-column', '1 / -1'),
  rule(print, '.print-doc .card-block__cell'),
);

check(
  'печать: стрелки сворачивания у карточки нет',
  has(rule(print, '.print-doc .card-block__toggle'), 'display', 'none'),
  rule(print, '.print-doc .card-block__toggle'),
);

check(
  'печать: заливка и рамка карточки печатаются своими цветами',
  has(rule(print, '.print-doc .card-block'), 'print-color-adjust', 'exact'),
  rule(print, '.print-doc .card-block'),
);

check(
  'печать: оболочка без широких полей',
  has(rule(printPhone, '.print-app'), 'padding', '12px 8px 40px'),
  rule(printPhone, '.print-app'),
);

check(
  'печать: разметка использует print-row и print-cell',
  printSource.includes('print-row') && printSource.includes('print-cell'),
);

// Правка 3: панель инструментов закреплена сверху, как в Word
const toolbarRule = rule(globals, '.toolbar');

check(
  'панель инструментов: закреплена при прокрутке',
  has(toolbarRule, 'position', 'sticky') && valueOf(toolbarRule, 'top') !== null,
  toolbarRule,
);

check(
  'панель инструментов: подсказка без активного поля',
  has(rule(globals, '.toolbar__hint'), 'margin-left', 'auto'),
  rule(globals, '.toolbar__hint'),
);

// Кнопка «Цвет текста»: буква A с полоской — кликабельная область ≥ 32×32 px,
// буква и полоска не сжимаются меньше 28 px, полоска с обводкой (видна в тёмной теме).
const colorTextRule = rule(globals, '.toolbar-color-text');

check(
  'панель инструментов: кнопка «Цвет текста» не меньше 32×32 px',
  has(colorTextRule, 'min-width', '32px') && has(colorTextRule, 'height', '32px'),
  colorTextRule,
);

const colorGlyphRule = rule(globals, '.toolbar-color-text__glyph');

check(
  'панель инструментов: буква и полоска не сжимаются (28 px)',
  has(colorGlyphRule, 'min-width', '28px') && has(colorGlyphRule, 'flex-direction', 'column'),
  colorGlyphRule,
);

const colorBarRule = rule(globals, '.toolbar-color-text__bar');

check(
  'панель инструментов: полоска цвета 3–4 px, скругление 2 px, обводка темы',
  has(colorBarRule, 'height', '3px') &&
    has(colorBarRule, 'border-radius', '2px') &&
    has(colorBarRule, 'box-shadow', 'var(--color-border)'),
  colorBarRule,
);

check(
  'панель инструментов: у «Цвет текста» есть фокус и открытая палитра',
  globals.includes('.toolbar-color-text:focus-visible') &&
    globals.includes('.toolbar-color-text[aria-expanded="true"]') &&
    globals.includes('.toolbar-color-text:disabled .toolbar-color-text__bar'),
);

// Правка 5: поле примечания не вылезает за экран, подсказка читается на телефоне
const notePopoverRule = rule(globals, '.note-popover');

check(
  'примечания: поле ограничено шириной экрана',
  has(notePopoverRule, 'max-width', 'calc(100vw - 24px)'),
  notePopoverRule,
);

const phoneMedia = atWidth(globalsMedia, 640);

check(
  'примечания: на телефоне поле и подсказка по ширине экрана',
  phoneMedia.includes('.note-popover') && phoneMedia.includes('left: 12px !important') && phoneMedia.includes('.note-tip'),
);

// 8. Аудио (ТЗ «Аудио», п. 7.3 и 7.4): пузырь не шире колонки, в печати — строка
check(
  'аудио: карточка не растягивается в ряду',
  has(rule(globals, '.content-card--audio'), 'flex-grow', '0'),
  rule(globals, '.content-card--audio'),
);

const audioWaveRule = rule(globals, '.audio-bubble__wave');
check(
  'аудио: волна сжимается — flex и min-width: 0',
  has(audioWaveRule, 'flex', '1 1 auto') && has(audioWaveRule, 'min-width', '0'),
  audioWaveRule,
);

check(
  'аудио: на телефоне пузырь по ширине колонки и компактнее',
  has(rule(phoneMedia, '.audio-bubble'), 'max-width', '100%') &&
    has(rule(phoneMedia, '.audio-bubble__play'), 'width', '32px') &&
    has(rule(phoneMedia, '.audio-bubble__time'), 'font-size', '12px'),
  `${rule(phoneMedia, '.audio-bubble')} | ${rule(phoneMedia, '.audio-bubble__play')}`,
);

// Селект скорости — ещё один элемент в строке плеера, на телефоне он чуть
// мельче, чтобы волна не сжалась в точку (375 px).
check(
  'аудио: селект скорости на телефоне компактнее',
  has(rule(phoneMedia, '.audio-bubble__speed'), 'font-size', '11px'),
  rule(phoneMedia, '.audio-bubble__speed'),
);

check(
  'аудио: в печати — строкой с наушниками, без плеера',
  has(rule(print, '.print-audio'), 'break-inside', 'avoid') &&
    has(rule(print, '.print-audio'), 'flex-wrap', 'wrap') &&
    print.includes('.print-audio__title') &&
    print.includes('.print-audio__duration') &&
    printSource.includes('print-audio') &&
    printSource.includes('Icon name="headphones"') &&
    !printSource.includes('<audio'),
);

// 9. Карточка блока в режиме чтения на узком экране (375 px).
// Цвет типа показывает рамка (2 px, переменные --color-block-* из themes.css),
// бейджа и счётчика в разметке чтения нет, а название, описание и кнопки
// переносятся, поэтому карточка не растягивает страницу.
const themeVars = read('src/styles/themes.css');
const blockCardSource = read('src/components/block/BlockCard.jsx');
const blockPreviewSource = read('src/components/block/BlockPreview.jsx');

const blockColors = [
  ['blue', '--color-block-theory'],
  ['green', '--color-block-test'],
  ['purple', '--color-block-glossary'],
];

check(
  'блок в чтении: рамка карточки 2 px, цвет по типу блока',
  has(rule(globals, '.block-item--view'), 'border-width', '2px') &&
    blockColors.every(([color, variable]) =>
      has(rule(globals, `.block-item--view.block-item--${color}`), 'border-color', `var(${variable})`),
    ),
  `${rule(globals, '.block-item--view')} | ${rule(globals, '.block-item--view.block-item--blue')}`,
);

check(
  'блок в чтении: рамка превью — тот же цвет и толщина',
  has(rule(globals, '.block-preview--view'), 'border-width', '2px') &&
    blockColors.every(([color, variable]) =>
      has(rule(globals, `.block-preview--view.block-preview--${color}`), 'border-color', `var(${variable})`),
    ),
  `${rule(globals, '.block-preview--view')} | ${rule(globals, '.block-preview--view.block-preview--blue')}`,
);

check(
  'блок в чтении: цвета рамок объявлены в светлой и тёмной теме',
  blockColors.every(([, variable]) => (themeVars.match(new RegExp(`${variable}:`, 'g')) ?? []).length >= 2),
  blockColors.map(([, variable]) => `${variable}: ${(themeVars.match(new RegExp(`${variable}:`, 'g')) ?? []).length}`).join(', '),
);

check(
  'блок в чтении: на телефоне и узком экране рамка не сбрасывается',
  [phone, narrow].every((scope) => !scope.includes('.block-item--view') && !scope.includes('.block-preview--view')),
  'рамка задана только глобальными правилами',
);

check(
  'блок в чтении: на 375 px у карточки меньше полей',
  has(rule(narrow, '.block-item'), 'padding', '14px'),
  rule(narrow, '.block-item'),
);

check(
  'блок в чтении: длинные слова в названии и описании переносятся',
  has(rule(globals, '.block-item__title'), 'overflow-wrap', 'anywhere') &&
    has(rule(globals, '.block-item__description'), 'overflow-wrap', 'anywhere'),
  `${rule(globals, '.block-item__title')} | ${rule(globals, '.block-item__description')}`,
);

check(
  'блок в чтении: кнопки карточки переносятся на вторую строку',
  has(rule(globals, '.block-item__actions'), 'flex-wrap', 'wrap'),
  rule(globals, '.block-item__actions'),
);

check(
  'превью в чтении: заголовок и описание переносятся по словам',
  has(rule(globals, '.block-preview__title'), 'overflow-wrap', 'anywhere') &&
    has(rule(globals, '.block-preview__description'), 'overflow-wrap', 'anywhere'),
  `${rule(globals, '.block-preview__title')} | ${rule(globals, '.block-preview__description')}`,
);

check(
  'блок в чтении: в карточке рамка, описание и кнопка, а бейдж и счётчик — только у редактора',
  blockCardSource.includes('getBlockFrameColor') &&
    blockCardSource.includes("'block-item--view'") &&
    blockCardSource.includes('block-item__description') &&
    blockCardSource.includes('block-item__action') &&
    blockCardSource.includes('const reading = !canEdit;') &&
    // Бейдж и счётчик стоят в одном условном блоке `{!reading && (...)}`: в
    // разметке чтения их нет вовсе, а не скрыты стилями.
    /!reading && \([\s\S]{0,400}BlockBadge[\s\S]{0,200}block-item__count/.test(blockCardSource),
);

check(
  'превью в чтении: бейдж и счётчик — только у редактора, кнопка перехода — в чтении',
  blockPreviewSource.includes('block-preview--view') &&
    blockPreviewSource.includes('const reading = !canEdit;') &&
    /!reading && <BlockBadge/.test(blockPreviewSource) &&
    /reading \? \([\s\S]{0,400}block-preview__action/.test(blockPreviewSource) &&
    /\) : \([\s\S]{0,160}block-preview__count/.test(blockPreviewSource),
);

// 10. «Содержание слайда» (ТЗ, п. 3.3, 8, 9): список фрагментов активного
// слайда под «Содержанием» слайдов. На десктопе он виден всегда, на ≤900px
// сворачивается под кнопку «Показать содержание слайда» — как «Список
// терминов» в глоссарии. Точка-маркер красится по типу фрагмента, длинная
// подпись обрезается многоточием и на 375px не растягивает панель.
const outlineSource = read('src/components/editor/SlideOutline.jsx');
const activeContentSource = read('src/components/editor/useActiveContent.js');
const theorySource = read('src/components/editor/TheoryBlock.jsx');

check(
  'содержание слайда: на десктопе кнопки нет — список виден всегда',
  has(rule(globals, '.outline-toggle'), 'display', 'none') &&
    has(rule(globals, '.slide-outline__list'), 'display', 'flex'),
  `${rule(globals, '.outline-toggle')} | ${rule(globals, '.slide-outline__list')}`,
);

check(
  'содержание слайда: на ≤900px панель под слайдом, список свёрнут, кнопка видна',
  has(rule(tablet, '.theory__side'), 'position', 'static') &&
    has(rule(tablet, '.theory__side'), 'order', '2') &&
    has(rule(tablet, '.outline-toggle'), 'display', 'inline-flex') &&
    has(rule(tablet, '.slide-outline__list'), 'display', 'none') &&
    has(rule(tablet, '.slide-outline__list.is-open'), 'display', 'flex'),
  `${rule(tablet, '.outline-toggle')} | ${rule(tablet, '.slide-outline__list')} | ${rule(tablet, '.slide-outline__list.is-open')}`,
);

check(
  'содержание слайда: переход к фрагменту не прячется под шапкой и тулбаром',
  globals.includes('[data-content-id],') &&
    globals.includes('scroll-margin-top: calc(var(--app-header-h) + var(--toolbar-h) + 16px)') &&
    theorySource.includes('scrollIntoView'),
);

check(
  'содержание слайда: активный пункт считается по той же линии, что scroll-margin-top',
  activeContentSource.includes("read('--app-header-h', FALLBACK_HEADER)") &&
    activeContentSource.includes("read('--toolbar-h', 0)") &&
    activeContentSource.includes('rootMargin') &&
    activeContentSource.includes('IntersectionObserver'),
);

check(
  'содержание слайда: линия активного пункта пересчитывается при смене высот шапки и тулбара',
  activeContentSource.includes("addEventListener('resize'") &&
    activeContentSource.includes('MutationObserver') &&
    activeContentSource.includes("attributeFilter: ['style']") &&
    activeContentSource.includes('[idsKey, enabled, offset]'),
  'подписка на resize и стиль :root, offset в зависимостях наблюдателя',
);

const outlineDotRule = rule(globals, '.slide-outline__dot');
const outlineLabelRule = rule(globals, '.slide-outline__label');

check(
  'содержание слайда: точка-маркер не сжимается, подпись обрезается многоточием',
  has(outlineDotRule, 'flex', '0 0 8px') &&
    has(outlineDotRule, 'border-radius', '50%') &&
    has(outlineLabelRule, 'min-width', '0') &&
    has(outlineLabelRule, 'overflow', 'hidden') &&
    has(outlineLabelRule, 'white-space', 'nowrap') &&
    has(outlineLabelRule, 'text-overflow', 'ellipsis'),
  `${outlineDotRule} | ${outlineLabelRule}`,
);

check(
  'содержание слайда: на 375px точка и обрезка подписи сохраняются',
  !phone.includes('.slide-outline') && !narrow.includes('.slide-outline'),
  'правила общие: в блоках 640 и 480 их не переопределяют',
);

// Карточка тоже точка «Содержания» (ТЗ «Карточка», п. 4.3): цвет — из темы
const contentTypes = ['text', 'image', 'video', 'table', 'checklist', 'code', 'replica', 'audio', 'card'];

check(
  'содержание слайда: цвет точки — по типу фрагмента, из переменных темы',
  contentTypes.every((type) =>
    has(
      rule(globals, `.slide-outline__btn[data-content-type='${type}'] .slide-outline__dot`),
      'background',
      `var(--color-content-${type})`,
    ),
  ),
  contentTypes
    .map((type) => `${type}: ${valueOf(rule(globals, `.slide-outline__btn[data-content-type='${type}'] .slide-outline__dot`), 'background')}`)
    .join(', '),
);

check(
  'содержание слайда: цвета фрагментов объявлены в светлой и тёмной теме',
  contentTypes.every((type) => (themeVars.match(new RegExp(`--color-content-${type}:`, 'g')) ?? []).length >= 2),
  contentTypes
    .map((type) => `${type}: ${(themeVars.match(new RegExp(`--color-content-${type}:`, 'g')) ?? []).length}`)
    .join(', '),
);

check(
  'содержание слайда: разметка списка, кнопки и перехода к фрагменту',
  outlineSource.includes('slide-outline__list') &&
    outlineSource.includes('outline-toggle') &&
    outlineSource.includes('aria-expanded={open}') &&
    outlineSource.includes('aria-controls="slide-outline-list"') &&
    outlineSource.includes("aria-current={active ? 'true' : undefined}") &&
    outlineSource.includes('data-content-type={item.type}') &&
    theorySource.indexOf('<SlideOutline') > theorySource.indexOf('slide-list') &&
    theorySource.includes('data-content-id'),
);

check(
  'печать: «Содержание слайда» скрыто, подсветка не печатается',
  has(rule(print, '.slide-outline'), 'display', 'none !important') &&
    has(rule(print, '.content-card--found'), 'box-shadow', 'none !important'),
  `${rule(print, '.slide-outline')} | ${rule(print, '.content-card--found')}`,
);

// ТЗ «Добавление строки выше выделения + перетаскивание строк и столбцов», п. 4.2:
// на телефоне (≤640px) таблица листается по горизонтали внутри .table-editor,
// ячейки не уже 90px, а заголовки-ручки (1…N, A, B…) остаются на месте, но
// компактнее — ширину забирают ячейки
const phoneHeadRule = phone.match(/\.table-editor__head[^{]*\{([^}]*)\}/)?.[1] ?? '';
const phoneHeadNumberRule =
  phone.match(/\.table-editor__head--row[^{]*\{([^}]*)\}/)?.[1] ?? '';

check(
  'таблица на 640px: сетка листается по горизонтали, ячейки не уже 90px',
  has(rule(phone, '.table-editor'), 'overflow-x', 'auto') &&
    has(rule(phone, '.table-editor__cell'), 'min-width', '90px'),
  `${rule(phone, '.table-editor')} | ${rule(phone, '.table-editor__cell')}`,
);

check(
  'таблица на 640px: заголовки-ручки компактнее — 11px, номер строки и угол 24px, буква 32px',
  has(phoneHeadRule, 'font-size', '11px') &&
    has(phoneHeadRule, 'padding', '1px 4px') &&
    has(phoneHeadNumberRule, 'width', '24px') &&
    has(phoneHeadNumberRule, 'min-width', '24px') &&
    has(rule(phone, '.table-editor__head--col'), 'min-width', '32px'),
  `${phoneHeadRule} | ${phoneHeadNumberRule} | ${rule(phone, '.table-editor__head--col')}`,
);

check(
  'таблица на 480px: заголовки-ручки не переопределяются',
  !narrow.includes('.table-editor'),
  'в блоке 480 правил таблицы нет — работают правила 640',
);

check(
  'печать: заголовков-ручек и призрака перетаскивания нет',
  !print.includes('table-editor') && !print.includes('row-drag-ghost'),
  'print.css: правил .table-editor и .row-drag-ghost нет',
);

// ТЗ «Рамка по отдельным сторонам», п. 3.4: на телефоне полоса остаётся той же
// стороной, что и полная рамка, — своих правил .border-partial в блоках 640 и
// 480 нет, работает кольцо-псевдоэлемент из globals.css
check(
  'частичная рамка на 640px: стороны не переопределяются — полоса та же',
  !phone.includes('.border-partial') && globals.includes('.border-partial::before {'),
  'в блоке 640 правил .border-partial нет — работает правило globals.css',
);
check(
  'частичная рамка на 480px: стороны не переопределяются',
  !narrow.includes('.border-partial'),
  'в блоке 480 правил .border-partial нет',
);
check(
  'частичная рамка в печати: лист A4 и телефон получают ту же сторону',
  !atWidth(printMedia, 640).includes('.border-partial') && !atWidth(printMedia, 480).includes('.border-partial'),
  'в print.css своих правил .border-partial по ширине листа нет',
);

const failed = results.filter((result) => !result.ok);
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` — ${result.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

// Отчёт файлом: консоль Windows ломает кириллицу при перенаправлении.
await writeFile(
  new URL('../responsive-check.json', import.meta.url),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
