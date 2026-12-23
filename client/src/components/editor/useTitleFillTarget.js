import { useEffect, useRef } from 'react';
import { useFillStore, useFillTarget } from '../../store/fillStore.js';

/**
 * Заголовок как место заливки (ТЗ «Заливка», п. 2, подзадача 9): фон заголовка
 * слайда, карточки памятки или термина.
 *
 * Клик или фокус по заголовку делает его местом кнопки «Заливка» (п. 1.3 ТЗ),
 * клик мимо — снимает цель, и кнопка снова неактивна (п. 1.4 ТЗ). Заголовок —
 * такое же rich-text поле, как фрагмент: выделенные слова красит метка fill
 * (useTextFillTarget), а без выделения поле возвращает эту цель (onFillFallback).
 *
 * Возвращает { bind, activate }: bind вешается на контейнер заголовка (ref и
 * обработчики клика/фокуса), activate — как onFillFallback для Tiptap-поля.
 *
 * rootRef — готовый ref элемента заголовка: он же нужен соседней цели «Рамка»
 * того же заголовка (useBoxBorderTarget), чтобы клик мимо снимал обе цели.
 */
export function useTitleFillTarget({ id, kind = 'title', fill, apply, enabled = true, rootRef: externalRef }) {
  const ownRef = useRef(null);
  const rootRef = externalRef ?? ownRef;
  const target = useFillTarget({ id, kind, fill, apply });

  // Клик мимо заголовка (и не по панели инструментов с её палитрой) снимает
  // цель — как у карточки фрагмента
  useEffect(() => {
    if (!enabled) return undefined;

    const handlePointerDown = (event) => {
      const node = event.target;
      if (rootRef.current?.contains(node)) return;
      if (node?.closest?.('.toolbar, .tool-dropdown, .note-popover, .modal-overlay')) return;

      const { target: current, clearTarget } = useFillStore.getState();
      if (current?.id === id) clearTarget(id);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [enabled, id]);

  return {
    activate: target.activate,
    bind: enabled
      ? {
          ref: rootRef,
          onPointerDownCapture: target.activate,
          onFocusCapture: target.activate,
        }
      : { ref: rootRef },
  };
}
