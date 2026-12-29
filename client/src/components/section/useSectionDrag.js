import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { droppedIds } from '../../utils/helpers.js';
import { ORPHAN_GROUP_ID } from '../../utils/sections.js';

/**
 * Перетаскивание в аккордеоне разделов (ТЗ «Разделы», п. 2.3, подзадача 10):
 * разделы меняются местами, блоки переставляются внутри своего раздела и
 * переносятся в другой раздел — в том числе в служебный «Без раздела».
 *
 * Ручки-грипа нет: раздел тянется за строку, блок — за карточку; поля ввода,
 * меню «⋮», посторонние кнопки и ссылки перетаскивание не начинают. На
 * тач-экранах drag включается долгим нажатием (как в useListReorder).
 *
 * groups — разделы с блоками (utils/sections.js: groupBlocksBySection);
 * enabled — можно ли тащить (редактор и нет поиска: при поиске список неполный,
 * и порядок курса сдвинулся бы непредсказуемо);
 * onReorderSections(orderedIds) — новый порядок разделов курса (без служебной
 * группы «Без раздела»: записи в базе у неё нет, она всегда в конце);
 * onReorderBlocks(sectionId, orderedIds) — порядок блоков внутри раздела;
 * onMoveBlock(block, sectionId, orderedIds) — перенос блока в другой раздел:
 * пустой sectionId — «Без раздела», orderedIds — место блока в новом разделе
 * (null — блок встаёт в конец раздела).
 *
 * sectionProps(groupId) и blockProps(blockId, sectionId) — draggable и
 * обработчики drag/drop/pointerdown для строки раздела и строки блока;
 * drag — что ведут сейчас, over — над чем курсор (для подсветки строк);
 * notice — сообщение для aria-live.
 */

/** Что не должно начинать перетаскивание строки. */
const DRAG_BLOCKERS =
  'input, textarea, select, a:not(.block-item__main), [contenteditable="true"], .menu, button:not(.section-item__head)';

/** Длительность удержания пальца, после которого начинается drag (тач). */
const LONG_PRESS_MS = 350;

/** id раздела для API: у служебной группы «Без раздела» записи в базе нет. */
const apiSectionId = (groupId) => (groupId === ORPHAN_GROUP_ID ? '' : groupId);

