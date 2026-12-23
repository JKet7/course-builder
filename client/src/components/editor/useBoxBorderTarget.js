import { useEffect } from 'react';
import { useBorderStore, useBorderTarget } from '../../store/borderStore.js';

/**
 * Блок как место рамки (ТЗ «Рамка», п. 3.1, подзадача 9): заголовок слайда
 * теории, памятки, карточки или термина, сама карточка памятки и определение
 * термина.
 *
 * Клик или фокус внутри блока делает его целью кнопки «Рамка», клик мимо
 * (и не по панели инструментов с её палитрой) — снимает цель, и кнопка снова
 * неактивна (п. 1.4, 1.5 ТЗ). У заголовка-поля ввода и у Tiptap-заголовка
 * место рамки то же, что у «Заливки»: без выделенных слов поле возвращает эту
 * цель (onBorderFallback), а выделенные слова обводит метка border.
 *
 * Блоков может быть несколько уровней — карточка памятки и фрагменты в ней,
 * определение термина и его фрагменты: цель ставит тот, кто ближе к клику
 * (вложенный обработчик срабатывает позже и перекрывает внешний).
 *
 * rootRef — ref элемента блока (он же у соседней цели «Заливки», если она
 * есть): по нему клик внутри блока не снимает его цель, а bind несёт только
 * обработчики — сам ref приходит из bind заливки (mergeTargetBinds) или
 * ставится компонентом.
 */
export function useBoxBorderTarget({ id, kind = 'title', border, apply, enabled = true, rootRef }) {
  const target = useBorderTarget({ id, kind, border, apply });

  useEffect(() => {
    if (!enabled) return undefined;

    const handlePointerDown = (event) => {
      const node = event.target;
      if (rootRef?.current?.contains(node)) return;
      if (node?.closest?.('.toolbar, .tool-dropdown, .note-popover, .modal-overlay')) return;

      const { target: current, clearTarget } = useBorderStore.getState();
      if (current?.id === id) clearTarget(id);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [enabled, id, rootRef]);

  return {
    activate: target.activate,
    bind: enabled ? { onPointerDownCapture: target.activate, onFocusCapture: target.activate } : {},
  };
}

/**
 * Склеивает приёмы двух целей на одном элементе: заголовок — место и
 * «Заливки», и «Рамки», поэтому обработчики клика и фокуса нужны оба.
 * Без склейки второй bind перекрыл бы onPointerDownCapture/onFocusCapture
 * первого (одни и те же пропсы), и заливка перестала бы видеть заголовок.
 * ref остаётся один — от первой цели (у заголовка он общий).
 */
export function mergeTargetBinds(...binds) {
  const merged = {};

  for (const bind of binds) {
    if (!bind) continue;

    for (const [key, value] of Object.entries(bind)) {
      const prev = merged[key];

      if (!prev || !value) {
        merged[key] = value ?? prev;
      } else if (key === 'ref') {
        merged.ref = value;
      } else {
        merged[key] = (event) => {
          prev(event);
          value(event);
        };
      }
    }
  }

  return merged;
}
