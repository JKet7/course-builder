/**
 * Заливка (ТЗ «Заливка»): фон фрагмента, ячейки таблицы, облачка реплики или
 * заголовка.
 *
 * Нормализация совпадает с client/src/utils/fill.js:
 *   color     — основной цвет #RRGGBB ('' — заливки нет),
 *   color2    — второй цвет градиента ('' — сплошная заливка),
 *   direction — направление градиента: down | right | downRight | downLeft,
 *   opacity   — прозрачность 0–100 %.
 *
 * Сервер только проверяет данные: цвета приводятся к #RRGGBB, мусор в
 * направлении и прозрачности заменяется значениями по умолчанию, а второй
 * цвет без основного отбрасывается.
 */
import { normalizeHex } from './theme.js';

/** Направления градиента (совпадает с клиентом). */
export const FILL_DIRECTIONS = ['down', 'right', 'downRight', 'downLeft'];

/** Пределы ползунка прозрачности. */
export const FILL_LIMITS = { opacity: [0, 100] };

/** Пустая заливка: «без заливки» (фон темы). */
export const FILL_DEFAULT = { color: '', color2: '', direction: 'down', opacity: 100 };

/** Заливка с полями по умолчанию и проверенными цветами. */
export function normalizeFill(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const color = normalizeHex(source.color) ?? '';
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
