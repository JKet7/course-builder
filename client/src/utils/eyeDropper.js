/**
 * Системная пипетка браузера — `EyeDropper API` (ТЗ «Последние цвета»,
 * п. 6). Одна обёртка на все палитры: кнопка рядом с полем HEX выглядит и
 * работает одинаково в «Заливке», «Рамке», «Цвете текста», темах и рамках на
 * картинке.
 *
 * Если браузер пипетку не поддерживает, кнопка не скрывается (п. 6 ТЗ):
 * `pickScreenColor` отвечает понятным сообщением, а ручной ввод HEX рядом
 * остаётся запасным вариантом. Отмена пипетки (Esc) ошибкой не считается —
 * сообщения нет.
 */
import { normalizeHex } from './themes.js';

/** Сообщение, когда браузер пипетку не поддерживает (п. 6 ТЗ). */
export const EYE_DROPPER_UNSUPPORTED =
  'Браузер не поддерживает пипетку. Введите HEX-код вручную.';

/** Сообщение, когда пипетка не смогла взять цвет (не отмена). */
export const EYE_DROPPER_FAILED = 'Не удалось взять цвет с экрана. Попробуйте ещё раз.';

/** Поддерживает ли браузер пипетку. */
export function supportsEyeDropper() {
  return typeof globalThis.EyeDropper === 'function';
}

/**
 * Взять цвет с экрана. Ответ — как у мутаций сторов: `{ ok, color, message }`.
 *
 * - `ok: true` и `color` — цвет выбран (уже `#RRGGBB`, п. 8 ТЗ);
 * - `ok: false` и пустое `message` — человек отменил пипетку (Esc);
 * - `ok: false` и `message` — браузер не поддерживает или взять цвет не вышло.
 */
export async function pickScreenColor() {
  if (!supportsEyeDropper()) return { ok: false, color: '', message: EYE_DROPPER_UNSUPPORTED };

  try {
    const result = await new globalThis.EyeDropper().open();
    const color = normalizeHex(result?.sRGBHex);
    if (!color) return { ok: false, color: '', message: EYE_DROPPER_FAILED };
    return { ok: true, color, message: '' };
  } catch (error) {
    // Esc и закрытие пипетки — не ошибка: человек просто передумал
    if (error?.name === 'AbortError') return { ok: false, color: '', message: '' };
    return { ok: false, color: '', message: EYE_DROPPER_FAILED };
  }
}
