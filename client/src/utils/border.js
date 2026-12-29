/**
 * Рамка (ТЗ «Рамка»): рамка фрагмента, ячейки, облачка реплики, заголовка или
 * карточки на слайде.
 *
 * Формат совпадает с server/src/utils/border.js:
 *   color  — цвет рамки #RRGGBB ('' — рамки нет),
 *   width  — толщина 1–10 px,
 *   radius — скругление 8–12 px,
 *   style  — тип линии: solid | dashed | dotted,
 *   sides  — стороны рамки (ТЗ «Рамка по отдельным сторонам»): подмножество
 *            top | right | bottom | left в каноническом порядке.
 *
 * Стороны читаются как «границы в Word»: нет sides (старые данные) — все
 * четыре стороны, пустой список сторон — рамки нет (цвет сбрасывается).
 * Один цвет на все включённые стороны.
 *
 * Фон в «Рамке» не настраивается — им занимается «Заливка» (utils/fill.js):
 * рамка и заливка независимы. В тёмной теме цвет рамки затемняется на
 * фиксированный коэффициент — как заливка, оттенок сохраняется.
 *
 * Как рисуются стороны:
 *   все четыре — обычный `border` инлайном (borderStyle), как было;
 *   часть сторон — полоса на каждой включённой стороне со скруглёнными
 *   обоими концами (п. 3.2, 3.3 ТЗ): `borderProps` отдаёт класс
 *   .border-partial и переменные --border-*, а рисуют полосы псевдоэлементы
 *   из styles/globals.css. Обычный `border-left` скругления концов полосы не
 *   даёт, поэтому и нужны псевдоэлементы. Заливка (data.fill) при этом не
 *   обрезается — полоса идёт поверх неё.
 */
import { SYSTEM_COLORS } from './palette.js';
import { normalizeHex, shadeHex } from './themes.js';

/** Типы линии рамки: solid — сплошная, dashed — пунктир, dotted — точка. */
export const BORDER_STYLES = ['solid', 'dashed', 'dotted'];

/** Стороны рамки в каноническом порядке (как «Границы» в Word). */
export const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

/** Подписи сторон для чипов панели «Рамка» (п. 3.1 ТЗ). */
export const BORDER_SIDE_LABELS = {
  top: 'Сверху',
  right: 'Справа',
  bottom: 'Снизу',
  left: 'Слева',
};

/**
 * Пресеты сторон (п. 3.1 ТЗ, Word-стиль): «Все стороны» — полная рамка,
 * «Только …» — одна сторона, «Нет рамки» — пустой список (рамки нет).
 * В панели это значки-схемы, как в Word «Границы» (components/ui/Icon.jsx,
 * BorderSidesIcon): квадрат контейнера и полоса на каждой включённой стороне,
 * поэтому по кнопке сразу видно, какие стороны будут закрашены; подпись
 * (`label`) остаётся в подсказке и доступном имени кнопки.
 */
export const BORDER_SIDE_PRESETS = [
  { id: 'all', label: 'Все стороны', sides: [...BORDER_SIDES] },
  { id: 'left', label: 'Только слева', sides: ['left'] },
  { id: 'right', label: 'Только справа', sides: ['right'] },
  { id: 'top', label: 'Только сверху', sides: ['top'] },
  { id: 'bottom', label: 'Только снизу', sides: ['bottom'] },
  { id: 'none', label: 'Нет рамки', sides: [] },
];

/** Класс частичной рамки: псевдоэлементы .border-partial рисуют полосы (globals.css). */
export const BORDER_PARTIAL_CLASS = 'border-partial';

/**
 * Места рамки, где рисуются стороны (п. 3.1 ТЗ): тело фрагмента (data.border)
 * и карточка фрагмента на слайде (data.cardBorder). У выделенного текста
 * (метка border), облачка реплики, заголовка и термина рамка остаётся полной:
 * там полосы по сторонам не рисуются, поэтому выбора сторон в панели нет —
 * `kind` цели из store/borderStore.js.
 */
export const BORDER_SIDES_KINDS = ['fragment', 'card'];

/** Доступен ли выбор сторон у этого места рамки. */
export function supportsBorderSides(kind) {
  return BORDER_SIDES_KINDS.includes(kind);
}

/** Подписи типов линии для палитры. */
export const BORDER_STYLE_LABELS = {
  solid: 'Сплошная',
  dashed: 'Пунктир',
  dotted: 'Точка',
};

/**
 * «Цвета системы» палитры рамки — тот же набор, что у заливки и рамок
 * выделения картинки (utils/palette.js): списки не должны разойтись.
 */
export const BORDER_SYSTEM_COLORS = SYSTEM_COLORS;

/** Пределы толщины и скругления (совпадает с сервером). Толщина 1–10 px. */
export const BORDER_LIMITS = { width: [1, 10], radius: [8, 12] };

/** Пустая рамка: «Без рамки» — стороны по умолчанию все четыре. */
export const BORDER_DEFAULT = { color: '', width: 1, radius: 10, style: 'solid', sides: [...BORDER_SIDES] };

