import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useThemeStore } from './themeStore.js';
import { DEFAULT_THEME_COLORS } from '../utils/themes.js';
import { FILL_DEFAULT, isDarkBackground, normalizeFill } from '../utils/fill.js';

/**
 * Заливка (ТЗ «Заливка»): одна кнопка панели инструментов на все места.
 *
 * «Где красить» определяет цель (target) — тот компонент, внутри которого
 * сейчас работают: карточка фрагмента на слайде, выбранные ячейки таблицы,
 * облачко реплики, заголовок, поле памятки или глоссария. Компонент
 * сообщает о себе (`useFillTarget().activate`) при клике или фокусе и
 * снимает цель, когда уходит с экрана. Пока цели нет, кнопка неактивна
 * (п. 1.4 ТЗ).
 *
 * Цель: { id, kind, fill, apply } — `kind` нужен для читаемых имён в проверках,
 * `apply(fill)` записывает заливку в данные своего места.
 */

const STORAGE_KEY = 'course-builder:fill:last';

/** Последний выбранный цвет заливки из localStorage (битые данные — «не выбран»). */
function readLast() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return FILL_DEFAULT;
    return normalizeFill(JSON.parse(raw));
  } catch {
    return FILL_DEFAULT;
  }
}

function writeLast(fill) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(fill));
  } catch {
    // Приватный режим или переполнение хранилища — полоска просто не запомнится
  }
}

/** Одна и та же заливка: стор не перерисовывает кнопку по мелочам. */
const sameFill = (a, b) =>
  a.color === b.color && a.color2 === b.color2 && a.direction === b.direction && a.opacity === b.opacity;

export const useFillStore = create((set, get) => ({
  /** Последний выбранный цвет — полоска под ведром (п. 4.1 ТЗ) */
  last: readLast(),
  /** Место, где сейчас работает кнопка (null — заливка здесь недоступна) */
  target: null,

  /** Место стало текущим: клик или фокус внутри него */
  setTarget: (target) => {
    if (!target?.id) {
      if (get().target) set({ target: null });
      return;
    }

    const current = get().target;
    const next = { ...target, fill: normalizeFill(target.fill) };

    if (current?.id === next.id && current.kind === next.kind && sameFill(current.fill, next.fill)) return;

    set({ target: next });
  },

  /** Место ушло с экрана или потеряло смысл (фрагмент удалён, блок сменён) */
  clearTarget: (id) => {
    if (get().target?.id === id) set({ target: null });
  },

  /** Запомнить выбранный цвет — полоска кнопки переживает перезагрузку */
  setLast: (fill) => {
    const next = normalizeFill(fill);
    writeLast(next);
    set({ last: next });
  },

  /** Применить заливку к текущему месту; без места — false */
  applyFill: (fill) => {
    const target = get().target;
    if (!target) return false;

    target.apply?.(normalizeFill(fill));
    return true;
  },
}));

/**
 * Регистрирует место заливки. Возвращает { activate }: его вешают на
 * onPointerDownCapture/onFocusCapture контейнера — тогда кнопка «Заливка»
 * красит именно это место.
 */
export function useFillTarget({ id, kind, fill, apply }) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const fillRef = useRef(fill);
  fillRef.current = fill;

  const activate = useCallback(() => {
    useFillStore.getState().setTarget({
      id,
      kind,
      fill: normalizeFill(fillRef.current),
      apply: (next) => applyRef.current?.(next),
    });
  }, [id, kind]);

  // Данные места изменились (например, Ctrl+Z вернул прежнюю заливку) —
  // кнопка должна показывать актуальный цвет
  useEffect(() => {
    const { target, setTarget } = useFillStore.getState();
    if (target?.id !== id) return;
    setTarget({ ...target, fill });
  }, [id, fill]);

  // Место ушло с экрана — кнопка снова неактивна
  useEffect(() => () => useFillStore.getState().clearTarget(id), [id]);

  return { activate };
}

/** Фон страницы активной темы; пока темы не загружены — «Классическая». */
function activeBackground(state) {
  const theme = state.themes.find((item) => item.id === state.activeThemeId);
  return theme?.colors?.background ?? DEFAULT_THEME_COLORS.background;
}

/**
 * Тёмная ли тема сейчас — для мест без React-хуков (DOM-метка fill в
 * редакторе: её стиль считает renderHTML расширения Tiptap).
 */
export function isFillDark() {
  return isDarkBackground(activeBackground(useThemeStore.getState()));
}

/**
 * Тёмная ли тема для заливки. `null` — спросить тему, `false` — не затемнять
 * (печать: лист белый, заливка печатается как выбрана — п. 5.1 ТЗ).
 */
export const FillDarkContext = createContext(null);

/**
 * Тёмная ли сейчас тема: в тёмной теме заливка показывается затемнённой,
 * оттенок сохраняется (п. 5.3 ТЗ). Признак — фон страницы активной темы;
 * пока темы не загружены — «Классическая». Внутри `FillDarkContext` берётся
 * его значение: печать (п. 5.1 ТЗ) не затемняет заливку даже в тёмной теме.
 */
export function useFillDark() {
  const override = useContext(FillDarkContext);
  const background = useThemeStore(activeBackground);

  if (override !== null && override !== undefined) return override;
  return isDarkBackground(background);
}
