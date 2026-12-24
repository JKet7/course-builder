/**
 * Проверка заливки на клиенте (ТЗ «Заливка»): утилиты fill.js, стор заливки
 * (последний цвет, цель, применение) и кнопка «Заливка» в панели инструментов.
 * jsdom + те же модули, что использует приложение.
 *
 * Запуск: node scripts/fill-check.mjs
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const LAST_KEY = 'course-builder:fill:last';

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const fill = await vite.ssrLoadModule('/src/utils/fill.js');
  const themes = await vite.ssrLoadModule('/src/utils/themes.js');
  const { useFillStore } = await vite.ssrLoadModule('/src/store/fillStore.js');
  const { useThemeStore } = await vite.ssrLoadModule('/src/store/themeStore.js');

  // ===== Утилиты =====

  check('fill: пустая заливка — «без заливки»', fill.normalizeFill(undefined).color === '' && !fill.hasFill(null));
  check('fill: цвет приводится к #RRGGBB', fill.normalizeFill({ color: '#abc' }).color === '#AABBCC');
  check('fill: градиент — два цвета', fill.fillIsGradient({ color: '#FFFFFF', color2: '#8b2332' }));

  check(
    'fill: сплошная заливка → rgba',
    fill.fillBackgroundValue({ color: '#FF0000' }) === 'rgba(255, 0, 0, 1)',
    fill.fillBackgroundValue({ color: '#FF0000' }),
  );
  check(
    'fill: градиент → linear-gradient с направлением',
    fill
      .fillBackgroundValue({ color: '#FFFFFF', color2: '#000000', direction: 'right' })
      .startsWith('linear-gradient(to right, rgba(255, 255, 255, 1), rgba(0, 0, 0, 1))'),
    fill.fillBackgroundValue({ color: '#FFFFFF', color2: '#000000', direction: 'right' }),
  );
  check(
    'fill: прозрачность 50% → альфа 0.5',
    fill.fillBackgroundValue({ color: '#FF0000', opacity: 50 }) === 'rgba(255, 0, 0, 0.5)',
    fill.fillBackgroundValue({ color: '#FF0000', opacity: 50 }),
  );
  check('fill: без цвета фона нет', fill.fillBackgroundValue({ color: '', opacity: 100 }) === '');
  check('fill: прозрачность 0 — заливки нет', !fill.hasFill({ color: '#FF0000', opacity: 0 }));

  check('fill: тёмный фон → белый текст', fill.fillTextColor({ color: '#111827' }) === '#FFFFFF');
  check('fill: светлый фон → тёмный текст', fill.fillTextColor({ color: '#FFFFFF' }) === '#1B1B16');
  check('fill: у градиента текст по среднему цвету', fill.fillTextColor({ color: '#000000', color2: '#FFFFFF' }) === '#1B1B16');

  const darkened = fill.fillBackgroundValue({ color: '#FF0000' }, { dark: true });
  check('fill: в тёмной теме цвет затемняется', darkened === 'rgba(140, 0, 0, 1)', darkened);
  check(
    'fill: тёмная тема определяется по фону страницы',
    fill.isDarkBackground('#111827') && !fill.isDarkBackground('#FAF6EE'),
  );

  // ===== Подсказка кнопки (п. 1.5 ТЗ) =====

  check(
    'подсказка: цвет выбран',
    fill.fillTitle({ color: '#aabbcc' }) === 'Заливка: #AABBCC',
    fill.fillTitle({ color: '#aabbcc' }),
  );
  check(
    'подсказка: градиент — оба цвета',
    fill.fillTitle({ color: '#FFFFFF', color2: '#000000' }) === 'Заливка: #FFFFFF → #000000',
    fill.fillTitle({ color: '#FFFFFF', color2: '#000000' }),
  );
  check('подсказка: место есть, цвета нет', fill.fillTitle({ color: '' }) === 'Заливка: без заливки');
  check('подсказка: кнопка неактивна', fill.fillTitle({ color: '' }, { enabled: false }) === 'Заливка: по умолчанию');

  // ===== Стор =====

  globalThis.localStorage.removeItem(LAST_KEY);
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  check('стор: без места заливка не применяется', useFillStore.getState().applyFill({ color: '#FF0000' }) === false);

  const applied = [];
  useFillStore.getState().setTarget({
    id: 'fragment:1',
    kind: 'fragment',
    fill: { color: '#FFE4E6' },
    apply: (next) => applied.push(next),
  });

  check('стор: место зарегистрировано', useFillStore.getState().target?.id === 'fragment:1');
  check('стор: заливка места нормализована', useFillStore.getState().target.fill.color === '#FFE4E6');

  check(
    'стор: заливка применилась к месту',
    useFillStore.getState().applyFill({ color: '#abc' }) === true && applied.length === 1,
  );
  check('стор: в место ушла нормализованная заливка', applied[0]?.color === '#AABBCC', JSON.stringify(applied[0]));

  const before = useFillStore.getState().target;
  useFillStore.getState().setTarget({ id: 'fragment:1', kind: 'fragment', fill: { color: '#FFE4E6' } });
  check('стор: та же цель и та же заливка — без обновления', useFillStore.getState().target === before);

  useFillStore.getState().clearTarget('fragment:2');
  check('стор: чужое место не снимает текущее', useFillStore.getState().target?.id === 'fragment:1');
  useFillStore.getState().clearTarget('fragment:1');
  check('стор: своё место снимается', useFillStore.getState().target === null);

  useFillStore.getState().setLast({ color: '#2f6f6b' });
  check('стор: последний цвет нормализован', useFillStore.getState().last.color === '#2F6F6B');
  check(
    'стор: последний цвет переживает перезагрузку',
    JSON.parse(globalThis.localStorage.getItem(LAST_KEY) ?? '{}').color === '#2F6F6B',
    globalThis.localStorage.getItem(LAST_KEY),
  );

  // ===== Кнопка «Заливка» в панели инструментов =====

  const { createElement: h, useState } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useFillTarget } = await vite.ssrLoadModule('/src/store/fillStore.js');
  const { default: FillGroup } = await vite.ssrLoadModule('/src/components/editor/toolbar/FillGroup.jsx');
  const image = await vite.ssrLoadModule('/src/utils/image.js');

  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });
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

  const placeApplied = [];
  // Заливка места живёт в состоянии, как в документе: выбор в палитре сразу
  // возвращается в место и виден самой палитре
  let resetPlace = null;

  function Place() {
    const [value, setValue] = useState({ color: '#FFE4E6' });
    resetPlace = setValue;

    const target = useFillTarget({
      id: 'fragment:1',
      kind: 'fragment',
      fill: value,
      apply: (next) => {
        placeApplied.push(next);
        setValue(next);
      },
    });

    return h(
      'div',
      { className: 'fill-place', onPointerDownCapture: target.activate, onFocusCapture: target.activate },
      h(FillGroup),
    );
  }

  const host = document.getElementById('host');
  const reactRoot = createRoot(host);
  reactRoot.render(h(Place));
  await paused(150);

  const lastApplied = () => placeApplied[placeApplied.length - 1];
  // Ввод в поле как у пользователя: значение + событие input для React
  const setInput = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const press = (target, key, init = {}) =>
    target?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

  const button = host.querySelector('.toolbar-fill');
  check('кнопка: одна кнопка «Заливка» в панели', Boolean(button) && host.querySelectorAll('.toolbar-fill').length === 1);
  check('кнопка: ведро с каплей (иконка)', Boolean(host.querySelector('.toolbar-fill__bucket')));
  check('кнопка: полоска цвета под ведром', Boolean(host.querySelector('.toolbar-fill__bar')));
  check('кнопка: без места неактивна (п. 1.4 ТЗ)', button?.disabled === true);
  check(
    'кнопка: подсказка «по умолчанию»',
    button?.getAttribute('title') === 'Заливка: по умолчанию',
    button?.getAttribute('title'),
  );

  // Клик по месту — заливка становится доступной
  const place = host.querySelector('.fill-place');
  place.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(100);

  check('кнопка: место выбрано — кнопка активна', button?.disabled === false);
  check(
    'кнопка: подсказка показывает заливку места',
    button?.getAttribute('title') === 'Заливка: #FFE4E6',
    button?.getAttribute('title'),
  );
  check(
    'кнопка: полоска показывает цвет места',
    String(host.querySelector('.toolbar-fill__bar')?.getAttribute('style') ?? '').includes('rgb(255, 228, 230)'),
    host.querySelector('.toolbar-fill__bar')?.getAttribute('style'),
  );

  // ===== Палитра «Заливка» (п. 3.1–3.4, 4.3, 4.5 ТЗ) =====

  button?.click();
  await paused(100);

  check(
    'палитра: 10 цветов темы',
    host.querySelectorAll('.tool-fill__theme .tool-colors__swatch').length === 10,
    host.querySelectorAll('.tool-fill__theme .tool-colors__swatch').length,
  );
  check(
    'палитра: цвета системы — тот же набор, что у рамок',
    fill.FILL_SYSTEM_COLORS === image.IMAGE_SHAPE_SYSTEM_COLORS &&
      host.querySelectorAll('.tool-fill__system .tool-colors__swatch').length ===
        image.IMAGE_SHAPE_SYSTEM_COLORS.length,
    host.querySelectorAll('.tool-fill__system .tool-colors__swatch').length,
  );
  check('палитра: есть «Без заливки»', host.textContent.includes('Без заливки'));
  check(
    'палитра: свой цвет — пипетка и HEX-поле',
    Boolean(host.querySelector('.tool-fill__color')) && Boolean(host.querySelector('.tool-fill__hex')),
  );
  check(
    'палитра: ползунок прозрачности 0–100',
    host.querySelector('.tool-fill__range')?.getAttribute('min') === '0' &&
      host.querySelector('.tool-fill__range')?.getAttribute('max') === '100',
  );

  const paletteColor = themes.DEFAULT_THEME_COLORS.themeColors[0];
  host.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(100);

  check('палитра: цвет темы применён к месту', lastApplied()?.color === paletteColor, JSON.stringify(lastApplied()));
  check('палитра: цвет запомнен на кнопке', useFillStore.getState().last.color === paletteColor);
  check(
    'палитра: последний цвет в localStorage',
    JSON.parse(globalThis.localStorage.getItem(LAST_KEY) ?? '{}').color === paletteColor,
  );
  check('палитра: осталась открытой — видны градиент и прозрачность', Boolean(host.querySelector('.tool-fill')));
  check(
    'палитра: выбранный цвет отмечен',
    Boolean(host.querySelector('.tool-fill__theme .tool-colors__swatch.is-active')),
  );

  const systemColor = fill.FILL_SYSTEM_COLORS[0];
  host.querySelector('.tool-fill__system .tool-colors__swatch')?.click();
  await paused(100);
  check(
    'палитра: цвет системы применён',
    lastApplied()?.color === systemColor.value,
    JSON.stringify(lastApplied()),
  );

  // Свой цвет: пипетка и HEX-поле (п. 3.2 ТЗ)
  setInput(host.querySelector('.tool-fill__color'), '#123456');
  await paused(100);
  check('палитра: свой цвет (пипетка) применён', lastApplied()?.color === '#123456', JSON.stringify(lastApplied()));

  setInput(host.querySelector('.tool-fill__hex'), '#abc');
  await paused(100);
  check(
    'палитра: HEX-поле приводит цвет к #RRGGBB',
    lastApplied()?.color === '#AABBCC',
    JSON.stringify(lastApplied()),
  );

  setInput(host.querySelector('.tool-fill__hex'), '#12');
  await paused(100);
  check(
    'палитра: неполный HEX не применяется',
    lastApplied()?.color === '#AABBCC' && host.querySelector('.tool-fill__hex')?.className.includes('is-invalid'),
    host.querySelector('.tool-fill__hex')?.className,
  );

  // Градиент (п. 3.3 ТЗ): два цвета и четыре направления
  host.querySelector('.tool-fill__check-input')?.click();
  await paused(120);

  check(
    'градиент: включён — второй цвет по умолчанию',
    lastApplied()?.color === '#AABBCC' && lastApplied()?.color2 === '#FFFFFF',
    JSON.stringify(lastApplied()),
  );
  check(
    'градиент: четыре направления',
    host.querySelectorAll('.tool-fill__direction').length === 4,
    host.querySelectorAll('.tool-fill__direction').length,
  );

  setInput(host.querySelector('input[aria-label="Второй цвет градиента"]'), '#112233');
  await paused(100);
  check('градиент: второй цвет изменён', lastApplied()?.color2 === '#112233', JSON.stringify(lastApplied()));

  [...host.querySelectorAll('.tool-fill__direction')]
    .find((item) => item.getAttribute('aria-label') === 'Слева направо')
    ?.click();
  await paused(100);

  check('градиент: направление выбрано', lastApplied()?.direction === 'right', JSON.stringify(lastApplied()));
  check(
    'градиент: CSS — linear-gradient(to right, …)',
    fill.fillBackgroundValue(lastApplied()) ===
      'linear-gradient(to right, rgba(170, 187, 204, 1), rgba(17, 34, 51, 1))',
    fill.fillBackgroundValue(lastApplied()),
  );
  check(
    'градиент: подсказка кнопки — оба цвета',
    host.querySelector('.toolbar-fill')?.getAttribute('title') === 'Заливка: #AABBCC → #112233',
    host.querySelector('.toolbar-fill')?.getAttribute('title'),
  );

  // Прозрачность (п. 3.4 ТЗ): ползунок — прозрачность, в данные идёт непрозрачность
  setInput(host.querySelector('.tool-fill__range'), '40');
  await paused(100);

  check('прозрачность: 40 % → opacity 60', lastApplied()?.opacity === 60, JSON.stringify(lastApplied()));
  check(
    'прозрачность: градиент с альфой 0.6',
    fill.fillBackgroundValue(lastApplied()).endsWith('rgba(17, 34, 51, 0.6))'),
    fill.fillBackgroundValue(lastApplied()),
  );
  check(
    'прозрачность: подпись ползунка',
    [...host.querySelectorAll('.tool-fill__value')].at(-1)?.textContent === '40%',
    [...host.querySelectorAll('.tool-fill__value')].at(-1)?.textContent,
  );

  // Выключение градиента возвращает сплошной цвет
  host.querySelector('.tool-fill__check-input')?.click();
  await paused(120);
  check(
    'градиент: выключен — снова сплошной цвет',
    lastApplied()?.color === '#AABBCC' && lastApplied()?.color2 === '' && lastApplied()?.opacity === 60,
    JSON.stringify(lastApplied()),
  );
  check('градиент: направления скрыты', host.querySelectorAll('.tool-fill__direction').length === 0);

  // «Без заливки» снимает фон и закрывает палитру (п. 4.3 ТЗ)
  [...host.querySelectorAll('.tool-menu__item')]
    .find((item) => item.textContent.includes('Без заливки'))
    ?.click();
  await paused(100);

  check(
    'палитра: «Без заливки» снимает фон',
    lastApplied()?.color === '' && !fill.hasFill(lastApplied()),
    JSON.stringify(lastApplied()),
  );
  check('палитра: «Без заливки» закрывает панель', !host.querySelector('.tool-fill'));
  check(
    'палитра: последний цвет не стёрт',
    useFillStore.getState().last.color === '#AABBCC',
    JSON.stringify(useFillStore.getState().last),
  );

  // Клавиатура палитры (п. 4.5 ТЗ): стрелки, Tab, Esc
  button?.click();
  await paused(120);
  const panel = host.querySelector('.tool-dropdown__panel');
  const panelItems = () => [...(panel?.querySelectorAll('button:not(:disabled), input:not(:disabled)') ?? [])];

  press(panel, 'ArrowDown');
  check('клавиатура: стрелка вниз — фокус на первом пункте', document.activeElement === panelItems()[0]);

  const panelAll = panelItems();
  const panelLast = panelAll[panelAll.length - 1];
  panelLast.focus();
  press(panelLast, 'Tab');
  check('клавиатура: Tab не уводит из палитры', document.activeElement === panelItems()[0]);

  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await paused(120);
  check('клавиатура: Esc закрывает палитру', !host.querySelector('.tool-fill'));
  check('клавиатура: фокус вернулся на кнопку', document.activeElement === host.querySelector('.toolbar-fill'));

  // Возвращаем месту исходный цвет — дальше про тёмную тему
  resetPlace({ color: '#FFE4E6' });
  await paused(120);

  // Тёмная тема: полоска затемняется, подсказка остаётся с выбранным цветом
  useThemeStore.setState({
    themes: [
      {
        id: 't-dark',
        name: 'Тёмная',
        colors: { ...themes.DEFAULT_THEME_COLORS, background: '#111827', surface: '#1F2937', text: '#F9FAFB' },
        isGlobal: true,
        isActive: true,
      },
    ],
    activeThemeId: 't-dark',
    defaultThemeId: 't-dark',
  });
  await paused(120);

  check(
    'тёмная тема: подсказка с выбранным цветом',
    button?.getAttribute('title') === 'Заливка: #FFE4E6',
    button?.getAttribute('title'),
  );
  check(
    'тёмная тема: полоска затемнена',
    String(host.querySelector('.toolbar-fill__bar')?.getAttribute('style') ?? '').includes('rgb(140, 125, 127)'),
    host.querySelector('.toolbar-fill__bar')?.getAttribute('style'),
  );

  // Шапка карточки (подзадача 1 ТЗ) — такое же место «Заливки», как фрагмент:
  // градиент и прозрачность ей доступны (заливка шапки живёт в header.fill)
  useFillStore.getState().setTarget({
    id: 'card-head:1',
    kind: 'card-header',
    fill: { color: '#AABBCC' },
  });
  await paused(120);
  button?.click();
  await paused(120);
  check(
    'шапка карточки: в палитре есть градиент и прозрачность',
    Boolean(host.querySelector('.tool-fill__check-input')) && Boolean(host.querySelector('.tool-fill__range')),
    host.querySelector('.tool-fill')?.textContent.slice(0, 80) ?? 'палитры нет',
  );

  reactRoot.unmount();
  await paused(100);

  // ===== Заливка выделенного текста в rich-text поле (подзадача 5) =====
  // Настоящий Tiptap: поле в фокусе становится местом заливки, выбор цвета в
  // палитре ставит метку fill на выделенный текст, Ctrl+Z отменяет её вместе с
  // остальным форматированием (п. 1.3, 4.4 ТЗ).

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
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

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
      { className: 'fill-text-field' },
      h(FillGroup),
      h(TiptapEditor, { value: textDoc, placeholder: 'Текст поля', onChange: () => {} }),
    );
  }

  const textHost = document.createElement('div');
  document.body.append(textHost);
  const textRoot = createRoot(textHost);
  textRoot.render(h(TextField));
  await waitFor(() => Boolean(textHost.querySelector('.tiptap')));

  const textEditor = useEditorStore.getState().activeEditor;
  const fillButton = textHost.querySelector('.toolbar-fill');

  check('текст: rich-text поле создано', Boolean(textEditor) && Boolean(textHost.querySelector('.tiptap')));
  check('текст: пока курсора в поле нет — кнопка заливки неактивна', fillButton?.disabled === true);

  // Курсор в поле: Tiptap помечает фокус событием focus (как в браузере)
  textEditor?.view.dom.dispatchEvent(new dom.window.Event('focus'));
  await paused(150);

  check(
    'текст: поле в фокусе — место заливки «текст»',
    useFillStore.getState().target?.kind === 'text' && fillButton?.disabled === false,
    JSON.stringify({ kind: useFillStore.getState().target?.kind, disabled: fillButton?.disabled }),
  );
  check(
    'текст: подсказка кнопки — «без заливки»',
    fillButton?.getAttribute('title') === 'Заливка: без заливки',
    fillButton?.getAttribute('title'),
  );

  // Выделяем первое слово и красим его через палитру
  textEditor?.commands.setTextSelection({ from: 1, to: 9 });
  await paused(80);

  fillButton?.click();
  await paused(120);
  textHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const markedNode = textEditor?.getJSON().content[0].content[0];
  const markAttrs = markedNode?.marks?.find((mark) => mark.type === 'fill')?.attrs;
  check(
    'текст: метка fill с выбранным цветом',
    markAttrs?.color === paletteColor && markAttrs?.opacity === 100 && markAttrs?.direction === 'down',
    JSON.stringify(markedNode?.marks),
  );

  const editorFill = textHost.querySelector('.tiptap .text-fill');
  const editorFillStyle = String(editorFill?.getAttribute('style') ?? '');
  check(
    'текст: залитое слово в DOM редактора',
    Boolean(editorFill?.getAttribute('data-fill-color')) && editorFillStyle.includes('background'),
    editorFillStyle || textHost.querySelector('.tiptap')?.innerHTML || 'нет .tiptap',
  );

  const contrast = fill.fillTextColor({ color: paletteColor });
  const contrastRgb = themes.hexToRgb(contrast);
  check(
    'текст: контрастный цвет текста на заливке',
    editorFillStyle.includes(contrast) || editorFillStyle.includes(`rgb(${contrastRgb.r}, ${contrastRgb.g}, ${contrastRgb.b})`),
    editorFillStyle,
  );
  check(
    'текст: подсказка кнопки показывает цвет выделения',
    fillButton?.getAttribute('title') === `Заливка: ${paletteColor}`,
    fillButton?.getAttribute('title'),
  );

  // Ctrl+Z отменяет заливку вместе с остальным форматированием (п. 4.4 ТЗ):
  // нажатие идёт через ту же привязку клавиш Tiptap, что и в браузере
  const pressKey = (key, init = {}) =>
    textEditor?.view.someProp('handleKeyDown', (handler) =>
      handler(
        textEditor.view,
        new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
      ),
    );

  pressKey('z', { ctrlKey: true });
  await paused(150);

  const undoneNode = textEditor?.getJSON().content[0].content[0];
  check(
    'текст: Ctrl+Z отменяет заливку',
    !(undoneNode?.marks ?? []).some((mark) => mark.type === 'fill'),
    JSON.stringify(undoneNode?.marks),
  );
  check(
    'текст: после Ctrl+Z подсказка кнопки — «без заливки»',
    fillButton?.getAttribute('title') === 'Заливка: без заливки',
    fillButton?.getAttribute('title'),
  );

  // Возврат вперёд: заливка снова на слове
  pressKey('y', { ctrlKey: true });
  await paused(150);
  check(
    'текст: возврат вперёд возвращает заливку',
    (textEditor?.getJSON().content[0].content[0]?.marks ?? []).some((mark) => mark.type === 'fill'),
    JSON.stringify(textEditor?.getJSON().content[0].content[0]?.marks),
  );

  // Градиент — те же поля, что у заливки фрагмента (п. 3.3 ТЗ)
  textHost.querySelector('.tool-fill__check-input')?.click();
  await paused(150);
  const gradientAttrs = (textEditor?.getJSON().content[0].content[0]?.marks ?? []).find(
    (mark) => mark.type === 'fill',
  )?.attrs;
  check(
    'текст: градиент — второй цвет в метке',
    gradientAttrs?.color === paletteColor && gradientAttrs?.color2 === '#FFFFFF',
    JSON.stringify(gradientAttrs),
  );

  // «Без заливки» снимает метку и закрывает палитру (п. 4.3 ТЗ)
  [...textHost.querySelectorAll('.tool-menu__item')]
    .find((item) => item.textContent.includes('Без заливки'))
    ?.click();
  await paused(150);

  check(
    'текст: «Без заливки» снимает метку',
    !(textEditor?.getJSON().content[0].content[0]?.marks ?? []).some((mark) => mark.type === 'fill'),
    JSON.stringify(textEditor?.getJSON().content[0].content[0]?.marks),
  );
  check('текст: «Без заливки» закрывает палитру', !textHost.querySelector('.tool-fill'));

  // Режим чтения: метка fill рисуется тем же фоном и контрастным текстом
  const readHost = document.createElement('div');
  document.body.append(readHost);
  const readRoot = createRoot(readHost);
  readRoot.render(
    h(DocContent, {
      doc: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Залитое слово',
                marks: [{ type: 'fill', attrs: { color: paletteColor, color2: '', direction: 'down', opacity: 100 } }],
              },
            ],
          },
        ],
      },
    }),
  );
  await paused(120);

  const readFill = readHost.querySelector('.text-fill');
  const readStyle = String(readFill?.getAttribute('style') ?? '');
  check(
    'чтение: метка fill — фон и контрастный цвет текста',
    Boolean(readFill) && readStyle.includes('background') && readStyle.includes('color'),
    readStyle,
  );

  readRoot.unmount();
  textRoot.unmount();

  // ===== Заливка фрагментов: «Текст», «Важное», «Чек-лист», «Код» (подзадача 6) =====
  // Фон тела фрагмента живёт в data.fill, у «Важного» старый фон
  // (data.important.background) читается как заливка (п. 6.2 ТЗ). Кнопка
  // «Заливка» красит фрагмент по клику на карточку (п. 1.3 ТЗ), а текст в
  // Tiptap остаётся заливкой выделения.

  check(
    'фрагмент: старый фон «Важного» читается как заливка',
    fill.fragmentFill({ important: { background: '#fef3c7' } }).color === '#FEF3C7' &&
      fill.fragmentFill({ fill: { color: '#DBEAFE' }, important: { background: '#FEF3C7' } }).color === '#DBEAFE',
  );

  const clearedLegacy = fill.applyFragmentFill(
    { type: 'doc', content: [], important: { background: '#FEF3C7', borderWidth: 2, radius: 8 } },
    { color: '', opacity: 100 },
  );
  check(
    'фрагмент: «Без заливки» стирает старый фон «Важного»',
    clearedLegacy.fill.color === '' &&
      clearedLegacy.important.background === '' &&
      clearedLegacy.important.borderWidth === 2 &&
      clearedLegacy.important.radius === 8,
    JSON.stringify(clearedLegacy.important),
  );

  const { default: ContentRenderer } = await vite.ssrLoadModule('/src/components/content/ContentRenderer.jsx');
  const { default: ContentGrid } = await vite.ssrLoadModule('/src/components/content/ContentGrid.jsx');
  const paragraph = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const fragmentColor = '#8B2332';

  const viewHost = document.createElement('div');
  document.body.append(viewHost);
  const viewRoot = createRoot(viewHost);
  const renderFragments = async (content) => {
    viewRoot.render(h(ContentRenderer, { content }));
    await paused(80);
    return viewHost;
  };

  // «Текст»: плашка с фоном и контрастным текстом (п. 2, 3.5 ТЗ)
  await renderFragments({
    id: 'view-text',
    type: 'text',
    data: { ...paragraph('Текст с заливкой'), fill: { color: fragmentColor } },
  });
  const textPlate = viewHost.querySelector('.content-fill');
  const textPlateStyle = String(textPlate?.getAttribute('style') ?? '');
  check(
    'фрагмент «Текст»: фон и контрастный цвет текста',
    Boolean(textPlate) &&
      textPlate.querySelector('.content-text') &&
      textPlateStyle.includes('rgb(139, 35, 50)') &&
      textPlateStyle.includes('color: rgb(255, 255, 255)'),
    textPlateStyle,
  );

  // Без заливки обёртки-плашки нет — разметка фрагмента прежняя
  await renderFragments({ id: 'view-text-plain', type: 'text', data: paragraph('Текст без заливки') });
  check(
    'фрагмент «Текст»: без заливки плашки нет',
    !viewHost.querySelector('.content-fill') && Boolean(viewHost.querySelector('.content-text')),
  );

  // «Важное»: фон из заливки, рамка и скругление — из data.important
  await renderFragments({
    id: 'view-important',
    type: 'important',
    data: {
      ...paragraph('Важное с заливкой'),
      fill: { color: '#FEF3C7' },
      important: { borderColor: '', borderWidth: 2, radius: 8 },
    },
  });
  const importantStyle = String(viewHost.querySelector('.content-important')?.getAttribute('style') ?? '');
  check(
    'фрагмент «Важное»: фон из заливки, рамка на 18 % темнее',
    importantStyle.includes('rgb(254, 243, 199)') &&
      importantStyle.includes('color: rgb(27, 27, 22)') &&
      importantStyle.includes('rgb(208, 199, 163)') &&
      importantStyle.includes('border-width: 2px') &&
      importantStyle.includes('border-radius: 8px'),
    importantStyle,
  );
  check('фрагмент «Важное»: плашки .content-fill нет — блок сам с рамкой', !viewHost.querySelector('.content-fill'));

  // «Чек-лист»: плашка вокруг списка
  await renderFragments({
    id: 'view-checklist',
    type: 'checklist',
    data: {
      title: 'Чек-лист',
      columns: 1,
      items: [{ id: '1', text: 'Пункт', checked: false }],
      fill: { color: '#DBEAFE' },
    },
  });
  check(
    'фрагмент «Чек-лист»: фон блока',
    Boolean(viewHost.querySelector('.content-fill .content-checklist')) &&
      String(viewHost.querySelector('.content-fill')?.getAttribute('style') ?? '').includes('rgb(219, 234, 254)'),
    viewHost.querySelector('.content-fill')?.getAttribute('style') ?? 'плашки нет',
  );

  // «Код»: плашка вокруг тёмного полотна кода
  await renderFragments({
    id: 'view-code',
    type: 'code',
    data: { language: 'javascript', filename: 'app.js', code: 'const a = 1;', fill: { color: '#FEF3C7' } },
  });
  check(
    'фрагмент «Код»: фон блока вокруг полотна',
    Boolean(viewHost.querySelector('.content-fill.content-fill--code .content-code-wrap')) &&
      String(viewHost.querySelector('.content-fill')?.getAttribute('style') ?? '').includes('rgb(254, 243, 199)'),
    viewHost.querySelector('.content-fill')?.getAttribute('style') ?? 'плашки нет',
  );

  viewRoot.unmount();
  await paused(60);

  // ===== Редактор: клик по фрагменту — место заливки (п. 1.3, 1.4 ТЗ) =====

  const editSaves = [];
  let editContents = [
    { id: 'frag-text', type: 'text', width: 100, data: paragraph('Абзац') },
    {
      id: 'frag-check',
      type: 'checklist',
      width: 100,
      data: { title: 'Чек-лист', columns: 1, items: [{ id: '1', text: 'Пункт', checked: false }] },
    },
  ];

  function FragmentEditor() {
    const [contents, setContents] = useState(editContents);
    editContents = contents;

    return h(
      'div',
      { className: 'fragment-editor' },
      h(FillGroup),
      h(ContentGrid, {
        contents,
        canEdit: true,
        onSaveContent: (contentId, data) => {
          editSaves.push({ contentId, data });
          setContents((current) => current.map((item) => (item.id === contentId ? { ...item, data } : item)));
          return Promise.resolve({ ok: true });
        },
      }),
    );
  }

  const editHost = document.createElement('div');
  document.body.append(editHost);
  const editRoot = createRoot(editHost);
  editRoot.render(h(FragmentEditor));
  await waitFor(() => Boolean(editHost.querySelector('.tiptap')));

  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const editButton = editHost.querySelector('.toolbar-fill');
  const cardOf = (id) => editHost.querySelector(`.content-card[data-content-id="${id}"]`);
  const clickOn = (node, type = 'pointerdown') =>
    node?.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true }));

  check('фрагмент: пока ничего не выбрано — кнопка неактивна', editButton?.disabled === true);

  // Клик по карточке «Текста» (шапка) — место заливки «фрагмент»
  clickOn(cardOf('frag-text')?.querySelector('.content-card__head'));
  await paused(80);

  check(
    'фрагмент: клик по карточке — место заливки «фрагмент»',
    useFillStore.getState().target?.kind === 'fragment' &&
      useFillStore.getState().target?.id === 'fragment:frag-text' &&
      editButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );
  check(
    'фрагмент: подсказка кнопки — «без заливки»',
    editButton?.getAttribute('title') === 'Заливка: без заливки',
    editButton?.getAttribute('title'),
  );

  editButton?.click();
  await paused(100);
  editHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const textSave = editSaves.find((item) => item.contentId === 'frag-text');
  check(
    'фрагмент: выбранный цвет пишется в data.fill',
    textSave?.data?.fill?.color === paletteColor && textSave?.data?.type === 'doc',
    JSON.stringify(textSave?.data?.fill ?? null),
  );
  check(
    'фрагмент: «Текст» сразу красится плашкой',
    String(cardOf('frag-text')?.querySelector('.content-fill')?.getAttribute('style') ?? '').includes(
      'rgb(139, 35, 50)',
    ),
    cardOf('frag-text')?.querySelector('.content-fill')?.getAttribute('style') ?? 'плашки нет',
  );
  check(
    'фрагмент: подсказка кнопки показывает цвет фрагмента',
    editButton?.getAttribute('title') === `Заливка: ${paletteColor}`,
    editButton?.getAttribute('title'),
  );

  // Курсор в тексте без выделенных слов — заливка по-прежнему красит фон
  // фрагмента: метка fill на схлопнутом курсоре ничего не закрашивает,
  // поэтому выбор цвета с курсором в «Тексте» не должен пропадать впустую
  const textFragmentNode = cardOf('frag-text')?.querySelector('.tiptap');
  textFragmentNode?.dispatchEvent(new dom.window.Event('focus'));
  await paused(120);
  check(
    'фрагмент: курсор в тексте без выделения — заливка снова про фон фрагмента',
    useFillStore.getState().target?.kind === 'fragment' &&
      useFillStore.getState().target?.id === `fragment:frag-text` &&
      editButton?.disabled === false,
    JSON.stringify({
      id: useFillStore.getState().target?.id,
      kind: useFillStore.getState().target?.kind,
      disabled: editButton?.disabled,
    }),
  );

  // Выделили слова — заливка красит выделенный текст меткой fill (п. 1.3 ТЗ),
  // а фон фрагмента остаётся прежним
  const wordEditor = useEditorStore.getState().activeEditor;
  wordEditor?.commands.setTextSelection({ from: 1, to: 4 });
  await paused(120);
  check(
    'фрагмент: выделены слова — цель «текст»',
    useFillStore.getState().target?.kind === 'text',
    JSON.stringify({ kind: useFillStore.getState().target?.kind }),
  );

  if (!editHost.querySelector('.tool-fill')) {
    editButton?.click();
    await paused(100);
  }
  editHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const wordMarks = (wordEditor?.getJSON().content ?? [])
    .flatMap((node) => node.content ?? [])
    .flatMap((node) => node.marks ?? []);
  check(
    'фрагмент: выделенное слово залито меткой, фон фрагмента не тронут',
    wordMarks.some((mark) => mark.type === 'fill' && mark.attrs?.color === paletteColor) &&
      useFillStore.getState().target?.kind === 'text' &&
      cardOf('frag-text') &&
      String(cardOf('frag-text').querySelector('.content-fill')?.getAttribute('style') ?? '').includes(
        'rgb(139, 35, 50)',
      ),
    JSON.stringify(wordMarks),
  );

  // Клик по «Чек-листу»: поля формы — тоже фон фрагмента
  clickOn(cardOf('frag-check')?.querySelector('.content-card__head'));
  await paused(80);
  check(
    'фрагмент: клик по карточке «Чек-листа» — место заливки «фрагмент»',
    useFillStore.getState().target?.id === 'fragment:frag-check' &&
      useFillStore.getState().target?.kind === 'fragment',
    JSON.stringify({ id: useFillStore.getState().target?.id }),
  );

  clickOn(cardOf('frag-check')?.querySelector('.checklist-editor__text'));
  await paused(80);
  check(
    'фрагмент: клик по полю чек-листа не снимает цель',
    useFillStore.getState().target?.id === 'fragment:frag-check',
    JSON.stringify({ id: useFillStore.getState().target?.id }),
  );

  // Палитра осталась открытой после первого выбора — если закрыта, откроем
  if (!editHost.querySelector('.tool-fill')) {
    editButton?.click();
    await paused(100);
  }
  editHost.querySelector('.tool-fill__system .tool-colors__swatch')?.click();
  await paused(150);

  const checkSave = editSaves.find((item) => item.contentId === 'frag-check');
  check(
    'фрагмент: цвет системы пишется в data.fill чек-листа',
    checkSave?.data?.fill?.color === fill.FILL_SYSTEM_COLORS[0].value &&
      Boolean(cardOf('frag-check')?.querySelector('.content-fill .checklist-editor')),
    JSON.stringify(checkSave?.data?.fill ?? null),
  );
  check(
    'фрагмент: чек-лист на заливке — поля пунктов под плашкой (прозрачные)',
    Boolean(cardOf('frag-check')?.querySelector('.content-fill .checklist-editor-form .checklist-editor__text')) &&
      Boolean(cardOf('frag-check')?.querySelector('.content-fill .checklist-editor-form .input')),
    cardOf('frag-check')?.querySelector('.content-fill .checklist-editor-form')?.className ?? 'формы нет',
  );

  // Текст фрагмента сохраняется вместе с заливкой: Tiptap отдаёт только
  // документ, поэтому заливка приклеивается заново
  const fragmentEditor = useEditorStore.getState().activeEditor;
  fragmentEditor?.view.dispatch(fragmentEditor.state.tr.insertText('!', 1));
  await paused(900);

  check(
    'фрагмент: заливка «Текста» не теряется при сохранении текста',
    editSaves.some(
      (item) =>
        item.contentId === 'frag-text' &&
        item.data?.fill?.color === paletteColor &&
        JSON.stringify(item.data?.content ?? '').includes('"!'),
    ),
    JSON.stringify(editSaves.at(-1)?.data?.fill ?? null),
  );

  // Клик мимо фрагмента снимает цель — кнопка снова неактивна (п. 1.4 ТЗ)
  clickOn(cardOf('frag-check')?.querySelector('.content-card__head'));
  await paused(80);
  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(80);
  check(
    'фрагмент: клик мимо снимает цель, кнопка неактивна',
    useFillStore.getState().target === null && editButton?.disabled === true,
    JSON.stringify({ target: useFillStore.getState().target, disabled: editButton?.disabled }),
  );

  editRoot.unmount();
  await paused(60);

  // ===== Заливка медиа и диалога (подзадача 7) =====
  // Подложка под картинкой, видео и аудио живёт в data.fill фрагмента, фон
  // облачка — в fill конкретной реплики диалога (п. 2 ТЗ). Палитра «Цвет
  // облака» переехала в общую кнопку (п. 4.7), старый цвет сцены
  // (data.bubbleColor) читается как заливка реплик (п. 6.2 ТЗ).

  const dialogUtils = await vite.ssrLoadModule('/src/utils/dialog.js');
  // Цвет контрастного текста приходит из fillStyle хексом, а jsdom
  // нормализует инлайн-стиль в rgb() — сравниваем в одной форме
  const rgbOf = (hex) => {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex));
    return match
      ? `rgb(${parseInt(match[1], 16)}, ${parseInt(match[2], 16)}, ${parseInt(match[3], 16)})`
      : hex;
  };
  const contrastOf = (color) => rgbOf(fill.fillTextColor({ color }));
  const rgbaOf = (color) => fill.fillRgba(color, 100);

  check(
    'диалог: старый цвет облачков читается как заливка реплики',
    dialogUtils.dialogLineFill({ bubbleColor: '#DBEAFE' }, {}).color === '#DBEAFE' &&
      dialogUtils.dialogLineFill({ bubbleColor: '#DBEAFE' }, { fill: { color: '#FEF3C7' } }).color === '#FEF3C7',
    JSON.stringify(dialogUtils.dialogLineFill({ bubbleColor: '#dbeafe' }, {})),
  );

  const legacyDialog = dialogUtils.normalizeDialogData({
    bubbleColor: '#DBEAFE',
    lines: [{ id: 'line-1' }, { id: 'line-2', fill: { color: '#8B2332' } }],
  });
  check(
    'диалог: старый цвет облачков переезжает в реплики без своей заливки',
    legacyDialog.lines[0].fill.color === '#DBEAFE' && legacyDialog.lines[1].fill.color === '#8B2332',
    JSON.stringify(legacyDialog.lines.map((line) => line.fill.color)),
  );

  const clearedLine = dialogUtils.applyDialogLineFill(legacyDialog, 'line-1', fill.FILL_DEFAULT);
  check(
    'диалог: «Без заливки» снимает фон реплики и старый цвет сцены, чужие реплики целы',
    clearedLine.bubbleColor === '' &&
      clearedLine.lines[0].fill.color === '' &&
      clearedLine.lines[1].fill.color === '#8B2332',
    JSON.stringify({
      bubbleColor: clearedLine.bubbleColor,
      fills: clearedLine.lines.map((line) => line.fill.color),
    }),
  );

  // Просмотр: фон облачка реплики и контрастный текст — из заливки
  const dialogHost = document.createElement('div');
  document.body.append(dialogHost);
  const dialogRoot = createRoot(dialogHost);
  const renderDialogView = async (content) => {
    dialogRoot.render(h(ContentRenderer, { content }));
    await paused(80);
    return dialogHost;
  };

  await renderDialogView({
    id: 'view-dialog',
    type: 'replica',
    data: {
      lines: [
        { id: 'line-1', character: 'Клиент', side: 'left', text: 'Привет', fill: { color: '#8B2332' } },
        { id: 'line-2', character: 'Менеджер', side: 'right', text: 'Здравствуйте' },
      ],
      bubbleColor: '',
      borderColor: '',
      borderWidth: 2,
      radius: 16,
      avatarSize: 72,
    },
  });
  const bubbles = dialogHost.querySelectorAll('.content-dialog__bubble');
  const filledBubble = bubbles[0];
  const plainBubble = bubbles[1];
  check(
    'диалог (чтение): фон облачка реплики и контрастный текст',
    filledBubble?.classList.contains('content-dialog__bubble--fill') &&
      filledBubble.style.getPropertyValue('--dialog-bubble-bg') === rgbaOf('#8B2332') &&
      filledBubble.style.color === contrastOf('#8B2332'),
    `${filledBubble?.style.getPropertyValue('--dialog-bubble-bg')} | ${filledBubble?.style.color}`,
  );
  check(
    'диалог (чтение): реплика без заливки — фон темы',
    Boolean(plainBubble) &&
      !plainBubble.classList.contains('content-dialog__bubble--fill') &&
      plainBubble.style.getPropertyValue('--dialog-bubble-bg') === '' &&
      !dialogHost.querySelector('.content-dialog')?.style.getPropertyValue('--dialog-bubble-bg'),
    plainBubble?.getAttribute('style') ?? 'стиля нет',
  );

  // Старый диалог с общим цветом облачков выглядит как раньше (п. 6.1, 6.2 ТЗ)
  await renderDialogView({
    id: 'view-dialog-legacy',
    type: 'replica',
    data: { lines: [{ id: 'line-1', character: 'Клиент', text: 'Старый цвет' }], bubbleColor: '#DBEAFE' },
  });
  check(
    'диалог (чтение): старый цвет сцены красит облачко',
    dialogHost.querySelector('.content-dialog__bubble')?.style.getPropertyValue('--dialog-bubble-bg') ===
      rgbaOf('#DBEAFE'),
    dialogHost.querySelector('.content-dialog__bubble')?.getAttribute('style') ?? 'облачка нет',
  );

  // Медиа: подложка под фрагментом (п. 2 ТЗ)
  await renderDialogView({
    id: 'view-image-fill',
    type: 'image',
    data: {
      url: '/uploads/photo.png',
      alt: 'Фото',
      caption: '',
      width: 100,
      align: 'center',
      fill: { color: '#FEF3C7' },
    },
  });
  const imagePlate = dialogHost.querySelector('.content-fill.content-fill--media');
  check(
    'картинка (чтение): подложка под фрагментом из заливки',
    Boolean(imagePlate?.querySelector('.content-image')) &&
      String(imagePlate?.getAttribute('style') ?? '').includes('rgb(254, 243, 199)'),
    imagePlate?.getAttribute('style') ?? 'подложки нет',
  );

  await renderDialogView({
    id: 'view-image-plain',
    type: 'image',
    data: { url: '/uploads/photo.png', alt: 'Фото', caption: '', width: 100, align: 'center' },
  });
  check(
    'картинка (чтение): без заливки подложки нет',
    !dialogHost.querySelector('.content-fill') && Boolean(dialogHost.querySelector('.content-image')),
  );

  await renderDialogView({
    id: 'view-video-fill',
    type: 'video',
    data: { url: 'https://youtu.be/dQw4w9WgXcQ', caption: '', align: 'center', fill: { color: '#DBEAFE' } },
  });
  check(
    'видео (чтение): подложка под фрагментом из заливки',
    Boolean(dialogHost.querySelector('.content-fill--media .content-video')) &&
      String(dialogHost.querySelector('.content-fill')?.getAttribute('style') ?? '').includes('rgb(219, 234, 254)'),
    dialogHost.querySelector('.content-fill')?.getAttribute('style') ?? 'подложки нет',
  );

  await renderDialogView({
    id: 'view-audio-fill',
    type: 'audio',
    data: {
      url: '/uploads/voice.mp3',
      title: 'Запись',
      duration: 12,
      mimeType: 'audio/mpeg',
      size: 1000,
      align: 'center',
      fill: { color: '#FEF3C7' },
    },
  });
  check(
    'аудио (чтение): подложка под фрагментом из заливки',
    Boolean(dialogHost.querySelector('.content-fill--media .content-audio')) &&
      String(dialogHost.querySelector('.content-fill')?.getAttribute('style') ?? '').includes('rgb(254, 243, 199)'),
    dialogHost.querySelector('.content-fill')?.getAttribute('style') ?? 'подложки нет',
  );

  dialogRoot.unmount();
  await paused(60);

  // ===== Редактор: заливка реплики диалога и подложки медиа (п. 1.3, 2 ТЗ) =====

  const shapeSaves = [];
  let shapeContents = [
    {
      id: 'frag-dialog',
      type: 'replica',
      width: 100,
      data: {
        lines: [
          { id: 'line-1', character: 'Клиент', side: 'left', position: 'auto', avatar: '', text: 'Привет' },
          { id: 'line-2', character: 'Менеджер', side: 'right', position: 'auto', avatar: '', text: 'Здравствуйте' },
        ],
        avatarSize: 72,
        bubbleColor: '#DBEAFE',
        borderColor: '',
        borderWidth: 2,
        radius: 16,
        showTail: true,
        tail: 'auto',
        textAlign: 'left',
        notes: [],
        links: [],
      },
    },
    {
      id: 'frag-image',
      type: 'image',
      width: 100,
      data: { url: '/uploads/photo.png', alt: '', caption: '', width: 100, align: 'center' },
    },
  ];

  function MediaEditor() {
    const [contents, setContents] = useState(shapeContents);
    shapeContents = contents;

    return h(
      'div',
      { className: 'media-editor' },
      h(FillGroup),
      h(ContentGrid, {
        contents,
        canEdit: true,
        onSaveContent: (contentId, data) => {
          shapeSaves.push({ contentId, data });
          setContents((current) => current.map((item) => (item.id === contentId ? { ...item, data } : item)));
          return Promise.resolve({ ok: true });
        },
      }),
    );
  }

  const shapeHost = document.createElement('div');
  document.body.append(shapeHost);
  const shapeRoot = createRoot(shapeHost);
  shapeRoot.render(h(MediaEditor));
  await waitFor(() => Boolean(shapeHost.querySelector('.dialog-line')));
  await waitFor(() => Boolean(shapeHost.querySelector('.content-card[data-content-id="frag-image"] input')));

  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const shapeButton = shapeHost.querySelector('.toolbar-fill');
  const lineOf = (index) => shapeHost.querySelectorAll('.dialog-line')[index];
  const cardOfShape = (id) => shapeHost.querySelector(`.content-card[data-content-id="${id}"]`);

  check(
    'диалог (редактор): палитры «Цвет облака» больше нет — она в «Заливке»',
    !shapeHost.querySelector('.dialog-settings')?.textContent.includes('Цвет облака') &&
      shapeHost.querySelector('.dialog-settings')?.textContent.includes('Хвостик'),
  );

  clickOn(lineOf(1)?.querySelector('.dialog-line__title'));
  await paused(80);
  check(
    'диалог (редактор): клик по реплике — место заливки «диалог»',
    useFillStore.getState().target?.kind === 'dialog' &&
      useFillStore.getState().target?.id === 'dialog:frag-dialog:line-2' &&
      shapeButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );
  check(
    'диалог (редактор): подсказка кнопки — старый цвет облачков',
    shapeButton?.getAttribute('title') === 'Заливка: #DBEAFE',
    shapeButton?.getAttribute('title'),
  );

  shapeButton?.click();
  await paused(100);
  shapeHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const previewBubble = shapeHost.querySelectorAll('.content-dialog__bubble')[1];
  check(
    'диалог (редактор): предпросмотр красит облачко выбранной реплики',
    previewBubble?.style.getPropertyValue('--dialog-bubble-bg') === rgbaOf(paletteColor) &&
      previewBubble?.style.color === contrastOf(paletteColor),
    `${previewBubble?.style.getPropertyValue('--dialog-bubble-bg')} | ${previewBubble?.style.color}`,
  );
  check(
    'диалог (редактор): подсказка кнопки показывает цвет реплики',
    shapeButton?.getAttribute('title') === `Заливка: ${paletteColor}`,
    shapeButton?.getAttribute('title'),
  );

  // Сохранение идёт через автосохранение (700 мс) — ждём, пока данные уйдут
  await paused(900);
  const dialogSave = shapeSaves.filter((item) => item.contentId === 'frag-dialog').at(-1);
  check(
    'диалог (редактор): цвет палитры пишется в заливку реплики, старый цвет сцены стёрт',
    dialogSave?.data?.lines?.[1]?.fill?.color === paletteColor &&
      dialogSave?.data?.lines?.[0]?.fill?.color === '#DBEAFE' &&
      dialogSave?.data?.bubbleColor === '',
    JSON.stringify({
      fills: dialogSave?.data?.lines?.map((line) => line.fill?.color),
      bubble: dialogSave?.data?.bubbleColor,
    }),
  );

  clickOn(lineOf(0)?.querySelector('.dialog-line__title'));
  await paused(80);
  check(
    'диалог (редактор): клик по другой реплике — своя заливка',
    useFillStore.getState().target?.id === 'dialog:frag-dialog:line-1' &&
      shapeButton?.getAttribute('title') === 'Заливка: #DBEAFE',
    `${useFillStore.getState().target?.id} | ${shapeButton?.getAttribute('title')}`,
  );

  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(80);
  check(
    'диалог (редактор): клик мимо снимает цель',
    useFillStore.getState().target === null && shapeButton?.disabled === true,
    JSON.stringify({ target: useFillStore.getState().target, disabled: shapeButton?.disabled }),
  );

  // Медиа: клик по карточке — подложка фрагмента (kind «fragment»)
  clickOn(cardOfShape('frag-image')?.querySelector('.content-card__head'));
  await paused(80);
  check(
    'медиа (редактор): клик по карточке картинки — место заливки «фрагмент»',
    useFillStore.getState().target?.kind === 'fragment' &&
      useFillStore.getState().target?.id === 'fragment:frag-image' &&
      shapeButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );

  if (!shapeHost.querySelector('.tool-fill')) {
    shapeButton?.click();
    await paused(100);
  }
  shapeHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const imageSave = shapeSaves.filter((item) => item.contentId === 'frag-image').at(-1);
  check(
    'медиа (редактор): цвет пишется в data.fill картинки, вокруг — подложка',
    imageSave?.data?.fill?.color === paletteColor &&
      Boolean(cardOfShape('frag-image')?.querySelector('.content-fill.content-fill--media .image-dropzone')),
    JSON.stringify(imageSave?.data?.fill ?? null),
  );

  // Правка поля после выбора цвета не должна терять заливку: форма отдаёт
  // свои данные целиком, поэтому заливка приклеивается заново (ContentEditor)
  const altInput = cardOfShape('frag-image')?.querySelector('input[placeholder="Что изображено на картинке"]');
  setInput(altInput, 'Фото с подложкой');
  await paused(900);
  const afterEdit = shapeSaves.filter((item) => item.contentId === 'frag-image').at(-1);
  check(
    'медиа (редактор): заливка не теряется при правке полей картинки',
    afterEdit?.data?.alt === 'Фото с подложкой' && afterEdit?.data?.fill?.color === paletteColor,
    JSON.stringify({ alt: afterEdit?.data?.alt, fill: afterEdit?.data?.fill ?? null }),
  );

  shapeRoot.unmount();
  await paused(60);

  // ===== Заливка ячеек таблицы (подзадача 8) =====
  // data.cellFills — матрица rows × columns (null — «без заливки»). Кнопка
  // «Заливка» красит одну ячейку, диапазон, строку, столбец или всю таблицу
  // (протяжкой, Shift+стрелки, Ctrl+A — п. 4.6 ТЗ). Формат тот же, что на
  // сервере (server/src/utils/content.js).

  const tableUtils = await vite.ssrLoadModule('/src/utils/table.js');
  const tableColor = '#8B2332';
  const tableData = {
    columns: 2,
    rows: 2,
    headerRow: true,
    cells: [
      [paragraph('Шаг'), paragraph('Срок')],
      [paragraph('Первый'), paragraph('1 день')],
    ],
  };
  const plainTable = tableUtils.normalizeTableData(tableData);
  check(
    'таблица: без заливки матрица cellFills пустая',
    plainTable.cellFills.length === 2 && plainTable.cellFills.every((row) => row.every((cell) => cell === null)),
    JSON.stringify(plainTable.cellFills),
  );
  const rowFill = tableUtils.applyRectFill(plainTable, { top: 1, left: 0, bottom: 1, right: 1 }, { color: tableColor });
  check(
    'таблица: протяжка по строке красит всю строку',
    rowFill.cellFills[1].every((cell) => cell?.color === tableColor) &&
      rowFill.cellFills[0].every((cell) => cell === null),
    JSON.stringify(rowFill.cellFills),
  );

  // Просмотр: заливка ячейки и контрастный текст (п. 2, 5.2 ТЗ)
  const tableViewHost = document.createElement('div');
  document.body.append(tableViewHost);
  const tableViewRoot = createRoot(tableViewHost);
  const renderTableView = async (content) => {
    tableViewRoot.render(h(ContentRenderer, { content }));
    await paused(80);
    return tableViewHost;
  };

  await renderTableView({
    id: 'view-table-fill',
    type: 'table',
    data: {
      ...tableData,
      cellFills: [
        [{ color: tableColor }, null],
        [null, { color: '#FEF3C7' }],
      ],
    },
  });
  const viewCells = [...tableViewHost.querySelectorAll('.content-table th, .content-table td')];
  check(
    'таблица (чтение): заливка ячейки — фон и контрастный текст',
    viewCells[0]?.classList.contains('content-table__cell--fill') &&
      String(viewCells[0].getAttribute('style') ?? '').includes(rgbOf(tableColor)) &&
      viewCells[0].style.color === contrastOf(tableColor) &&
      viewCells[3]?.classList.contains('content-table__cell--fill') &&
      String(viewCells[3].getAttribute('style') ?? '').includes(rgbOf('#FEF3C7')),
    `${viewCells[0]?.getAttribute('style') ?? 'стиля нет'} | ${viewCells[3]?.getAttribute('style') ?? 'стиля нет'}`,
  );
  check(
    'таблица (чтение): ячейка без заливки — фон темы',
    !viewCells[1]?.classList.contains('content-table__cell--fill') && !viewCells[1]?.getAttribute('style'),
    viewCells[1]?.getAttribute('style') ?? 'стиля нет',
  );

  // Объединённая ячейка красит весь свой диапазон (как в редакторе)
  await renderTableView({
    id: 'view-table-merged-fill',
    type: 'table',
    data: {
      ...tableData,
      merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }],
      cellFills: [
        [{ color: tableColor }, null],
        [null, null],
      ],
    },
  });
  const mergedFilledCell = tableViewHost.querySelector('.content-table th[colspan]');
  check(
    'таблица (чтение): заливка объединённой ячейки на весь диапазон',
    Boolean(mergedFilledCell?.classList.contains('content-table__cell--fill')) &&
      String(mergedFilledCell?.getAttribute('style') ?? '').includes(rgbOf(tableColor)),
    mergedFilledCell?.getAttribute('style') ?? 'объединённой ячейки нет',
  );

  // Тёмная тема: заливка ячейки затемняется, оттенок сохраняется (п. 5.3 ТЗ)
  useThemeStore.setState({
    themes: [
      {
        id: 't-dark',
        name: 'Тёмная',
        colors: { ...themes.DEFAULT_THEME_COLORS, background: '#111827' },
        isGlobal: true,
        isActive: true,
      },
    ],
    activeThemeId: 't-dark',
    defaultThemeId: 't-dark',
  });
  await renderTableView({
    id: 'view-table-dark-fill',
    type: 'table',
    data: {
      ...tableData,
      cellFills: [
        [{ color: tableColor }, null],
        [null, null],
      ],
    },
  });
  const darkCell = tableViewHost.querySelector('.content-table th');
  const darkHex = fill.darkenFill({ color: tableColor }).color;
  check(
    'таблица (чтение): в тёмной теме заливка ячейки затемняется',
    darkHex !== tableColor &&
      String(darkCell?.getAttribute('style') ?? '').includes(rgbOf(darkHex)) &&
      darkCell?.style.color === rgbOf(fill.fillTextColor({ color: tableColor }, { dark: true })),
    `${darkCell?.getAttribute('style') ?? 'стиля нет'} | ждём ${rgbOf(darkHex)}`,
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

  tableViewRoot.unmount();
  await paused(60);

  // ===== Таблица в редакторе: выделенные ячейки — место заливки =====

  const tableSaves = [];
  let tableContents = [
    {
      id: 'frag-table',
      type: 'table',
      width: 100,
      data: { ...tableData, merges: [], cellFills: tableUtils.emptyCellFills(2, 2) },
    },
  ];

  function TableFillEditor() {
    const [contents, setContents] = useState(tableContents);
    tableContents = contents;

    return h(
      'div',
      { className: 'table-fill-editor' },
      h(FillGroup),
      h(ContentGrid, {
        contents,
        canEdit: true,
        onSaveContent: (contentId, data) => {
          tableSaves.push({ contentId, data });
          setContents((current) => current.map((item) => (item.id === contentId ? { ...item, data } : item)));
          return Promise.resolve({ ok: true });
        },
      }),
    );
  }

  const tableHost = document.createElement('div');
  document.body.append(tableHost);
  const tableRoot = createRoot(tableHost);
  tableRoot.render(h(TableFillEditor));
  await waitFor(() => Boolean(tableHost.querySelector('.table-editor td.table-editor__cell')));
  await waitFor(() => Boolean(tableHost.querySelector('.toolbar-fill')));

  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const tableButton = tableHost.querySelector('.toolbar-fill');
  const tableGridEl = () => tableHost.querySelector('.table-editor');
  const tableCellEls = () => [...tableHost.querySelectorAll('.table-editor td.table-editor__cell')];
  const tableMouse = (node, type) =>
    node?.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0 }));
  // Как в браузере: нажатие на ячейку — сначала pointerdown, затем mousedown
  const tapCell = (node) => {
    tableMouse(node, 'pointerdown');
    tableMouse(node, 'mousedown');
  };
  const openTablePalette = async () => {
    if (!tableHost.querySelector('.tool-fill')) {
      tableButton?.click();
      await paused(100);
    }
  };

  tapCell(tableCellEls()[0]);
  await paused(40);
  check(
    'таблица (редактор): клик по ячейке — место заливки «таблица»',
    useFillStore.getState().target?.kind === 'table' &&
      useFillStore.getState().target?.id === 'table:frag-table' &&
      tableButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );
  check(
    'таблица (редактор): подсказка кнопки у пустой ячейки — «без заливки»',
    tableButton?.getAttribute('title') === 'Заливка: без заливки',
    tableButton?.getAttribute('title'),
  );

  // Одиночный клик открывает ввод в ячейке, но без выделенных слов заливка
  // остаётся у самой ячейки (п. 4.6 ТЗ), а не у текста внутри неё
  tableMouse(tableGridEl(), 'mouseup');
  await paused(250);
  check(
    'таблица (редактор): ячейка открыта для ввода, заливка — по-прежнему у ячейки',
    Boolean(tableHost.querySelector('.table-editor .tiptap')) &&
      useFillStore.getState().target?.id === 'table:frag-table' &&
      useFillStore.getState().target?.kind === 'table',
    JSON.stringify({
      id: useFillStore.getState().target?.id,
      kind: useFillStore.getState().target?.kind,
      editor: Boolean(tableHost.querySelector('.table-editor .tiptap')),
    }),
  );

  await openTablePalette();
  tableHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const filledCell = tableCellEls()[0];
  check(
    'таблица (редактор): заливка ячейки — фон и контрастный текст',
    filledCell?.classList.contains('is-filled') &&
      String(filledCell.getAttribute('style') ?? '').includes(rgbOf(paletteColor)) &&
      filledCell.style.color === contrastOf(paletteColor),
    `${filledCell?.getAttribute('style') ?? 'стиля нет'} | ${filledCell?.className}`,
  );
  check(
    'таблица (редактор): подсказка кнопки показывает цвет ячейки',
    tableButton?.getAttribute('title') === `Заливка: ${paletteColor}`,
    tableButton?.getAttribute('title'),
  );

  await paused(900);
  const cellSave = tableSaves.filter((item) => item.contentId === 'frag-table').at(-1);
  check(
    'таблица (редактор): цвет пишется в data.cellFills ячейки, соседние пустые',
    cellSave?.data?.cellFills?.[0]?.[0]?.color === paletteColor &&
      cellSave?.data?.cellFills?.[0]?.[1] === null &&
      cellSave?.data?.cellFills?.[1]?.[0] === null,
    JSON.stringify(cellSave?.data?.cellFills ?? null),
  );

  // Протяжка мышью: от ячейки (2,1) к (2,2) — выделяется диапазон (п. 4.6 ТЗ)
  tableGridEl()?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await paused(80);
  tapCell(tableCellEls()[2]);
  tableMouse(tableCellEls()[3], 'mouseover');
  tableMouse(tableGridEl(), 'mouseup');
  await paused(80);
  check(
    'таблица (редактор): протяжка мышью выделяет диапазон',
    tableCellEls().filter((cell) => cell.classList.contains('is-selected')).length === 2 &&
      useFillStore.getState().target?.kind === 'table',
    JSON.stringify(tableCellEls().map((cell) => cell.className)),
  );

  const tableSystemColor = fill.FILL_SYSTEM_COLORS[0].value;
  await openTablePalette();
  tableHost.querySelector('.tool-fill__system .tool-colors__swatch')?.click();
  await paused(150);
  check(
    'таблица (редактор): протянутый диапазон красится целиком',
    [2, 3].every((index) => {
      const cell = tableCellEls()[index];
      return (
        cell?.classList.contains('is-filled') &&
        String(cell.getAttribute('style') ?? '').includes(rgbOf(tableSystemColor))
      );
    }) && String(tableCellEls()[0]?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    tableCellEls()
      .map((cell) => cell.getAttribute('style') ?? '-')
      .join(' | '),
  );

  // Вся таблица: Ctrl+A на сетке — заливка ложится на все ячейки (п. 4.6 ТЗ)
  tableGridEl()?.focus();
  tableGridEl()?.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await paused(80);
  check(
    'таблица (редактор): Ctrl+A выделяет всю таблицу',
    tableCellEls().filter((cell) => cell.classList.contains('is-selected')).length === 4,
    JSON.stringify(tableCellEls().map((cell) => cell.classList.contains('is-selected'))),
  );

  await openTablePalette();
  tableHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);
  await paused(900);
  const wholeTableSave = tableSaves.filter((item) => item.contentId === 'frag-table').at(-1);
  check(
    'таблица (редактор): вся таблица залита и сохранена',
    tableCellEls().every((cell) => cell.classList.contains('is-filled')) &&
      wholeTableSave?.data?.cellFills?.every((row) => row.every((cell) => cell?.color === paletteColor)),
    JSON.stringify(wholeTableSave?.data?.cellFills ?? null),
  );

  // «Без заливки» снимает фон выделенных ячеек (п. 4.3 ТЗ) и закрывает палитру
  await openTablePalette();
  tableHost.querySelector('.tool-fill .tool-menu__item')?.click();
  await paused(150);
  await paused(900);
  const clearedTableSave = tableSaves.filter((item) => item.contentId === 'frag-table').at(-1);
  check(
    'таблица (редактор): «Без заливки» снимает фон ячеек',
    !tableHost.querySelector('.tool-fill') &&
      tableCellEls().every((cell) => !cell.classList.contains('is-filled')) &&
      clearedTableSave?.data?.cellFills?.every((row) => row.every((cell) => cell === null)),
    JSON.stringify(clearedTableSave?.data?.cellFills ?? null),
  );

  // Клик мимо таблицы снимает цель — кнопка снова неактивна (п. 1.4 ТЗ)
  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(80);
  check(
    'таблица (редактор): клик мимо снимает цель, кнопка неактивна',
    useFillStore.getState().target === null && tableButton?.disabled === true,
    JSON.stringify({ target: useFillStore.getState().target, disabled: tableButton?.disabled }),
  );

  tableRoot.unmount();
  await paused(60);

  // ===== Заголовки: карточка памятки, слайд, термин (подзадача 9) =====
  // Заголовок — такое же место заливки, как фрагмент (п. 2 ТЗ): фон заголовка
  // лежит в titleFill (новые колонки БД), клик по заголовку делает его целью
  // кнопки «Заливка», а выделенные слова в заголовке красит метка fill.

  const { default: MemoCard } = await vite.ssrLoadModule('/src/components/memo/MemoCard.jsx');
  const { default: MemoSlide } = await vite.ssrLoadModule('/src/components/memo/MemoSlide.jsx');
  const { default: TermCard } = await vite.ssrLoadModule('/src/components/glossary/TermCard.jsx');

  // --- Карточка памятки: заголовок ---

  const titleSaves = [];
  const memoCellFixture = {
    id: 'cell-1',
    title: 'Показатели',
    titleDoc: null,
    titleFill: null,
    body: { version: 2, contents: [] },
  };

  function MemoCardTitleEditor() {
    const [cell, setCell] = useState(memoCellFixture);

    return h(
      'div',
      { className: 'memo-title-editor' },
      h(FillGroup),
      h(MemoCard, {
        cell,
        canEdit: true,
        onSave: (cellId, patch) => {
          titleSaves.push({ cellId, patch });
          setCell((current) => ({ ...current, ...patch }));
          return Promise.resolve({ ok: true });
        },
        onDelete: () => {},
      }),
    );
  }

  const titleHost = document.createElement('div');
  document.body.append(titleHost);
  const titleRoot = createRoot(titleHost);
  titleRoot.render(h(MemoCardTitleEditor));
  await waitFor(() => Boolean(titleHost.querySelector('.memo-card__title-editor')));
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const titleButton = titleHost.querySelector('.toolbar-fill');
  const memoTitleBox = () => titleHost.querySelector('.memo-card__input');

  check('заголовок: пока ничего не выбрано — кнопка заливки неактивна', titleButton?.disabled === true);

  clickOn(memoTitleBox());
  await paused(80);
  check(
    'заголовок: клик по заголовку карточки памятки — место заливки «заголовок»',
    useFillStore.getState().target?.kind === 'title' &&
      useFillStore.getState().target?.id === 'memo-card-title:cell-1' &&
      titleButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );
  check(
    'заголовок: подсказка кнопки у пустого заголовка — «без заливки»',
    titleButton?.getAttribute('title') === 'Заливка: без заливки',
    titleButton?.getAttribute('title'),
  );

  titleButton?.click();
  await paused(100);
  titleHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  check(
    'заголовок: выбранный цвет красит фон заголовка карточки',
    memoTitleBox()?.classList.contains('memo-card__input--fill') &&
      String(memoTitleBox()?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)) &&
      memoTitleBox()?.style.color === contrastOf(paletteColor),
    `${memoTitleBox()?.getAttribute('style') ?? 'стиля нет'} | ${memoTitleBox()?.className}`,
  );
  check(
    'заголовок: подсказка кнопки показывает цвет заголовка',
    titleButton?.getAttribute('title') === `Заливка: ${paletteColor}`,
    titleButton?.getAttribute('title'),
  );

  await paused(900);
  const titleFillSave = titleSaves.filter((item) => item.cellId === 'cell-1').at(-1);
  check(
    'заголовок: цвет заголовка пишется в titleFill карточки',
    titleFillSave?.patch?.titleFill?.color === paletteColor && titleFillSave?.patch?.title === 'Показатели',
    JSON.stringify(titleFillSave?.patch?.titleFill ?? null),
  );

  // Курсор в заголовке без выделенных слов — заливка по-прежнему про фон
  // заголовка: метка fill на схлопнутом курсоре ничего не закрашивает
  const memoTitleEditor = useEditorStore.getState().activeEditor;
  memoTitleEditor?.view.dom.dispatchEvent(new dom.window.Event('focus'));
  await paused(120);
  check(
    'заголовок: курсор в тексте заголовка без выделения — цель «заголовок»',
    useFillStore.getState().target?.kind === 'title' &&
      useFillStore.getState().target?.id === 'memo-card-title:cell-1',
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );

  // Выделили слова в заголовке — заливка красит их меткой fill (п. 1.3 ТЗ),
  // а фон заголовка остаётся прежним
  memoTitleEditor?.commands.setTextSelection({ from: 1, to: 4 });
  await paused(120);
  check(
    'заголовок: выделены слова в заголовке — цель «текст»',
    useFillStore.getState().target?.kind === 'text',
    JSON.stringify({ kind: useFillStore.getState().target?.kind }),
  );

  if (!titleHost.querySelector('.tool-fill')) {
    titleButton?.click();
    await paused(100);
  }
  titleHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);

  const titleWordMarks = (memoTitleEditor?.getJSON().content ?? [])
    .flatMap((node) => node.content ?? [])
    .flatMap((node) => node.marks ?? []);
  check(
    'заголовок: выделенные слова заголовка залиты меткой, фон заголовка не тронут',
    titleWordMarks.some((mark) => mark.type === 'fill' && mark.attrs?.color === paletteColor) &&
      String(memoTitleBox()?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    JSON.stringify(titleWordMarks),
  );

  // Клик мимо заголовка снимает цель — кнопка снова неактивна (п. 1.4 ТЗ).
  // В браузере клик мимо сначала снимает фокус с поля (blur), потом приходит
  // pointerdown; jsdom сам blur не посылает, поэтому шлём его руками.
  memoTitleEditor?.view.dom.dispatchEvent(new dom.window.Event('blur'));
  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await paused(120);
  check(
    'заголовок: клик мимо снимает цель, кнопка неактивна',
    useFillStore.getState().target === null && titleButton?.disabled === true,
    JSON.stringify({ target: useFillStore.getState().target, disabled: titleButton?.disabled }),
  );

  titleRoot.unmount();
  await paused(60);

  // --- Карточка памятки в чтении: фон заголовка из titleFill ---

  const viewTitleHost = document.createElement('div');
  document.body.append(viewTitleHost);
  const viewTitleRoot = createRoot(viewTitleHost);
  viewTitleRoot.render(
    h(MemoCard, {
      cell: { ...memoCellFixture, titleFill: { color: paletteColor } },
      canEdit: false,
      onSave: () => Promise.resolve({ ok: true }),
      onDelete: () => {},
    }),
  );
  await paused(120);

  const viewMemoTitle = viewTitleHost.querySelector('.memo-card__title');
  check(
    'заголовок: в чтении фон заголовка карточки памятки сохраняется',
    viewMemoTitle?.classList.contains('memo-title--fill') &&
      String(viewMemoTitle?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    `${viewMemoTitle?.getAttribute('style') ?? 'стиля нет'} | ${viewMemoTitle?.className}`,
  );

  viewTitleRoot.unmount();
  await paused(60);

  // --- Слайд памятки: заголовок ---

  const slideTitleSaves = [];
  const memoSlideFixture = {
    id: 'memo-slide-1',
    blockId: 'block-memo',
    title: 'Слайд памятки',
    titleFill: null,
    cells: [],
  };

  function MemoSlideTitleEditor({ canEdit = true, slide: initialSlide }) {
    const [slide, setSlide] = useState(initialSlide ?? memoSlideFixture);

    return h(
      'div',
      { className: 'memo-slide-title-editor' },
      canEdit ? h(FillGroup) : null,
      h(MemoSlide, {
        slide,
        index: 0,
        canEdit,
        onSaveSlide: (slideId, patch) => {
          slideTitleSaves.push({ slideId, patch });
          setSlide((current) => ({ ...current, ...patch }));
          return Promise.resolve({ ok: true });
        },
        onAddCard: () => {},
        onSaveCell: () => {},
        onDeleteCell: () => {},
        onReorderCells: () => {},
      }),
    );
  }

  const memoSlideHost = document.createElement('div');
  document.body.append(memoSlideHost);
  const memoSlideRoot = createRoot(memoSlideHost);
  memoSlideRoot.render(h(MemoSlideTitleEditor));
  await waitFor(() => Boolean(memoSlideHost.querySelector('.slide-head__title')));
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const memoSlideButton = memoSlideHost.querySelector('.toolbar-fill');
  const memoSlideInput = () => memoSlideHost.querySelector('input.slide-head__title');

  memoSlideInput()?.focus();
  await paused(80);
  check(
    'заголовок: фокус в названии слайда памятки — место заливки «заголовок»',
    useFillStore.getState().target?.kind === 'title' &&
      useFillStore.getState().target?.id === 'memo-slide-title:memo-slide-1' &&
      memoSlideButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );

  memoSlideButton?.click();
  await paused(100);
  memoSlideHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  // Название слайда сохраняется автосохранением (700 мс) — ждём отправку
  await paused(900);

  check(
    'заголовок: выбранный цвет красит фон названия слайда памятки',
    String(memoSlideInput()?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    memoSlideInput()?.getAttribute('style') ?? 'стиля нет',
  );
  const memoSlideSave = slideTitleSaves.filter((item) => item.slideId === 'memo-slide-1').at(-1);
  check(
    'заголовок: цвет названия слайда памятки пишется в titleFill слайда',
    memoSlideSave?.patch?.titleFill?.color === paletteColor && memoSlideSave?.patch?.title === 'Слайд памятки',
    JSON.stringify(memoSlideSave?.patch ?? null),
  );

  memoSlideRoot.unmount();
  await paused(60);

  // Слайд памятки в чтении: фон заголовка из titleFill
  const memoSlideViewHost = document.createElement('div');
  document.body.append(memoSlideViewHost);
  const memoSlideViewRoot = createRoot(memoSlideViewHost);
  memoSlideViewRoot.render(
    h(MemoSlideTitleEditor, {
      canEdit: false,
      slide: { ...memoSlideFixture, titleFill: { color: paletteColor } },
    }),
  );
  await paused(120);

  const memoSlideHeading = memoSlideViewHost.querySelector('h2.slide-head__title');
  check(
    'заголовок: в чтении фон названия слайда памятки сохраняется',
    String(memoSlideHeading?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    memoSlideHeading?.getAttribute('style') ?? 'стиля нет',
  );

  memoSlideViewRoot.unmount();
  await paused(60);

  // --- Термин глоссария: заголовок ---

  const termSaves = [];
  const termFixture = {
    id: 'term-1',
    term: 'Выручка',
    titleDoc: null,
    titleFill: null,
    definition: { version: 2, contents: [] },
    related: [],
  };

  function TermCardTitleEditor() {
    const [term, setTerm] = useState(termFixture);

    return h(
      'div',
      { className: 'term-title-editor' },
      h(FillGroup),
      h(TermCard, {
        term,
        canEdit: true,
        onSave: (termId, patch) => {
          termSaves.push({ termId, patch });
          setTerm((current) => ({ ...current, ...patch }));
          return Promise.resolve({ ok: true });
        },
        onDelete: () => {},
        related: [],
        sections: [],
        onSelectRelated: () => {},
      }),
    );
  }

  const termTitleHost = document.createElement('div');
  document.body.append(termTitleHost);
  const termTitleRoot = createRoot(termTitleHost);
  termTitleRoot.render(h(TermCardTitleEditor));
  await waitFor(() => Boolean(termTitleHost.querySelector('.term-card__title-editor')));
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const termButton = termTitleHost.querySelector('.toolbar-fill');
  const termTitleBox = () => termTitleHost.querySelector('.term-card__input');

  clickOn(termTitleBox());
  await paused(80);
  check(
    'заголовок: клик по названию термина — место заливки «заголовок»',
    useFillStore.getState().target?.kind === 'title' &&
      useFillStore.getState().target?.id === 'term-title:term-1' &&
      termButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );

  termButton?.click();
  await paused(100);
  termTitleHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(150);
  await paused(900);

  const termFillSave = termSaves.filter((item) => item.termId === 'term-1').at(-1);
  check(
    'заголовок: цвет названия термина пишется в titleFill и красит фон',
    termFillSave?.patch?.titleFill?.color === paletteColor &&
      termTitleBox()?.classList.contains('term-card__input--fill') &&
      String(termTitleBox()?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    JSON.stringify(termFillSave?.patch?.titleFill ?? null),
  );

  termTitleRoot.unmount();
  await paused(60);

  // Термин в чтении: фон названия из titleFill
  const termViewHost = document.createElement('div');
  document.body.append(termViewHost);
  const termViewRoot = createRoot(termViewHost);
  termViewRoot.render(
    h(TermCard, {
      term: { ...termFixture, titleFill: { color: paletteColor } },
      canEdit: false,
      onSave: () => Promise.resolve({ ok: true }),
      onDelete: () => {},
      related: [],
      sections: [],
      onSelectRelated: () => {},
    }),
  );
  await paused(120);

  const termViewTitle = termViewHost.querySelector('.term-card__title');
  check(
    'заголовок: в чтении фон названия термина сохраняется',
    termViewTitle?.classList.contains('memo-title--fill') &&
      String(termViewTitle?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    `${termViewTitle?.getAttribute('style') ?? 'стиля нет'} | ${termViewTitle?.className}`,
  );

  termViewRoot.unmount();
  await paused(60);

  // --- Слайд теории: заголовок (настоящий TheoryBlock с панелью) ---

  const { default: TheoryBlock } = await vite.ssrLoadModule('/src/components/editor/TheoryBlock.jsx');
  const { useAuthStore } = await vite.ssrLoadModule('/src/store/authStore.js');
  const { useContentStore } = await vite.ssrLoadModule('/src/store/contentStore.js');
  const { useUiStore } = await vite.ssrLoadModule('/src/store/uiStore.js');

  const theorySaves = [];

  useAuthStore.setState({ isEditor: true, isAuthenticated: true, user: { id: 'u1', login: 'admin', role: 'admin' } });
  useUiStore.setState({ uiMode: 'edit' });
  useContentStore.setState({
    // Эффект загрузки не должен ходить в сеть во время проверки
    fetchSlides: async () => [],
    blockId: 'block-1',
    activeSlideId: 'slide-1',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-1',
        blockId: 'block-1',
        title: 'Введение',
        titleFill: null,
        order: 0,
        contentCount: 0,
        contents: [],
      },
    ],
    updateSlide: async (slideId, patch) => {
      const body = typeof patch === 'string' ? { title: patch } : patch;
      theorySaves.push({ slideId, patch: body });

      const slides = useContentStore
        .getState()
        .slides.map((slide) => (slide.id === slideId ? { ...slide, ...body } : slide));
      useContentStore.setState({ slides });
      return { ok: true, slide: slides.find((slide) => slide.id === slideId) };
    },
  });
  useFillStore.setState({ target: null, last: fill.FILL_DEFAULT });

  const theoryHost = document.createElement('div');
  document.body.append(theoryHost);
  const theoryRoot = createRoot(theoryHost);
  theoryRoot.render(h(TheoryBlock, { block: { id: 'block-1', type: 'theory', title: 'Теория', contentCount: 0 } }));
  await waitFor(() => Boolean(theoryHost.querySelector('input.slide-head__title')));

  const theoryButton = theoryHost.querySelector('.toolbar-fill');
  const theoryTitleInput = () => theoryHost.querySelector('input.slide-head__title');

  theoryTitleInput()?.focus();
  await paused(80);
  check(
    'заголовок: фокус в названии слайда теории — место заливки «заголовок»',
    useFillStore.getState().target?.kind === 'title' &&
      useFillStore.getState().target?.id === 'slide-title:slide-1' &&
      theoryButton?.disabled === false,
    JSON.stringify({ id: useFillStore.getState().target?.id, kind: useFillStore.getState().target?.kind }),
  );

  theoryButton?.click();
  await paused(100);
  theoryHost.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  await paused(250);

  check(
    'заголовок: выбранный цвет красит фон названия слайда теории',
    String(theoryTitleInput()?.getAttribute('style') ?? '').includes(rgbOf(paletteColor)),
    theoryTitleInput()?.getAttribute('style') ?? 'стиля нет',
  );
  const theorySave = theorySaves.filter((item) => item.slideId === 'slide-1').at(-1);
  check(
    'заголовок: цвет названия слайда теории пишется в titleFill слайда',
    theorySave?.patch?.titleFill?.color === paletteColor,
    JSON.stringify(theorySave?.patch ?? null),
  );

  // Чтение: тот же фон заголовка по данным слайда
  useUiStore.setState({ uiMode: 'read' });
  await paused(120);
  check(
    'заголовок: в чтении фон названия слайда теории сохраняется',
    String(theoryHost.querySelector('h2.slide-head__title')?.getAttribute('style') ?? '').includes(
      rgbOf(paletteColor),
    ),
    theoryHost.querySelector('h2.slide-head__title')?.getAttribute('style') ?? 'стиля нет',
  );

  theoryRoot.unmount();
  await paused(60);

  viewRoot.unmount();
  await paused(60);

  // ===== Печать, чтение и тёмная тема (подзадача 10) =====
  // Печать (п. 5.1 ТЗ): заливка печатается своим фоном и контрастным цветом
  // текста. Лист белый, поэтому тёмная тема приложения её не затемняет.
  // Чтение (п. 5.2 ТЗ): заливка видна так же, как в редакторе.

  const { default: PrintCoursePage } = await vite.ssrLoadModule('/src/pages/PrintCoursePage.jsx');
  const { usePrintStore } = await vite.ssrLoadModule('/src/store/printStore.js');
  const { MemoryRouter, Route, Routes } = await import('react-router-dom');

  const printFillColor = '#FEF3C7';
  const printTitleColor = '#8B2332';
  const printCellColor = '#DBEAFE';
  const printDarkFill = fill.darkenFill({ color: printFillColor }).color;

  const printFillCourse = {
    id: 'print-fill-course',
    title: 'Печать с заливкой',
    description: '',
    updatedAt: '2026-12-22T10:00:00.000Z',
    blocks: [
      {
        id: 'pf-theory',
        type: 'theory',
        title: 'Теория',
        description: '',
        coverImage: '',
        slides: [
          {
            id: 'pf-slide',
            title: 'Слайд с заливкой',
            order: 0,
            titleFill: { color: printTitleColor },
            contents: [
              {
                id: 'pf-text',
                type: 'text',
                width: 100,
                dataVersion: 1,
                data: { ...paragraph('Текст с заливкой'), fill: { color: printFillColor } },
              },
              {
                id: 'pf-important',
                type: 'important',
                width: 100,
                dataVersion: 1,
                data: {
                  ...paragraph('Важное с заливкой'),
                  fill: { color: printFillColor },
                  important: { borderColor: '', borderWidth: 2, radius: 8 },
                },
              },
              {
                id: 'pf-image',
                type: 'image',
                width: 100,
                dataVersion: 1,
                data: { url: '/uploads/pf-image.png', caption: '', fill: { color: printFillColor } },
              },
              {
                id: 'pf-table',
                type: 'table',
                width: 100,
                dataVersion: 1,
                data: {
                  columns: 1,
                  rows: 1,
                  cells: [['Ячейка']],
                  headerRow: true,
                  cellFills: [[{ color: printCellColor }]],
                },
              },
            ],
          },
        ],
      },
      {
        id: 'pf-memo',
        type: 'memo',
        title: 'Памятка',
        description: '',
        coverImage: '',
        memoSlides: [
          {
            id: 'pf-memo-slide',
            title: 'Слайд памятки',
            titleFill: { color: printFillColor },
            cells: [
              {
                id: 'pf-cell',
                title: 'Карточка',
                titleDoc: null,
                titleFill: { color: printFillColor },
                body: paragraph('Тело карточки'),
              },
            ],
          },
        ],
      },
      {
        id: 'pf-glossary',
        type: 'glossary',
        title: 'Глоссарий',
        description: '',
        coverImage: '',
        glossarySections: [
          {
            id: 'pf-section',
            title: 'Термины',
            order: 0,
            terms: [
              {
                id: 'pf-term',
                term: 'Термин',
                titleDoc: null,
                titleFill: { color: printTitleColor },
                definition: paragraph('Определение'),
                related: [],
                order: 0,
              },
            ],
          },
        ],
      },
    ],
  };

  usePrintStore.setState({
    course: printFillCourse,
    generatedAt: '2026-12-22T10:00:00.000Z',
    loading: false,
    loaded: true,
    error: null,
    notFound: false,
    showAnswers: true,
    // Эффект загрузки не должен ходить в сеть во время проверки
    fetchPrintCourse: async () => ({ ok: true }),
  });

  const printHost = document.createElement('div');
  document.body.append(printHost);
  const printRoot = createRoot(printHost);
  const renderPrint = async () => {
    printRoot.render(
      h(
        MemoryRouter,
        { initialEntries: ['/course/print-fill-course/print'] },
        h(Routes, null, h(Route, { path: '/course/:courseId/print', element: h(PrintCoursePage) })),
      ),
    );
    await paused(150);
    return printHost;
  };

  await renderPrint();

  const printTextPlate = printHost.querySelector('.print-doc .content-fill:not(.content-fill--media)');
  const printTextStyle = String(printTextPlate?.getAttribute('style') ?? '');
  check(
    'печать: плашка фрагмента — фон и контрастный текст',
    Boolean(printTextPlate) &&
      printTextStyle.includes(rgbOf(printFillColor)) &&
      printTextPlate.style.color === contrastOf(printFillColor),
    printTextStyle,
  );

  const printMediaPlate = printHost.querySelector('.print-doc .content-fill--media');
  check(
    'печать: подложка картинки — фон заливки',
    Boolean(printMediaPlate) && String(printMediaPlate.getAttribute('style') ?? '').includes(rgbOf(printFillColor)),
    printMediaPlate?.getAttribute('style') ?? 'подложки нет',
  );

  const printImportant = printHost.querySelector('.print-doc .content-important');
  check(
    'печать: «Важное» — фон из заливки',
    String(printImportant?.getAttribute('style') ?? '').includes(rgbOf(printFillColor)),
    printImportant?.getAttribute('style') ?? 'блока нет',
  );

  const printCell = printHost.querySelector('.print-doc .content-table__cell--fill');
  check(
    'печать: заливка ячейки таблицы',
    Boolean(printCell) &&
      String(printCell.getAttribute('style') ?? '').includes(rgbOf(printCellColor)) &&
      printCell.style.color === contrastOf(printCellColor),
    printCell?.getAttribute('style') ?? 'ячейки нет',
  );

  const printSlideTitle = printHost.querySelector('.print-doc .print-slide__title');
  check(
    'печать: заливка заголовка слайда теории',
    Boolean(printSlideTitle) &&
      String(printSlideTitle.getAttribute('style') ?? '').includes(rgbOf(printTitleColor)) &&
      printSlideTitle.style.color === contrastOf(printTitleColor),
    printSlideTitle?.getAttribute('style') ?? 'заголовка нет',
  );

  const printMemoTitle = printHost.querySelector('.print-doc .print-memo__title');
  const printCardTitle = printHost.querySelector('.print-doc .print-memo__card-title.memo-title--fill');
  const printTermTitle = printHost.querySelector('.print-doc .print-glossary__term.memo-title--fill');
  check(
    'печать: заливка заголовков памятки и термина',
    Boolean(printMemoTitle) &&
      String(printMemoTitle.getAttribute('style') ?? '').includes(rgbOf(printFillColor)) &&
      Boolean(printCardTitle) &&
      String(printCardTitle.getAttribute('style') ?? '').includes(rgbOf(printFillColor)) &&
      Boolean(printTermTitle) &&
      String(printTermTitle.getAttribute('style') ?? '').includes(rgbOf(printTitleColor)),
    `${printMemoTitle?.getAttribute('style') ?? '—'} | ${printCardTitle?.getAttribute('style') ?? '—'} | ${
      printTermTitle?.getAttribute('style') ?? '—'
    }`,
  );

  // Тёмная тема приложения: на белом листе заливка остаётся авторской (п. 5.1 ТЗ)
  useThemeStore.setState({
    themes: [
      {
        id: 't-dark',
        name: 'Тёмная',
        colors: { ...themes.DEFAULT_THEME_COLORS, background: '#111827' },
        isGlobal: true,
        isActive: true,
      },
    ],
    activeThemeId: 't-dark',
    defaultThemeId: 't-dark',
  });
  await renderPrint();

  const printDarkStyle = String(
    printHost.querySelector('.print-doc .content-fill')?.getAttribute('style') ?? '',
  );
  const printDarkTitle = String(
    printHost.querySelector('.print-doc .print-slide__title')?.getAttribute('style') ?? '',
  );
  check(
    'печать: в тёмной теме заливка не затемняется — лист белый',
    printDarkStyle.includes(rgbOf(printFillColor)) &&
      !printDarkStyle.includes(rgbOf(printDarkFill)) &&
      printDarkTitle.includes(rgbOf(printTitleColor)),
    `${printDarkStyle} | ${printDarkTitle}`,
  );

  // Чтение в тёмной теме: заливка фрагмента затемняется, оттенок сохраняется (п. 5.3 ТЗ)
  const darkReadHost = document.createElement('div');
  document.body.append(darkReadHost);
  const darkReadRoot = createRoot(darkReadHost);
  darkReadRoot.render(
    h(ContentRenderer, {
      content: { id: 'dark-text', type: 'text', data: { ...paragraph('Текст'), fill: { color: printFillColor } } },
    }),
  );
  await paused(100);
  const darkReadStyle = String(darkReadHost.querySelector('.content-fill')?.getAttribute('style') ?? '');
  check(
    'чтение: в тёмной теме заливка фрагмента затемняется',
    darkReadStyle.includes(rgbOf(printDarkFill)) &&
      darkReadStyle.includes(rgbOf(fill.fillTextColor({ color: printFillColor }, { dark: true }))),
    `${darkReadStyle} | ждём ${rgbOf(printDarkFill)}`,
  );
  darkReadRoot.unmount();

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

  printRoot.unmount();
  await paused(60);

  // Стили печати: фон заливки печатается, а не выбрасывается браузером (п. 5.1 ТЗ)
  const printCss = readFileSync(fileURLToPath(new URL('../src/styles/print.css', import.meta.url)), 'utf8');
  // Правила без комментариев: селектор в списке («…, … {») и в нём print-color-adjust: exact
  const printCssRules = printCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((rule) => rule.replace(/\s+/g, ' ').trim());
  const printExact = (selector) =>
    printCssRules.some(
      (rule) =>
        (rule.includes(`${selector},`) || rule.includes(`${selector} {`)) &&
        rule.includes('print-color-adjust: exact'),
    );
  check(
    'печать (css): заливка текста, фрагментов, медиа, ячеек и заголовков печатается фоном',
    [
      '.print-doc .text-fill',
      '.print-doc .content-fill',
      '.print-doc .content-important',
      '.print-doc .content-dialog__bubble',
      '.print-doc .content-table .content-table__cell--fill',
      '.print-doc .print-memo__title',
      '.print-doc .memo-title--fill',
    ].every(printExact),
    'часть правил без print-color-adjust: exact',
  );
  check(
    'печать (css): заголовок слайда теории печатается своим фоном',
    printExact('.print-doc .print-slide__title'),
  );
} finally {
  await vite.close();
}

// ===== Отчёт =====

const failed = results.filter((item) => !item.ok);
const reportPath = join(tmpdir(), 'check-fill-client-report.txt');
const report = results
  .map((item) => `${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` (${item.detail})` : ''}`)
  .join('\n');
writeFileSync(reportPath, `${report}\n\n${results.length - failed.length}/${results.length} проверок пройдено\n`, 'utf8');

for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.ok || !item.detail ? '' : ` (${item.detail})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
