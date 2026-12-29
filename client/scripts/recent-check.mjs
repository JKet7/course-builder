/**
 * Проверка «Последних цветов» и пипетки (ТЗ «Последние цвета и пипетка»,
 * п. 3–8, 10): утилиты `utils/recentColors.js`, обёртка пипетки
 * `utils/eyeDropper.js`, стор `recentColorsStore.js`, общие компоненты
 * (`ui/RecentColors`, `ui/ColorPipette`, `ui/ColorCustomRow`) и все 14 мест
 * выбора цвета: «Заливка», «Рамка», тулбар (текст и выделение), темы
 * оформления (6 ролей и 10 цветов палитры), маркеры и рамки выделения на
 * картинке.
 *
 * jsdom + те же модули, что использует приложение.
 *
 * Запуск: node scripts/recent-check.mjs
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

const root = fileURLToPath(new URL('..', import.meta.url));
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
const paused = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const recent = await vite.ssrLoadModule('/src/utils/recentColors.js');
  const dropper = await vite.ssrLoadModule('/src/utils/eyeDropper.js');
  const themes = await vite.ssrLoadModule('/src/utils/themes.js');
  const { useRecentColorsStore } = await vite.ssrLoadModule('/src/store/recentColorsStore.js');

  const KEY = recent.RECENT_STORAGE_KEY;
  const store = useRecentColorsStore;
  // Чистый список и пустое хранилище — начало каждой секции
  const reset = () => {
    globalThis.localStorage.removeItem(KEY);
    store.setState({ colors: [] });
  };

  // ===== 1. Утилиты «Последних» (п. 4, 7, 8 ТЗ) =====

  check(
    'хранение: лимит 10 и один общий ключ приложения',
    recent.RECENT_LIMIT === 10 && KEY === 'course-builder:recent-colors',
    KEY,
  );
  check(
    'нормализация: короткая запись раскрывается в #RRGGBB',
    recent.normalizeRecentColor('#abc') === '#AABBCC' && recent.normalizeRecentColor('#0d9488') === '#0D9488',
    recent.normalizeRecentColor('#abc'),
  );
  check(
    'нормализация: мусор и пустое значение отбрасываются',
    recent.normalizeRecentColor('красный') === '' &&
      recent.normalizeRecentColor('#12345') === '' &&
      recent.normalizeRecentColor('') === '' &&
      recent.normalizeRecentColor(null) === '',
  );
  check(
    'список: не массив — пустой список',
    recent.normalizeRecentColors(null).length === 0 && recent.normalizeRecentColors('#FFF').length === 0,
  );
  check(
    'список: мусор убран, повторы схлопнуты, порядок сохранён',
    recent.normalizeRecentColors(['#abc', 'красный', '#AABBCC', '#123456', '#123456']).join(',') ===
      '#AABBCC,#123456',
    recent.normalizeRecentColors(['#abc', 'красный', '#AABBCC', '#123456', '#123456']).join(','),
  );

  const eleven = [
    '#010101',
    '#020202',
    '#030303',
    '#040404',
    '#050505',
    '#060606',
    '#070707',
    '#080808',
    '#090909',
    '#0A0A0A',
    '#0B0B0B',
  ];
  const limited = recent.normalizeRecentColors(eleven);
  check(
    'список: не длиннее 10, лишние (самые старые) отброшены',
    limited.length === 10 && limited[0] === '#010101' && limited[9] === '#0A0A0A' && !limited.includes('#0B0B0B'),
    limited.join(','),
  );

  // ===== Хранилище (п. 7, 11 ТЗ) =====

  reset();
  check('хранилище: пусто — список пустой', recent.readRecentColors().length === 0);

  globalThis.localStorage.setItem(KEY, '{"broken"');
  check('хранилище: битый JSON — список пустой, приложение не падает', recent.readRecentColors().length === 0);

  globalThis.localStorage.setItem(KEY, JSON.stringify({ color: '#FF0000' }));
  check('хранилище: не список — список пустой', recent.readRecentColors().length === 0);

  globalThis.localStorage.setItem(KEY, 'null');
  check('хранилище: null — список пустой', recent.readRecentColors().length === 0);

  recent.writeRecentColors(['#abc', 'красный', '#123']);
  check(
    'хранилище: запись нормализует список',
    globalThis.localStorage.getItem(KEY) === '["#AABBCC","#112233"]',
    globalThis.localStorage.getItem(KEY),
  );
  check(
    'хранилище: список переживает перезагрузку страницы',
    recent.readRecentColors().join(',') === '#AABBCC,#112233',
    recent.readRecentColors().join(','),
  );

  // ===== Добавление цветов (п. 3, 4, 8 ТЗ) =====

  reset();
  check('добавить: новый цвет — первый в ряду', recent.addRecentColor('#111111').join(',') === '#111111');
  recent.addRecentColor('#222222');
  recent.addRecentColor('#333333');
  check(
    'добавить: последний выбранный — первый в ряду',
    recent.readRecentColors().join(',') === '#333333,#222222,#111111',
    recent.readRecentColors().join(','),
  );
  check(
    'добавить: повтор поднимается на первое место без дубликата',
    recent.addRecentColor('#111111').join(',') === '#111111,#333333,#222222',
    recent.readRecentColors().join(','),
  );
  check(
    'добавить: список сразу в localStorage',
    JSON.parse(globalThis.localStorage.getItem(KEY)).join(',') === '#111111,#333333,#222222',
    globalThis.localStorage.getItem(KEY),
  );

  reset();
  for (const color of eleven) recent.addRecentColor(color);
  const evicted = recent.readRecentColors();
  check(
    'добавить: 11-й цвет вытесняет самый старый, список по-прежнему 10',
    evicted.length === 10 && !evicted.includes('#010101') && evicted[0] === '#0B0B0B' && evicted[9] === '#020202',
    evicted.join(','),
  );

  recent.writeRecentColors(['#AAAAAA']);
  const stops = recent.addRecentColors(['#abc', '#123456']);
  check(
    'граница: оба стопа сохраняются, первый выше второго',
    stops.slice(0, 3).join(',') === '#AABBCC,#123456,#AAAAAA',
    stops.join(','),
  );
  check(
    'добавить: пустой и мусорный вход список не меняет',
    recent.addRecentColors([]).join(',') === '#AABBCC,#123456,#AAAAAA' &&
      recent.addRecentColors(['красный']).join(',') === '#AABBCC,#123456,#AAAAAA',
  );

  // ===== 2. Пипетка: обёртка EyeDropper API (п. 6 ТЗ) =====

  delete globalThis.EyeDropper;
  check('пипетка: без EyeDropper API — не поддерживается', dropper.supportsEyeDropper() === false);

  const noApi = await dropper.pickScreenColor();
  check(
    'пипетка: без поддержки — понятное сообщение и подсказка про HEX',
    noApi.ok === false &&
      noApi.color === '' &&
      noApi.message === dropper.EYE_DROPPER_UNSUPPORTED &&
      noApi.message.includes('HEX'),
    noApi.message,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#abc' });
    }
  };
  check('пипетка: EyeDropper API распознан', dropper.supportsEyeDropper() === true);

  const picked = await dropper.pickScreenColor();
  check(
    'пипетка: цвет с экрана приходит в #RRGGBB',
    picked.ok === true && picked.color === '#AABBCC' && picked.message === '',
    JSON.stringify(picked),
  );

  globalThis.EyeDropper = class {
    open() {
      const error = new Error('abort');
      error.name = 'AbortError';
      return Promise.reject(error);
    }
  };
  const cancelled = await dropper.pickScreenColor();
  check(
    'пипетка: Esc (AbortError) — молча, без сообщения об ошибке',
    cancelled.ok === false && cancelled.message === '',
    JSON.stringify(cancelled),
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.reject(new Error('boom'));
    }
  };
  const failedPick = await dropper.pickScreenColor();
  check(
    'пипетка: сбой — сообщение «Не удалось взять цвет»',
    failedPick.ok === false && failedPick.message === dropper.EYE_DROPPER_FAILED,
    failedPick.message,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: 'не цвет' });
    }
  };
  const junkPick = await dropper.pickScreenColor();
  check(
    'пипетка: мусорный ответ — сообщение, цвет не применяется',
    junkPick.ok === false && junkPick.color === '' && junkPick.message === dropper.EYE_DROPPER_FAILED,
  );

  delete globalThis.EyeDropper;

  // ===== 3. Стор: один список на всё приложение (п. 4, 7 ТЗ) =====

  reset();
  let notified = 0;
  const unsubscribe = store.subscribe(() => {
    notified += 1;
  });

  const firstColor = store.getState().addColor('#abc');
  check(
    'стор: addColor нормализует цвет и кладёт в начало',
    firstColor.join(',') === '#AABBCC' && store.getState().colors.join(',') === '#AABBCC',
    store.getState().colors.join(','),
  );
  check('стор: подписчики узнали об изменении', notified === 1, String(notified));

  store.getState().addColor('#aabbcc');
  check(
    'стор: тот же цвет повторно — список не меняется и подписчиков не тревожит',
    notified === 1 && store.getState().colors.join(',') === '#AABBCC',
    `notified=${notified}`,
  );

  store.getState().addColors(['#111111', '#222222']);
  check(
    'стор: addColors — оба стопа градиента',
    store.getState().colors.join(',') === '#111111,#222222,#AABBCC' && notified === 2,
    store.getState().colors.join(','),
  );
  check(
    'стор: список пишется в localStorage',
    JSON.parse(globalThis.localStorage.getItem(KEY)).join(',') === '#111111,#222222,#AABBCC',
  );

  globalThis.localStorage.setItem(KEY, JSON.stringify(['#333333']));
  const reloaded = store.getState().reload();
  check(
    'стор: reload читает список из localStorage (другая вкладка)',
    reloaded.join(',') === '#333333' && store.getState().colors.join(',') === '#333333' && notified === 3,
    `notified=${notified}`,
  );
  unsubscribe();

  // ===== Общие компоненты в jsdom (React) =====

  const { createElement: h, useState } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { default: RecentColors } = await vite.ssrLoadModule('/src/components/ui/RecentColors.jsx');
  const { default: ColorPipette } = await vite.ssrLoadModule('/src/components/ui/ColorPipette.jsx');
  const { default: ColorCustomRow } = await vite.ssrLoadModule('/src/components/ui/ColorCustomRow.jsx');

  const host = document.getElementById('host');
  let activeRoot = null;

  const unmount = () => {
    activeRoot?.unmount();
    activeRoot = null;
    host.innerHTML = '';
  };

  const mount = async (element, ms = 120) => {
    unmount();
    activeRoot = createRoot(host);
    activeRoot.render(element);
    await paused(ms);
  };

  // Список «Последних» живёт в localStorage — стор лишь повторяет его (как в
  // приложении), поэтому готовый список кладём через хранилище, а не setState
  const seed = (colors) => {
    recent.writeRecentColors(colors);
    store.getState().reload();
  };

  // Ввод в поле как у пользователя: значение + событие input для React
  const setInput = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };

  // Уход фокуса: React слушает focusout
  const blurField = (input) =>
    input?.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));

  // ===== 4. Блок «Последние» (ui/RecentColors.jsx, п. 2, 4 ТЗ) =====

  reset();
  await mount(h(RecentColors, { onPick: () => {} }));
  check(
    '«Последние»: пустой список — блока нет вовсе (пустых квадратиков не бывает)',
    host.innerHTML === '',
    host.innerHTML.slice(0, 120),
  );

  const recentPicked = [];
  seed(['#123456', '#ABCDEF', '#FFE4E6']);
  await mount(
    h(RecentColors, {
      onPick: (color) => recentPicked.push(color),
      ariaPrefix: 'Заливка',
      ariaLabel: 'Последние цвета заливки',
      titleClassName: 'tool-fill__label',
      className: 'tool-fill__recent-extra',
      activeColor: '#abcdef',
    }),
  );

  const swatches = () => Array.from(host.querySelectorAll('.tool-recent__swatch'));

  check(
    '«Последние»: заголовок «Последние»',
    host.querySelector('.tool-recent__label')?.textContent === 'Последние',
    host.querySelector('.tool-recent__label')?.textContent,
  );
  check(
    '«Последние»: только занятые места — 3 квадратика',
    swatches().length === 3,
    String(swatches().length),
  );
  check(
    '«Последние»: порядок — последний выбранный первый',
    swatches()
      .map((button) => button.getAttribute('title'))
      .join(',') === '#123456,#ABCDEF,#FFE4E6',
    swatches()
      .map((button) => button.getAttribute('title'))
      .join(','),
  );
  check(
    '«Последние»: подписи для доступности',
    swatches()[0]?.getAttribute('aria-label') === 'Заливка #123456' &&
      host.querySelector('.tool-recent__grid')?.getAttribute('aria-label') === 'Последние цвета заливки',
  );

  const activeRecent = swatches().find((button) => button.classList.contains('is-active'));
  check(
    '«Последние»: текущий цвет отмечен (регистр букв не важен)',
    activeRecent?.getAttribute('title') === '#ABCDEF' && activeRecent?.getAttribute('aria-pressed') === 'true',
    activeRecent?.getAttribute('title'),
  );
  check(
    '«Последние»: классы заголовка и блока настраиваются под палитру',
    Boolean(host.querySelector('.tool-recent__label.tool-fill__label')) &&
      host.querySelector('.tool-recent')?.classList.contains('tool-fill__recent-extra') === true,
  );

  recentPicked.length = 0;
  swatches()[2]?.click();
  await paused(80);
  check(
    '«Последние»: клик применяет цвет',
    recentPicked.join(',') === '#FFE4E6',
    recentPicked.join(','),
  );
  check(
    '«Последние»: клик поднимает цвет на первое место',
    store.getState().colors.join(',') === '#FFE4E6,#123456,#ABCDEF',
    store.getState().colors.join(','),
  );
  check(
    '«Последние»: ряд обновился сразу — последний выбор первый',
    swatches()[0]?.getAttribute('title') === '#FFE4E6',
    swatches()[0]?.getAttribute('title'),
  );

  const tenColors = [
    '#000001',
    '#000002',
    '#000003',
    '#000004',
    '#000005',
    '#000006',
    '#000007',
    '#000008',
    '#000009',
    '#00000A',
  ];
  seed(tenColors);
  await mount(h(RecentColors, {}));
  check('«Последние»: в ряду не больше 10 цветов', swatches().length === 10, String(swatches().length));

  store.getState().addColor('#00000B');
  await paused(80);
  check(
    '«Последние»: 11-й цвет вытеснил самый старый, палитры обновились подпиской',
    swatches().length === 10 &&
      swatches()[0]?.getAttribute('title') === '#00000B' &&
      !swatches().some((button) => button.getAttribute('title') === '#00000A'),
    swatches()
      .map((button) => button.getAttribute('title'))
      .join(','),
  );
  unmount();

  // ===== 5. Кнопка-пипетка (ui/ColorPipette.jsx, п. 6 ТЗ) =====

  delete globalThis.EyeDropper;
  const pipettePicked = [];
  await mount(
    h(ColorPipette, {
      onPick: (color) => pipettePicked.push(color),
      label: 'Взять цвет заливки пипеткой',
    }),
  );

  const pipetteButton = () => host.querySelector('.tool-pipette');
  check(
    'пипетка (ui): кнопка есть и подписана',
    Boolean(pipetteButton()) &&
      pipetteButton().getAttribute('title') === 'Взять цвет заливки пипеткой' &&
      pipetteButton().getAttribute('aria-label') === 'Взять цвет заливки пипеткой',
  );
  check(
    'пипетка (ui): без поддержки браузера кнопка не скрывается и не блокируется',
    pipetteButton()?.disabled === false,
  );

  pipetteButton()?.click();
  await paused(80);
  check(
    'пипетка (ui): без поддержки — понятное сообщение под кнопкой',
    host.querySelector('.tool-pipette__message')?.textContent === dropper.EYE_DROPPER_UNSUPPORTED &&
      host.querySelector('.tool-pipette__message')?.getAttribute('role') === 'status',
    host.querySelector('.tool-pipette__message')?.textContent,
  );
  check('пипетка (ui): без поддержки цвет не применён', pipettePicked.length === 0);

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#0a0b0c' });
    }
  };
  pipetteButton()?.click();
  await paused(80);
  check(
    'пипетка (ui): цвет применён сразу и в #RRGGBB',
    pipettePicked.join(',') === '#0A0B0C',
    pipettePicked.join(','),
  );
  check(
    'пипетка (ui): сообщение об ошибке убрано после удачного выбора',
    host.querySelector('.tool-pipette__message') === null,
  );

  globalThis.EyeDropper = class {
    open() {
      const error = new Error('abort');
      error.name = 'AbortError';
      return Promise.reject(error);
    }
  };
  pipettePicked.length = 0;
  pipetteButton()?.click();
  await paused(80);
  check(
    'пипетка (ui): Esc — молча, сообщения нет',
    pipettePicked.length === 0 && host.querySelector('.tool-pipette__message') === null,
  );

  delete globalThis.EyeDropper;
  unmount();

  await mount(h(ColorPipette, { label: 'Пипетка', disabled: true }));
  check('пипетка (ui): disabled — кнопка недоступна', pipetteButton()?.disabled === true);
  unmount();

  // ===== 6. Строка «Свой цвет» (ui/ColorCustomRow.jsx, п. 2, 3, 6, 8 ТЗ) =====

  reset();
  delete globalThis.EyeDropper;
  const rowPicked = [];

  function CustomRowHost() {
    const [value, setValue] = useState('');

    return h(ColorCustomRow, {
      color: value,
      shown: value || '#FFFFFF',
      onPick: (hex) => {
        rowPicked.push(hex);
        setValue(hex);
      },
    });
  }

  const rowColor = () => host.querySelector('input[type="color"]');
  const rowHex = () => host.querySelector('input.tool-input');
  const rowPipette = () => host.querySelector('.tool-pipette');

  await mount(h(CustomRowHost));
  check(
    'свой цвет: квадрат пикера, поле HEX и кнопка-пипетка',
    Boolean(rowColor()) && Boolean(rowHex()) && Boolean(rowPipette()),
  );
  check(
    'свой цвет: подписи для доступности',
    rowColor()?.getAttribute('aria-label') === 'Свой цвет' &&
      rowHex()?.getAttribute('aria-label') === 'HEX-код цвета' &&
      rowPipette()?.getAttribute('aria-label') === 'Взять цвет пипеткой',
  );
  check(
    'свой цвет: подсказка формата и длина поля HEX',
    rowHex()?.getAttribute('placeholder') === '#RRGGBB' && rowHex()?.maxLength === 7,
  );

  setInput(rowHex(), '#123456');
  await paused(80);
  check(
    'свой цвет: HEX целиком — применён и в «Последних»',
    rowPicked.join(',') === '#123456' && store.getState().colors.join(',') === '#123456',
    `picked=${rowPicked.join(',')} recent=${store.getState().colors.join(',')}`,
  );

  setInput(rowHex(), '#12');
  await paused(80);
  check(
    'свой цвет: недописанный HEX не применяется и подсвечен',
    rowPicked.join(',') === '#123456' &&
      rowHex()?.classList.contains('is-invalid') === true &&
      store.getState().colors.join(',') === '#123456',
    `invalid=${rowHex()?.classList.contains('is-invalid')}`,
  );

  rowPicked.length = 0;
  setInput(rowHex(), '#abc');
  await paused(80);
  check(
    'свой цвет: короткая запись применяется, но в «Последние» ещё не пишется',
    rowPicked.join(',') === '#AABBCC' && store.getState().colors.join(',') === '#123456',
    `picked=${rowPicked.join(',')} recent=${store.getState().colors.join(',')}`,
  );

  blurField(rowHex());
  await paused(80);
  check(
    'свой цвет: уход из поля запоминает короткую запись как #AABBCC',
    store.getState().colors.join(',') === '#AABBCC,#123456',
    store.getState().colors.join(','),
  );
  check('свой цвет: поле показывает применённый цвет', rowHex()?.value === '#AABBCC', rowHex()?.value);

  const beforeTab = store.getState().colors.join(',');
  rowPicked.length = 0;
  blurField(rowHex());
  await paused(60);
  check(
    'свой цвет: Tab через поле (без правки) ничего не пишет в «Последние»',
    store.getState().colors.join(',') === beforeTab && rowPicked.length === 0,
    `recent=${store.getState().colors.join(',')}`,
  );

  setInput(rowColor(), '#00ff00');
  await paused(80);
  check(
    'свой цвет: квадрат пикера применяет и запоминает цвет',
    rowPicked.join(',') === '#00FF00' && store.getState().colors[0] === '#00FF00',
    `picked=${rowPicked.join(',')} recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#654321' });
    }
  };
  rowPicked.length = 0;
  rowPipette()?.click();
  await paused(80);
  check(
    'свой цвет: пипетка применяет цвет к полю',
    rowPicked.join(',') === '#654321' && rowHex()?.value === '#654321',
    `picked=${rowPicked.join(',')} hex=${rowHex()?.value}`,
  );
  check(
    'свой цвет: пипетка пишет цвет в «Последние» первым',
    store.getState().colors.slice(0, 2).join(',') === '#654321,#00FF00',
    store.getState().colors.join(','),
  );

  delete globalThis.EyeDropper;
  rowPicked.length = 0;
  const beforeUnsupported = store.getState().colors.join(',');
  rowPipette()?.click();
  await paused(80);
  check(
    'свой цвет: без пипетки в браузере — кнопка на месте, сообщение и ручной HEX',
    Boolean(rowPipette()) &&
      host.querySelector('.tool-pipette__message')?.textContent === dropper.EYE_DROPPER_UNSUPPORTED &&
      rowPicked.length === 0 &&
      store.getState().colors.join(',') === beforeUnsupported,
  );

  setInput(rowHex(), '#0F0F0F');
  await paused(80);
  check(
    'свой цвет: без пипетки HEX-ввод работает запасным вариантом',
    rowPicked.join(',') === '#0F0F0F' && store.getState().colors[0] === '#0F0F0F',
    `picked=${rowPicked.join(',')} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  // «Заливка» сама решает, что запомнить: в градиенте — оба стопа (п. 8 ТЗ)
  const remembered = [];
  const overridePicked = [];
  await mount(
    h(ColorCustomRow, {
      color: '',
      shown: '#FFFFFF',
      onRemember: (hex) => remembered.push(hex),
      onPick: (hex) => overridePicked.push(hex),
    }),
  );
  setInput(host.querySelector('input.tool-input'), '#ABCDEF');
  await paused(80);
  check(
    'свой цвет: свой обработчик «Последних» важнее общего (оба стопа градиента)',
    remembered.join(',') === '#ABCDEF' &&
      overridePicked.join(',') === '#ABCDEF' &&
      !store.getState().colors.includes('#ABCDEF'),
    `remembered=${remembered.join(',')} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  const quietPicked = [];
  const recentBeforeQuiet = store.getState().colors.join(',');
  await mount(
    h(ColorCustomRow, {
      color: '',
      shown: '#FFFFFF',
      remember: false,
      onPick: (hex) => quietPicked.push(hex),
    }),
  );
  setInput(host.querySelector('input.tool-input'), '#135790');
  await paused(80);
  check(
    'свой цвет: remember=false — цвет применяется, но в «Последние» не пишется',
    quietPicked.join(',') === '#135790' && store.getState().colors.join(',') === recentBeforeQuiet,
    `picked=${quietPicked.join(',')} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  // ===== 7. «Заливка» (места 3 и 5 ТЗ): палитра одна для фрагмента,
  // ячейки таблицы, медиа и карточки — «Последние» сверху, градиент пишет оба стопа =====

  const { default: FillPalette } = await vite.ssrLoadModule('/src/components/editor/toolbar/FillPalette.jsx');
  const fillUtils = await vite.ssrLoadModule('/src/utils/fill.js');

  reset();
  const fillPicked = [];
  const fillCleared = [];

  function FillHost() {
    const [value, setValue] = useState({ color: '#FFE4E6', color2: '', direction: 'to bottom', opacity: 100 });

    return h(FillPalette, {
      fill: value,
      palette: themes.DEFAULT_THEME_COLORS.themeColors,
      onPick: (next) => {
        fillPicked.push(next);
        setValue(next);
      },
      onClear: () => fillCleared.push(true),
    });
  }

  const lastFill = () => fillPicked[fillPicked.length - 1];

  await mount(h(FillHost));
  check(
    'заливка: пустой список — блока «Последние» нет',
    host.querySelector('.tool-fill .tool-recent') === null,
  );

  store.getState().addColor('#112233');
  await paused(80);
  const fillInner = host.querySelector('.tool-fill')?.innerHTML ?? '';
  check(
    'заливка: «Последние» сверху — до «Цветов темы»',
    fillInner.includes('tool-recent') && fillInner.indexOf('tool-recent') < fillInner.indexOf('tool-fill__theme'),
    fillInner.slice(0, 160),
  );

  host.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(80);
  check(
    'заливка: выбор из «Цветов темы» в «Последние» не попадает',
    lastFill()?.color === themes.DEFAULT_THEME_COLORS.themeColors[0] &&
      store.getState().colors.join(',') === '#112233',
    `fill=${lastFill()?.color} recent=${store.getState().colors.join(',')}`,
  );

  host.querySelector('.tool-fill__system .tool-colors__swatch')?.click();
  await paused(80);
  check(
    'заливка: выбор из «Цветов системы» в «Последние» не попадает',
    lastFill()?.color === fillUtils.FILL_SYSTEM_COLORS[0].value &&
      store.getState().colors.join(',') === '#112233',
    `fill=${lastFill()?.color} recent=${store.getState().colors.join(',')}`,
  );

  host.querySelector('.tool-fill .tool-menu__item')?.click();
  await paused(80);
  check(
    'заливка: «Без заливки» — сброс без записи в «Последние»',
    fillCleared.length === 1 && store.getState().colors.join(',') === '#112233',
    `cleared=${fillCleared.length} recent=${store.getState().colors.join(',')}`,
  );

  setInput(host.querySelector('.tool-fill__hex'), '#445566');
  await paused(80);
  check(
    'заливка: ручной HEX применяется и пишется в «Последние»',
    lastFill()?.color === '#445566' && store.getState().colors.join(',') === '#445566,#112233',
    `fill=${lastFill()?.color} recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#778899' });
    }
  };
  host.querySelector('.tool-fill__pipette')?.click();
  await paused(80);
  delete globalThis.EyeDropper;
  check(
    'заливка: пипетка применяет цвет и пишет в «Последние»',
    lastFill()?.color === '#778899' && store.getState().colors[0] === '#778899',
    `fill=${lastFill()?.color} recent=${store.getState().colors.join(',')}`,
  );

  const beforeGradient = store.getState().colors.join(',');
  host.querySelector('.tool-fill__check-input')?.click();
  await paused(100);
  check(
    'заливка: включение градиента — второй стоп по умолчанию #FFFFFF, «Последние» не тронуты',
    lastFill()?.color2 === '#FFFFFF' && store.getState().colors.join(',') === beforeGradient,
    `fill=${JSON.stringify(lastFill())} recent=${store.getState().colors.join(',')}`,
  );

  setInput(host.querySelector('.tool-fill__gradient .tool-fill__color'), '#000000');
  await paused(80);
  check(
    'заливка (градиент): смена второго стопа сохраняет оба стопа (п. 3, 8 ТЗ)',
    lastFill()?.color2 === '#000000' &&
      store.getState().colors[0] === '#778899' &&
      store.getState().colors[1] === '#000000',
    `fill=${JSON.stringify(lastFill())} recent=${store.getState().colors.join(',')}`,
  );

  setInput(host.querySelector('.tool-fill__hex'), '#ABCDEF');
  await paused(80);
  check(
    'заливка (градиент): ручной цвет первого стопа сохраняет и второй',
    lastFill()?.color === '#ABCDEF' &&
      store.getState().colors[0] === '#ABCDEF' &&
      store.getState().colors[1] === '#000000',
    `fill=${JSON.stringify(lastFill())} recent=${store.getState().colors.join(',')}`,
  );

  const fillRecent = Array.from(host.querySelectorAll('.tool-fill .tool-recent__swatch'));
  fillRecent[fillRecent.length - 1]?.click();
  await paused(80);
  check(
    'заливка: клик по «Последним» применяет цвет и поднимает его на первое место',
    lastFill()?.color === '#112233' && store.getState().colors[0] === '#112233',
    `fill=${lastFill()?.color} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  // ===== 8. «Рамка» (места 4, 6, 7, 12, 13 ТЗ): фрагмент, карточка,
  // реплика диалога — палитра одна, «Последние» сверху, сбросы не пишут =====

  const { default: BorderPalette } = await vite.ssrLoadModule('/src/components/editor/toolbar/BorderPalette.jsx');
  const borderUtils = await vite.ssrLoadModule('/src/utils/border.js');

  reset();
  const borderPicked = [];
  const borderCleared = [];

  function BorderHost() {
    const [value, setValue] = useState(borderUtils.BORDER_DEFAULT);

    return h(BorderPalette, {
      border: value,
      palette: themes.DEFAULT_THEME_COLORS.themeColors,
      onPick: (next) => {
        borderPicked.push(next);
        setValue(next);
      },
      onClear: () => borderCleared.push(true),
    });
  }

  const lastBorder = () => borderPicked[borderPicked.length - 1];

  await mount(h(BorderHost));
  check(
    'рамка: пустой список — блока «Последние» нет',
    host.querySelector('.tool-border .tool-recent') === null,
  );

  store.getState().addColor('#112233');
  await paused(80);
  const borderInner = host.querySelector('.tool-border')?.innerHTML ?? '';
  check(
    'рамка: «Последние» сверху — до «Цветов темы»',
    borderInner.includes('tool-recent') &&
      borderInner.indexOf('tool-recent') < borderInner.indexOf('tool-border__theme'),
    borderInner.slice(0, 160),
  );
  check(
    'рамка: «Свой цвет» — квадрат пикера, HEX и пипетка',
    Boolean(host.querySelector('.tool-border__color')) &&
      Boolean(host.querySelector('.tool-border__hex')) &&
      Boolean(host.querySelector('.tool-border__pipette')),
  );

  host.querySelector('.tool-border__theme .tool-colors__swatch')?.click();
  await paused(80);
  check(
    'рамка: выбор из «Цветов темы» в «Последние» не попадает',
    lastBorder()?.color === themes.DEFAULT_THEME_COLORS.themeColors[0] &&
      store.getState().colors.join(',') === '#112233',
    `border=${lastBorder()?.color} recent=${store.getState().colors.join(',')}`,
  );

  host.querySelector('.tool-border__system .tool-colors__swatch')?.click();
  await paused(80);
  check(
    'рамка: выбор из «Цветов системы» в «Последние» не попадает',
    lastBorder()?.color === borderUtils.BORDER_SYSTEM_COLORS[0].value &&
      store.getState().colors.join(',') === '#112233',
    `border=${lastBorder()?.color} recent=${store.getState().colors.join(',')}`,
  );

  host.querySelector('.tool-border .tool-menu__item')?.click();
  await paused(80);
  check(
    'рамка: «Без рамки» — сброс без записи в «Последние»',
    borderCleared.length === 1 && store.getState().colors.join(',') === '#112233',
    `cleared=${borderCleared.length} recent=${store.getState().colors.join(',')}`,
  );

  setInput(host.querySelector('.tool-border__hex'), '#123456');
  await paused(80);
  check(
    'рамка: ручной HEX применяется и пишется в «Последние»',
    lastBorder()?.color === '#123456' && store.getState().colors.join(',') === '#123456,#112233',
    `border=${lastBorder()?.color} recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#0D9488' });
    }
  };
  host.querySelector('.tool-border__pipette')?.click();
  await paused(80);
  delete globalThis.EyeDropper;
  check(
    'рамка: пипетка применяет цвет и пишет в «Последние»',
    lastBorder()?.color === '#0D9488' && store.getState().colors[0] === '#0D9488',
    `border=${lastBorder()?.color} recent=${store.getState().colors.join(',')}`,
  );

  // Стороны рамки (ТЗ «Рамка по отдельным сторонам»): чипы сторон и пресеты
  // живут в той же палитре, но цвет не выбирают — «Последние» не трогают
  const borderSide = (label) =>
    [...host.querySelectorAll('.tool-border__side')].find((item) => item.textContent === label);
  const borderInnerNow = () => host.querySelector('.tool-border')?.innerHTML ?? '';

  check(
    'рамка (стороны): чипы и пресеты есть, «Последние» остались до «Цветов темы»',
    host.querySelectorAll('.tool-border__side').length === 4 &&
      host.querySelectorAll('.tool-border__preset').length === 6 &&
      borderInnerNow().indexOf('tool-recent') < borderInnerNow().indexOf('tool-border__theme'),
    `чипов=${host.querySelectorAll('.tool-border__side').length} пресетов=${host.querySelectorAll('.tool-border__preset').length}`,
  );

  const beforeSides = store.getState().colors.join(',');
  borderSide('Слева')?.click();
  await paused(80);
  check(
    'рамка (стороны): чип стороны меняет только стороны — «Последние» не тронуты',
    lastBorder()?.sides?.join(',') === 'top,right,bottom' &&
      lastBorder()?.color === '#0D9488' &&
      store.getState().colors.join(',') === beforeSides,
    `border=${JSON.stringify(lastBorder())} recent=${store.getState().colors.join(',')}`,
  );

  const borderRecent = Array.from(host.querySelectorAll('.tool-border .tool-recent__swatch'));
  borderRecent[borderRecent.length - 1]?.click();
  await paused(80);
  check(
    'рамка (стороны): клик по «Последним» при частичной рамке сохраняет стороны и поднимает цвет',
    lastBorder()?.color === '#112233' &&
      lastBorder()?.sides?.join(',') === 'top,right,bottom' &&
      store.getState().colors[0] === '#112233',
    `border=${JSON.stringify(lastBorder())} recent=${store.getState().colors.join(',')}`,
  );

  const afterRecent = store.getState().colors.join(',');
  const borderPresets = () => [...host.querySelectorAll('.tool-border__preset')];
  borderPresets()[0]?.click();
  await paused(80);
  check(
    'рамка (стороны): пресет «Все стороны» возвращает полную рамку без записи в «Последние»',
    lastBorder()?.sides?.join(',') === 'top,right,bottom,left' &&
      lastBorder()?.color === '#112233' &&
      store.getState().colors.join(',') === afterRecent,
    `border=${JSON.stringify(lastBorder())} recent=${store.getState().colors.join(',')}`,
  );

  borderPresets()
    .find((item) => item.getAttribute('aria-label') === 'Пресет рамки: Нет рамки')
    ?.click();
  await paused(80);
  check(
    'рамка (стороны): пресет «Нет рамки» сбрасывает стороны и не пишет в «Последние»',
    lastBorder()?.sides?.length === 0 && store.getState().colors.join(',') === afterRecent,
    `border=${JSON.stringify(lastBorder())} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  // ===== 9. Темы оформления: 6 ролей (место 8) и 10 цветов палитры (место 9) =====

  const { default: ColorField } = await vite.ssrLoadModule('/src/components/theme/ColorField.jsx');

  reset();
  const roleChanges = [];

  function RoleHost({ active = false }) {
    const [value, setValue] = useState('#8B2332');

    return h(ColorField, {
      name: 'accent',
      label: 'Акцент',
      hint: 'Основной цвет кнопок',
      value,
      active,
      onChange: (next) => {
        roleChanges.push(next);
        setValue(next);
      },
      onActivate: () => {},
    });
  }

  await mount(h(RoleHost));
  check(
    'темы (роль): поле цвета — пикер, HEX и пипетка',
    Boolean(host.querySelector('.color-field__input')) &&
      Boolean(host.querySelector('#theme-color-accent')) &&
      Boolean(host.querySelector('.color-field__row .tool-pipette')),
  );
  check(
    'темы (роль): у неактивного поля «Последних» нет (16 списков на экране не нужны)',
    host.querySelector('.color-field__recent') === null,
  );
  unmount();

  seed(['#123456']);
  await mount(h(RoleHost, { active: true }));
  check(
    'темы (роль): у активного поля есть общий блок «Последние»',
    Boolean(host.querySelector('.color-field__recent.tool-recent .tool-recent__swatch')),
  );

  setInput(host.querySelector('#theme-color-accent'), '#ABCDEF');
  await paused(80);
  check(
    'темы (роль): HEX применяется и попадает в «Последние»',
    roleChanges.join(',') === '#ABCDEF' && store.getState().colors[0] === '#ABCDEF',
    `changes=${roleChanges.join(',')} recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#FEDCBA' });
    }
  };
  host.querySelector('.color-field__row .tool-pipette')?.click();
  await paused(80);
  delete globalThis.EyeDropper;
  check(
    'темы (роль): пипетка применяет цвет и пишет в «Последние»',
    roleChanges[roleChanges.length - 1] === '#FEDCBA' && store.getState().colors[0] === '#FEDCBA',
    `changes=${roleChanges[roleChanges.length - 1]} recent=${store.getState().colors.join(',')}`,
  );

  const roleRecent = Array.from(host.querySelectorAll('.color-field__recent .tool-recent__swatch'));
  roleRecent[roleRecent.length - 1]?.click();
  await paused(80);
  check(
    'темы (роль): клик по «Последним» применяет цвет и поднимает его',
    roleChanges[roleChanges.length - 1] === '#123456' && store.getState().colors[0] === '#123456',
    `changes=${roleChanges[roleChanges.length - 1]} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  await mount(
    h(ColorField, {
      compact: true,
      name: 'palette-1',
      label: 'Цвет 1',
      value: '#8B2332',
      onChange: () => {},
      onActivate: () => {},
    }),
  );
  check(
    'темы (палитра): у свотча палитры есть пипетка',
    Boolean(host.querySelector('.color-field__swatch-item .color-field__pipette.tool-pipette')),
  );
  unmount();

  const { default: ThemeEditor } = await vite.ssrLoadModule('/src/components/theme/ThemeEditor.jsx');

  reset();
  const themeDrafts = [];
  const uniqueColor =
    ['#123456', '#0D9488', '#7C3AED', '#2563EB'].find(
      (color) => !themes.DEFAULT_THEME_COLORS.themeColors.includes(color),
    ) ?? '#123456';

  await mount(
    h(ThemeEditor, {
      mode: 'edit',
      initial: themes.draftFromTheme({ name: 'Классическая', colors: themes.DEFAULT_THEME_COLORS }),
      onSubmit: (draft) => themeDrafts.push(draft),
      onCancel: () => {},
    }),
  );

  const paletteSwatchItems = () => Array.from(host.querySelectorAll('.color-field__swatch-item'));

  check(
    'темы (форма): 6 ролей и 10 свотчей палитры',
    host.querySelectorAll('.theme-editor__colors .color-field').length === 6 &&
      paletteSwatchItems().length === 10,
    `${host.querySelectorAll('.theme-editor__colors .color-field').length} + ${paletteSwatchItems().length}`,
  );
  check(
    'темы (форма): пипетка у каждого из 16 цветовых полей',
    host.querySelectorAll('.theme-editor__colors .color-field__row .tool-pipette').length === 6 &&
      host.querySelectorAll('.color-field__swatch-item .tool-pipette').length === 10,
    `${host.querySelectorAll('.theme-editor__colors .color-field__row .tool-pipette').length} + ${host.querySelectorAll('.color-field__swatch-item .tool-pipette').length}`,
  );
  check(
    'темы (форма): пока список пуст — «Последних» нет ни у одного поля',
    host.querySelectorAll('.tool-recent').length === 0,
    String(host.querySelectorAll('.tool-recent').length),
  );

  store.getState().addColor(uniqueColor);
  await paused(80);
  check(
    'темы (форма): «Последние» видны у активной роли, но не у палитры',
    host.querySelectorAll('.color-field__recent').length === 1 && host.querySelector('.theme-editor__recent') === null,
    String(host.querySelectorAll('.color-field__recent').length),
  );

  paletteSwatchItems()[2]?.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
  await paused(100);
  check(
    'темы (форма): у выбранного свотча появился общий блок «Последние»',
    host.querySelector('.theme-editor__recent')?.textContent.includes('Последние — Цвет 3') === true &&
      Boolean(host.querySelector('.theme-editor__recent .tool-recent__swatch')),
    host.querySelector('.theme-editor__recent')?.textContent,
  );
  check(
    'темы (форма): блок «Последние» показывается только у одного поля',
    host.querySelectorAll('.tool-recent').length === 1 && host.querySelectorAll('.color-field__recent').length === 0,
    String(host.querySelectorAll('.tool-recent').length),
  );

  host.querySelector('.theme-editor__recent .tool-recent__swatch')?.click();
  await paused(80);
  check(
    'темы (форма): клик по «Последним» меняет цвет свотча палитры',
    paletteSwatchItems()[2]?.querySelector('.color-field__swatch')?.getAttribute('title') ===
      `Цвет 3: ${uniqueColor}`,
    paletteSwatchItems()[2]?.querySelector('.color-field__swatch')?.getAttribute('title'),
  );

  host
    .querySelector('.theme-editor')
    ?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await paused(120);
  check(
    'темы (форма): выбранный из «Последних» цвет уходит в черновик темы',
    themeDrafts.length === 1 && themeDrafts[0]?.colors?.themeColors?.[2] === uniqueColor,
    JSON.stringify(themeDrafts[0]?.colors?.themeColors?.slice(0, 4)),
  );
  unmount();

  // ===== 11. Картинка: маркеры (место 10 ТЗ) и рамки выделения (место 11) =====

  const { useThemeStore } = await vite.ssrLoadModule('/src/store/themeStore.js');
  const { default: ImageEditor } = await vite.ssrLoadModule(
    '/src/components/content/editors/ImageEditor.jsx',
  );

  useThemeStore.setState({
    themes: [
      {
        id: 't-1',
        name: 'Классическая',
        colors: themes.DEFAULT_THEME_COLORS,
        isGlobal: true,
        isActive: true,
      },
    ],
    activeThemeId: 't-1',
    defaultThemeId: 't-1',
  });

  reset();
  const imageChanges = [];
  const imageContent = {
    id: 'content-image-recent',
    type: 'image',
    data: {
      url: '/uploads/scheme.png',
      alt: 'Схема этажа',
      width: 60,
      align: 'left',
      notes: [
        { id: 'marker-1', text: 'Серверная комната', field: 'marker', x: 25, y: 40, color: '#2F71C8' },
        { id: 'caption-note', text: 'Подпись', field: 'caption' },
      ],
      shapes: [
        { id: 'shape-1', type: 'rect', x: 10, y: 20, w: 30, h: 15, rotation: 0, color: '#E03131', fill: 20, stroke: 2 },
      ],
    },
  };

  await mount(
    h(ImageEditor, {
      content: imageContent,
      onChange: (next) => imageChanges.push(next),
    }),
  );

  // Окно маркера живёт в портале Modal — ищем его в document.body
  const modalEl = () => document.body.querySelector('.modal');
  const markerPalette = () => modalEl()?.querySelector('.image-markers__color');
  const markerSwatchGroup = (index) =>
    markerPalette()?.querySelectorAll('.image-palette__swatches')[index]?.querySelector('.image-palette__swatch');

  host.querySelector('.image-markers__row')?.click();
  await paused(150);

  check(
    'маркер: окно правки с палитрой цвета — «Цвета темы», «Цвета системы», «Свой цвет»',
    Boolean(markerPalette()) &&
      markerPalette().querySelectorAll('.image-palette__swatches').length === 2 &&
      markerPalette().textContent.includes('Цвета темы') &&
      markerPalette().textContent.includes('Цвета системы') &&
      markerPalette().textContent.includes('Свой цвет'),
    markerPalette()?.textContent?.slice(0, 120),
  );
  check(
    'маркер: «Свой цвет» — квадрат пикера, HEX и пипетка',
    Boolean(markerPalette()?.querySelector('input[type="color"]')) &&
      Boolean(markerPalette()?.querySelector('input.tool-input')) &&
      Boolean(markerPalette()?.querySelector('.tool-pipette')),
  );
  check(
    'маркер: пока список пуст — блока «Последние» в окне нет',
    markerPalette()?.querySelector('.tool-recent') === null,
  );

  markerSwatchGroup(0)?.click();
  await paused(100);
  check(
    'маркер: выбор из «Цветов темы» не пишет в «Последние»',
    store.getState().colors.length === 0 && markerSwatchGroup(0)?.classList.contains('is-active') === true,
    `recent=${store.getState().colors.join(',')}`,
  );

  markerSwatchGroup(1)?.click();
  await paused(100);
  check(
    'маркер: выбор из «Цветов системы» не пишет в «Последние»',
    store.getState().colors.length === 0 && markerSwatchGroup(1)?.classList.contains('is-active') === true,
    `recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#654321' });
    }
  };
  markerPalette()?.querySelector('.tool-pipette')?.click();
  await paused(120);
  delete globalThis.EyeDropper;
  check(
    'маркер: пипетка красит черновик и пишет цвет в «Последние»',
    store.getState().colors[0] === '#654321' &&
      markerPalette()?.querySelector('.tool-recent__swatch')?.classList.contains('is-active') === true,
    `recent=${store.getState().colors.join(',')}`,
  );
  check(
    'маркер: «Последние» в окне сверху — до «Цветов темы»',
    (() => {
      const inner = markerPalette()?.innerHTML ?? '';
      return inner.includes('tool-recent') && inner.indexOf('tool-recent') < inner.indexOf('image-palette__swatches');
    })(),
  );

  // «Отмена» отменяет и цвет — маркер остаётся прежним, а ручной выбор уже в «Последних»
  modalEl()?.querySelector('.modal__footer .btn--secondary')?.click();
  await paused(120);
  check(
    'маркер: «Отмена» закрывает окно и не меняет маркер',
    modalEl() === null && imageChanges.length === 0,
    `changes=${imageChanges.length}`,
  );

  host.querySelector('.image-markers__row')?.click();
  await paused(150);
  check(
    'маркер: выбранный до «Отмены» цвет остался в «Последних» (п. 3, 6 ТЗ)',
    Boolean(markerPalette()?.querySelector('.tool-recent__swatch[title="#654321"]')),
    markerPalette()?.querySelector('.tool-recent__grid')?.innerHTML?.slice(0, 200),
  );

  setInput(markerPalette()?.querySelector('input.tool-input'), '#ABCDEF');
  await paused(100);
  check(
    'маркер: ручной HEX красит черновик и пишется в «Последние»',
    store.getState().colors[0] === '#ABCDEF' &&
      markerPalette()?.querySelector('.tool-recent__swatch')?.classList.contains('is-active') === true,
    `recent=${store.getState().colors.join(',')}`,
  );

  modalEl()?.querySelector('.modal__footer .btn--primary')?.click();
  await paused(150);
  const savedMarker = imageChanges[imageChanges.length - 1]?.notes?.find((note) => note.id === 'marker-1');
  check(
    'маркер: «Сохранить» пишет цвет в data.notes и закрывает окно',
    imageChanges.length === 1 && savedMarker?.color === '#ABCDEF' && modalEl() === null,
    JSON.stringify(savedMarker),
  );
  check(
    'маркер: у обычного примечания цвета нет — он только у маркера',
    imageChanges[0]?.notes?.find((note) => note.id === 'caption-note')?.color === undefined,
    JSON.stringify(imageChanges[0]?.notes?.find((note) => note.id === 'caption-note')),
  );

  // ----- Рамки выделения (место 11 ТЗ) -----

  host.querySelector('.image-shapes__row')?.click();
  await paused(120);

  const shapeSettings = () => host.querySelector('.image-shapes__settings');
  const lastShapes = () => imageChanges[imageChanges.length - 1]?.shapes?.[0];
  const shapeThemeSwatch = () =>
    shapeSettings()?.querySelector('.image-palette__swatches .image-palette__swatch');

  check(
    'рамка на картинке: палитра с «Последними», «Свой цвет» и пипеткой',
    Boolean(shapeSettings()?.querySelector('.tool-recent')) &&
      Boolean(shapeSettings()?.querySelector('.tool-pipette')) &&
      Boolean(shapeSettings()?.querySelector('input.tool-input')),
  );
  check(
    'рамка на картинке: «Последние» сверху — до «Цветов темы»',
    (() => {
      const inner = shapeSettings()?.innerHTML ?? '';
      return inner.includes('tool-recent') && inner.indexOf('tool-recent') < inner.indexOf('Цвета темы');
    })(),
  );

  const recentBeforeShapeTheme = store.getState().colors.join(',');
  shapeThemeSwatch()?.click();
  await paused(100);
  check(
    'рамка на картинке: выбор из «Цветов темы» не пишет в «Последние»',
    lastShapes()?.color === themes.DEFAULT_THEME_COLORS.themeColors[0].toUpperCase() &&
      store.getState().colors.join(',') === recentBeforeShapeTheme,
    `shape=${lastShapes()?.color} recent=${store.getState().colors.join(',')}`,
  );

  globalThis.EyeDropper = class {
    open() {
      return Promise.resolve({ sRGBHex: '#0ea5e9' });
    }
  };
  shapeSettings()?.querySelector('.tool-pipette')?.click();
  await paused(120);
  delete globalThis.EyeDropper;
  check(
    'рамка на картинке: пипетка красит рамку и пишет цвет в «Последние»',
    lastShapes()?.color === '#0EA5E9' && store.getState().colors[0] === '#0EA5E9',
    `shape=${lastShapes()?.color} recent=${store.getState().colors.join(',')}`,
  );

  const shapeRecent = () => Array.from(shapeSettings()?.querySelectorAll('.tool-recent__swatch') ?? []);
  const shapeOldest = shapeRecent()[shapeRecent().length - 1];
  const shapeOldestColor = shapeOldest?.getAttribute('title') ?? '';
  shapeOldest?.click();
  await paused(100);
  check(
    'рамка на картинке: клик по «Последним» красит рамку и поднимает цвет',
    lastShapes()?.color === shapeOldestColor && store.getState().colors[0] === shapeOldestColor,
    `shape=${lastShapes()?.color} recent=${store.getState().colors.join(',')}`,
  );

  const shapeHex = shapeSettings()?.querySelector('input.tool-input');
  if (shapeHex) setInput(shapeHex, '#112233');
  await paused(100);
  check(
    'рамка на картинке: ручной HEX красит рамку и пишется в «Последние»',
    lastShapes()?.color === '#112233' && store.getState().colors[0] === '#112233',
    `shape=${lastShapes()?.color} recent=${store.getState().colors.join(',')}`,
  );
  unmount();

  // ===== 12. Все 14 мест ТЗ (п. 5) — по исходникам: везде общие компоненты =====

  const srcDir = fileURLToPath(new URL('../src', import.meta.url));
  const srcFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx)$/.test(entry.name)) srcFiles.push(full);
    }
  };
  walk(srcDir);

  const sources = new Map(
    srcFiles.map((file) => [file.slice(srcDir.length + 1).replaceAll('\\', '/'), readFileSync(file, 'utf8')]),
  );
  const sourceOf = (relative) => sources.get(relative) ?? '';
  const uses = (relative, needle) => sourceOf(relative).split(needle).length - 1;

  const keyHolders = [...sources]
    .filter(([, text]) => text.includes('course-builder:recent-colors'))
    .map(([name]) => name);
  check(
    'хранение: ключ localStorage объявлен только в utils/recentColors.js',
    keyHolders.length === 1 && keyHolders[0] === 'utils/recentColors.js',
    keyHolders.join(', '),
  );

  const adders = [...sources]
    .filter(([, text]) => text.includes('addColor') || text.includes('addColors'))
    .map(([name]) => name)
    .sort();
  const expectedAdders = [
    'components/editor/toolbar/FillPalette.jsx',
    'components/theme/ColorField.jsx',
    'components/ui/ColorCustomRow.jsx',
    'components/ui/RecentColors.jsx',
    'store/recentColorsStore.js',
  ];
  check(
    'запись в «Последние»: только общие компоненты, «Заливка», роли темы и стор',
    adders.join(', ') === expectedAdders.join(', '),
    adders.join(', '),
  );

  check(
    'места 1, 2, 14 (тулбар): текст и выделение — «Последние» и «Свой цвет» с пипеткой, сбросы не пишут',
    uses('components/editor/toolbar/FormatGroup.jsx', '<RecentColors') === 2 &&
      uses('components/editor/toolbar/FormatGroup.jsx', '<ColorCustomRow') === 2 &&
      !sourceOf('components/editor/toolbar/FormatGroup.jsx').includes('addColor'),
  );
  check(
    'места 3–7, 12, 13 (тулбар): «Заливка» и «Рамка» — общий блок «Последние» и строка «Свой цвет»',
    uses('components/editor/toolbar/FillPalette.jsx', '<RecentColors') === 1 &&
      uses('components/editor/toolbar/FillPalette.jsx', '<ColorCustomRow') === 1 &&
      uses('components/editor/toolbar/BorderPalette.jsx', '<RecentColors') === 1 &&
      uses('components/editor/toolbar/BorderPalette.jsx', '<ColorCustomRow') === 1,
  );
  check(
    'места 8, 9 (темы): пипетка у 6 ролей и 10 свотчей, «Последние» у активного поля и у палитры',
    uses('components/theme/ColorField.jsx', '<ColorPipette') === 2 &&
      uses('components/theme/ColorField.jsx', '<RecentColors') === 1 &&
      uses('components/theme/ThemeEditor.jsx', '<RecentColors') === 1,
  );
  check(
    'места 10, 11 (картинка): маркеры и рамки выделения — «Последние» и «Свой цвет» с пипеткой',
    uses('components/content/editors/ImageEditor.jsx', '<RecentColors') === 2 &&
      uses('components/content/editors/ImageEditor.jsx', '<ColorCustomRow') === 2,
  );
  check(
    'места 1–14: отдельные палитры не дублируют пипетку — она только в общих компонентах',
    uses('components/ui/ColorCustomRow.jsx', '<ColorPipette') === 1 &&
      !sourceOf('components/ui/RecentColors.jsx').includes('ColorPipette') &&
      uses('components/editor/toolbar/FormatGroup.jsx', 'ColorPipette') === 0 &&
      uses('components/editor/toolbar/FillPalette.jsx', 'ColorPipette') === 0 &&
      uses('components/editor/toolbar/BorderPalette.jsx', 'ColorPipette') === 0 &&
      uses('components/content/editors/ImageEditor.jsx', 'ColorPipette') === 0,
  );

  const css = readFileSync(join(srcDir, 'styles', 'globals.css'), 'utf8');
  check(
    'стили: ряд «Последних», кнопка-пипетка с сообщением, отступы у тем',
    [
      '.tool-recent',
      '.tool-recent__grid',
      '.tool-recent__swatch',
      '.tool-recent__swatch.is-active',
      '.tool-pipette',
      '.tool-pipette__message',
      '.color-field__recent',
      '.theme-editor__recent',
    ].every((selector) => css.includes(selector)),
  );
} finally {
  await vite.close();
}

// ===== Отчёт =====

const failed = results.filter((item) => !item.ok);
const reportPath = join(tmpdir(), 'check-recent-client-report.txt');
const report = results
  .map((item) => `${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` (${item.detail})` : ''}`)
  .join('\n');
writeFileSync(reportPath, `${report}\n\n${results.length - failed.length}/${results.length} проверок пройдено\n`, 'utf8');

for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.ok || !item.detail ? '' : ` (${item.detail})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
