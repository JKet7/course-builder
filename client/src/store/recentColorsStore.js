import { create } from 'zustand';
import { addRecentColors, readRecentColors } from '../utils/recentColors.js';

/**
 * «Последние цвета» (ТЗ «Последние цвета и пипетка», п. 4, 7 ТЗ): один
 * список на пользователя в этом браузере и один на всё приложение — выбрал
 * цвет в «Заливке», он появился и в «Цвете текста», и в темах, и в рамках на
 * картинке.
 *
 * Само хранение — в `utils/recentColors.js` (`localStorage`, лимит 10,
 * нормализация `#RRGGBB`); стор только держит список в React и сообщает
 * палитрам об изменении. Выбор из «Цветов темы» и «Цветов системы» сюда не
 * попадает (п. 3 ТЗ) — это забота палитр, которые зовут `addColor` только
 * для пипетки, ручного HEX и стопов градиента.
 */

/** Тот же список — палитры не перерисовываются по мелочам. */
const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);

export const useRecentColorsStore = create((set, get) => ({
  /** До 10 последних цветов: последний выбранный — первый в ряду (п. 4 ТЗ) */
  colors: readRecentColors(),

  /** Запомнить один цвет: пипетка или ручной HEX (п. 3 ТЗ) */
  addColor: (color) => {
    const next = addRecentColors([color]);
    if (!sameList(get().colors, next)) set({ colors: next });
    return next;
  },

  /** Запомнить несколько цветов сразу: оба стопа градиента (п. 3, 8 ТЗ) */
  addColors: (colors) => {
    const next = addRecentColors(colors);
    if (!sameList(get().colors, next)) set({ colors: next });
    return next;
  },

  /** Перечитать список из `localStorage` (другая вкладка, проверки) */
  reload: () => {
    const next = readRecentColors();
    if (!sameList(get().colors, next)) set({ colors: next });
    return next;
  },
}));
