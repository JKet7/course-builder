/**
 * Проверка рамки на клиенте (ТЗ «Рамка»): утилиты border.js, стор рамки
 * (последний выбор, место, применение, тёмная тема), кнопка «Рамка» с палитрой
 * и метка border выделенного текста в rich-text поле. jsdom + те же модули,
 * что использует приложение.
 *
 * Запуск: node scripts/border-check.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});

globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Node = dom.window.Node;
globalThis.localStorage = dom.window.localStorage;
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);

// jsdom не умеет измерять Range, а ProseMirror при focus/undo прокручивает
// выделение (scrollToSelection) — без этих методов проверка падала бы
if (!dom.window.Range.prototype.getClientRects) {
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.Range.prototype.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
  });
}

const root = fileURLToPath(new URL('..', import.meta.url));
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
const paused = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

const LAST_KEY = 'course-builder:border:last';

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const border = await vite.ssrLoadModule('/src/utils/border.js');
  const palette = await vite.ssrLoadModule('/src/utils/palette.js');
  const themes = await vite.ssrLoadModule('/src/utils/themes.js');
  const { useBorderStore, BorderDarkContext, useBorderDark } = await vite.ssrLoadModule(
    '/src/store/borderStore.js',
  );
  const { useThemeStore } = await vite.ssrLoadModule('/src/store/themeStore.js');

  // jsdom переписывает цвет в инлайн-стиле в rgb(...) — сравниваем в том же виде
  const rgbText = (hex) => {
    const { r, g, b } = themes.hexToRgb(hex);
    return `rgb(${r}, ${g}, ${b})`;
  };

  // ===== Утилиты =====

  check(
    'рамка: пустое значение — «без рамки»',
    border.normalizeBorder(undefined).color === '' && !border.hasBorder(null) && !border.hasBorder({ width: 2 }),
  );
  check('рамка: цвет приводится к #RRGGBB', border.normalizeBorder({ color: '#abc' }).color === '#AABBCC');
  check(
    'рамка: толщина 1–10 px и скругление 8–12 px',
    border.normalizeBorder({ width: 99 }).width === 10 &&
      border.normalizeBorder({ width: 7 }).width === 7 &&
      border.normalizeBorder({ width: 0 }).width === 1 &&
      border.normalizeBorder({ radius: 40 }).radius === 12 &&
      border.normalizeBorder({ radius: 1 }).radius === 8,
  );
  check(
    'рамка: мусор в толщине и скруглении — значения по умолчанию',
    border.normalizeBorder({ width: 'толстая', radius: 'широкое' }).width === 1 &&
      border.normalizeBorder({ width: 'толстая', radius: 'широкое' }).radius === 10,
    JSON.stringify(border.normalizeBorder({ width: 'толстая', radius: 'широкое' })),
  );
  check(
    'рамка: тип линии — три варианта, чужой становится сплошной',
    border.BORDER_STYLES.join(',') === 'solid,dashed,dotted' &&
      border.normalizeBorder({ style: 'double' }).style === 'solid',
  );
  check(
    'рамка: подписи типов линии',
    border.BORDER_STYLE_LABELS.solid === 'Сплошная' &&
      border.BORDER_STYLE_LABELS.dashed === 'Пунктир' &&
      border.BORDER_STYLE_LABELS.dotted === 'Точка',
  );
  check(
    'рамка: пределы и значения по умолчанию',
    border.BORDER_LIMITS.width.join('-') === '1-10' &&
      border.BORDER_LIMITS.radius.join('-') === '8-12' &&
      border.BORDER_DEFAULT.color === '' &&
      border.BORDER_DEFAULT.style === 'solid',
    `${border.BORDER_LIMITS.width.join('-')} / ${border.BORDER_LIMITS.radius.join('-')}`,
  );
  check(
    'рамка: «цвета системы» — тот же набор, что у заливки и рамок выделения',
    border.BORDER_SYSTEM_COLORS === palette.SYSTEM_COLORS && border.BORDER_SYSTEM_COLORS.length === 8,
    border.BORDER_SYSTEM_COLORS.length,
  );
  check(
    'рамка: CSS рамки — толщина, линия, цвет',
    border.borderCss({ color: '#e03131', width: 2, style: 'dashed' }) === '2px dashed #E03131',
    border.borderCss({ color: '#e03131', width: 2, style: 'dashed' }),
  );
  check('рамка: без цвета CSS нет', border.borderCss({ color: '', width: 2 }) === '');

  const borderInline = border.borderStyle({ color: '#2f6f6b', width: 1, radius: 8 });
  check(
    'рамка: инлайн-стиль — border и скругление',
    borderInline.border === '1px solid #2F6F6B' && borderInline.borderRadius === '8px',
    JSON.stringify(borderInline),
  );
  check(
    'рамка: без рамки стиль пуст — элемент остаётся как в теме',
    Object.keys(border.borderStyle(null)).length === 0 && Object.keys(border.borderStyle({ color: '' })).length === 0,
  );

  // Тёмная тема (п. 5.4 ТЗ): цвет затемняется на фиксированный коэффициент,
  // оттенок сохраняется — как у заливки
  const darkBorder = border.darkenBorder({ color: '#E03131' });
  check(
    'тёмная тема: цвет рамки затемняется на фиксированный коэффициент',
    darkBorder.color === themes.shadeHex('#E03131', -0.45) && darkBorder.color !== '#E03131',
    darkBorder.color,
  );
  check(
    'тёмная тема: оттенок сохраняется, «без рамки» затемнять нечего',
    border.BORDER_DARK_SHADE === -0.45 &&
      darkBorder.color === border.darkenBorder({ color: '#e03131' }).color &&
      border.darkenBorder({ color: '' }).color === '',
    String(border.BORDER_DARK_SHADE),
  );
  check(
    'тёмная тема: CSS и цвет в тёмной теме — затемнённые',
    border.borderCss({ color: '#E03131', width: 2 }, { dark: true }) === `2px solid ${darkBorder.color}` &&
      border.borderColorValue({ color: '#E03131' }, { dark: true }) === darkBorder.color,
    border.borderCss({ color: '#E03131', width: 2 }, { dark: true }),
  );
  check(
    'тёмная тема: в светлой теме цвет как выбран',
    border.borderColorValue({ color: '#e03131' }) === '#E03131' &&
      border.borderCss({ color: '#E03131', width: 1 }) === '1px solid #E03131',
  );

  // Подсказка кнопки (п. 1.3 ТЗ): без px и HEX
  check(
    'подсказка: «Рамка выбрана» / «Рамка: нет»',
    border.borderTitle({ color: '#e03131' }) === 'Рамка выбрана' &&
      border.borderTitle({ color: '' }) === 'Рамка: нет' &&
      border.borderTitle(null) === 'Рамка: нет',
  );

  // Места рамки (п. 3.1 ТЗ): фрагменты, медиа и таблица — в data.border;
  // диалог живёт в своих полях
  check(
    'места: рамка у фрагментов, медиа и таблицы, но не у диалога',
    ['text', 'checklist', 'code', 'table', 'image', 'video', 'audio'].every((type) =>
      border.BORDER_FRAGMENT_TYPES.includes(type),
    ) && !border.BORDER_FRAGMENT_TYPES.includes('dialog'),
  );

  const fragmentApplied = border.applyFragmentBorder({ type: 'text' }, { color: '#2f6f6b' });
  check(
    'рамка фрагмента: data.border, остальные поля целы',
    fragmentApplied.border.color === '#2F6F6B' && fragmentApplied.type === 'text',
  );

  // Карточка фрагмента на слайде (подзадача 10 ТЗ): своя рамка у карточки
  check(
    'карточка: своя рамка в data.cardBorder, пустая — без рамки',
    border.fragmentCardBorder({ cardBorder: { color: '#4a6c8c' } }).color === '#4A6C8C' &&
      !border.hasBorder(border.fragmentCardBorder({})),
  );
  const cardSource = { border: { color: '#2F6F6B' } };
  const cardApplied = border.applyFragmentCardBorder(cardSource, { color: '#4a6c8c', width: 2, style: 'dotted' });
  check(
    'карточка: рамка карточки не трогает рамку тела',
    cardApplied.border === cardSource.border &&
      cardApplied.cardBorder.color === '#4A6C8C' &&
      cardApplied.cardBorder.style === 'dotted',
    JSON.stringify(cardApplied),
  );

  // ===== Стороны рамки (ТЗ «Рамка по отдельным сторонам», п. 2, 3.1, 3.2) =====
  // Один цвет на все включённые стороны; нет sides (старые данные) — все
  // четыре стороны, пустой список — рамки нет. Стороны всегда в каноническом
  // порядке: сверху, справа, снизу, слева.

  check(
    'стороны: порядок и подписи — Сверху, Справа, Снизу, Слева',
    border.BORDER_SIDES.join(',') === 'top,right,bottom,left' &&
      ['top', 'right', 'bottom', 'left'].every((side) => Boolean(border.BORDER_SIDE_LABELS[side])) &&
      border.BORDER_SIDE_LABELS.top === 'Сверху' &&
      border.BORDER_SIDE_LABELS.left === 'Слева',
    border.BORDER_SIDES.map((side) => border.BORDER_SIDE_LABELS[side]).join(', '),
  );
  check(
    'стороны: пресеты как в Word — «Все стороны», «Только …», «Нет рамки»',
    border.BORDER_SIDE_PRESETS.map((preset) => preset.id).join(',') === 'all,left,right,top,bottom,none' &&
      border.BORDER_SIDE_PRESETS[0].label === 'Все стороны' &&
      border.BORDER_SIDE_PRESETS.find((preset) => preset.id === 'left')?.label === 'Только слева' &&
      border.BORDER_SIDE_PRESETS.find((preset) => preset.id === 'none')?.label === 'Нет рамки' &&
      border.BORDER_SIDE_PRESETS.find((preset) => preset.id === 'none').sides.length === 0,
    border.BORDER_SIDE_PRESETS.map((preset) => preset.label).join(', '),
  );
  check(
    'стороны: нет sides (старые данные и архивы) — все четыре стороны (п. 2 ТЗ)',
    border.normalizeBorder({ color: '#e03131' }).sides.join(',') === 'top,right,bottom,left' &&
      border.normalizeBorder(undefined).sides.length === 4 &&
      border.normalizeBorderSides(undefined).length === 4 &&
      border.normalizeBorderSides('left').join(',') === 'top,right,bottom,left' &&
      border.isFullBorderSides({ color: '#e03131' }),
  );
  check(
    'стороны: белый список, дубли убраны, порядок канонический (п. 2 ТЗ)',
    border.normalizeBorderSides(['left', 'top', 'left', 'сбоку', null, 'bottom']).join(',') === 'top,bottom,left' &&
      border.normalizeBorder({ color: '#e03131', sides: ['left'] }).sides.length === 1 &&
      border.normalizeBorder({ color: '#e03131', sides: ['left'] }).sides[0] === 'left',
    border.normalizeBorderSides(['left', 'top', 'left', 'сбоку', null, 'bottom']).join(','),
  );
  check(
    'стороны: пустой список — рамки нет, цвет сброшен (п. 2 ТЗ)',
    border.normalizeBorder({ color: '#e03131', width: 2, sides: [] }).color === '' &&
      border.hasBorder({ color: '#e03131', sides: [] }) === false &&
      border.borderCss({ color: '#e03131', sides: [] }) === '' &&
      Object.keys(border.borderProps({ color: '#e03131', sides: [] }).style).length === 0,
  );
  check(
    'стороны: чип включает и выключает сторону, порядок остаётся каноническим',
    border.toggleBorderSide(['left'], 'top').join(',') === 'top,left' &&
      border.toggleBorderSide(['top', 'left'], 'top').join(',') === 'left' &&
      border.toggleBorderSide([], 'bottom').join(',') === 'bottom' &&
      border.toggleBorderSide({ color: '#e03131' }, 'left').join(',') === 'top,right,bottom',
    border.toggleBorderSide(['left'], 'top').join(','),
  );
  check(
    'стороны: пресет по id и id пресета по сторонам',
    border.borderPresetSides('left').join(',') === 'left' &&
      border.borderPresetSides('none').length === 0 &&
      border.borderPresetSides('неизвестный').join(',') === 'top,right,bottom,left' &&
      border.borderPresetId(['left']) === 'left' &&
      border.borderPresetId(['left', 'top']) === null &&
      border.borderPresetId({ color: '#e03131' }) === 'all',
    String(border.borderPresetId(['left', 'top'])),
  );
  check(
    'стороны: полная рамка — частный случай, часть сторон — частичная (п. 1, 3 ТЗ)',
    border.isFullBorderSides({ color: '#e03131' }) === true &&
      border.isPartialBorder({ color: '#e03131' }) === false &&
      border.isPartialBorder({ color: '#e03131', sides: ['left'] }) === true &&
      border.isPartialBorder({ color: '', sides: ['left'] }) === false &&
      border.isPartialBorder({ color: '#e03131', sides: ['top', 'right', 'bottom', 'left'] }) === false,
  );

  const partialProps = border.borderProps({
    color: '#e03131',
    width: 2,
    radius: 12,
    style: 'dashed',
    sides: ['left'],
  });
  check(
    'стороны: полная рамка рисуется прежним инлайновым border, классы не нужны',
    border.borderProps({ color: '#e03131', width: 2, radius: 12, style: 'dashed' }).style.border ===
      '2px dashed #E03131' &&
      border.borderProps({ color: '#e03131', width: 2, radius: 12 }).className === '' &&
      border.borderPartialClass({ color: '#e03131' }) === '' &&
      border.borderPartialClass({ color: '' }) === '',
  );
  check(
    'стороны: частичная рамка — класс .border-partial--* и переменные --border-* (п. 3.3 ТЗ)',
    partialProps.className === 'border-partial border-partial--left' &&
      partialProps.style['--border-color'] === '#E03131' &&
      partialProps.style['--border-width'] === '2px' &&
      partialProps.style['--border-radius'] === '12px' &&
      partialProps.style['--border-style'] === 'dashed' &&
      partialProps.style.border === undefined &&
      partialProps.style.borderRadius === undefined,
    JSON.stringify(partialProps),
  );
  check(
    'стороны: классы всех включённых сторон и базовый класс элемента',
    border.borderPartialClass({ color: '#e03131', sides: ['left', 'top'] }) ===
      'border-partial border-partial--top border-partial--left' &&
      border.borderProps({ color: '#e03131', sides: ['bottom'] }, { baseClassName: 'content-fill' }).className ===
        'content-fill border-partial border-partial--bottom',
    border.borderPartialClass({ color: '#e03131', sides: ['left', 'top'] }),
  );
  check(
    'стороны: тёмная тема затемняет цвет полосы так же, как у полной рамки (п. 5.4 ТЗ)',
    border.borderProps({ color: '#e03131', sides: ['left'] }, { dark: true }).style['--border-color'] ===
      darkBorder.color &&
      border.borderProps({ color: '#e03131', sides: ['left'] }).style['--border-color'] === '#E03131' &&
      border.borderVars({ color: '#e03131', sides: ['left'] }, { dark: true })['--border-color'] === darkBorder.color,
    border.borderProps({ color: '#e03131', sides: ['left'] }, { dark: true }).style['--border-color'],
  );
  check(
    'стороны: выбор сторон только у тела фрагмента и карточки (п. 3.1 ТЗ)',
    border.supportsBorderSides('fragment') &&
      border.supportsBorderSides('card') &&
      !border.supportsBorderSides('text') &&
      !border.supportsBorderSides('replica'),
    border.BORDER_SIDES_KINDS.join(', '),
  );
  check(
    'стороны: data.border и data.cardBorder сохраняют стороны',
    border.applyFragmentBorder({ type: 'text' }, { color: '#2f6f6b', sides: ['left'] }).border.sides.join(',') ===
      'left' &&
      border.fragmentCardBorder({ cardBorder: { color: '#0ca678', sides: ['right'] } }).sides.join(',') === 'right' &&
      border.applyFragmentCardBorder({}, { color: '#0ca678', sides: ['top', 'right'] }).cardBorder.sides.join(',') ===
        'top,right',
    JSON.stringify(border.applyFragmentCardBorder({}, { color: '#0ca678', sides: ['top', 'right'] }).cardBorder),
  );

  // ===== Стор =====

  globalThis.localStorage.removeItem(LAST_KEY);
  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });

  check(
    'стор: без места рамка не применяется',
    useBorderStore.getState().applyBorder({ color: '#E03131' }) === false,
  );

  const applied = [];
  useBorderStore.getState().setTarget({
    id: 'fragment:1',
    kind: 'fragment',
    border: { color: '#abc' },
    apply: (next) => applied.push(next),
  });

  check(
    'стор: место зарегистрировано, рамка нормализована',
    useBorderStore.getState().target?.id === 'fragment:1' &&
      useBorderStore.getState().target.border.color === '#AABBCC',
  );
  check(
    'стор: применение уходит в место',
    useBorderStore.getState().applyBorder({ color: '#2f6f6b', width: 2 }) === true &&
      applied[0]?.color === '#2F6F6B' &&
      applied[0]?.width === 2,
  );

  const sameTarget = useBorderStore.getState().target;
  useBorderStore.getState().setTarget({ id: 'fragment:1', kind: 'fragment', border: { color: '#aabbcc' } });
  check('стор: та же цель и та же рамка — без обновления', useBorderStore.getState().target === sameTarget);
  useBorderStore.getState().setTarget({ id: 'fragment:1', kind: 'card', border: { color: '#aabbcc' } });
  check('стор: другое место того же фрагмента — новая цель', useBorderStore.getState().target?.kind === 'card');
  useBorderStore.getState().clearTarget('fragment:2');
  check('стор: чужое место не снимает текущее', useBorderStore.getState().target?.id === 'fragment:1');
  useBorderStore.getState().clearTarget('fragment:1');
  check('стор: своё место снимается', useBorderStore.getState().target === null);

  useBorderStore.getState().setLast({ color: '#2f6f6b', width: 2, radius: 12, style: 'dashed' });
  check(
    'стор: последний выбор нормализован и помнится',
    useBorderStore.getState().last.color === '#2F6F6B' &&
      useBorderStore.getState().last.width === 2 &&
      useBorderStore.getState().last.radius === 12 &&
      useBorderStore.getState().last.style === 'dashed',
    JSON.stringify(useBorderStore.getState().last),
  );
  check(
    'стор: последний выбор переживает перезагрузку',
    JSON.parse(globalThis.localStorage.getItem(LAST_KEY) ?? '{}').color === '#2F6F6B',
    globalThis.localStorage.getItem(LAST_KEY),
  );

  // ===== Тёмная тема и печать в сторе (п. 5.4 ТЗ) =====

  const { createElement: h, useState } = await import('react');
  const { createRoot } = await import('react-dom/client');

  const lightTheme = {
    id: 't-1',
    name: 'Классическая',
    colors: themes.DEFAULT_THEME_COLORS,
    isGlobal: true,
    isActive: true,
  };
  const darkTheme = {
    id: 't-dark',
    name: 'Тёмная',
    colors: { ...themes.DEFAULT_THEME_COLORS, background: '#111827' },
    isGlobal: true,
    isActive: true,
  };
  const setTheme = (theme) =>
    useThemeStore.setState({ themes: [theme], activeThemeId: theme.id, defaultThemeId: theme.id });

  setTheme(lightTheme);
  await paused(120);

  function DarkProbe() {
    return h('span', { className: 'dark-probe' }, useBorderDark() ? 'dark' : 'light');
  }

  const probeHost = document.createElement('div');
  document.body.append(probeHost);
  const probeRoot = createRoot(probeHost);
  probeRoot.render(h(DarkProbe));
  await paused(80);

  check(
    'тёмная тема: в светлой теме рамка не затемняется',
    probeHost.textContent === 'light',
    probeHost.textContent,
  );

  setTheme(darkTheme);
  await paused(120);
  check(
    'тёмная тема: признак берётся по фону страницы темы',
    probeHost.textContent === 'dark',
    probeHost.textContent,
  );

  probeRoot.render(h(BorderDarkContext.Provider, { value: false }, h(DarkProbe)));
  await paused(80);
  check(
    'тёмная тема: печать не затемняет рамку (BorderDarkContext = false)',
    probeHost.textContent === 'light',
    probeHost.textContent,
  );

  probeRoot.unmount();
  probeHost.remove();
  setTheme(lightTheme);
  await paused(100);

  // ===== Кнопка «Рамка» и палитра =====

  const { useBorderTarget } = await vite.ssrLoadModule('/src/store/borderStore.js');
  const { default: BorderGroup } = await vite.ssrLoadModule('/src/components/editor/toolbar/BorderGroup.jsx');

  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });
  globalThis.localStorage.removeItem(LAST_KEY);

  const placeApplied = [];
  let resetPlace = null;
  const placeColor = themes.DEFAULT_THEME_COLORS.themeColors[0];

  function Place() {
    const [value, setValue] = useState(border.BORDER_DEFAULT);
    resetPlace = setValue;

    const target = useBorderTarget({
      id: 'fragment:1',
      kind: 'fragment',
      border: value,
      apply: (next) => {
        placeApplied.push(next);
        setValue(next);
      },
    });

    return h(
      'div',
      { className: 'border-place', onPointerDownCapture: target.activate, onFocusCapture: target.activate },
      h(BorderGroup),
    );
  }

  const host = document.getElementById('host');
  const reactRoot = createRoot(host);
  reactRoot.render(h(Place));
  await paused(150);

  const lastApplied = () => placeApplied[placeApplied.length - 1];
  const setInput = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };

  const button = host.querySelector('.toolbar-border');
  check('кнопка: одна кнопка «Рамка» в панели', Boolean(button) && host.querySelectorAll('.toolbar-border').length === 1);
  check('кнопка: значок рамки — квадрат с рамкой', Boolean(host.querySelector('.toolbar-border__frame')));
  check('кнопка: полоска цвета под значком', Boolean(host.querySelector('.toolbar-border__bar')));
  check('кнопка: без места неактивна (п. 1.5 ТЗ)', button?.disabled === true);
  check(
    'кнопка: подсказка «Рамка: нет» (п. 1.3 ТЗ)',
    button?.getAttribute('title') === 'Рамка: нет',
    button?.getAttribute('title'),
  );
  check(
    'кнопка: без рамки полоска белая (п. 1.2 ТЗ)',
    host.querySelector('.toolbar-border__bar')?.classList.contains('toolbar-border__bar--default') === true,
  );

  host.querySelector('.border-place')?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(100);

  check('кнопка: место выбрано — кнопка активна', button?.disabled === false);
  check(
    'кнопка: место без рамки — подсказка «Рамка: нет»',
    button?.getAttribute('title') === 'Рамка: нет',
    button?.getAttribute('title'),
  );

  button?.click();
  await paused(120);

  check(
    'палитра: 10 цветов темы',
    host.querySelectorAll('.tool-border__theme .tool-colors__swatch').length === 10,
    host.querySelectorAll('.tool-border__theme .tool-colors__swatch').length,
  );
  check(
    'палитра: цвета системы — 8, тот же набор',
    host.querySelectorAll('.tool-border__system .tool-colors__swatch').length === 8,
    host.querySelectorAll('.tool-border__system .tool-colors__swatch').length,
  );
  check(
    'палитра: свой цвет — пипетка и HEX-поле',
    Boolean(host.querySelector('.tool-border__color[type="color"]')) && Boolean(host.querySelector('.tool-border__hex')),
  );
  check(
    'палитра: фон не настраивается (пипетка одна, п. 2.2 ТЗ)',
    host.querySelectorAll('input[type="color"]').length === 1,
  );

  const ranges = [...host.querySelectorAll('.tool-border__range')];
  check(
    'палитра: толщина 1–10 px и скругление 8–12 px',
    ranges.length === 2 &&
      ranges[0]?.getAttribute('min') === '1' &&
      ranges[0]?.getAttribute('max') === '10' &&
      ranges[0]?.getAttribute('step') === '1' &&
      ranges[1]?.getAttribute('min') === '8' &&
      ranges[1]?.getAttribute('max') === '12',
    ranges.map((range) => `${range.getAttribute('min')}–${range.getAttribute('max')}`).join(', '),
  );
  check('палитра: три типа линии', host.querySelectorAll('.tool-border__style').length === 3);
  check(
    'палитра: есть «Без рамки»',
    [...host.querySelectorAll('.tool-menu__item')].some((item) => item.textContent.includes('Без рамки')),
  );

  host.querySelector('.tool-border__theme .tool-colors__swatch')?.click();
  await paused(150);

  check('палитра: цвет темы ушёл в место', lastApplied()?.color === placeColor, JSON.stringify(lastApplied()));
  check(
    'кнопка: подсказка «Рамка выбрана» (п. 1.3 ТЗ)',
    button?.getAttribute('title') === 'Рамка выбрана',
    button?.getAttribute('title'),
  );
  const barStyle = String(host.querySelector('.toolbar-border__bar')?.getAttribute('style') ?? '');
  const placeRgb = themes.hexToRgb(placeColor);
  check(
    'кнопка: полоска показывает цвет места',
    barStyle.includes(`rgb(${placeRgb.r}, ${placeRgb.g}, ${placeRgb.b})`) || barStyle.includes(placeColor),
    barStyle,
  );
  check(
    'палитра: выбранный цвет отмечен',
    Boolean(host.querySelector('.tool-border__theme .tool-colors__swatch.is-active')),
  );

  setInput(host.querySelectorAll('.tool-border__range')[0], '10');
  await paused(120);
  check(
    'палитра: толщина 10 px ушла в место (верхняя граница 1–10)',
    lastApplied()?.width === 10 && border.borderCss(lastApplied()).startsWith('10px solid'),
    JSON.stringify(lastApplied()),
  );

  setInput(host.querySelectorAll('.tool-border__range')[1], '12');
  await paused(120);
  check('палитра: скругление 12 px ушло в место', lastApplied()?.radius === 12, JSON.stringify(lastApplied()));

  [...host.querySelectorAll('.tool-border__style')].find((item) => item.textContent.includes('Пунктир'))?.click();
  await paused(120);
  check('палитра: тип линии «пунктир» ушёл в место', lastApplied()?.style === 'dashed', JSON.stringify(lastApplied()));

  setInput(host.querySelector('.tool-border__hex'), '#0ca678');
  await paused(120);
  check('палитра: свой цвет из HEX-поля', lastApplied()?.color === '#0CA678', JSON.stringify(lastApplied()));

  setInput(host.querySelector('.tool-border__hex'), '#zzz');
  await paused(100);
  check(
    'палитра: битый HEX подсвечен и не уходит в место',
    host.querySelector('.tool-border__hex')?.classList.contains('is-invalid') === true &&
      lastApplied()?.color === '#0CA678',
    lastApplied()?.color,
  );

  [...host.querySelectorAll('.tool-menu__item')].find((item) => item.textContent.includes('Без рамки'))?.click();
  await paused(150);

  check(
    'палитра: «Без рамки» снимает рамку (п. 2.3 ТЗ)',
    lastApplied()?.color === '' && button?.getAttribute('title') === 'Рамка: нет',
    JSON.stringify(lastApplied()),
  );
  check('палитра: «Без рамки» закрывает панель', !host.querySelector('.tool-border'));
  check(
    'стор: «Без рамки» помнит последние цвет и настройки',
    useBorderStore.getState().last.color === '#0CA678' &&
      useBorderStore.getState().last.width === 10 &&
      useBorderStore.getState().last.style === 'dashed',
    JSON.stringify(useBorderStore.getState().last),
  );

  // Ctrl+Z вернул прежнюю рамку — кнопка показывает её сразу (useBorderTarget)
  resetPlace?.({ color: '#e03131', width: 1, radius: 8, style: 'solid' });
  await paused(120);
  check(
    'кнопка: внешнее изменение рамки (Ctrl+Z) видно сразу',
    button?.getAttribute('title') === 'Рамка выбрана' && button?.disabled === false,
    button?.getAttribute('title'),
  );

  button?.click();
  await paused(120);
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await paused(120);
  check('клавиатура: Esc закрывает палитру', !host.querySelector('.tool-border'));

  reactRoot.unmount();
  await paused(100);

  // ===== Стороны в панели «Рамка» (п. 3.1 ТЗ, Word-стиль) =====
  // Чипы сторон и пресеты — только у тела фрагмента и карточки; у выделенного
  // текста и реплики блока нет: там рамка остаётся полной.

  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });
  globalThis.localStorage.removeItem(LAST_KEY);

  const sidesApplied = [];

  function SidesPlace({ kind }) {
    const [value, setValue] = useState(border.BORDER_DEFAULT);

    const target = useBorderTarget({
      id: `${kind}:sides`,
      kind,
      border: value,
      apply: (next) => {
        sidesApplied.push(next);
        setValue(next);
      },
    });

    return h(
      'div',
      { className: 'border-sides-place', onPointerDownCapture: target.activate, onFocusCapture: target.activate },
      h(BorderGroup),
    );
  }

  const sidesHost = document.getElementById('host');
  const lastSides = () => sidesApplied[sidesApplied.length - 1];
  const sideChip = (label) =>
    [...sidesHost.querySelectorAll('.tool-border__side')].find((item) => item.textContent === label);
  const presetChip = (label) =>
    [...sidesHost.querySelectorAll('.tool-border__preset')].find(
      (item) => item.getAttribute('aria-label') === `Пресет рамки: ${label}`,
    );
  const activateSidesPlace = async () => {
    sidesHost
      .querySelector('.border-sides-place')
      ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    await paused(100);
    sidesHost.querySelector('.toolbar-border')?.click();
    await paused(120);
  };

  const sidesRoot = createRoot(sidesHost);
  sidesRoot.render(h(SidesPlace, { kind: 'fragment' }));
  await paused(150);
  await activateSidesPlace();

  check(
    'стороны в панели: четыре чипа — Сверху, Справа, Снизу, Слева (п. 3.1 ТЗ)',
    [...sidesHost.querySelectorAll('.tool-border__side')].map((item) => item.textContent).join(',') ===
      'Сверху,Справа,Снизу,Слева' &&
      sidesHost.querySelector('.tool-border__sides')?.getAttribute('aria-label') === 'Стороны рамки',
    [...sidesHost.querySelectorAll('.tool-border__side')].map((item) => item.textContent).join(','),
  );
  const presets = [...sidesHost.querySelectorAll('.tool-border__preset')];
  const presetSides = (item) =>
    [...item.querySelectorAll('.icon__side')].map((side) => side.getAttribute('data-side')).join('+') || 'нет';

  check(
    'стороны в панели: пресеты — значки без подписей, подпись в подсказке (Word-стиль)',
    presets.length === 6 &&
      presets.map((item) => item.getAttribute('title')).join(',') ===
        'Все стороны,Только слева,Только справа,Только сверху,Только снизу,Нет рамки' &&
      presets.map((item) => item.getAttribute('aria-label')).join(',') ===
        'Пресет рамки: Все стороны,Пресет рамки: Только слева,Пресет рамки: Только справа,Пресет рамки: Только сверху,Пресет рамки: Только снизу,Пресет рамки: Нет рамки' &&
      presets.every((item) => item.textContent.trim() === '' && Boolean(item.querySelector('svg.icon'))),
    presets.map((item) => item.getAttribute('aria-label')).join(','),
  );
  check(
    'стороны в панели: значок пресета показывает закрашенные стороны, как в Word',
    presets.map(presetSides).join(',') === 'top+right+bottom+left,left,right,top,bottom,нет',
    presets.map(presetSides).join(','),
  );
  check(
    'стороны в панели: значок «Нет рамки» — пустой контейнер, «Все стороны» — все четыре полосы',
    presets[0]?.querySelector('svg.icon rect') !== null &&
      presets[5]?.querySelectorAll('.icon__side').length === 0 &&
      presets[0]?.querySelectorAll('.icon__side').length === 4,
    `полос: ${presets.map((item) => item.querySelectorAll('.icon__side').length).join(',')}`,
  );
  check(
    'стороны в панели: пока рамки нет, ни чипы, ни пресеты не отмечены (как в Word)',
    sidesHost.querySelectorAll('.tool-border__side.is-active').length === 0 &&
      sidesHost.querySelectorAll('.tool-border__preset.is-active').length === 0,
  );
  check(
    'стороны в панели: схемы сторон — только значки пресетов, отдельной схемы контейнера нет (п. 3.1, 5 ТЗ)',
    Boolean(sidesHost.querySelector('.tool-border__sides')) &&
      Boolean(sidesHost.querySelector('.tool-border__preset .icon__side')) &&
      sidesHost.querySelector('.tool-border__scheme') === null,
  );

  sideChip('Слева')?.click();
  await paused(150);
  check(
    'стороны в панели: чип «Слева» включает рамку первым цветом темы — только слева',
    lastSides()?.sides?.join(',') === 'left' && lastSides()?.color === placeColor,
    JSON.stringify(lastSides()),
  );
  check(
    'стороны в панели: выбранные сторона и пресет отмечены',
    sideChip('Слева')?.classList.contains('is-active') === true &&
      sideChip('Сверху')?.classList.contains('is-active') === false &&
      presetChip('Только слева')?.classList.contains('is-active') === true,
  );

  sideChip('Сверху')?.click();
  await paused(150);
  check(
    'стороны в панели: многоселект — «Сверху» добавляется к «Слева» в каноническом порядке',
    lastSides()?.sides?.join(',') === 'top,left' &&
      sideChip('Сверху')?.classList.contains('is-active') === true &&
      sideChip('Слева')?.classList.contains('is-active') === true,
    JSON.stringify(lastSides()),
  );
  check(
    'стороны в панели: свой набор сторон — ни один пресет не отмечен',
    sidesHost.querySelectorAll('.tool-border__preset.is-active').length === 0,
  );

  presetChip('Все стороны')?.click();
  await paused(150);
  check(
    'стороны в панели: пресет «Все стороны» — полная рамка, как раньше',
    lastSides()?.sides?.join(',') === 'top,right,bottom,left' &&
      border.borderProps(lastSides()).className === '' &&
      border.borderProps(lastSides()).style.border === `1px solid ${placeColor}`,
    JSON.stringify(border.borderProps(lastSides())),
  );

  presetChip('Нет рамки')?.click();
  await paused(150);
  check(
    'стороны в панели: пресет «Нет рамки» — рамки нет, цвет сброшен',
    lastSides()?.sides?.length === 0 &&
      lastSides()?.color === '' &&
      sidesHost.querySelector('.toolbar-border')?.getAttribute('title') === 'Рамка: нет',
    JSON.stringify(lastSides()),
  );

  sideChip('Справа')?.click();
  await paused(150);
  check(
    'стороны в панели: после «Нет рамки» чип снова включает рамку',
    lastSides()?.sides?.join(',') === 'right' && lastSides()?.color === placeColor,
    JSON.stringify(lastSides()),
  );

  sidesHost.querySelector('.tool-border__theme .tool-colors__swatch')?.click();
  await paused(150);
  check(
    'стороны в панели: выбор цвета не сбрасывает включённые стороны',
    lastSides()?.sides?.join(',') === 'right' && lastSides()?.color === placeColor,
    JSON.stringify(lastSides()),
  );

  sideChip('Справа')?.click();
  await paused(150);
  check(
    'стороны в панели: снятие последней стороны — рамки нет (п. 2, 3.1 ТЗ)',
    lastSides()?.sides?.length === 0 &&
      lastSides()?.color === '' &&
      sidesHost.querySelector('.toolbar-border')?.getAttribute('title') === 'Рамка: нет',
    JSON.stringify(lastSides()),
  );

  sidesRoot.unmount();
  await paused(100);

  // Выделенный текст: блока сторон нет — рамка всегда полная
  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });
  sidesApplied.length = 0;
  const plainRoot = createRoot(sidesHost);
  plainRoot.render(h(SidesPlace, { kind: 'text' }));
  await paused(150);
  await activateSidesPlace();
  check(
    'стороны в панели: у выделенного текста блока сторон нет (п. 3.1 ТЗ)',
    Boolean(sidesHost.querySelector('.tool-border')) &&
      sidesHost.querySelectorAll('.tool-border__side').length === 0 &&
      sidesHost.querySelectorAll('.tool-border__preset').length === 0,
  );

  sidesHost.querySelector('.tool-border__theme .tool-colors__swatch')?.click();
  await paused(150);
  check(
    'стороны в панели: у выделенного текста рамка уходит полной — все четыре стороны',
    lastSides()?.color === placeColor && lastSides()?.sides?.join(',') === 'top,right,bottom,left',
    JSON.stringify(lastSides()),
  );

  plainRoot.unmount();
  await paused(100);
  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });

  // ===== Рамка выделенного текста в rich-text поле (подзадача 4) =====
  // Настоящий Tiptap: курсор в поле делает его местом рамки, выбор цвета в
  // палитре ставит метку border на выделенные слова, Ctrl+Z её отменяет (п. 5.1 ТЗ).

  useBorderStore.setState({ target: null, last: border.BORDER_DEFAULT });
  const { default: TiptapEditor } = await vite.ssrLoadModule('/src/components/editor/TiptapEditor.jsx');
  const { useEditorStore } = await vite.ssrLoadModule('/src/store/editorStore.js');
  const { DocContent } = await vite.ssrLoadModule('/src/components/content/ContentRenderer.jsx');

  const waitFor = async (predicate, timeout = 3000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (predicate()) return true;
      await paused(50);
    }
    return predicate();
  };

  const textDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Пожарная безопасность' }] }],
  };

  function TextField() {
    return h(
      'div',
      { className: 'border-text-field' },
      h(BorderGroup),
      h(TiptapEditor, { value: textDoc, placeholder: 'Текст поля', onChange: () => {} }),
    );
  }

  const textHost = document.createElement('div');
  document.body.append(textHost);
  const textRoot = createRoot(textHost);
  textRoot.render(h(TextField));
  await waitFor(() => Boolean(textHost.querySelector('.tiptap')));

  const textEditor = useEditorStore.getState().activeEditor;
  const textButton = textHost.querySelector('.toolbar-border');

  check('текст: rich-text поле создано', Boolean(textEditor) && Boolean(textHost.querySelector('.tiptap')));
  check('текст: пока курсора в поле нет — кнопка рамки неактивна', textButton?.disabled === true);

  textEditor?.view.dom.dispatchEvent(new dom.window.Event('focus'));
  await paused(150);

  check(
    'текст: поле в фокусе — место рамки «текст»',
    useBorderStore.getState().target?.kind === 'text' && textButton?.disabled === false,
    JSON.stringify({ kind: useBorderStore.getState().target?.kind, disabled: textButton?.disabled }),
  );

  textEditor?.commands.setTextSelection({ from: 1, to: 9 });
  await paused(80);

  textButton?.click();
  await paused(120);
  textHost.querySelector('.tool-border__theme .tool-colors__swatch')?.click();
  await paused(150);

  const markedNode = textEditor?.getJSON().content[0].content[0];
  const markAttrs = markedNode?.marks?.find((mark) => mark.type === 'border')?.attrs;
  check(
    'текст: метка border с выбранным цветом',
    markAttrs?.color === placeColor && markAttrs?.width === 1 && markAttrs?.radius === 10 && markAttrs?.style === 'solid',
    JSON.stringify(markedNode?.marks),
  );

  const editorBorder = textHost.querySelector('.tiptap .text-border');
  const editorBorderStyle = String(editorBorder?.getAttribute('style') ?? '');
  check(
    'текст: обведённое слово в DOM редактора',
    Boolean(editorBorder?.getAttribute('data-border-color')) &&
      editorBorderStyle.includes('border') &&
      editorBorderStyle.includes('border-radius'),
    editorBorderStyle || textHost.querySelector('.tiptap')?.innerHTML || 'нет .tiptap',
  );
  check(
    'текст: подсказка кнопки — «Рамка выбрана»',
    textButton?.getAttribute('title') === 'Рамка выбрана',
    textButton?.getAttribute('title'),
  );

  const pressKey = (key, init = {}) =>
    textEditor?.view.someProp('handleKeyDown', (handler) =>
      handler(
        textEditor.view,
        new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
      ),
    );

  pressKey('z', { ctrlKey: true });
  await paused(150);

  check(
    'текст: Ctrl+Z отменяет рамку (п. 5.1 ТЗ)',
    !(textEditor?.getJSON().content[0].content[0]?.marks ?? []).some((mark) => mark.type === 'border'),
    JSON.stringify(textEditor?.getJSON().content[0].content[0]?.marks),
  );
  check(
    'текст: после Ctrl+Z подсказка — «Рамка: нет»',
    textButton?.getAttribute('title') === 'Рамка: нет',
    textButton?.getAttribute('title'),
  );

  pressKey('y', { ctrlKey: true });
  await paused(150);
  check(
    'текст: возврат вперёд возвращает рамку',
    (textEditor?.getJSON().content[0].content[0]?.marks ?? []).some((mark) => mark.type === 'border'),
    JSON.stringify(textEditor?.getJSON().content[0].content[0]?.marks),
  );

  if (!textHost.querySelector('.tool-border')) {
    textButton?.click();
    await paused(120);
  }

  [...textHost.querySelectorAll('.tool-menu__item')].find((item) => item.textContent.includes('Без рамки'))?.click();
  await paused(150);
  check(
    'текст: «Без рамки» снимает метку',
    !(textEditor?.getJSON().content[0].content[0]?.marks ?? []).some((mark) => mark.type === 'border'),
    JSON.stringify(textEditor?.getJSON().content[0].content[0]?.marks),
  );
  check('текст: «Без рамки» закрывает палитру', !textHost.querySelector('.tool-border'));

  // ===== Режим чтения: рамка видна так же, как в редакторе (п. 5.3 ТЗ) =====

  const borderAttrs = { color: placeColor, width: 2, radius: 12, style: 'dashed' };
  const readDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Пожарная ' },
          { type: 'text', text: 'безопасность', marks: [{ type: 'border', attrs: borderAttrs }] },
        ],
      },
    ],
  };

  const readHost = document.createElement('div');
  document.body.append(readHost);
  const readRoot = createRoot(readHost);
  readRoot.render(h(DocContent, { doc: readDoc }));
  await paused(150);

  const readBorder = readHost.querySelector('.text-border');
  const readStyle = String(readBorder?.getAttribute('style') ?? '');
  check(
    'чтение: метка border рисуется той же рамкой — толщина, линия, скругление',
    Boolean(readBorder) && readStyle.includes('2px dashed') && readStyle.includes('12px'),
    readStyle,
  );
  check(
    'чтение: в светлой теме цвет рамки как выбран',
    readStyle.includes(rgbText(placeColor)),
    readStyle,
  );

  setTheme(darkTheme);
  await paused(120);

  const darkReadHost = document.createElement('div');
  document.body.append(darkReadHost);
  const darkReadRoot = createRoot(darkReadHost);
  darkReadRoot.render(h(DocContent, { doc: readDoc }));
  await paused(150);

  const darkReadStyle = String(darkReadHost.querySelector('.text-border')?.getAttribute('style') ?? '');
  check(
    'чтение: в тёмной теме рамка затемнена (п. 5.4 ТЗ)',
    darkReadStyle.includes(rgbText(themes.shadeHex(placeColor, -0.45))) &&
      !darkReadStyle.includes(rgbText(placeColor)),
    darkReadStyle,
  );

  darkReadRoot.unmount();
  darkReadHost.remove();
  readRoot.unmount();
  readHost.remove();
  textRoot.unmount();
  textHost.remove();
  setTheme(lightTheme);
  await paused(100);

  // ===== Частичная рамка в чтении и редакторе (п. 3.3 ТЗ) =====
  // Чтение и редактор рисуют полосу одними и теми же классами .border-partial--*
  // и переменными --border-* (borderProps): в чтении — плашка .content-fill,
  // в редакторе — та же плашка вокруг формы фрагмента.

  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: ContentRenderer } = await vite.ssrLoadModule('/src/components/content/ContentRenderer.jsx');
  const { default: ContentEditor } = await vite.ssrLoadModule('/src/components/content/ContentEditor.jsx');

  const sideBorder = { color: '#E03131', width: 2, radius: 12, style: 'dashed', sides: ['left'] };
  const sideCss = '--border-color:#E03131;--border-width:2px;--border-radius:12px;--border-style:dashed';
  const sideContent = {
    id: 'content-side-border',
    type: 'code',
    data: { language: 'javascript', filename: 'app.js', code: 'const a = 1;', border: sideBorder },
  };

  const sideReadHtml = renderToStaticMarkup(h(ContentRenderer, { content: sideContent }));
  check(
    'чтение: частичная рамка — класс стороны и переменные --border-* (п. 3.3 ТЗ)',
    sideReadHtml.includes('class="content-fill content-fill--code border-partial border-partial--left"') &&
      sideReadHtml.includes(sideCss),
    sideReadHtml.slice(0, 240),
  );
  check(
    'чтение: у частичной рамки нет инлайнового border — полосу рисует псевдоэлемент',
    !/style="[^"]*(?<!-)border:\s*2px/.test(sideReadHtml) && !/style="[^"]*(?<!-)border-radius:/.test(sideReadHtml),
    sideReadHtml.slice(0, 240),
  );

  const sideEditHtml = renderToStaticMarkup(h(ContentEditor, { content: sideContent, onSave: () => {} }));
  check(
    'редактор: частичная рамка — те же классы и переменные, что в чтении',
    sideEditHtml.includes('class="content-fill content-fill--code border-partial border-partial--left"') &&
      sideEditHtml.includes(sideCss) &&
      !sideEditHtml.includes('border:2px dashed'),
    sideEditHtml.slice(0, 240),
  );

  const fullContent = {
    ...sideContent,
    data: { ...sideContent.data, border: { ...sideBorder, sides: undefined } },
  };
  const fullReadHtml = renderToStaticMarkup(h(ContentRenderer, { content: fullContent }));
  check(
    'чтение: полная рамка остаётся прежней — инлайновый border без классов сторон',
    fullReadHtml.includes('class="content-fill content-fill--code"') &&
      fullReadHtml.includes('border:2px dashed #E03131') &&
      !fullReadHtml.includes('border-partial'),
    fullReadHtml.slice(0, 240),
  );

  // ===== Стили: карточка с рамкой и печать (п. 5.2 ТЗ, подзадача 12) =====

  const printCss = readFileSync(fileURLToPath(new URL('../src/styles/print.css', import.meta.url)), 'utf8');
  const globalsCss = readFileSync(fileURLToPath(new URL('../src/styles/globals.css', import.meta.url)), 'utf8');

  check(
    'стили: карточка фрагмента с рамкой — свой класс и отступы',
    globalsCss.includes('.content-card--bordered'),
  );
  check(
    'печать: рамка карточки печатается с print-color-adjust (п. 5.2 ТЗ)',
    /\.print-cell--border\s*\{[^}]*print-color-adjust:\s*exact/.test(printCss),
  );
  check(
    'печать: заливка, диалог и текст печатаются своими цветами',
    [
      '.print-doc .content-fill',
      '.print-doc .content-dialog__bubble',
      '.print-doc .text-fill',
      '.print-doc .image-shape',
    ].every((selector) => printCss.includes(selector)) && printCss.includes('print-color-adjust: exact'),
  );

  // Полоса частичной рамки (п. 3.2, 3.3, 3.4 ТЗ): кольцо-псевдоэлемент по краю
  // плашки, включённые стороны красятся --border-color, концы скругляет тот же
  // --border-radius, что у полной рамки; тени и градиента нет.
  const cssRule = (css, selector) => {
    const at = css.indexOf(`${selector} {`);
    if (at === -1) return '';
    const end = css.indexOf('}', at);
    return end === -1 ? '' : css.slice(at + selector.length + 2, end).replace(/\s+/g, ' ').trim();
  };

  const partialHostRule = cssRule(globalsCss, '.border-partial');
  const partialRingRule = cssRule(globalsCss, '.border-partial::before');
  check(
    'стили: частичная рамка — кольцо-псевдоэлемент по краю плашки (п. 3.3 ТЗ)',
    partialHostRule.includes('position: relative') &&
      partialRingRule.includes('content: \'\'') &&
      partialRingRule.includes('position: absolute') &&
      partialRingRule.includes('inset: 0') &&
      partialRingRule.includes('box-sizing: border-box') &&
      partialRingRule.includes('pointer-events: none'),
    partialRingRule.slice(0, 240),
  );
  check(
    'стили: полоса идёт поверх заливки, тип линии и толщина — из данных рамки',
    partialRingRule.includes('border: var(--border-width, 1px) var(--border-style, solid) transparent'),
    partialRingRule.slice(0, 240),
  );
  check(
    'стили: включённые стороны красятся одной переменной --border-color (п. 2 ТЗ)',
    ['top', 'right', 'bottom', 'left'].every((side) =>
      cssRule(globalsCss, `.border-partial--${side}::before`).includes(`border-${side}-color: var(--border-color)`),
    ),
    ['top', 'right', 'bottom', 'left']
      .map((side) => cssRule(globalsCss, `.border-partial--${side}::before`))
      .join(' | '),
  );
  check(
    'стили: концы полосы скруглены тем же radius, что и полная рамка (п. 3.2 ТЗ)',
    partialRingRule.includes('border-radius: var(--border-radius, 10px)'),
    partialRingRule.slice(0, 240),
  );
  check(
    'стили: у полосы нет тени, градиента и обводки (п. 3.3, 5 ТЗ)',
    partialRingRule !== '' &&
      !/box-shadow|gradient|outline|filter/.test(partialRingRule) &&
      !/box-shadow|gradient|outline|filter/.test(partialHostRule),
    partialRingRule.slice(0, 240),
  );
  check(
    'стили: карточка фрагмента с частичной рамкой не показывает лишнюю рамку темы',
    cssRule(globalsCss, '.content-card.border-partial').includes('border: 0'),
    cssRule(globalsCss, '.content-card.border-partial'),
  );
  check(
    'печать: полоса печатается точным цветом — print-color-adjust: exact (п. 3.4 ТЗ)',
    cssRule(printCss, '.print-doc .border-partial::before').includes('print-color-adjust: exact') &&
      cssRule(printCss, '.print-doc .border-partial::before').includes('-webkit-print-color-adjust: exact') &&
      partialRingRule.includes('print-color-adjust: exact'),
    cssRule(printCss, '.print-doc .border-partial::before'),
  );

  const paletteRule = cssRule(globalsCss, '.tool-border');
  check(
    'стили: палитра «Рамка» прокручивается сама и не уезжает за экран',
    paletteRule.includes('max-height: calc(100vh - var(--app-header-h) - var(--toolbar-h, 0px)') &&
      paletteRule.includes('overflow-y: auto') &&
      paletteRule.includes('overscroll-behavior: contain'),
    paletteRule,
  );
  check(
    'стили: пресеты сторон — шесть значков в один ряд',
    cssRule(globalsCss, '.tool-border__presets').includes('grid-template-columns: repeat(6, minmax(0, 1fr))'),
    cssRule(globalsCss, '.tool-border__presets'),
  );

  const printPageSource = readFileSync(
    fileURLToPath(new URL('../src/pages/PrintCoursePage.jsx', import.meta.url)),
    'utf8',
  );
  check(
    'печать: карточка фрагмента берёт стороны из того же borderProps',
    printPageSource.includes('borderProps(content.data?.cardBorder') && printPageSource.includes('cardFrame.className'),
  );
} finally {
  await vite.close();
}

const failed = results.filter((item) => !item.ok);
for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

// Отчёт пишем файлом: консоль Windows ломает кириллицу при перенаправлении.
writeFileSync(
  fileURLToPath(new URL('../border-check.json', import.meta.url)),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
