import { cellsTargetActive, useCellsTarget, useTableSelectionStore } from '../../../store/tableSelectionStore.js';

/**
 * Маршрутизация команд панели инструментов (ТЗ «Общее редактирование
 * нескольких ячеек таблицы», п. 6).
 *
 * Пока в таблице выделено больше одной ячейки, команды существующей панели
 * идут в обработчик таблицы (`applyToSelectedCells`), а не в активный Tiptap:
 * курсора в редакторе может не быть вовсе, а выделение ячеек приоритетнее
 * активного поля. Без выделения поведение прежнее — команда идёт в активный
 * редактор (fallback).
 *
 * Возвращает:
 * - cells — сейчас работает выделение ячеек (команды идут в таблицу);
 * - editorReady — активный редактор готов принять команду;
 * - ready — команду можно выполнить (активный редактор или выделение ячеек);
 * - run(command, payload, fallback) — выполнить команду панели;
 * - active(name, attrs) — активна ли метка у активного редактора (при
 *   выделении ячеек состояние чужого редактора не показываем).
 */
export function useCellCommands(editor) {
  const cells = useCellsTarget();
  const editorReady = Boolean(editor) && !editor.isDestroyed;

  return {
    cells,
    editorReady,
    ready: editorReady || cells,

    run: (command, payload, fallback) => {
      const store = useTableSelectionStore.getState();

      // Выделение ячеек приоритетнее активного Tiptap (п. 6 ТЗ): команда
      // целиком уходит в таблицу, даже если менять в ячейках нечего
      if (cellsTargetActive(store)) return store.applyToSelectedCells(command, payload);

      // Без активного редактора команду выполнять негде
      if (!editorReady) return false;
      return Boolean(fallback?.());
    },

    active: (name, attrs) => !cells && editorReady && editor.isActive(name, attrs),
  };
}