export default function useSectionDrag({
  groups,
  enabled = false,
  onReorderSections,
  onReorderBlocks,
  onMoveBlock,
}) {
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [notice, setNotice] = useState('');

  // Обработчики событий читают свежие данные через ref: drag идёт секундами,
  // а списки разделов и блоков за это время могут перечитаться с сервера.
  const groupsRef = useRef(groups);
  const dragRef = useRef(null);
  const overRef = useRef(null);
  const touchRef = useRef(null);

  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  // Порядок настоящих разделов курса: служебная группа «Без раздела» в
  // перестановке не участвует и всегда остаётся в конце списка.
  const sectionIds = useMemo(
    () => groups.filter((group) => group.id !== ORPHAN_GROUP_ID).map((group) => group.id),
    [groups],
  );
  const sectionIdsRef = useRef(sectionIds);

  useEffect(() => {
    sectionIdsRef.current = sectionIds;
  }, [sectionIds]);

  const groupOf = useCallback((id) => groupsRef.current.find((group) => group.id === id) ?? null, []);

  const updateDrag = useCallback((next) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  const updateOver = useCallback((next) => {
    const prev = overRef.current;
    const same =
      prev === next ||
      (prev && next && prev.kind === next.kind && prev.id === next.id && prev.sectionId === next.sectionId);

    overRef.current = next;
    if (!same) setOver(next);
  }, []);

  const finish = useCallback(() => {
    updateDrag(null);
    updateOver(null);
  }, [updateDrag, updateOver]);

  /** Бросок на раздел: раздел встаёт на место цели, блок — в конец раздела. */
  const dropOnSection = useCallback(
    (source, targetId) => {
      if (!source?.id || !targetId) return;

      if (source.kind === 'section') {
        if (targetId === ORPHAN_GROUP_ID || source.id === targetId) return;

        const next = droppedIds(sectionIdsRef.current, source.id, targetId);
        if (!next) return;

        setNotice(`Раздел «${source.title}» перемещён на позицию ${next.indexOf(source.id) + 1}`);
        onReorderSections?.(next);
        return;
      }

      // Блок уже в этом разделе — порядок не меняем
      if (source.sectionId === targetId) return;

      const group = groupOf(targetId);
      if (!group) return;

      setNotice(`Блок «${source.title}» перемещён в раздел «${group.title}»`);
      onMoveBlock?.(source.block, apiSectionId(targetId), null);
    },
    [groupOf, onMoveBlock, onReorderSections],
  );

  /**
   * Бросок на блок: в своём разделе — перестановка (блок встаёт на место
   * цели), из другого раздела — перенос на это же место.
   */
  const dropOnBlock = useCallback(
    (source, targetBlockId, targetSectionId) => {
      if (source?.kind !== 'block' || !targetBlockId) return;

      const group = groupOf(targetSectionId);
      if (!group) return;

      const apiId = apiSectionId(targetSectionId);
      const targetIds = group.blocks.map((block) => block.id);

      if (source.sectionId === targetSectionId) {
        // У служебной группы нет раздела в базе — порядок её блоков не меняем
        if (!apiId) return;

        const next = droppedIds(targetIds, source.id, targetBlockId);
        if (!next) return;

        setNotice(`Блок «${source.title}» перемещён на позицию ${next.indexOf(source.id) + 1}`);
        onReorderBlocks?.(apiId, next);
        return;
      }

      const index = targetIds.indexOf(targetBlockId);
      if (index < 0) return;

      const next = [...targetIds];
      next.splice(index, 0, source.id);

      setNotice(`Блок «${source.title}» перемещён в раздел «${group.title}»`);
      onMoveBlock?.(source.block, apiId, apiId ? next : null);
    },
    [groupOf, onMoveBlock, onReorderBlocks],
  );

  /** Источник перетаскивания: раздел по id, блок — по id и своему разделу. */
  const sectionSource = useCallback(
    (groupId) => {
      const group = groupOf(groupId);
      return group ? { kind: 'section', id: group.id, title: group.title } : null;
    },
    [groupOf],
  );

  const blockSource = useCallback(
    (blockId, sectionId) => {
      const block = groupOf(sectionId)?.blocks.find((item) => item.id === blockId) ?? null;
      return block ? { kind: 'block', id: block.id, sectionId, title: block.title, block } : null;
    },
    [groupOf],
  );

  const startDrag = (event, source) => {
    updateDrag(source);
    updateOver(null);

    event.dataTransfer?.setData('text/plain', String(source.id));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  };

  /**
   * Долгое нажатие пальцем (тач): до срабатывания таймера обычное движение —
   * это прокрутка списка, её не перехватываем.
   */
  const pressTouch = useCallback(
    (event, source) => {
      if (event.pointerType === 'mouse' || event.button) return;

      const startX = event.clientX;
      const startY = event.clientY;
      const timer = setTimeout(() => {
        if (!touchRef.current) return;

        touchRef.current.active = true;
        touchRef.current.timer = null;
        updateDrag(touchRef.current.source);
        updateOver(null);
      }, LONG_PRESS_MS);

      touchRef.current = { source, timer, active: false, startX, startY };
    },
    [updateDrag, updateOver],
  );

  const stopTouch = useCallback(() => {
    const state = touchRef.current;
    if (state?.timer) clearTimeout(state.timer);
    touchRef.current = null;
  }, []);

  /**
   * Цель под пальцем: строка блока или строка раздела (по data-атрибутам).
   * У блока свой раздел — родительская строка [data-section-id].
   */
  const touchTarget = (element, source) => {
    const blockRow = element?.closest?.('[data-block-id]') ?? null;
    const sectionId =
      element?.closest?.('[data-section-id]')?.dataset?.sectionId ?? null;

    if (source.kind === 'block' && blockRow) {
      const blockId = blockRow.dataset.blockId;
      if (blockId === source.id) return null;
      return { kind: 'block', id: blockId, sectionId };
    }

    if (!sectionId) return null;
    if (source.kind === 'section' && sectionId === source.id) return null;
    return { kind: 'section', id: sectionId };
  };

  // Тач: палец ведёт строку, цель ищется по элементу под пальцем. До включения
  // drag обычное движение пальца — это прокрутка списка.
  useEffect(() => {
    if (!enabled) return undefined;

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
      updateOver(touchTarget(under, state.source));
    };

    const handleUp = () => {
      const state = touchRef.current;
      if (!state) return;

      const target = overRef.current;
      stopTouch();
      if (!state.active) return;

      finish();
      if (!target) return;
      if (target.kind === 'block') dropOnBlock(state.source, target.id, target.sectionId);
      else dropOnSection(state.source, target.id);
    };

    document.addEventListener('pointermove', handleMove, { passive: false });
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleUp);

    return () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleUp);
    };
  }, [dropOnBlock, dropOnSection, enabled, finish, stopTouch, updateOver]);

  /**
   * Строка раздела: источник перестановки (если раздел настоящий и их больше
   * одного) и цель для блоков из других разделов — в том числе для служебной
   * группы «Без раздела», куда блок тоже можно перенести.
   */
  const sectionProps = useCallback(
    (groupId) => {
      if (!enabled) return {};

      const canDrag =
        groupId !== ORPHAN_GROUP_ID && Boolean(onReorderSections) && sectionIds.length > 1;

      return {
        ...(canDrag ? { draggable: true } : {}),
        onDragStart: (event) => {
          // Блок внутри раздела тянется сам: его dragstart всплывает сюда
          if (event.target?.closest?.('[data-block-id]')) return;

          if (event.target?.closest?.(DRAG_BLOCKERS)) {
            event.preventDefault();
            return;
          }

          const source = sectionSource(groupId);
          if (source) startDrag(event, source);
        },
        onDragEnd: finish,
        onDragOver: (event) => {
          const current = dragRef.current;
          if (!current) return;

          if (current.kind === 'section') {
            // Служебная группа и сам раздел целями не бывают
            if (groupId === ORPHAN_GROUP_ID || groupId === current.id) return;
          } else if (current.sectionId === groupId) {
            // Свой раздел целью не подсвечиваем: блок уже в нём
            return;
          }

          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          updateOver({ kind: 'section', id: groupId });
        },
        onDrop: (event) => {
          const current = dragRef.current;
          if (!current) return;

          event.preventDefault();
          finish();
          dropOnSection(current, groupId);
        },
        onPointerDown: (event) => {
          if (event.target?.closest?.('[data-block-id]')) return;
          if (event.target?.closest?.(DRAG_BLOCKERS)) return;

          const source = sectionSource(groupId);
          if (source) pressTouch(event, source);
        },
      };
    },
    [dropOnSection, enabled, finish, onReorderSections, pressTouch, sectionIds, sectionSource, updateOver],
  );

  /**
   * Строка блока: блок тянется за карточку; бросок на карточку своего раздела
   * меняет порядок, на карточку или строку другого раздела — переносит блок.
   */
  const blockProps = useCallback(
    (blockId, sectionId) => {
      if (!enabled || (!onReorderBlocks && !onMoveBlock)) return {};

      return {
        draggable: true,
        onDragStart: (event) => {
          if (event.target?.closest?.(DRAG_BLOCKERS)) {
            event.preventDefault();
            return;
          }

          const source = blockSource(blockId, sectionId);
          if (!source) return;

          // Иначе строку раздела начнёт тянуть родитель
          event.stopPropagation();
          startDrag(event, source);
        },
        onDragEnd: finish,
        onDragOver: (event) => {
          const current = dragRef.current;
          if (current?.kind !== 'block') return;

          // Цель — конкретная карточка, а не весь раздел
          event.stopPropagation();
          if (current.id === blockId) {
            updateOver(null);
            return;
          }

          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          updateOver({ kind: 'block', id: blockId, sectionId });
        },
        onDrop: (event) => {
          const current = dragRef.current;
          if (current?.kind !== 'block') return;

          event.preventDefault();
          event.stopPropagation();
          finish();
          dropOnBlock(current, blockId, sectionId);
        },
        onPointerDown: (event) => {
          if (event.target?.closest?.(DRAG_BLOCKERS)) return;

          const source = blockSource(blockId, sectionId);
          if (source) pressTouch(event, source);
        },
      };
    },
    [blockSource, dropOnBlock, enabled, finish, onMoveBlock, onReorderBlocks, pressTouch, updateOver],
  );

  return { drag, over, notice, sectionProps, blockProps };
}
