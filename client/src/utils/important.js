/**
 * Блок «Важное»: оформление цветного блока с рамкой (как alert, но без иконки
 * и кнопки закрытия — внутри только текст).
 *
 * Текст «Важного» — Tiptap-документ (`data.type === 'doc'`), поэтому настройки
 * лежат рядом с документом, в ключе `data.important`: Tiptap о нём не знает и
 * не теряет при вводе текста, если сохранять документ через
 * `withImportantStyle` (см. ContentEditor).
 *
 * Фон блока — общая «Заливка» (ТЗ «Заливка», п. 2, 6.2): цвет, градиент и
 * прозрачность лежат в data.fill, а старые записи с data.important.background
 * читаются как заливка (utils/fill.js, fragmentFill).
 *
 * Рамка блока — общая «Рамка» (ТЗ «Рамка», п. 3.5, 5.5, 6.1): своя панель
 * рамки у «Важного» убрана, цвет, толщина, скругление и тип линии лежат в
 * data.border (utils/border.js, fragmentBorder). Старые записи с
 * data.important.borderColor читаются как рамка, поэтому блоки, настроенные
 * до общей кнопки, выглядят как раньше; borderWidth 1–2 px и radius 8–12 px
 * остались в data.important для этих старых записей и для рамки по умолчанию.
 */
import { borderStyle, fragmentBorder, hasBorder } from './border.js';
import { darkenFill, fillStyle, fragmentFill, normalizeFill } from './fill.js';
import { normalizeHex, shadeHex } from './themes.js';

/** Пределы рамки блока (совпадает с server/src/utils/content.js). */
export const IMPORTANT_LIMITS = { borderWidth: [1, 2], radius: [8, 12] };

/** Насколько рамка темнее фона по умолчанию. */
export const IMPORTANT_BORDER_SHADE = 0.18;

/** Оформление по умолчанию: цвета берутся из темы. */
export const IMPORTANT_DEFAULT = { background: '', borderColor: '', borderWidth: 1, radius: 10 };

/**
 * Цвета темы «Классическая» — для color-picker, пока автор не выбрал свой
 * (как DIALOG_COLOR_FALLBACK у диалога).
 */
export const IMPORTANT_THEME_COLORS = { background: '#FDE8F3', border: '#CFBEC7' };

const clampInt = (value, [min, max], fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

/** Оформление блока с заполненными полями по умолчанию и проверенными цветами. */
export function normalizeImportantStyle(value) {
  const source = value && typeof value === 'object' ? value : {};

  return {
    background: normalizeHex(source.background) ?? '',
    borderColor: normalizeHex(source.borderColor) ?? '',
    borderWidth: clampInt(source.borderWidth, IMPORTANT_LIMITS.borderWidth, IMPORTANT_DEFAULT.borderWidth),
    radius: clampInt(source.radius, IMPORTANT_LIMITS.radius, IMPORTANT_DEFAULT.radius),
  };
}

/**
 * Цвет рамки: выбранный автором или на 18 % темнее фона.
 * Фон — заливка блока (fill), у старых записей — data.important.background.
 */
export function importantBorderColor(value, fill) {
  const style = normalizeImportantStyle(value);
  if (style.borderColor) return style.borderColor;

  const base = normalizeFill(fill).color || style.background || IMPORTANT_THEME_COLORS.background;
  return shadeHex(base, -IMPORTANT_BORDER_SHADE);
}

/**
 * Инлайн-стили блока для редактора, просмотра и печати.
 *
 * Фон и цвет текста считает общая заливка (фон, градиент, прозрачность и
 * контрастный текст по яркости фона), поэтому «Важное» выглядит одинаково в
 * редакторе, чтении и печати. Пока заливки нет, фон и рамку рисует CSS из
 * переменных темы: так блок одинаково выглядит в светлой и тёмной теме.
 *
 * Рамка — из общей «Рамки» (data.border) или старая из data.important
 * (fragmentBorder). Пока рамки нет совсем, остаётся рамка по умолчанию: цвет
 * темы или на 18 % темнее фона, толщина и скругление — настройки блока (в
 * тёмной теме рамка темнеет вместе с фоном).
 */
export function importantBlockStyle(data, { dark = false } = {}) {
  const style = normalizeImportantStyle(data?.important);
  const fill = fragmentFill(data);
  // В тёмной теме фон затемняется — рамка по умолчанию темнеет вместе с ним
  const effective = dark ? darkenFill(fill) : normalizeFill(fill);
  const background = effective.color ? fillStyle(effective) : null;
  const border = fragmentBorder(data);
  const frame = hasBorder(border)
    ? borderStyle(border, { dark })
    : {
        ...(effective.color ? { borderColor: shadeHex(effective.color, -IMPORTANT_BORDER_SHADE) } : null),
        borderWidth: `${style.borderWidth}px`,
        borderRadius: `${style.radius}px`,
      };

  return { ...background, ...frame };
}

/**
 * Документ «Важного» вместе с оформлением.
 * Tiptap отдаёт только { type, content }, поэтому настройки блока нужно
 * приклеить заново при каждом сохранении текста.
 */
export function withImportantStyle(doc, data) {
  const document = doc && doc.type === 'doc' ? doc : { type: 'doc', content: [{ type: 'paragraph' }] };

  return { ...document, important: normalizeImportantStyle(data?.important) };
}
