/**
 * Заливка (ТЗ «Заливка»): фон фрагмента, ячейки таблицы, облачка реплики или
 * заголовка.
 *
 * Формат совпадает с server/src/utils/fill.js:
 *   color     — основной цвет #RRGGBB ('' — заливки нет),
 *   color2    — второй цвет градиента ('' — сплошная заливка),
 *   direction — направление градиента: down | right | downRight | downLeft,
 *   opacity   — прозрачность 0–100 % (общая для сплошной заливки и градиента).
 *
 * Цвет текста на заливке подбирается по яркости фона (у градиента — по
 * среднему цвету), а в тёмной теме заливка автоматически затемняется на
 * фиксированный коэффициент: оттенок сохраняется, светлый фон не слепит.
 */
import { SYSTEM_COLORS } from './palette.js';
import { contrastText, hexToRgb, mixHex, normalizeHex, relativeLuminance, shadeHex } from './themes.js';

/** Направления градиента: стрелка в палитре → CSS. */
export const FILL_DIRECTIONS = ['down', 'right', 'downRight', 'downLeft'];

/**
 * «Цвета системы» палитры заливки (п. 3.1 ТЗ) — тот же набор, что у рамок
 * выделения картинки (utils/palette.js): два списка не должны разойтись.
 */
export const FILL_SYSTEM_COLORS = SYSTEM_COLORS;

/** Стрелки направлений для кнопок палитры. */
export const FILL_DIRECTION_ARROWS = { down: '↓', right: '→', downRight: '↘', downLeft: '↙' };

/** Подписи направлений для палитры. */
export const FILL_DIRECTION_LABELS = {
  down: 'Сверху вниз',
  right: 'Слева направо',
  downRight: 'По диагонали ↘',
  downLeft: 'По диагонали ↙',
};

/** CSS-значение направления (`linear-gradient(<…>, …)`). */
export const FILL_DIRECTION_CSS = {
  down: 'to bottom',
  right: 'to right',
  downRight: 'to bottom right',
  downLeft: 'to bottom left',
};

/** Пределы ползунка прозрачности (совпадает с сервером). */
export const FILL_LIMITS = { opacity: [0, 100] };

/** Пустая заливка: «без заливки» (фон темы). */
export const FILL_DEFAULT = { color: '', color2: '', direction: 'down', opacity: 100 };

/** Тип метки заливки выделенного текста в Tiptap JSON (п. 1.3 ТЗ). */
export const FILL_MARK_TYPE = 'fill';

/**
 * Фрагменты, у которых «Заливка» красит фон тела (п. 2 ТЗ):
 * «Текст», «Важное», «Чек-лист» и «Код». У диалога заливка своя у каждой
 * реплики (облачко), у таблицы — у каждой ячейки (cellFills): они
 * подключаются своим кодом, поэтому в этом списке их нет.
 *
 * Карточка (ТЗ «Карточка», п. 2, подзадача 1): у неё своей панели style нет
 * (решение заказчика), заливка общая — data.fill красит карточку целиком
 * (клик по её телу). Шапка карточки — отдельное место той же кнопки
 * (CardEditor, useTitleFillTarget): её заливка живёт в header.fill тем же
 * форматом (цвет, градиент, прозрачность), а по умолчанию шапка залита цветом
 * темы.
 */
export const FILL_BODY_TYPES = ['text', 'important', 'checklist', 'code', 'card'];

/**
 * Фрагменты-медиа (п. 2 ТЗ): «Заливка» красит подложку под фрагментом —
 * плашку вокруг картинки, видео или аудио вместе с подписью. Заливка лежит
 * в data.fill, как у остальных фрагментов.
 */
export const FILL_MEDIA_TYPES = ['image', 'video', 'audio'];

/** Затемнение заливки в тёмной теме (отрицательное — к чёрному). */
export const FILL_DARK_SHADE = -0.45;

/**
 * Заливка фрагмента из его data (п. 2, 6.2 ТЗ).
 *
 * До общей кнопки «Заливка» фон «Важного» жил в data.important.background:
 * пока data.fill пустая, текущей заливкой считается старый фон — цвет сразу
 * виден в кнопке и в самом блоке, как раньше (совпадает с normalizeDocFill
 * на сервере).
 */
export function fragmentFill(data) {
  const fill = normalizeFill(data?.fill);
  if (fill.color !== '') return fill;

  const legacy = normalizeHex(data?.important?.background) ?? '';
  return legacy ? { ...FILL_DEFAULT, color: legacy } : fill;
}

/**
 * Data фрагмента с новой заливкой.
 *
 * Старый фон «Важного» (data.important.background) переезжает в «Заливку»:
 * стираем его, иначе «Без заливки» возвращал бы прежний цвет панели, а не
 * фон темы (п. 4.3, 6.2 ТЗ).
 */
