import { useCallback, useEffect, useRef, useState } from 'react';
import { droppedIds } from '../../utils/helpers.js';

/**
 * Что не должно начинать перетаскивание строки: поля ввода, ссылки и кнопки
 * действий, Tiptap, меню «⋮», фрагменты контента и строки пар.
 *
 * Кнопка-название строки и ссылка-название карточки — это сама строка, поэтому
 * они не блокеры: `.slide-list__btn` («Содержание» теории, памятки и
 * глоссария), `.group-item__btn` (группы теста) и `.block-item__main`
 * (карточка блока в левой панели курса) тянут строку целиком.
 */
const DRAG_BLOCKERS =
  'input, textarea, select, a:not(.block-item__main), [contenteditable="true"], .menu, button:not(.slide-list__btn):not(.group-item__btn), .content-card, .pair-row, .option-row';

/** Длительность удержания пальца, после которого начинается drag (тач). */
const LONG_PRESS_MS = 350;

/**
 * Перестановка строк одного списка: drag&drop (мышь и тач long-press). Ручки
 * «≡» нет — строка тянется целиком за свободное место.
 *
 * ids — текущий порядок id; onReorder(orderedIds) сохраняет новый порядок
 * (оптимистично обновляет стор и шлёт PUT …/reorder).
 *
 * rowProps(id) — draggable и обработчики drag для строки (на неё же ставьте
 * data-reorder-id={id}: по нему тач находит цель под пальцем);
 * handleProps(id) — onPointerDown для long-press на тач-экранах;
 * notice — текст «Перемещено на позицию N» для aria-live.
 */
export default function useListReorder(ids, onReorder) {
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const [notice, setNotice] = useState('');

  // Обработчики тач-перетаскивания читают свежие значения через ref.
  const overRef = useRef(null);
  const touchRef = useRef(null);

  useEffect(() => {
    overRef.current = overId;
  }, [overId]);

  const apply = useCallback(
    (orderedIds, movedId) => {
      if (!orderedIds) return;

      const position = orderedIds.indexOf(movedId) + 1;
      if (position > 0) setNotice(`Перемещено на позицию ${position}`);

      onReorder?.(orderedIds);
    },
    [onReorder],
  );

  const drop = useCallback(
    (targetId, sourceId = null) => {
      const source = sourceId ?? dragId;

      setDragId(null);
      setOverId(null);
      if (!source || source === targetId) return;

      apply(droppedIds(ids, source, targetId), source);
    },
    [apply, dragId, ids],
  );

  const rowProps = useCallback(
    (id) => ({
      draggable: true,
      onDragStart: (event) => {
        const target = event.target;
        const blocked = target?.closest?.(DRAG_BLOCKERS);

        if (blocked) {
          // Вложенный перетаскиваемый элемент (фрагмент внутри карточки памятки)
          // тянется сам: строку не тащим и чужой drag не отменяем.
          if (blocked.getAttribute?.('draggable') === 'true') return;

          event.preventDefault();
          return;
        }

        setDragId(id);
        event.dataTransfer?.setData('text/plain', String(id));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      },
      onDragEnd: () => {
        setDragId(null);
        setOverId(null);
      },
      onDragOver: (event) => {
        if (!dragId || dragId === id) return;

        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        if (overId !== id) setOverId(id);
      },
      onDrop: (event) => {
        event.preventDefault();
        event.stopPropagation();
        drop(id);
      },
    }),
    [dragId, drop, overId],
  );

  // Тач: долгое нажатие на ручке включает перетаскивание, палец ведёт строку,
  // цель ищется по элементу под пальцем ([data-reorder-id]). До включения
  // drag обычное движение пальца — это прокрутка списка, её не перехватываем.
  const stopTouch = useCallback(() => {
    const state = touchRef.current;
    if (state?.timer) clearTimeout(state.timer);
    touchRef.current = null;
  }, []);

  useEffect(() => {
    const handleMove = (event) => {
      const state = touchRef.current;
      if (!state) return;

      if (!state.active) {
        const dx = Math.abs(event.clientX - state.startX);
        const dy = Math.abs(event.clientY - state.startY);
        if (dx > 10 || dy > 10) stopTouch();
        return;
      }

      event.preventDefault();
      const under = document.elementFromPoint?.(event.clientX, event.clientY);
      const row = under?.closest?.('[data-reorder-id]');
      const targetId = row?.dataset?.reorderId ?? null;
      if (targetId && targetId !== state.id) setOverId(targetId);
    };

    const handleUp = () => {
      const state = touchRef.current;
      if (!state) return;

      const targetId = overRef.current;
      stopTouch();
      if (state.active && targetId && targetId !== state.id) drop(targetId, state.id);
      else {
        setDragId(null);
        setOverId(null);
      }
    };

    document.addEventListener('pointermove', handleMove, { passive: false });
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleUp);

    return () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleUp);
    };
  }, [drop, stopTouch]);

  const handleProps = useCallback(
    (id) => ({
      onPointerDown: (event) => {
        if (event.pointerType === 'mouse' || event.button) return;
        // Строки без ручки (например, «Содержание») тянутся за всё свободное
        // место: поля ввода, «⋮» и посторонние кнопки long-press не начинают.
        if (event.target?.closest?.(DRAG_BLOCKERS)) return;

        const startX = event.clientX;
        const startY = event.clientY;
        const timer = setTimeout(() => {
          if (!touchRef.current) return;
          touchRef.current.active = true;
          touchRef.current.timer = null;
          setDragId(id);
        }, LONG_PRESS_MS);

        touchRef.current = { id, timer, active: false, startX, startY };
      },
    }),
    [],
  );

  return { dragId, overId, notice, rowProps, handleProps, drop };
}
