/**
 * Рамка (ТЗ «Рамка»): рамка фрагмента, ячейки, облачка реплики, заголовка или
 * карточки на слайде.
 *
 * Нормализация совпадает с client/src/utils/border.js:
 *   color  — цвет рамки #RRGGBB ('' — рамки нет),
 *   width  — толщина 1–10 px,
 *   radius — скругление 8–12 px,
 *   style  — тип линии: solid | dashed | dotted,
 *   sides  — стороны рамки (ТЗ «Рамка по отдельным сторонам»): подмножество
 *            top | right | bottom | left в каноническом порядке.
 *
 * Сервер только проверяет данные: цвет приводится к #RRGGBB, мусор в толщине,
 * скруглении и типе линии заменяется значениями по умолчанию.
 *
 * Стороны: нет sides → все четыре (старые данные читаются как полная рамка),
 * неизвестные значения отбрасываются, дубли убираются, порядок канонический.
 * Пустой список сторон — рамки нет (цвет сбрасывается), 400 не отдаём:
 * это десериализация, а не пользовательский ввод.
 */
import { normalizeHex } from './theme.js';

/** Типы линии рамки (совпадает с клиентом). */
export const BORDER_STYLES = ['solid', 'dashed', 'dotted'];

/** Стороны рамки в каноническом порядке (как «Границы» в Word). */
export const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

/** Пределы толщины и скругления. Толщина 1–10 px. */
export const BORDER_LIMITS = { width: [1, 10], radius: [8, 12] };

/** Пустая рамка: «Без рамки» — стороны по умолчанию все четыре. */
export const BORDER_DEFAULT = { color: '', width: 1, radius: 10, style: 'solid', sides: [...BORDER_SIDES] };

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
    // Пустой список сторон — рамки нет: цвет сбрасывается, как у «Без рамки».
    color: sides.length === 0 ? '' : normalizeHex(source.color) ?? '',
    width: clampInt(source.width, BORDER_LIMITS.width, BORDER_DEFAULT.width),
    radius: clampInt(source.radius, BORDER_LIMITS.radius, BORDER_DEFAULT.radius),
    style: BORDER_STYLES.includes(source.style) ? source.style : BORDER_DEFAULT.style,
    sides,
  };
}

/** Есть ли рамка: выбран цвет. */
export function hasBorder(value) {
  return normalizeBorder(value).color !== '';
}