export function applyFragmentFill(data, fill) {
  const source = data && typeof data === 'object' ? data : {};
  const next = normalizeFill(fill);
  const legacy = Boolean(source.important?.background);

  if (!legacy) return { ...source, fill: next };

  return { ...source, fill: next, important: { ...source.important, background: '' } };
}

/** Заливка с полями по умолчанию и проверенными цветами. */
export function normalizeFill(value) {
  const source = value && typeof value === 'object' ? value : {};
  const color = normalizeHex(source.color) ?? '';
  // Второй цвет имеет смысл только вместе с основным
  const color2 = color ? normalizeHex(source.color2) ?? '' : '';
  const opacity = Number(source.opacity);
  const [min, max] = FILL_LIMITS.opacity;

  return {
    color,
    color2,
    direction: FILL_DIRECTIONS.includes(source.direction) ? source.direction : FILL_DEFAULT.direction,
    opacity: Number.isFinite(opacity) ? Math.min(max, Math.max(min, Math.round(opacity))) : FILL_DEFAULT.opacity,
  };
}

/** Есть ли заливка: цвет выбран и прозрачность не нулевая. */
export function hasFill(value) {
  const fill = normalizeFill(value);
  return fill.color !== '' && fill.opacity > 0;
}

/** Градиент: выбраны оба цвета. */
export function fillIsGradient(value) {
  const fill = normalizeFill(value);
  return fill.color !== '' && fill.color2 !== '';
}

/** Средний цвет заливки — по нему подбирается цвет текста у градиента. */
export function fillAverageColor(value) {
  const fill = normalizeFill(value);
  if (fill.color === '') return '';
  return fill.color2 ? mixHex(fill.color, fill.color2, 0.5) : fill.color;
}

/** HEX + прозрачность 0–100 → CSS rgba(). */
export function fillRgba(color, opacity = 100) {
  const { r, g, b } = hexToRgb(color);
  const alpha = Math.min(100, Math.max(0, Number(opacity) || 0)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Заливка, затемнённая для тёмной темы (оттенок сохраняется). */
export function darkenFill(value, amount = FILL_DARK_SHADE) {
  const fill = normalizeFill(value);
  if (fill.color === '') return fill;

  return {
    ...fill,
    color: shadeHex(fill.color, amount),
    color2: fill.color2 ? shadeHex(fill.color2, amount) : '',
  };
}

/** CSS-значение `background` для заливки ('' — заливки нет). */
export function fillBackgroundValue(value, { dark = false } = {}) {
  const fill = dark ? darkenFill(value) : normalizeFill(value);
  if (fill.color === '' || fill.opacity <= 0) return '';

  const from = fillRgba(fill.color, fill.opacity);
  if (!fill.color2) return from;

  const to = fillRgba(fill.color2, fill.opacity);
  return `linear-gradient(${FILL_DIRECTION_CSS[fill.direction]}, ${from}, ${to})`;
}

/** Цвет текста на заливке ('' — текст остаётся цветом темы). */
export function fillTextColor(value, { dark = false } = {}) {
  const fill = dark ? darkenFill(value) : normalizeFill(value);
  if (fill.color === '' || fill.opacity <= 0) return '';

  return contrastText(fillAverageColor(fill));
}

/**
 * Подсказка кнопки «Заливка» (п. 1.5 ТЗ):
 *   «Заливка: #RRGGBB»      — цвет выбран (у градиента — оба цвета),
 *   «Заливка: без заливки»  — место есть, но фон не закрашен,
 *   «Заливка: по умолчанию» — заливка здесь недоступна (кнопка неактивна).
 */
export function fillTitle(value, { enabled = true } = {}) {
  const fill = normalizeFill(value);
  if (!fill.color) return enabled ? 'Заливка: без заливки' : 'Заливка: по умолчанию';

  return `Заливка: ${fill.color2 ? `${fill.color} → ${fill.color2}` : fill.color}`;
}

/**
 * Инлайн-стиль заливки: фон и автоматический цвет текста.
 * Без заливки возвращает пустой объект — фон и текст остаются как в теме.
 */
export function fillStyle(value, { dark = false } = {}) {
  const background = fillBackgroundValue(value, { dark });
  if (!background) return {};

  return { background, color: fillTextColor(value, { dark }) };
}

/** Яркость фона темы: тёмная тема → заливка затемняется (п. 5.3 ТЗ). */
export function isDarkBackground(value) {
  const hex = normalizeHex(value);
  if (!hex) return false;
  return relativeLuminance(hex) < 0.35;
}
