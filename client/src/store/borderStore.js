import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useThemeStore } from './themeStore.js';
import { DEFAULT_THEME_COLORS } from '../utils/themes.js';
import { isDarkBackground } from '../utils/fill.js';
import { BORDER_DEFAULT, normalizeBorder } from '../utils/border.js';

/**
 * Рамка (ТЗ «Рамка»): одна кнопка панели инструментов на все места — как у
 * «Заливки» (store/fillStore.js).
 *
 * «Где рисовать» определяет цель (target) — тот компонент, внутри которого
 * сейчас работают: карточка фрагмента на слайде, выделенные слова rich-text
 * поля, облачко реплики, заголовок или термин. Компонент
 * сообщает о себе (`useBorderTarget().activate`) при клике или фокусе и
 * снимает цель, когда уходит с экрана. Пока цели нет, кнопка неактивна
 * (п. 1.5 ТЗ).
 *
 * Цель: { id, kind, border, apply } — `kind` нужен для читаемых имён в
 * проверках, `apply(border)` записывает рамку в данные своего места.
 *
 * Стороны рамки (ТЗ «Рамка по отдельным сторонам») едут в том же объекте
 * рамки: менять `sides` в панели — та же запись apply(border), а `kind`
 * подсказывает, рисуются ли стороны в этом месте (utils/border.js,
 * supportsBorderSides).
 */

const STORAGE_KEY = 'course-builder:border:last';

/** Последняя выбранная рамка из localStorage (битые данные — «Без рамки»). */
function readLast() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return BORDER_DEFAULT;
    return normalizeBorder(JSON.parse(raw));
  } catch {
    return BORDER_DEFAULT;
  }
}

function writeLast(border) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(border));
  } catch {
    // Приватный режим или переполнение хранилища — полоска просто не запомнится
  }
}

/**
 * Одна и та же рамка: стор не перерисовывает кнопку по мелочам.
 * Стороны сравниваются строкой — они уже в каноническом порядке.
 */
const sameBorder = (a, b) =>
  a.color === b.color &&
  a.width === b.width &&
  a.radius === b.radius &&
  a.style === b.style &&
  a.sides.join() === b.sides.join();

export const useBorderStore = create((set, get) => ({
  /** Последняя выбранная рамка — полоска под кнопкой (п. 1.2 ТЗ) */
  last: readLast(),
  /** Место, где сейчас работает кнопка (null — рамка здесь недоступна) */
  target: null,

  /** Место стало текущим: клик или фокус внутри него */
  setTarget: (target) => {
    if (!target?.id) {
      if (get().target) set({ target: null });
      return;
    }

    const current = get().target;
    const next = { ...target, border: normalizeBorder(target.border) };

    if (current?.id === next.id && current.kind === next.kind && sameBorder(current.border, next.border)) return;

    set({ target: next });
  },

  /** Место ушло с экрана или потеряло смысл (фрагмент удалён, блок сменён) */
  clearTarget: (id) => {
    if (get().target?.id === id) set({ target: null });
  },

  /** Запомнить выбранную рамку — полоска кнопки переживает перезагрузку */
  setLast: (border) => {
    const next = normalizeBorder(border);
    writeLast(next);
    set({ last: next });
  },

  /** Применить рамку к текущему месту; без места — false */
  applyBorder: (border) => {
    const target = get().target;
    if (!target) return false;

    target.apply?.(normalizeBorder(border));
    return true;
  },
}));

/**
 * Регистрирует место рамки. Возвращает { activate }: его вешают на
 * onPointerDownCapture/onFocusCapture контейнера — тогда кнопка «Рамка» рисует
 * рамку именно этому месту.
 */
export function useBorderTarget({ id, kind, border, apply }) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const borderRef = useRef(border);
  borderRef.current = border;

  const activate = useCallback(() => {
    useBorderStore.getState().setTarget({
      id,
      kind,
      border: normalizeBorder(borderRef.current),
      apply: (next) => applyRef.current?.(next),
    });
  }, [id, kind]);

  // Данные места изменились (например, Ctrl+Z вернул прежнюю рамку) —
  // кнопка должна показывать актуальный цвет
  useEffect(() => {
    const { target, setTarget } = useBorderStore.getState();
    if (target?.id !== id) return;
    setTarget({ ...target, border });
  }, [id, border]);

  // Место ушло с экрана — кнопка снова неактивна
  useEffect(() => () => useBorderStore.getState().clearTarget(id), [id]);

  return { activate };
}

/** Фон страницы активной темы; пока темы не загружены — «Классическая». */
function activeBackground(state) {
  const theme = state.themes.find((item) => item.id === state.activeThemeId);
  return theme?.colors?.background ?? DEFAULT_THEME_COLORS.background;
}

/**
 * Тёмная ли тема сейчас — для мест без React-хуков (DOM-метка border в
 * редакторе: её стиль считает renderHTML расширения Tiptap).
 */
export function isBorderDark() {
  return isDarkBackground(activeBackground(useThemeStore.getState()));
}

/**
 * Тёмная ли тема для рамки. `null` — спросить тему, `false` — не затемнять
 * (печать: лист белый, рамка печатается как выбрана).
 */
export const BorderDarkContext = createContext(null);

/**
 * Тёмная ли сейчас тема: в тёмной теме рамка показывается затемнённой,
 * оттенок сохраняется (п. 5.4 ТЗ). Признак — фон страницы активной темы; пока
 * темы не загружены — «Классическая». Внутри `BorderDarkContext` берётся его
 * значение: печать не затемняет рамку даже в тёмной теме.
 */
export function useBorderDark() {
  const override = useContext(BorderDarkContext);
  const background = useThemeStore(activeBackground);

  if (override !== null && override !== undefined) return override;
  return isDarkBackground(background);
}