/** Тип метки рамки выделенного текста в Tiptap JSON. */
export const BORDER_MARK_TYPE = 'border';

/**
 * Фрагменты, у которых «Рамка» обводит тело фрагмента или подложку (data.border):
 * «Текст», «Чек-лист», «Код», таблица и медиа (картинка, видео, аудио).
 *
 * У таблицы рамка идёт только вокруг всей таблицы (п. 3.1, 4.2 ТЗ): своей
 * логики выделения у «Рамки» нет, поэтому ни отдельная ячейка, ни диапазон
 * ячеек рамкой не обводятся — рамка всегда одна, на всю таблицу. Списки мест у
 * «Заливки» и «Рамки» поэтому не совпадают: у таблицы заливка красит ячейку,
 * диапазон, строку или столбец (data.cellFills).
 *
 * У медиа рамка идёт по краю той же подложки, что и заливка (плашка
 * .content-fill--media), — вместе с подписью картинки или видео (п. 3.1 ТЗ).
 * У диалога рамка своя у каждой реплики (data.lines[].border) — её подключает
 * DialogEditor и рисует DialogView (utils/dialog.js, dialogLineBorder).
 * У глоссария рамка лежит не в data, а в своих полях записи (подзадача 9 ТЗ):
 * titleBorder — заголовок термина, border — определение термина (TermCard).
 *
 * Карточка фрагмента на слайде (подзадача 10 ТЗ) — своя рамка у любого
 * фрагмента в data.cardBorder: обводит карточку целиком (шапку и тело),
 * независимо от рамки тела фрагмента (data.border). Её ставит та же кнопка
 * «Рамка», когда местом выбрана карточка — шапка или отступы (ContentCard).
 *
 * Карточка-контейнер (ТЗ «Карточка», п. 2): своей панели style у неё нет
 * (решение заказчика), поэтому рамка карточки — та же data.border, что у
 * остальных фрагментов: обводит тело карточки (между шапкой и низом), а
 * data.cardBorder — рамку карточки фрагмента на слайде.
 */
export const BORDER_FRAGMENT_TYPES = ['text', 'checklist', 'code', 'table', 'image', 'video', 'audio', 'card'];

/** Затемнение рамки в тёмной теме (отрицательное — к чёрному). */
export const BORDER_DARK_SHADE = -0.45;

