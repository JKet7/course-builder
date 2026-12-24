/**
 * Рамка (ТЗ «Рамка»): рамка фрагмента, ячейки, облачка реплики, заголовка или
 * карточки на слайде.
 *
 * Формат совпадает с server/src/utils/border.js:
 *   color  — цвет рамки #RRGGBB ('' — рамки нет),
 *   width  — толщина 1–2 px (как у «Важного»),
 *   radius — скругление 8–12 px (как у «Важного»),
 *   style  — тип линии: solid | dashed | dotted.
 *
 * Фон в «Рамке» не настраивается — им занимается «Заливка» (utils/fill.js):
 * рамка и заливка независимы. В тёмной теме цвет рамки затемняется на
 * фиксированный коэффициент — как заливка, оттенок сохраняется.
 */
import { SYSTEM_COLORS } from './palette.js';
import { normalizeHex, shadeHex } from './themes.js';

/** Типы линии рамки: solid — сплошная, dashed — пунктир, dotted — точка. */
export const BORDER_STYLES = ['solid', 'dashed', 'dotted'];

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

/** Пределы толщины и скругления (совпадает с сервером и «Важным»). */
export const BORDER_LIMITS = { width: [1, 2], radius: [8, 12] };

/** Пустая рамка: «Без рамки». */
export const BORDER_DEFAULT = { color: '', width: 1, radius: 10, style: 'solid' };

/** Тип метки рамки выделенного текста в Tiptap JSON. */
export const BORDER_MARK_TYPE = 'border';

/**
 * Фрагменты, у которых «Рамка» обводит тело фрагмента или подложку (data.border):
 * «Текст», «Важное», «Чек-лист», «Код», таблица и медиа (картинка, видео, аудио).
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
 * У памятки и глоссария рамка лежит не в data, а в своих полях записи
 * (подзадача 9 ТЗ): titleBorder — заголовок слайда, карточки или термина,
 * border — карточка памятки и определение термина (MemoCard, MemoSlide,
 * TermCard, MemoTitle).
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
export const BORDER_FRAGMENT_TYPES = ['text', 'important', 'checklist', 'code', 'table', 'image', 'video', 'audio', 'card'];

/** Затемнение рамки в тёмной теме (отрицательное — к чёрному). */
export const BORDER_DARK_SHADE = -0.45;

const clampInt = (value, [min, max], fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

/** Рамка с полями по умолчанию и проверенными цветом, толщиной и скруглением. */
export function normalizeBorder(value) {
  const source = value && typeof value === 'object' ? value : {};

  return {
    color: normalizeHex(source.color) ?? '',
    width: clampInt(source.width, BORDER_LIMITS.width, BORDER_DEFAULT.width),
    radius: clampInt(source.radius, BORDER_LIMITS.radius, BORDER_DEFAULT.radius),
    style: BORDER_STYLES.includes(source.style) ? source.style : BORDER_DEFAULT.style,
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
 * Инлайн-стиль рамки: `border` и `borderRadius`.
 * Без рамки возвращает пустой объект — элемент остаётся как в теме.
 */
export function borderStyle(value, { dark = false } = {}) {
  const css = borderCss(value, { dark });
  if (!css) return {};

  const border = normalizeBorder(value);
  return { border: css, borderRadius: `${border.radius}px` };
}

/** Подсказка кнопки «Рамка» (п. 1.3 ТЗ): «Рамка выбрана» / «Рамка: нет». */
export function borderTitle(value) {
  return hasBorder(value) ? 'Рамка выбрана' : 'Рамка: нет';
}

/**
 * Рамка фрагмента из его data.
 *
 * До общей кнопки «Рамка» рамка «Важного» жила в data.important
 * (borderColor, borderWidth, radius): пока data.border пустая, текущей
 * рамкой считается старая — цвет сразу виден в кнопке и на блоке (п. 6.2 ТЗ).
 */
export function fragmentBorder(data) {
  const border = normalizeBorder(data?.border);
  if (hasBorder(border)) return border;

  const legacy = normalizeHex(data?.important?.borderColor) ?? '';
  if (!legacy) return border;

  return normalizeBorder({
    color: legacy,
    width: data?.important?.borderWidth,
    radius: data?.important?.radius,
    style: BORDER_DEFAULT.style,
  });
}

/**
 * Data фрагмента с новой рамкой.
 *
 * Старая рамка «Важного» (data.important.borderColor) переезжает в «Рамку»:
 * стираем её, иначе «Без рамки» возвращал бы прежний цвет панели, а не рамку
 * по умолчанию (п. 2.3, 6.2 ТЗ).
 */
export function applyFragmentBorder(data, border) {
  const source = data && typeof data === 'object' ? data : {};
  const next = normalizeBorder(border);
  const legacy = Boolean(source.important?.borderColor);

  if (!legacy) return { ...source, border: next };

  return { ...source, border: next, important: { ...source.important, borderColor: '' } };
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
