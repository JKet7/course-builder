import { create } from 'zustand';

/**
 * Выделение нескольких ячеек таблицы (ТЗ «Общее редактирование нескольких
 * ячеек таблицы», п. 6).
 *
 * Панель инструментов одна на блок и обычно работает с активным Tiptap
 * (`store/editorStore.js`). Когда автор выделил несколько ячеек таблицы,
 * курсора в Tiptap может не быть вовсе (редактор ячейки смонтирован только
 * у той ячейки, которую правят), поэтому таблица сообщает о себе сюда: набор
 * ключей "row:col", прямоугольник, счётчик и обработчик команд
 * `apply(command, payload)`. Панель при таком выделении направляет команды
 * в обработчик таблицы, а не в активный редактор, и после команды выделение
 * остаётся — можно применить несколько команд подряд (п. 6 ТЗ).
 *
 * selection: { id, keys, rect, count, canUndo, canRedo } — id таблицы
 * (фрагмента), keys — набор ключей (null — выделение прямоугольное), rect —
 * прямоугольник выделения, count — сколько ячеек выделено, canUndo/canRedo —
 * есть ли что отменить в истории таблицы (п. 7 ТЗ). handler: { id, apply } —
 * тот же id, чтобы выделение одной таблицы не ушло в обработчик другой.
 */

/** Сколько ячеек должно быть выделено, чтобы панель работала с таблицей. */
export const CELLS_COMMAND_MIN = 2;

/**
 * Отмена/повтор пакетной операции (п. 7 ТЗ): команда панели «Отменить» /
 * «Повторить» при выделении ячеек идёт в историю таблицы, а не в активный
 * Tiptap — одна команда панели отменяет всю операцию на всех ячейках.
 */
export const TABLE_HISTORY_COMMAND = { UNDO: 'undo', REDO: 'redo' };

/** То же выделение: стор не перерисовывает панель по мелочам. */
function sameSelection(a, b) {
  if (!a || !b) return a === b;
  if (a.id !== b.id || a.count !== b.count) return false;
  if (a.canUndo !== b.canUndo || a.canRedo !== b.canRedo) return false;
  if (JSON.stringify(a.rect) !== JSON.stringify(b.rect)) return false;
  return JSON.stringify(a.keys) === JSON.stringify(b.keys);
}

export const useTableSelectionStore = create((set, get) => ({
  /** Выделение ячеек таблицы (null — выделения нет). */
  selection: null,
  /** Обработчик команд таблицы: { id, apply(command, payload) => boolean }. */
  handler: null,

  /** Таблица сообщила о выделении: { id, keys, rect, count } или null. */
  setSelection: (selection) => {
    if (!selection?.id) {
      if (get().selection) set({ selection: null });
      return;
    }

    const next = {
      id: selection.id,
      keys: Array.isArray(selection.keys) ? [...selection.keys] : null,
      rect: selection.rect ? { ...selection.rect } : null,
      count: Math.max(0, Number(selection.count) || 0),
      canUndo: Boolean(selection.canUndo),
      canRedo: Boolean(selection.canRedo),
    };

    if (sameSelection(get().selection, next)) return;
    set({ selection: next });
  },

  /** Таблица зарегистрировала обработчик команд (или сняла его: null). */
  setHandler: (handler) => {
    const next = handler?.id && typeof handler.apply === 'function' ? handler : null;
    if (get().handler === next) return;
    set({ handler: next });
  },

  /** Таблица ушла с экрана или выделение снято: её обработчик больше не нужен. */
  clearHandler: (id) => {
    const { handler } = get();
    if (!handler) return;
    if (id && handler.id !== id) return;
    set({ handler: null });
  },

  /** Выделение снято (или таблица ушла с экрана — по её id). */
  clearSelection: (id) => {
    const { selection } = get();
    if (!selection) return;
    if (id && selection.id !== id) return;
    set({ selection: null });
  },

  /**
   * Команда панели инструментов — в выделенные ячейки (п. 6 ТЗ).
   * Без выделения больше одной ячейки или без обработчика — false:
   * команда идёт в активный Tiptap, как раньше.
   */
  applyToSelectedCells: (command, payload) => {
    const { handler, selection } = get();
    if (!handler || !selection || selection.id !== handler.id) return false;
    if (selection.count < CELLS_COMMAND_MIN) return false;

    return Boolean(handler.apply(command, payload));
  },
}));

/** Команды панели сейчас идут в выделение ячеек, а не в активный Tiptap. */
export function cellsTargetActive(state) {
  const { selection, handler } = state ?? {};
  if (!selection || !handler || selection.id !== handler.id) return false;
  return selection.count >= CELLS_COMMAND_MIN;
}

/** Хук: активно ли выделение нескольких ячеек (для панели инструментов). */
export function useCellsTarget() {
  return useTableSelectionStore((state) => cellsTargetActive(state));
}

/** Хук: сколько ячеек выделено в таблице (0 — выделения нет). */
export function useCellsCount() {
  return useTableSelectionStore((state) => state.selection?.count ?? 0);
}

/** Хук: текущее выделение ячеек (null — выделения нет). */
export function useCellsSelection() {
  return useTableSelectionStore((state) => state.selection);
}