const clampInt = (value, [min, max], fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

/**
 * Стороны рамки: белый список, дубли убираются, порядок канонический.
 * Не массив (нет sides — старые данные и архивы) → все четыре стороны.
 */
export function normalizeBorderSides(value) {
  if (!Array.isArray(value)) return [...BORDER_SIDES];

  return BORDER_SIDES.filter((side) => value.includes(side));
}

/** Рамка с полями по умолчанию и проверенными цветом, толщиной и скруглением. */
export function normalizeBorder(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const sides = normalizeBorderSides(source.sides);

  return {
    // Пустой список сторон — рамки нет: цвет сбрасывается, как у «Без рамки» (п. 2 ТЗ).
    color: sides.length === 0 ? '' : normalizeHex(source.color) ?? '',
    width: clampInt(source.width, BORDER_LIMITS.width, BORDER_DEFAULT.width),
    radius: clampInt(source.radius, BORDER_LIMITS.radius, BORDER_DEFAULT.radius),
    style: BORDER_STYLES.includes(source.style) ? source.style : BORDER_DEFAULT.style,
    sides,
  };
}

/** Есть ли рамка: выбран цвет (толщина, скругление и линия без цвета не рисуются). */
export function hasBorder(value) {
  return normalizeBorder(value).color !== '';
}

/** Рамка, затемнённая для тёмной темы (оттенок сохраняется). */
export function darkenBorder(value, amount = BORDER_DARK_SHADE) {
  const border = normalizeBorder(value);
  if (border.color === '') return border;

  return { ...border, color: shadeHex(border.color, amount) };
}

/** Цвет рамки с учётом тёмной темы ('' — рамки нет). */
export function borderColorValue(value, { dark = false } = {}) {
  const border = dark ? darkenBorder(value) : normalizeBorder(value);
  return border.color;
}

/** CSS-значение `border` ('' — рамки нет): `2px dashed #E03131`. */
export function borderCss(value, { dark = false } = {}) {
  const border = dark ? darkenBorder(value) : normalizeBorder(value);
  if (border.color === '') return '';

  return `${border.width}px ${border.style} ${border.color}`;
}

/**
 * Инлайн-стиль полной рамки: `border` и `borderRadius`.
 * Без рамки возвращает пустой объект — элемент остаётся как в теме.
 *
 * Стороны здесь не учитываются: это старая рамка «вокруг всего» — так она
 * рисуется в местах, где частичной рамки нет (выделенный текст, облачко
 * реплики, заголовок, термин). Где стороны есть — берут `borderProps`.
 */
export function borderStyle(value, { dark = false } = {}) {
  const css = borderCss(value, { dark });
  if (!css) return {};

  const border = normalizeBorder(value);
  return { border: css, borderRadius: `${border.radius}px` };
}

/** Стороны рамки: принимает и объект рамки, и готовый список сторон. */
export function borderSides(value) {
  if (Array.isArray(value)) return normalizeBorderSides(value);
  return normalizeBorder(value).sides;
}

/** Все четыре стороны включены — рамка «вокруг всего», как было. */
export function isFullBorderSides(value) {
  return borderSides(value).length === BORDER_SIDES.length;
}

/** Рамка выбрана, но обводит не всё: часть сторон (п. 3 ТЗ). */
export function isPartialBorder(value) {
  const border = normalizeBorder(value);
  return border.color !== '' && border.sides.length > 0 && border.sides.length < BORDER_SIDES.length;
}

/** Чип стороны: включить выключенную сторону или выключить включённую. */
export function toggleBorderSide(value, side) {
  const sides = borderSides(value);
  const next = sides.includes(side) ? sides.filter((item) => item !== side) : [...sides, side];

  return normalizeBorderSides(next);
}

/** Стороны пресета по его id; неизвестный пресет — все стороны. */
export function borderPresetSides(presetId) {
  const preset = BORDER_SIDE_PRESETS.find((item) => item.id === presetId);

  return preset ? [...preset.sides] : [...BORDER_SIDES];
}

/** id пресета, совпавшего со сторонами (null — набор свой, не пресет). */
export function borderPresetId(value) {
  const sides = borderSides(value);
  const preset = BORDER_SIDE_PRESETS.find(
    (item) => item.sides.length === sides.length && item.sides.every((side) => sides.includes(side)),
  );

  return preset ? preset.id : null;
}

/**
 * Переменные частичной рамки для инлайн-стиля: цвет, толщина, скругление и
 * тип линии. Их читают псевдоэлементы .border-partial (styles/globals.css) —
 * цвет в тёмной теме уже затемнён, как у полной рамки.
 */
export function borderVars(value, { dark = false } = {}) {
  const border = dark ? darkenBorder(value) : normalizeBorder(value);
  if (border.color === '') return {};

  return {
    '--border-color': border.color,
    '--border-width': `${border.width}px`,
    '--border-radius': `${border.radius}px`,
    '--border-style': border.style,
  };
}

/**
 * Классы частичной рамки: общий .border-partial и по классу на включённую
 * сторону (.border-partial--left и т.д.). Для полной рамки и «без рамки» — ''.
 */
export function borderPartialClass(value) {
  const border = normalizeBorder(value);
  if (border.color === '' || border.sides.length === 0) return '';
  if (border.sides.length === BORDER_SIDES.length) return '';

  return [BORDER_PARTIAL_CLASS, ...border.sides.map((side) => `${BORDER_PARTIAL_CLASS}--${side}`)].join(' ');
}

/**
 * Рамка для разметки: `{ className, style }` — сразу для className и style.
 *
 *   без рамки        — пустые className и style;
 *   все стороны      — `border` и `borderRadius` инлайном, как раньше;
 *   часть сторон     — класс .border-partial--* и переменные --border-*:
 *                      полосы со скруглёнными концами рисуют псевдоэлементы.
 *
 * baseClassName — классы элемента, к которым добавляются классы рамки.
 */
export function borderProps(value, { dark = false, baseClassName = '' } = {}) {
  const border = dark ? darkenBorder(value) : normalizeBorder(value);

  if (border.color === '') return { className: baseClassName, style: {} };

  if (border.sides.length === BORDER_SIDES.length) {
    return {
      className: baseClassName,
      style: { border: `${border.width}px ${border.style} ${border.color}`, borderRadius: `${border.radius}px` },
    };
  }

  return {
    className: [baseClassName, borderPartialClass(border)].filter(Boolean).join(' '),
    style: borderVars(border),
  };
}

/** Подсказка кнопки «Рамка» (п. 1.3 ТЗ): «Рамка выбрана» / «Рамка: нет». */
export function borderTitle(value) {
  return hasBorder(value) ? 'Рамка выбрана' : 'Рамка: нет';
}

/** Рамка фрагмента из его data (data.border). */
export function fragmentBorder(data) {
  return normalizeBorder(data?.border);
}

/** Data фрагмента с новой рамкой: остальные поля не трогаем. */
export function applyFragmentBorder(data, border) {
  const source = data && typeof data === 'object' ? data : {};
  return { ...source, border: normalizeBorder(border) };
}

/**
 * Рамка карточки фрагмента на слайде (п. 3.1 ТЗ, подзадача 10): карточка
 * обводится целиком. Лежит в data.cardBorder у любого фрагмента и с рамкой
 * его тела (data.border) не связана — как заливка с рамкой.
 */
export function fragmentCardBorder(data) {
  return normalizeBorder(data?.cardBorder);
}

/** Data фрагмента с новой рамкой карточки: остальные поля не трогаем. */
export function applyFragmentCardBorder(data, border) {
  const source = data && typeof data === 'object' ? data : {};

  return { ...source, cardBorder: normalizeBorder(border) };
}
