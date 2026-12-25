/**
 * «Последние цвета» (ТЗ «Последние цвета и пипетка», п. 3, 4, 7, 8): один
 * список на пользователя в этом браузере, общий для всех палитр — «Заливка»,
 * «Рамка», «Цвет текста», «Выделение цветом», темы оформления, рамки
 * выделения и маркеры на картинке.
 *
 * Модуль без React: чистые функции сами читают и пишут `localStorage`, поэтому
 * список переживает перезагрузку страницы (п. 11 ТЗ), а битые данные считаются
 * пустым списком — приложение не падает (п. 7 ТЗ). На сервер «Последние» не
 * переносятся (п. 9 ТЗ).
 */
import { normalizeHex } from './themes.js';

/** Максимум последних цветов — жёстко, не настраивается (п. 4 ТЗ). */
export const RECENT_LIMIT = 10;

/**
 * Ключ хранения: один список на всё приложение — выбрал цвет в «Заливке», он
 * появился и в «Цвете текста» (п. 4, 7 ТЗ).
 */
export const RECENT_STORAGE_KEY = 'course-builder:recent-colors';

/** Цвет в «Последних»: только `#RRGGBB`, короткая запись раскрывается (п. 8 ТЗ). */
export function normalizeRecentColor(value) {
  return normalizeHex(value) ?? '';
}

/**
 * Список последних цветов: без мусора, без повторов и не длиннее
 * `RECENT_LIMIT` (п. 4, 8 ТЗ). Порядок входа сохраняется, лишние (самые
 * старые) отбрасываются.
 */
export function normalizeRecentColors(list) {
  if (!Array.isArray(list)) return [];

  const result = [];
  for (const item of list) {
    const color = normalizeRecentColor(item);
    if (!color) continue;
    if (result.includes(color)) continue; // дубликат не создаётся
    result.push(color);
    if (result.length >= RECENT_LIMIT) break; // вытеснение самых старых
  }

  return result;
}

/** Список из `localStorage`; данных нет или они повреждены — пустой список (п. 7 ТЗ). */
export function readRecentColors() {
  try {
    const raw = globalThis.localStorage?.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    return normalizeRecentColors(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Записать список в `localStorage`; ошибки хранилища приложение не ломают. */
export function writeRecentColors(colors) {
  const list = normalizeRecentColors(colors);

  try {
    globalThis.localStorage?.setItem(RECENT_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Приватный режим или переполнение хранилища — список просто не запомнится
  }

  return list;
}

/**
 * Добавить цвета в начало списка (п. 4 ТЗ): последний выбранный — первый в
 * ряду, повтор поднимается на первое место без дубликата, лишние (самые
 * старые) вытесняются. Возвращает новый список — он же записан в хранилище.
 *
 * Несколько цветов сразу — градиент: сохраняются оба стопа (п. 3, 8 ТЗ),
 * порядок аргументов сохраняется — первый стоп остаётся выше второго.
 */
export function addRecentColors(colors) {
  const incoming = normalizeRecentColors(colors);
  if (!incoming.length) return readRecentColors();

  return writeRecentColors([...incoming, ...readRecentColors()]);
}

/** Один цвет — то же, что `addRecentColors([color])`. */
export function addRecentColor(color) {
  return addRecentColors([color]);
}
