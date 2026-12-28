import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import CellEditor from './CellEditor.jsx';
import EditorField, { EditorActions } from './EditorField.jsx';
import NoteTip, { useNoteTip } from '../NoteTip.jsx';
import ConfirmModal from '../../ui/ConfirmModal.jsx';
import Icon from '../../ui/Icon.jsx';
import { parseCsv } from '../../../utils/csv.js';
import { useFillDark, useFillStore, useFillTarget } from '../../../store/fillStore.js';
import { CELLS_COMMAND_MIN, TABLE_HISTORY_COMMAND, useTableSelectionStore } from '../../../store/tableSelectionStore.js';
import { applyCellsFill, cellsFill } from '../../../utils/table.js';
import { applyCellsCommand } from '../../../utils/cellCommands.js';
import { fillStyle } from '../../../utils/fill.js';
import { CONTENT_LIMITS, pluralize } from '../../../utils/helpers.js';
import { collectNotes } from '../../../utils/notes.js';
import { dropIndicator, dropSlotAt, moveItem, slotToIndex } from '../../../utils/testEditor.js';
import { DocContent } from '../ContentRenderer.jsx';
import {
  anchorOf,
  canMerge,
  canUnmerge,
  cellFillAt,
  cellKey,
  clearCells,
  columnLabel,
  cursorRowAfterDelete,
  deleteTableRows,
  extendCellSelection,
  hasTextOutsideAnchor,
  insertTableColumn,
  insertTableRow,
  isCovered,
  keyCell,
  mergeAt,
  mergeRectCells,
  nextAnchor,
  nextInOrder,
  normalizeTableData,
  pasteMatrix,
  permuteColumns,
  permuteRows,
  resizeTable,
  selectedRows,
  selectionKeys,
  selectionRect,
  setCellDoc,
  tableToTsv,
  toggleCellSelection,
  unmergeRectCells,
} from '../../../utils/table.js';

/** Пределы таблицы: те же, что проверяет сервер. */
const LIMITS = { columns: CONTENT_LIMITS.tableColumns, rows: CONTENT_LIMITS.tableRows };

/** Сколько показывать подсказку о буфере обмена. */
const NOTICE_TIMEOUT = 5000;

/** Сколько шагов истории таблицы помним (Ctrl+Z / Ctrl+Y, п. 7 ТЗ). */
const HISTORY_LIMIT = 50;

/** Сдвиг указателя (px), после которого нажатие на заголовок становится перетаскиванием. */
const DRAG_START_PX = 5;

/** Тач: сколько держать палец на заголовке, чтобы строка или столбец «взялись» (до этого палец листает таблицу). */
const LONG_PRESS_MS = 350;

/** Тач: сдвиг пальца до «взятия» — это уже прокрутка, жест отменяется. */
const LONG_PRESS_MOVE = 10;

/** Насколько за краем сетки (выше первой строки, левее первого столбца…) ещё ловится крайний слот. */
const DROP_EDGE = 28;

/** Одна и та же ячейка (объединённая — по верхней левой). */
const sameCell = (a, b) => Boolean(a && b) && a.row === b.row && a.col === b.col;

/**
 * Выделение в границах таблицы. Шаг истории таблицы возвращает и курсор
 * (ТЗ «Удалить строку», п. 3.7), а сетка того снимка может быть меньше —
 * например, отмена после удаления строк возвращает пустую таблицу.
 */
function fitSelection(data, selection) {
  if (data.rows <= 0) return { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 }, keys: null };

  const clampCell = (cell) => ({
    row: Math.min(Math.max(Number(cell?.row) || 0, 0), data.rows - 1),
    col: Math.min(Math.max(Number(cell?.col) || 0, 0), data.columns - 1),
  });
  const keys = Array.isArray(selection?.keys)
    ? selection.keys.filter((key) => {
        const cell = keyCell(key);
        return Boolean(cell) && cell.row < data.rows && cell.col < data.columns;
      })
    : null;

  return { anchor: clampCell(selection?.anchor), focus: clampCell(selection?.focus), keys: keys?.length ? keys : null };
}

/**
 * Редактор таблицы.
 *
 * Ячейки — Tiptap-документы: клик по ячейке открывает в ней редактор, а панель
 * инструментов блока форматирует текст (жирный, курсив, цвет, размер, списки,
 * ссылки и примечания). Выделение диапазона — мышью (зажать и протянуть),
 * Shift+клик или Shift+стрелки, Delete очищает выделенные ячейки. Объединение
 * и разделение ячеек работают как в Google Таблицах, данные копируются и
 * вставляются через буфер обмена в формате TSV (как у Excel и Google Таблиц).
 *
 * «Удалить строку» (ТЗ «Удалить строку») убирает все строки выделения целиком,
 * как Google Таблицы: строка курсора или все накрытые диапазоном строки, даже
 * если выделена только часть их ячеек. Последнюю строку тоже можно удалить —
 * таблица остаётся пустой и показывает пустое состояние с добавлением строки.
 * Курсор встаёт на строку выше удалённых (или на первую оставшуюся), отмена
 * возвращает строки и курсор одним шагом истории.
 *
 * Заливка ячеек (ТЗ «Заливка», п. 2, 4.6): таблица — место кнопки «Заливка»
 * (kind 'table'), она красит выделенные ячейки — одну, диапазон, строку,
 * столбец или всю таблицу (Ctrl+A). Выделение — протяжкой мышью, Shift+клик
 * или Shift+стрелки; заливка хранится в data.cellFills (utils/table.js).
 * Внутри открытой ячейки заливка красит выделенные слова (метка fill), а без
 * выделения слов — саму ячейку (см. CellEditor / useTextFillTarget).
 *
 * Рамка таблицы (ТЗ «Рамка», п. 3.1, 4.2) — одна на всю таблицу: её рисует
 * плашка .content-fill вокруг сетки (frame приходит из ContentEditor — те же
 * правила, что у чтения и печати: классы и стиль из borderProps), поэтому
 * отдельная ячейка или диапазон ячеек рамкой не обводятся. В открытой ячейке
 * выделенные слова обводит метка border, а без выделения слов рамка
 * возвращается таблице (onBorderFallback — так же, как onFillFallback у
 * заливки). Частичная рамка (ТЗ «Рамка по отдельным сторонам», п. 3.3) —
 * те же классы .border-partial--* и переменные --border-*, что у остальных
 * фрагментов: полосы рисуют псевдоэлементы плашки.
 *
 * Общее редактирование нескольких ячеек (ТЗ «Общее редактирование нескольких
 * ячеек таблицы», п. 2.2, 2.3, 6): выделение — это прямоугольный диапазон
 * (anchor→focus) или набор несмежных ячеек (`keys`, Ctrl/Cmd+клик). Пока
 * выделено больше одной ячейки, таблица сообщает о себе в tableSelectionStore:
 * панель инструментов блока направляет команды в её обработчик, а не в
 * активный Tiptap. Рядом с сеткой тогда виден счётчик «Выбрано N ячеек».
 *
 * Перетаскивание строк и столбцов (ТЗ «Перетаскивание», п. 4.1): строку тянут
 * за номер, столбец — за букву в заголовке сетки; жест указателем, как у строк
 * вопроса теста (QuestionCard): призрак «Строка N» / «Столбец B» едет за
 * курсором, линия над/под строкой или слева/справа от столбца показывает
 * место вставки, взятая строка или столбец подсвечены акцентом, курсор на
 * время перетаскивания — grabbing, текст не выделяется. Нажатие на заголовок
 * выделяет весь столбец или всю строку (как в Google Таблицах) и закрывает
 * открытую ячейку — это и есть выход из неё; пока курсор в ячейке и заголовок
 * не нажимали, с клавиатуры он не берётся. Порядок меняют permuteRows и
 * permuteColumns — один шаг истории таблицы, выделение ячеек после броска
 * сбрасывается. Родной drag блока (карточки фрагмента) из таблицы не
 * начинается: заголовки и ячейки — свои жесты, как у строк вопроса теста.
 *
 * С клавиатуры заголовок в фокусе (Tab) берётся пробелом или Enter, стрелки
 * ↑↓ (для строк) и ←→ (для столбцов) двигают его сразу, как рука: промежуточные
 * шаги — предпросмотр без истории, Enter фиксирует перестановку одним шагом
 * истории, Esc возвращает порядок, бывший до «взятия». Подсказка для программ
 * чтения с экрана подключена через aria-describedby, ход перестановки читает
 * роль status. На тач-экранах заголовок берут долгим нажатием (350 мс): до него
 * палец листает таблицу, сдвиг больше 10 px — прокрутка, а не перестановка.
 */
export default function TableEditor({
  content,
  onChange,
  noteOffset = 0,
  onActivate,
  frame = null,
  onBorderFallback,
}) {
  const [data, setData] = useState(() => normalizeTableData(content.data, LIMITS));
  const [selection, setSelection] = useState(() => ({
    anchor: { row: 0, col: 0 },
    focus: { row: 0, col: 0 },
    keys: null,
  }));
  const [editing, setEditing] = useState(null);
  const [pendingMerge, setPendingMerge] = useState(null);
  const [notice, setNotice] = useState('');
  // Перетаскивание за заголовок (ТЗ «Перетаскивание», п. 4.1): ось ('row' |
  // 'col'), что тянем (source — индекс строки или столбца) и слот вставки
  // между строками / столбцами (линия-индикатор)
  const [headDrag, setHeadDragState] = useState(null);
  const headDragRef = useRef(null);
  // Заголовок, взятый с клавиатуры: та же ось, текущее место index и место
  // origin, где его взяли (Esc возвращает порядок, бывший до «взятия»)
  const [headGrab, setHeadGrabState] = useState(null);
  const headGrabRef = useRef(null);
  // Что говорить программам чтения с экрана: взяли, позиция, зафиксировали
  const [grabNotice, setGrabNotice] = useState('');
  // Снимок таблицы на момент «взятия» — к нему возвращает Esc, а при фиксации
  // он становится шагом истории (перестановка с клавиатуры отменяется одним Ctrl+Z)
  const grabSnapshotRef = useRef(null);
  const gestureRef = useRef(null);
  const beginRef = useRef(null);
  const gridRef = useRef(null);
  const dragRef = useRef(null);
  const noticeTimer = useRef(null);
  const rootRef = useRef(null);
  // Ближайший перетаскиваемый предок — карточка фрагмента (.content-card в
  // ContentGrid) — и место последнего нажатия в таблице: родной drag блока из
  // таблицы не начинается (см. эффект «блок не тащится из таблицы»)
  const blockRef = useRef(null);
  const downRef = useRef(null);
  const { tip, openTip, closeTip } = useNoteTip();
  // Тёмная тема затемняет заливку ячеек (п. 5.3 ТЗ) — как у фрагментов
  const dark = useFillDark();
  // Подсказка о перестановке заголовков с клавиатуры — одна на таблицу:
  // заголовки строк и столбцов ссылаются на неё через aria-describedby
  const headHintId = `${useId()}-head`;

  const rect = selectionRect(selection.anchor, selection.focus);
  // Выделение — прямоугольник (keys === null) или набор несмежных ячеек
  // (Ctrl+клик); подсвечиваются в обоих случаях одни и те же ячейки (п. 2.3 ТЗ)
  const selectedKeys = useMemo(() => new Set(selectionKeys(data, selection)), [data, selection]);
  const selectedCount = selectedKeys.size;
  const rectMode = !Array.isArray(selection.keys);

  // Набор ключей выделения по порядку — адресат общих команд панели (п. 3, 6 ТЗ)
  const selectedList = useMemo(() => [...selectedKeys], [selectedKeys]);
  // Объединение и разделение — только для прямоугольного диапазона (п. 2.1 ТЗ)
  const mergeAvailable = rectMode && canMerge(data, rect);
  const splitAvailable = rectMode && canUnmerge(data, rect);

  // Строки, которые удалит «Удалить строку» (ТЗ «Удалить строку», п. 3):
  // диапазон и частичное выделение дают строки целиком, курсор — свою строку
  const rowsToDelete = useMemo(() => selectedRows(data, selection), [data, selection]);
  // Подпись кнопки: при мультивыделении — «Удалить строки», без «(N)» (п. 3.2 ТЗ)
  const deleteLabel = rowsToDelete.length > 1 ? 'Удалить строки' : 'Удалить строку';

  // Номера примечаний сквозные: считаем примечания предыдущих ячеек построчно
  const cellOffsets = useMemo(() => {
    const offsets = new Map();
    let running = Math.max(0, Number(noteOffset) || 0);

    data.cells.forEach((row, rowIndex) => {
      row.forEach((doc, columnIndex) => {
        if (isCovered(data.merges, rowIndex, columnIndex)) return;
        offsets.set(`${rowIndex}-${columnIndex}`, running);
        running += collectNotes(doc).length;
      });
    });

    return offsets;
  }, [data.cells, data.merges, noteOffset]);

  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  /* ------------------------------------------- история таблицы (п. 7 ТЗ) */

  // История таблицы: снимки data вместе с выделением (курсором). Набор текста
  // в открытой ячейке в неё не пишется — у ячейки своя отмена Tiptap; пакетная
  // команда панели, заливка, объединение, вставка и удаление строк — один шаг,
  // поэтому Ctrl+Z отменяет всю операцию сразу на всех выделенных ячейках и
  // возвращает курсор на место (ТЗ «Удалить строку», п. 3.7).
  const historyRef = useRef({ past: [], future: [] });
  const dataRef = useRef(data);
  dataRef.current = data;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  /**
   * Шаг истории задним числом: снимок кладётся в стек отмены, не меняя сами
   * данные. Нужен перестановке с клавиатуры — промежуточные шаги двигают
   * таблицу без истории (предпросмотр), а фиксация кладёт в историю один
   * снимок «как было до взятия», поэтому Ctrl+Z отменяет её целиком.
   */
  const pushHistory = useCallback((entry) => {
    const stack = historyRef.current;
    stack.past.push(entry);
    if (stack.past.length > HISTORY_LIMIT) stack.past.shift();
    stack.future = [];
  }, []);

  const update = useCallback((next, { history = true } = {}) => {
    const current = dataRef.current;
    if (next === current) return;

    if (history) pushHistory({ data: current, selection: selectionRef.current });

    dataRef.current = next;
    setData(next);
    changeRef.current?.(next);
  }, []);

  /** Шаг истории таблицы: +1 — отмена, −1 — повтор. */
  const stepHistory = useCallback((direction) => {
    const stack = historyRef.current;
    const from = direction > 0 ? stack.past : stack.future;
    const to = direction > 0 ? stack.future : stack.past;
    if (from.length === 0) return false;

    const entry = from.pop();
    to.push({ data: dataRef.current, selection: selectionRef.current });

    const next = entry.data;
    dataRef.current = next;
    setData(next);
    changeRef.current?.(next);

    // Курсор возвращается туда, где он был до операции, — в границах той сетки
    const restored = fitSelection(next, entry.selection);
    selectionRef.current = restored;
    setSelection(restored);
    return true;
  }, []);

  /* ------------------------------------------------ заливка ячеек (п. 2, 4.6 ТЗ) */

  // Место заливки — выделенные ячейки таблицы: кнопка «Заливка» в панели
  // форматирует их фон (data.cellFills), как Google Таблицы. Красим именно
  // набор выделенных ячеек, а не охватывающий прямоугольник: у Ctrl-набора
  // (несмежные ячейки) он захватил бы и невыделенные (п. 3, 4 ТЗ)
  const fillId = `table:${content?.id ?? 'local'}`;
  const fillTarget = useFillTarget({
    id: fillId,
    kind: 'table',
    fill: cellsFill(data, selectedList),
    apply: (next) => update(applyCellsFill(dataRef.current, selectedList, next)),
  });

  // Клик мимо таблицы (и не по панели инструментов с её палитрой) снимает
  // цель: кнопка снова неактивна, пока не выбрана другая ячейка или фрагмент
  // (п. 1.4 ТЗ)
  useEffect(() => {
    const handlePointerDown = (event) => {
      const node = event.target;
      if (rootRef.current?.contains(node)) return;
      if (node?.closest?.('.toolbar, .tool-dropdown, .note-popover, .modal-overlay')) return;

      const { target, clearTarget } = useFillStore.getState();
      if (target?.id === fillId) clearTarget(fillId);
      // Команды панели уходят обратно в активный Tiptap: выделение ячеек
      // перестаёт быть целью, пока в таблицу снова не кликнут (п. 6 ТЗ)
      useTableSelectionStore.getState().clearSelection(fillId);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [fillId]);

  /* ---------------------------------------- выделение ячеек в панели (п. 6 ТЗ) */

  // Последнее известное выделение и данные таблицы — для обработчика команд,
  // который живёт в сторе и создаётся один раз (см. applyToCells)
  const keysRef = useRef(selectedList);
  keysRef.current = selectedList;

  // Команда панели инструментов — ко всем выделенным ячейкам (п. 3, 6 ТЗ).
  // Возвращает true, если команда принята таблицей: панель тогда не отправляет
  // её в активный Tiptap. Выделение после команды остаётся — можно применить
  // несколько команд подряд.
  const applyToCells = useCallback(
    (command, payload) => {
      if (command === TABLE_HISTORY_COMMAND.UNDO) return stepHistory(1);
      if (command === TABLE_HISTORY_COMMAND.REDO) return stepHistory(-1);

      const keys = keysRef.current;
      if (keys.length === 0) return false;

      const current = dataRef.current;
      const next = applyCellsCommand(current, keys, command, payload);
      // Одна команда панели — один шаг истории таблицы (п. 7 ТЗ)
      if (next !== current) update(next);
      return true;
    },
    [stepHistory, update],
  );

  // Таблица сообщает панели инструментов своё выделение: набор ячеек,
  // прямоугольник, счётчик и возможность отмены. Пока ячеек больше одной,
  // Toolbar направляет команды в обработчик таблицы, а не в активный Tiptap.
  // Обработчик регистрируется вместе с выделением: если таблиц на слайде
  // несколько, команды получает та, в которой сейчас выделение (п. 6 ТЗ).
  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;

  const publishSelection = () => {
    const store = useTableSelectionStore.getState();
    store.setSelection({
      id: fillId,
      keys: selection.keys ?? null,
      rect: { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right },
      count: selectedCount,
      canUndo,
      canRedo,
    });

    if (selectedCount >= CELLS_COMMAND_MIN) store.setHandler({ id: fillId, apply: applyToCells });
    else store.clearHandler(fillId);
  };

  useEffect(() => {
    publishSelection();
  }, [
    fillId,
    selection.keys,
    rect.top,
    rect.left,
    rect.bottom,
    rect.right,
    selectedCount,
    canUndo,
    canRedo,
    applyToCells,
  ]);

  // Таблица ушла с экрана — её выделение и обработчик панели больше не нужны
  useEffect(
    () => () => {
      const store = useTableSelectionStore.getState();
      store.clearSelection(fillId);
      store.clearHandler(fillId);
    },
    [fillId],
  );

  const showNotice = (text) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), NOTICE_TIMEOUT);
  };

  /** Соседняя ячейка при Tab / Shift+Tab: редактор переезжает вместе с курсором. */
  const moveEditing = (from, delta) => {
    const target = nextInOrder(data, from, delta);
    setSelection({ anchor: target, focus: target, keys: null });
    setEditing(target);
  };

  /** Изменить размеры таблицы: объединения обрезаются, выделение — по границам. */
  const applyResize = (rows, columns) => {
    const next = resizeTable(data, rows, columns);
    update(next);

    const clamp = (cell) => ({
      row: Math.min(cell.row, Math.max(next.rows - 1, 0)),
      col: Math.min(cell.col, next.columns - 1),
    });

    setSelection((current) => ({ anchor: clamp(current.anchor), focus: clamp(current.focus), keys: null }));
    setEditing((current) => (current ? clamp(current) : null));
  };

  /**
   * «Строка» — новая строка выше активной (ТЗ «Добавление строки выше выделения»,
   * п. 3.1–3.3): курсор в строке R даёт строку на месте R, при выделении
   * нескольких строк — над верхней выделенной, пустая таблица получает первую
   * строку. Курсор встаёт в новую строку, в ту же колонку (п. 3.1 ТЗ);
   * объединения и заливку пересчитывает insertTableRow, отмена возвращает
   * таблицу и курсор одним шагом истории (update).
   */
  const addRow = () => {
    if (data.rows >= LIMITS.rows) return;

    // Верхняя строка выделения (у курсора — его строка); пустая таблица — 0
    const rows = selectedRows(data, selection);
    const at = rows.length > 0 ? rows[0] : Math.min(Math.max(Number(selection.anchor?.row) || 0, 0), data.rows);

    const next = insertTableRow(data, at, LIMITS);
    if (next === data) return;

    const column = Math.min(Math.max(Number(selection.anchor?.col) || 0, 0), next.columns - 1);
    update(next);
    setEditing(null);

    // Новая строка пустая — объединений в ней нет, курсор в ту же колонку
    const cell = anchorOf(next.merges, at, column);
    const cursor = { anchor: cell, focus: cell, keys: null };
    selectionRef.current = cursor;
    setSelection(cursor);
  };

  /**
   * «Удалить строку» (ТЗ «Удалить строку», п. 3.1–3.6).
   *
   * Удаляются все строки выделения: у курсора в ячейке — его строка, у
   * диапазона — все накрытые строки целиком, даже если выделена только часть
   * их ячеек (как в Google Таблицах). Последняя строка тоже удаляется: таблица
   * остаётся пустой (п. 3.4), а не блокирует кнопку. Курсор встаёт на строку
   * выше удалённых, а если удалена верхняя — на первую оставшуюся (п. 3.3).
   * Одна операция — один шаг истории: Ctrl+Z возвращает строки и курсор (п. 3.7).
   */
  const deleteRows = () => {
    const rows = selectedRows(data, selection);
    if (rows.length === 0) return;

    const next = deleteTableRows(data, rows);
    if (next === data) return;

    // Снимок истории снимается до переноса курсора: отмена вернёт и его
    update(next);
    setEditing(null);

    const row = cursorRowAfterDelete(data, rows);
    if (row === null) {
      // Строк не осталось — выделять нечего, пока строку не добавят (п. 3.4)
      const empty = { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 }, keys: null };
      selectionRef.current = empty;
      setSelection(empty);
      return;
    }

    // Колонка прежняя; если строка выше оказалась внутри объединения — его верхняя левая
    const column = Math.min(Math.max(selection.anchor?.col ?? 0, 0), next.columns - 1);
    const cell = anchorOf(next.merges, row, column);
    const cursor = { anchor: cell, focus: cell, keys: null };
    selectionRef.current = cursor;
    setSelection(cursor);
  };

  /**
   * «Колонка» — новый столбец слева от активного (ТЗ, п. 3.3: как «Вставить
   * столбец слева» в Google Таблицах). Курсор остаётся на той же координате —
   * это и есть новый пустой столбец; объединения и заливку пересчитывает
   * insertTableColumn, отмена возвращает таблицу одним шагом истории.
   */
  const addColumn = () => {
    if (data.columns >= LIMITS.columns) return;

    const at = Math.min(Math.max(Number(selection.anchor?.col) || 0, 0), data.columns - 1);
    const next = insertTableColumn(data, at, LIMITS);
    if (next === data) return;

    update(next);
    setEditing(null);

    if (next.rows < 1) return;
    const row = Math.min(Math.max(Number(selection.anchor?.row) || 0, 0), next.rows - 1);
    const cell = anchorOf(next.merges, row, at);
    const cursor = { anchor: cell, focus: cell, keys: null };
    selectionRef.current = cursor;
    setSelection(cursor);
  };

  const removeColumn = () => {
    if (data.columns > 1) applyResize(data.rows, data.columns - 1);
  };

  /* ------------------------------------------------ выделение мышью */

  const handleCellMouseDown = (event, row, column) => {
    if (event.button !== 0) return;
    const withModifier = event.ctrlKey || event.metaKey;
    // Клик по открытой ячейке — работа с текстом, выделение не начинаем
    // (кроме Ctrl/Cmd+клика: он ячейку набора добавляет или убирает)
    if (!withModifier && editing && sameCell(editing, { row, col: column })) return;

    // Заголовок, взятый с клавиатуры, кликом по ячейке отпускаем: порядок
    // возвращается к тому, что был до «взятия» (как по Esc)
    cancelHeadGrab();
    event.preventDefault();
    const anchor = anchorOf(data.merges, row, column);

    if (withModifier) {
      // Ctrl/Cmd+клик — ячейка добавляется в набор или убирается из него (п. 2.2 ТЗ)
      setSelection((current) => toggleCellSelection(data, current, row, column));
      dragRef.current = null;
    } else if (event.shiftKey) {
      // Shift+клик — прямоугольник от прежнего якоря, Ctrl-набор сбрасывается
      setSelection((current) => extendCellSelection(data, current, row, column));
      dragRef.current = null;
    } else {
      // Обычный клик сбрасывает выделение и ставит якорь в эту ячейку
      setSelection({ anchor, focus: anchor, keys: null });
      dragRef.current = { start: anchor, moved: false };
    }

    gridRef.current?.focus({ preventScroll: true });
  };

  const handleCellMouseEnter = (row, column) => {
    const drag = dragRef.current;
    if (!drag) return;

    const anchor = anchorOf(data.merges, row, column);
    if (sameCell(anchor, drag.start)) return;

    drag.moved = true;
    setSelection({ anchor: drag.start, focus: anchor, keys: null });
  };

  const handleGridMouseUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    // Протянули — остаёмся в режиме выделения; одиночный клик открывает ввод
    if (drag && !drag.moved) setEditing(drag.start);
  };

  /* ------------------------ блок (карточка) не тащится из таблицы */

  /** Вернуть блоку родное перетаскивание: кнопку отпустили (или окно ушло). */
  const releaseBlock = () => {
    if (blockRef.current) blockRef.current.draggable = true;
    blockRef.current = null;
    downRef.current = null;
  };

  /**
   * Нажали в таблице: родной drag блока на это время выключен. Заголовки строк
   * и столбцов — ручки собственного жеста (перестановка), ячейки — выделение
   * мышью, панель — кнопки; как и строки вопроса теста (QuestionCard), из них
   * карточка не тянется: иначе Chromium на первом же сдвиге увозит всю таблицу,
   * шлёт pointercancel — и ни строка со столбцом, ни выделение не начинаются.
   */
  const holdBlock = (event) => {
    releaseBlock();
    // Правая и средняя кнопки мыши родного drag не начинают, а их меню и
    // автопрокрутка могут съесть pointerup — блок остался бы без перетаскивания
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const node = event.target;
    downRef.current = node;
    const block = node?.closest?.('[draggable="true"]');
    if (!block) return;

    block.draggable = false;
    blockRef.current = block;
  };

  useEffect(() => {
    /**
     * Родной drag блока гасим на перехвате: даже если браузер всё же решит его
     * начать (например, из выделенного текста подсказки), призрак блока не
     * мелькнёт, а жест заголовка не умрёт от pointercancel. Текст открытой
     * ячейки (Tiptap) тянется как обычно — это не блок.
     */
    const handleDragStart = (event) => {
      const down = downRef.current;
      if (!down || !rootRef.current?.contains?.(down)) return;
      if (down.closest?.('[contenteditable="true"]')) return;

      event.preventDefault();
      event.stopPropagation();
    };

    const handleUp = () => releaseBlock();
    const handleBlur = () => releaseBlock();

    document.addEventListener('dragstart', handleDragStart, true);
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      document.removeEventListener('dragstart', handleDragStart, true);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleBlur);
      releaseBlock();
    };
  }, []);

  /* ---------------------- перетаскивание строк и столбцов за заголовок */

  /** Отметка о перетаскивании: ref — для слушателей документа, state — для вида. */
  const setHeadDrag = useCallback((value) => {
    headDragRef.current = value;
    setHeadDragState(value);
  }, []);

  /** Заголовок взят с клавиатуры (или отпущен): ref для жеста, state для вида. */
  const setHeadGrab = useCallback((value) => {
    headGrabRef.current = value;
    setHeadGrabState(value);
  }, []);

  /** Что сказать программам чтения с экрана о ходе перестановки. */
  const tellGrab = useCallback((text) => setGrabNotice(text), []);

  /**
   * Нажатие на букву столбца или номер строки выделяет весь столбец или всю
   * строку — как в Google Таблицах: за заголовок тянут именно то, что выделено.
   * Выделение — обычный прямоугольник (anchor→focus) от первой до последней
   * строки (столбца), поэтому с ним работают панель инструментов, заливка и
   * Shift+клик по ячейке; у объединённых ячеек якорь — их верхняя левая.
   */
  const selectHead = (axis, index) => {
    const current = dataRef.current;
    if (current.rows < 1 || current.columns < 1) return;

    const from = axis === 'col' ? { row: 0, col: index } : { row: index, col: 0 };
    const to =
      axis === 'col'
        ? { row: current.rows - 1, col: index }
        : { row: index, col: current.columns - 1 };
    const cursor = {
      anchor: anchorOf(current.merges, from.row, from.col),
      focus: anchorOf(current.merges, to.row, to.col),
      keys: null,
    };

    selectionRef.current = cursor;
    setSelection(cursor);
  };

  /**
   * Курсор после перестановки заголовка (ТЗ, п. 5): выделение ячеек
   * сбрасывается на одну ячейку — в переставленной строке (в прежней колонке)
   * или в переставленном столбце (в прежней строке). Общий и для броска
   * указателем, и для фиксации с клавиатуры.
   */
  const focusMovedHead = (axis, to) => {
    const current = dataRef.current;
    if (current.rows < 1) return;

    const anchor = selectionRef.current?.anchor;
    const row = Math.min(Math.max(Number(anchor?.row) || 0, 0), current.rows - 1);
    const column = Math.min(Math.max(Number(anchor?.col) || 0, 0), current.columns - 1);
    const cell = anchorOf(current.merges, axis === 'col' ? row : to, axis === 'col' ? to : column);
    const cursor = { anchor: cell, focus: cell, keys: null };
    selectionRef.current = cursor;
    setSelection(cursor);
  };

  /** Строка или столбец заголовка по месту в сетке — чтобы вернуть на него фокус. */
  const headNode = (axis, index) =>
    gridRef.current?.querySelector(
      axis === 'col' ? `thead th[data-column="${index}"]` : `tbody th[data-row="${index}"]`,
    ) ?? null;

  /** Сообщение о перестановке заголовка — общее для броска и фиксации с клавиатуры. */
  const headMovedNotice = (axis, from, to) =>
    axis === 'col'
      ? `Столбец ${columnLabel(from)} переставлен на место ${to + 1}`
      : `Строка ${from + 1} переставлена на место ${to + 1}`;

  /**
   * Бросок заголовка: новый порядок строит permuteRows (ось 'row') или
   * permuteColumns (ось 'col') — объединения и заливка пересчитываются
   * (ТЗ, п. 4.1–4.3), а сама перестановка — один шаг истории таблицы, так
   * что Ctrl+Z отменяет её целиком. Выделение ячеек при перестановке
   * сбрасывается (п. 5 ТЗ): остаётся одна ячейка — в переставленной строке
   * (в прежней колонке) или в переставленном столбце (в прежней строке).
   */
  const commitHeadDrop = (axis, source, slot) => {
    const current = dataRef.current;
    const count = axis === 'col' ? current.columns : current.rows;
    const to = slotToIndex(source, slot);
    if (!Number.isInteger(to) || to === source || to < 0 || to >= count) return;

    const order = moveItem(
      Array.from({ length: count }, (_, index) => index),
      source,
      to,
    );
    if (!order) return;

    const next = axis === 'col' ? permuteColumns(current, order) : permuteRows(current, order);
    if (!next || next === current) return;

    update(next);
    setEditing(null);
    focusMovedHead(axis, to);
    showNotice(headMovedNotice(axis, source, to));
  };

  /**
   * Клавиатура (ТЗ «Перетаскивание», п. 4.1): заголовок в фокусе берут
   * пробелом или Enter, стрелки двигают его сразу — как рука, Enter фиксирует
   * перестановку, Esc возвращает порядок, бывший до «взятия». Промежуточные
   * шаги идут без истории (предпросмотр), поэтому фиксация кладёт в историю
   * один снимок «как было до взятия» — Ctrl+Z отменяет перестановку целиком.
   * Пока ячейка открыта (курсор в Tiptap), заголовок с клавиатуры не берём:
   * по ТЗ сначала нужно выйти из ячейки.
   */
  const takeHead = (axis, index) => {
    if (editing) return;

    const current = dataRef.current;
    const count = axis === 'col' ? current.columns : current.rows;
    if (count < 2) return;

    setHeadDrag(null);
    grabSnapshotRef.current = { data: current, selection: selectionRef.current };
    setHeadGrab({ axis, index, origin: index });
    tellGrab(
      axis === 'col'
        ? 'Столбец взят: стрелки влево и вправо — переместить, Enter — зафиксировать, Esc — отменить'
        : 'Строка взята: стрелки вверх и вниз — переместить, Enter — зафиксировать, Esc — отменить',
    );
  };

  /** Шаг взятого заголовка на step мест: перестановка сразу, но без истории. */
  const moveHead = (axis, index, step) => {
    const current = dataRef.current;
    const count = axis === 'col' ? current.columns : current.rows;
    const order = moveItem(
      Array.from({ length: count }, (_, position) => position),
      index,
      index + step,
    );
    if (!order) return;

    const next = axis === 'col' ? permuteColumns(current, order) : permuteRows(current, order);
    if (!next || next === current) return;

    update(next, { history: false });
    setHeadGrab({ ...headGrabRef.current, axis, index: index + step });
    tellGrab(`Позиция ${index + step + 1} из ${count}`);
  };

  /**
   * Отмена «взятия» без фиксации: порядок возвращается к снимку до взятия
   * (Esc или указатель, которым снова нажали на заголовок). Возвращает true,
   * если заголовок действительно был взят.
   */
  const cancelHeadGrab = () => {
    const grab = headGrabRef.current;
    if (!grab) return false;

    const snapshot = grabSnapshotRef.current;
    grabSnapshotRef.current = null;
    setHeadGrab(null);
    tellGrab('');
    if (snapshot && grab.origin !== grab.index) update(snapshot.data, { history: false });
    return true;
  };

  /** Фиксация (commit) или отмена взятого с клавиатуры заголовка. */
  const finishHead = (axis, index, commit) => {
    const grab = headGrabRef.current;
    if (!grab || grab.axis !== axis) return;

    const snapshot = grabSnapshotRef.current;
    grabSnapshotRef.current = null;
    setHeadGrab(null);
    tellGrab('');

    if (!commit) {
      if (snapshot && grab.origin !== index) update(snapshot.data, { history: false });
      headNode(axis, grab.origin)?.focus?.({ preventScroll: true });
      return;
    }

    if (grab.origin === index) return;

    // Перестановка — один шаг истории: в стек отмены ложится снимок до взятия
    if (snapshot) pushHistory(snapshot);
    setEditing(null);
    focusMovedHead(axis, index);
    showNotice(headMovedNotice(axis, grab.origin, index));
    headNode(axis, index)?.focus?.({ preventScroll: true });
  };

  /** Клавиши на заголовке: взять, двигать стрелками по своей оси, зафиксировать, отменить. */
  const headKeys = (axis, index) => (event) => {
    // Клавиши в заголовке — только про перестановку, остальные не трогаем
    const grabbed = headGrab?.axis === axis && headGrab.index === index;

    if (!grabbed) {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      takeHead(axis, index);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishHead(axis, index, false);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      finishHead(axis, index, true);
      return;
    }

    const back = axis === 'col' ? 'ArrowLeft' : 'ArrowUp';
    const forward = axis === 'col' ? 'ArrowRight' : 'ArrowDown';
    const step = event.key === back ? -1 : event.key === forward ? 1 : 0;
    if (!step) return;

    event.preventDefault();
    event.stopPropagation();
    moveHead(axis, index, step);
  };

  // Заголовки нарисованы по индексам, поэтому после шага фокус возвращаем на
  // взятый заголовок по его новому месту — иначе он остался бы на прежнем
  useEffect(() => {
    if (!headGrab) return;

    const node = headNode(headGrab.axis, headGrab.index);
    if (node && document.activeElement !== node) node.focus?.({ preventScroll: true });
  }, [headGrab]);

  // Таблицу изменили со стороны (кнопки «Строка», «Колонка», отмена) — место
  // взятого заголовка могло съехать: «взятие» забываем, порядок не возвращаем
  useEffect(() => {
    const grab = headGrabRef.current;
    if (!grab) return;

    const count = grab.axis === 'col' ? data.columns : data.rows;
    if (grab.index < count && grab.origin < count) return;

    grabSnapshotRef.current = null;
    setHeadGrab(null);
    tellGrab('');
  }, [data.rows, data.columns]);

  // Свежие функции для слушателей документа: они ставятся один раз (эффект
  // ниже), а данные и колбэки меняются каждый рендер
  const dragApiRef = useRef({});
  useEffect(() => {
    dragApiRef.current = { commitHeadDrop, setHeadDrag, cancelHeadGrab };
  });

  /**
   * Жест перетаскивания заголовка (строка — по вертикали, столбец — по
   * горизонтали): слушатели на документе, потому что во время перетаскивания
   * указатель уходит и за пределы заголовка, и за сетку. Устройство то же, что
   * у строк вопроса теста (QuestionCard): нажатие на заголовок запоминает
   * точку, сдвиг на 5 px берёт строку/столбец, призрак едет за указателем,
   * линия показывает место вставки, бросок — перестановка.
   */
  useEffect(() => {
    /**
     * Прямоугольники, по которым ищем слот вставки: строки тела таблицы —
     * сверху вниз, заголовки столбцов — слева направо. Для столбцов ось
     * «top/height» — это left/width: та же арифметика dropSlotAt по другой оси.
     */
    const slotRects = (axis) =>
      [...(gridRef.current?.querySelectorAll(axis === 'col' ? 'thead th[data-column]' : 'tbody tr') ?? [])].map(
        (node) => {
          const box = node.getBoundingClientRect?.();
          if (!box) return null;
          return axis === 'col' ? { top: box.left, height: box.width } : { top: box.top, height: box.height };
        },
      );

    /**
     * Слот вставки под курсором: строку/столбец под курсором делят пополам
     * (первая половина — «до», вторая — «после»). За пределами сетки места для
     * вставки нет: индикатора не показываем, бросок ничего не меняет.
     */
    const slotAt = (axis, x, y) => {
      const rects = slotRects(axis);
      if (rects.length === 0 || rects.some((rect) => !rect)) return null;

      const coordinate = axis === 'col' ? x : y;
      const first = rects[0];
      const last = rects[rects.length - 1];
      if (coordinate < first.top - DROP_EDGE || coordinate > last.top + last.height + DROP_EDGE) return null;

      for (let index = 0; index < rects.length; index += 1) {
        if (coordinate <= rects[index].top + rects[index].height) {
          return dropSlotAt(coordinate, rects[index], index);
        }
      }

      return rects.length;
    };

    // Призрак заголовка: пока строку/столбец ведут, за указателем едет
    // «Строка N» или «Столбец B» — видно, что именно переставляется. Живёт в
    // body и событий не ловит
    let ghost = null;

    const removeGhost = () => {
      ghost?.remove?.();
      ghost = null;
    };

    const placeGhost = (x, y) => {
      if (!ghost) return;
      ghost.style.left = `${x}px`;
      ghost.style.top = `${y}px`;
    };

    const makeGhost = (axis, index) => {
      const node = document.createElement('div');
      node.className = 'row-drag-ghost';
      node.setAttribute('aria-hidden', 'true');
      node.textContent = axis === 'col' ? `Столбец ${columnLabel(index)}` : `Строка ${index + 1}`;
      document.body.appendChild(node);
      return node;
    };

    /** Заголовок «взялся»: гасим выделение и фокус, показываем перетаскивание. */
    const begin = (gesture) => {
      gesture.active = true;
      if (gesture.timer) {
        clearTimeout(gesture.timer);
        gesture.timer = null;
      }

      // Выделение, начатое этим же нажатием, на время перетаскивания гасим:
      // иначе текст заголовков «поедет» выделенным вместе с указателем
      window.getSelection?.()?.removeAllRanges?.();

      // Фокус снимаем с любого поля и с самой сетки: пока строку или столбец
      // ведут, ввод текста и клавиши таблицы не работают (п. 4.2 ТЗ)
      const activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body) activeElement.blur?.();

      // Указатель снова взял заголовок — «взятие» с клавиатуры отменяем, иначе
      // его предпросмотр остался бы в таблице после броска
      dragApiRef.current.cancelHeadGrab?.();

      dragApiRef.current.setHeadDrag({ axis: gesture.axis, source: gesture.source, slot: null });
      removeGhost();
      ghost = makeGhost(gesture.axis, gesture.source);
      placeGhost(gesture.lastX, gesture.lastY);
    };

    /** Отпустили (или отменили) заголовок: бросок фиксирует новый порядок. */
    const finish = (commit) => {
      const gesture = gestureRef.current;
      if (!gesture) return;
      if (gesture.timer) clearTimeout(gesture.timer);
      gestureRef.current = null;

      const drag = headDragRef.current;
      removeGhost();
      dragApiRef.current.setHeadDrag(null);
      if (!gesture.active) return;
      if (!commit || !drag || drag.slot == null) return;

      dragApiRef.current.commitHeadDrop(drag.axis, drag.source, drag.slot);
    };

    const handleMove = (event) => {
      const gesture = gestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;

      // Где указатель сейчас: призрак встаёт туда же, даже когда место
      // вставки не изменилось
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;

      if (!gesture.active) {
        const dx = Math.abs(event.clientX - gesture.startX);
        const dy = Math.abs(event.clientY - gesture.startY);

        if (gesture.touch) {
          // До долгого нажатия палец листает таблицу — не перехватываем
          if (dx > LONG_PRESS_MOVE || dy > LONG_PRESS_MOVE) finish(false);
          return;
        }

        if (dx < DRAG_START_PX && dy < DRAG_START_PX) return;
        begin(gesture);
        return;
      }

      // Строку или столбец ведут: гасим прокрутку и выделение, ищем место вставки
      event.preventDefault();
      placeGhost(event.clientX, event.clientY);
      const slot = slotAt(gesture.axis, event.clientX, event.clientY);
      const drag = headDragRef.current;
      if (!drag || drag.slot === slot) return;

      dragApiRef.current.setHeadDrag({ ...drag, slot });
    };

    const handleUp = (event) => {
      const gesture = gestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;

      // pointercancel — жест прерван (например, телефон начал прокрутку)
      finish(event.type !== 'pointercancel');
    };

    const handleKey = (event) => {
      if (event.key === 'Escape' && gestureRef.current?.active) finish(false);
    };

    // Окно потеряло фокус (указатель ушёл из браузера) — бросок отменяем
    const handleBlur = () => finish(false);

    // Тач: пока заголовок «взят», палец не листает страницу. До взятия
    // (долгое нажатие) и после отпускания прокрутка остаётся обычной.
    const handleTouchMove = (event) => {
      if (gestureRef.current?.active && event.cancelable) event.preventDefault();
    };

    beginRef.current = begin;

    document.addEventListener('pointermove', handleMove, { passive: false });
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleUp);
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    document.addEventListener('keydown', handleKey);
    window.addEventListener('blur', handleBlur);

    return () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleUp);
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('blur', handleBlur);
      if (gestureRef.current?.timer) clearTimeout(gestureRef.current.timer);
      gestureRef.current = null;
      beginRef.current = null;
      removeGhost();
    };
  }, []);

  /**
   * Нажатие на заголовок строки ('row') или столбца ('col'): выделяем весь
   * столбец или всю строку и запоминаем точку — сдвиг на 5 px начинает
   * перестановку (жест ведёт эффект выше). По ТЗ заголовок не тянется, пока
   * курсор в ячейке: нажатие на заголовок закрывает открытую ячейку — это и
   * есть выход из неё, — поэтому в том же нажатии столбец или строку уже можно
   * тянуть. На тач-экранах заголовок берут долгим нажатием (350 мс) — до него
   * палец листает таблицу; в таблице из одной строки или одного столбца
   * переставлять нечего, но выделить целиком можно и там.
   */
  const startHeadGesture = (event, axis, index) => {
    // Тач и перо берут заголовок долгим нажатием, мышь — сразу, по сдвигу
    const touch = Boolean(event.pointerType) && event.pointerType !== 'mouse';
    if (!touch && event.button !== 0) return;

    setEditing(null);
    selectHead(axis, index);
    // Протяжка мышью по ячейкам, если она осталась от прежнего нажатия, к
    // заголовку не относится: кнопку отпустят уже над ним, и она не должна
    // открывать ячейку, которая была якорем той протяжки
    dragRef.current = null;

    if (axis === 'col' ? data.columns < 2 : data.rows < 2) return;

    // Новое нажатие на заголовок значит, что прежнее уже отпущено: таймер
    // долгого нажатия прежнего жеста гасим, чтобы он не «взял» заголовок
    // задним числом, а «взятие» с клавиатуры отменяем вместе с предпросмотром
    if (gestureRef.current?.timer) clearTimeout(gestureRef.current.timer);
    cancelHeadGrab();

    const gesture = {
      axis,
      source: index,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      touch,
      active: false,
      timer: null,
    };

    // Тач: строку или столбец берут долгим нажатием, до него палец прокручивает
    if (touch) {
      gesture.timer = setTimeout(() => {
        if (gestureRef.current === gesture) beginRef.current?.(gesture);
      }, LONG_PRESS_MS);
    }

    gestureRef.current = gesture;
    setHeadDrag(null);
  };

  /* ------------------------------------------------ клавиши на сетке */

  const moveSelection = (event, next, extend) => {
    event.preventDefault();
    setEditing(null);
    setSelection(
      extend
        ? (current) => ({ anchor: current.anchor, focus: next, keys: null })
        : { anchor: next, focus: next, keys: null },
    );
  };

  const handleGridKeyDown = (event) => {
    // Внутри редактора ячейки клавиши обрабатывает Tiptap (см. CellEditor)
    if (event.target !== gridRef.current) return;

    const current = selection.focus;
    const extend = event.shiftKey;
    const key = event.key;

    if (key === 'ArrowUp') return moveSelection(event, nextAnchor(data, current, 'up'), extend);
    if (key === 'ArrowDown') return moveSelection(event, nextAnchor(data, current, 'down'), extend);
    if (key === 'ArrowLeft') return moveSelection(event, nextAnchor(data, current, 'left'), extend);
    if (key === 'ArrowRight') return moveSelection(event, nextAnchor(data, current, 'right'), extend);

    if (key === 'Tab') return moveSelection(event, nextInOrder(data, current, extend ? -1 : 1), false);

    if (key === 'Enter' || key === 'F2') {
      event.preventDefault();
      return setEditing(current);
    }

    if (key === 'Escape') {
      // Esc снимает выделение ячеек: остаётся одна ячейка — якорь (п. 2.2 ТЗ)
      setEditing(null);
      if (!rectMode || selectedCount > 1) {
        setSelection({ anchor: selection.anchor, focus: selection.anchor, keys: null });
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') {
      event.preventDefault();
      // В пустой таблице (п. 3.4 ТЗ «Удалить строку») выделять нечего
      if (data.rows < 1) return;
      return setSelection({
        anchor: { row: 0, col: 0 },
        focus: { row: data.rows - 1, col: data.columns - 1 },
        keys: null,
      });
    }

    // Ctrl+Z / Ctrl+Y — история таблицы: пакетная команда панели отменяется
    // одним шагом сразу на всех выделенных ячейках (п. 7 ТЗ)
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'z') {
      event.preventDefault();
      stepHistory(event.shiftKey ? -1 : 1);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'y') {
      event.preventDefault();
      stepHistory(-1);
      return;
    }

    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      // Чистим именно выделенные ячейки: диапазон он или Ctrl-набор (п. 2.2 ТЗ)
      return update(clearCells(data, selectionKeys(data, selection)));
    }
  };

  /** Tab и Esc внутри редактора ячейки: перейти к соседней ячейке / выйти. */
  const handleCellKeyDown = (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      moveEditing(editing, event.shiftKey ? -1 : 1);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(null);
      gridRef.current?.focus({ preventScroll: true });
    }
  };

  /* ------------------------------------------------ объединение ячеек */

  const applyMerge = (target) => {
    update(mergeRectCells(data, target));
    setEditing(null);
    setSelection({ anchor: { row: target.top, col: target.left }, focus: { row: target.top, col: target.left }, keys: null });
  };

  const mergeSelection = () => {
    if (!mergeAvailable) return;

    // Данные останутся только в верхней левой ячейке — предупреждаем,
    // как Google Таблицы, и ждём подтверждения
    if (hasTextOutsideAnchor(data, rect)) {
      setPendingMerge(rect);
      return;
    }

    applyMerge(rect);
  };

  const splitSelection = () => {
    if (splitAvailable) update(unmergeRectCells(data, rect));
    setEditing(null);
  };

  /* ------------------------------------------------ буфер обмена (TSV) */

  const pasteText = (text, start) => {
    const value = String(text ?? '');
    if (!value.trim()) {
      showNotice('Буфер обмена пуст');
      return;
    }

    const { rows: matrix } = parseCsv(value, { delimiter: '\t' });
    const multi = matrix.length > 1 || (matrix[0]?.length ?? 0) > 1;
    const source = multi ? matrix : [[value]];
    const result = pasteMatrix(data, start, source, LIMITS);
    const wanted = {
      rows: source.length,
      columns: Math.max(...source.map((line) => line.length)),
    };
    const clipped = start.row + wanted.rows > LIMITS.rows || start.col + wanted.columns > LIMITS.columns;

    update(result.data);
    setEditing(null);
    setSelection({ anchor: start, focus: start, keys: null });
    showNotice(
      `Вставлено ${result.rows}×${result.columns}${
        clipped ? ` — остальное не влезло, лимит таблицы ${LIMITS.rows}×${LIMITS.columns}` : ''
      }`,
    );
  };

  const copyTable = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(tableToTsv(data));
      showNotice('Таблица скопирована — вставляйте в Excel или Google Таблицы');
    } catch {
      showNotice('Браузер не дал доступ к буферу обмена — выделите ячейку и нажмите Ctrl+C');
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard?.readText?.();
      if (typeof text !== 'string') throw new Error('clipboard');
      pasteText(text, editing ?? selection.anchor);
    } catch {
      showNotice('Нет доступа к буферу обмена — выделите ячейку и нажмите Ctrl+V');
    }
  };

  /** Ctrl+V: несколько ячеек раскладываем по сетке, обычный текст оставляем Tiptap. */
  const handlePasteCapture = (event) => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!text) return;

    const { rows: matrix } = parseCsv(text, { delimiter: '\t' });
    const multi = matrix.length > 1 || (matrix[0]?.length ?? 0) > 1;
    if (!multi && editing) return;

    event.preventDefault();
    event.stopPropagation();
    pasteText(text, editing ?? selection.anchor);
  };

  /** Ctrl+C при выделенной сетке копирует всю таблицу (внутри ячейки — обычное копирование). */
  const handleCopy = (event) => {
    if (event.target !== gridRef.current) return;
    event.preventDefault();
    copyTable();
  };

  // Линия места вставки: строка/столбец и сторона ('before' | 'after') — как у
  // строк вопроса теста; null — заголовок не тащим или бросок ничего не изменит
  const headIndicator = headDrag
    ? dropIndicator(headDrag.axis === 'col' ? data.columns : data.rows, headDrag.source, headDrag.slot)
    : null;
  const rowIndicator = headDrag?.axis === 'row' ? headIndicator : null;
  const colIndicator = headDrag?.axis === 'col' ? headIndicator : null;

  // Заголовок, чей столбец или строка выделены целиком (клик по букве или
  // номеру), подсвечен — как в Google Таблицах: видно, что выделено и что
  // поедет при перестановке. При обычном выделении ячеек подсветки нет
  const headActive = (axis, index) =>
    axis === 'col'
      ? rect.top === 0 && rect.bottom === data.rows - 1 && index >= rect.left && index <= rect.right
      : rect.left === 0 && rect.right === data.columns - 1 && index >= rect.top && index <= rect.bottom;

  // Пока строку или столбец ведут, курсор — grabbing в любом месте страницы, а
  // текст в интерфейсе не выделяется (класс на body, стили общие со строками
  // вопроса теста)
  const headDragging = Boolean(headDrag);
  useEffect(() => {
    if (!headDragging) return undefined;

    const { body } = document;
    body.classList.add('row-dragging');

    return () => body.classList.remove('row-dragging');
  }, [headDragging]);

  /**
   * Сетка таблицы. С рамкой её оборачивает плашка .content-fill — тот же класс
   * и тот же инлайн-стиль (borderStyle), что у чтения и печати (рамка вокруг
   * всей таблицы, п. 4.2 ТЗ); без рамки обёртки нет и разметка прежняя.
   */
  const grid = (
    <div
      className="table-editor"
      ref={gridRef}
      tabIndex={0}
      role="group"
      aria-label={`Таблица ${data.rows}×${data.columns}`}
      onKeyDown={handleGridKeyDown}
      onPasteCapture={handlePasteCapture}
      onCopy={handleCopy}
      onMouseUp={handleGridMouseUp}
    >
      {/* Пустая таблица (ТЗ «Удалить строку», п. 3.4): последнюю строку удалить
          можно, поэтому вместо сетки показываем пустое состояние с добавлением
          строки — та же кнопка «Строка», что и в панели над таблицей */}
      {data.rows === 0 && (
        <div className="table-editor__empty">
          <p>Таблица пуста — строк нет.</p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={addRow}>
            <Icon name="plus" size={14} /> Добавить строку
          </button>
        </div>
      )}
      <table className="table-editor__table">
        {/* Заголовки столбцов (ТЗ «Перетаскивание»): буквы A, B, C… как в Google
            Таблицах. У пустой таблицы (rows: 0) столбцов в сетке нет — заголовки
            не рисуем, остаётся приглашение добавить строку */}
        {data.rows > 0 && (
          <thead>
            <tr>
              <th className="table-editor__head table-editor__head--corner" scope="col" aria-hidden="true" />
              {Array.from({ length: data.columns }, (_, columnIndex) => (
                <th
                  key={columnIndex}
                  className={[
                    'table-editor__head',
                    'table-editor__head--col',
                    // Взятый столбец подсвечен акцентом, у цели — линия места вставки
                    headDrag?.axis === 'col' && headDrag.source === columnIndex ? 'is-dragging' : '',
                    // Столбец взят с клавиатуры (Tab → пробел или Enter)
                    headGrab?.axis === 'col' && headGrab.index === columnIndex ? 'is-grabbed' : '',
                    colIndicator && colIndicator.index === columnIndex ? `is-drop-${colIndicator.place}` : '',
                    // Столбец выделен целиком (клик по букве) — буква подсвечена
                    headActive('col', columnIndex) ? 'is-active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  scope="col"
                  data-column={columnIndex}
                  aria-label={`Столбец ${columnLabel(columnIndex)}`}
                  title={
                    data.columns > 1
                      ? 'Перетащите или возьмите с клавиатуры (пробел), чтобы переставить столбец'
                      : undefined
                  }
                  tabIndex={data.columns > 1 ? 0 : undefined}
                  aria-describedby={data.columns > 1 ? headHintId : undefined}
                  onPointerDown={(event) => startHeadGesture(event, 'col', columnIndex)}
                  onKeyDown={data.columns > 1 ? headKeys('col', columnIndex) : undefined}
                >
                  {columnLabel(columnIndex)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {data.cells.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              className={
                [
                  // Взятая строка подсвечена акцентом, у цели — линия места вставки
                  headDrag?.axis === 'row' && headDrag.source === rowIndex ? 'is-dragging' : '',
                  // Строка взята с клавиатуры (Tab → пробел или Enter)
                  headGrab?.axis === 'row' && headGrab.index === rowIndex ? 'is-grabbed' : '',
                  rowIndicator && rowIndicator.index === rowIndex ? `is-drop-${rowIndicator.place}` : '',
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
              }
            >
              {/* Номер строки — заголовок строки сетки, за него же тянем строку */}
              <th
                className={[
                  'table-editor__head',
                  'table-editor__head--row',
                  headGrab?.axis === 'row' && headGrab.index === rowIndex ? 'is-grabbed' : '',
                  // Строка выделена целиком (клик по номеру) — номер подсвечен
                  headActive('row', rowIndex) ? 'is-active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                scope="row"
                data-row={rowIndex}
                aria-label={`Строка ${rowIndex + 1}`}
                title={
                  data.rows > 1
                    ? 'Перетащите или возьмите с клавиатуры (пробел), чтобы переставить строку'
                    : undefined
                }
                tabIndex={data.rows > 1 ? 0 : undefined}
                aria-describedby={data.rows > 1 ? headHintId : undefined}
                onPointerDown={(event) => startHeadGesture(event, 'row', rowIndex)}
                onKeyDown={data.rows > 1 ? headKeys('row', rowIndex) : undefined}
              >
                {rowIndex + 1}
              </th>
              {row.map((doc, columnIndex) => {
                if (isCovered(data.merges, rowIndex, columnIndex)) return null;

                const merge = mergeAt(data.merges, rowIndex, columnIndex);
                const anchor = { row: rowIndex, col: columnIndex };
                const inEdit = sameCell(editing, anchor);
                const offset = cellOffsets.get(`${rowIndex}-${columnIndex}`) ?? noteOffset;
                // Заливка ячейки (data.cellFills): фон и цвет текста считает
                // utils/fill.js — в редакторе то же, что в чтении и печати
                const fill = fillStyle(cellFillAt(data, rowIndex, columnIndex), { dark });
                const filled = Object.keys(fill).length > 0;

                return (
                  <td
                    key={columnIndex}
                    rowSpan={merge && merge.rowSpan > 1 ? merge.rowSpan : undefined}
                    colSpan={merge && merge.colSpan > 1 ? merge.colSpan : undefined}
                    className={[
                      'table-editor__cell',
                      // Взятый столбец (ось 'col') подсвечен акцентом, у цели —
                      // линия места вставки слева или справа от ячейки
                      headDrag?.axis === 'col' && headDrag.source === columnIndex ? 'is-dragging' : '',
                      // Столбец взят с клавиатуры — подсвечены и его ячейки
                      headGrab?.axis === 'col' && headGrab.index === columnIndex ? 'is-grabbed' : '',
                      colIndicator && colIndicator.index === columnIndex ? `is-drop-${colIndicator.place}` : '',
                      rowIndex === 0 && data.headerRow ? 'is-header' : '',
                      selectedKeys.has(cellKey(rowIndex, columnIndex)) ? 'is-selected' : '',
                      inEdit ? 'is-editing' : '',
                      merge ? 'is-merged' : '',
                      filled ? 'is-filled' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={filled ? fill : undefined}
                    aria-label={`Ячейка ${rowIndex + 1}×${columnIndex + 1}`}
                    onMouseDown={(event) => handleCellMouseDown(event, rowIndex, columnIndex)}
                    onMouseEnter={() => handleCellMouseEnter(rowIndex, columnIndex)}
                  >
                    {inEdit ? (
                      <CellEditor
                        key={`${rowIndex}-${columnIndex}`}
                        value={doc}
                        noteOffset={offset}
                        label={`Ячейка ${rowIndex + 1}×${columnIndex + 1}`}
                        onChange={(next) =>
                          // Набор текста в ячейке — не шаг истории таблицы: отмена
                          // внутри ячейки своя (Tiptap)
                          update(setCellDoc(dataRef.current, rowIndex, columnIndex, next), { history: false })
                        }
                        onActivate={onActivate}
                        onKeyDown={handleCellKeyDown}
                        onFillFallback={fillTarget.activate}
                        onBorderFallback={onBorderFallback}
                      />
                    ) : (
                      <div
                        className="table-editor__cell-view"
                        onMouseOver={openTip}
                        onFocus={openTip}
                        onClick={openTip}
                      >
                        <DocContent doc={doc} noteOffset={offset} />
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Как двигать строку или столбец с клавиатуры — для программ чтения с
          экрана; заголовки ссылаются на подсказку через aria-describedby */}
      <p id={headHintId} className="visually-hidden">
        Заголовок строки или столбца в фокусе: пробел или Enter — взять, стрелки вверх и вниз (для столбца —
        влево и вправо) — двигать, Enter — зафиксировать, Esc — отменить.
      </p>
    </div>
  );

  // Любой клик или фокус в таблице (ячейки, кнопки формы) делает её местом
  // заливки и адресатом команд панели инструментов: после клика мимо таблицы
  // выделение ячеек из стора снято, а в сетке осталось — возвращаем его.
  // Заодно нажатие в таблице держит блок (карточку) неподвижным: см. holdBlock
  const activateTable = () => {
    fillTarget.activate();
    publishSelection();
  };

  const handleRootPointerDown = (event) => {
    activateTable();
    holdBlock(event);
  };

  // Текст открытой ячейки перебивает цель заливки, только когда в ней
  // выделены слова (см. CellEditor)
  return (
    <div
      ref={rootRef}
      className="content-editor-form"
      onPointerDownCapture={handleRootPointerDown}
      onFocusCapture={activateTable}
    >
      <EditorActions>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={addRow}
          disabled={data.rows >= LIMITS.rows}
          title="Добавить строку выше выделенной — как в Google Таблицах"
        >
          <Icon name="plus" size={14} /> Строка
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={deleteRows}
          disabled={data.rows === 0}
          title="Удалить выделенные строки целиком — как в Google Таблицах"
        >
          <Icon name="trash" size={14} /> {deleteLabel}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={addColumn}
          disabled={data.columns >= LIMITS.columns}
          title="Добавить столбец слева от выделенного — как в Google Таблицах"
        >
          <Icon name="plus" size={14} /> Колонка
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={removeColumn} disabled={data.columns <= 1}>
          <Icon name="minus" size={14} /> Колонка
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={mergeSelection}
          disabled={!mergeAvailable}
          title="Объединить выделенные ячейки"
        >
          <Icon name="merge" size={14} /> Объединить
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={splitSelection}
          disabled={!splitAvailable}
          title="Разделить объединённые ячейки"
        >
          <Icon name="unmerge" size={14} /> Разделить
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={copyTable}
          title="Скопировать таблицу — вставить можно в Excel или Google Таблицы"
        >
          <Icon name="copy" size={14} /> Скопировать
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={pasteFromClipboard}
          title="Вставить данные из Excel или Google Таблиц"
        >
          <Icon name="paste" size={14} /> Вставить из буфера
        </button>
      </EditorActions>

      {selectedCount > 1 && (
        <p className="table-editor__counter" role="status">
          Выбрано {selectedCount} {pluralize(selectedCount, ['ячейка', 'ячейки', 'ячеек'])}
        </p>
      )}

      {frame && Object.keys(frame.style ?? {}).length > 0 ? (
        <div className={frame.className || 'content-fill'} style={frame.style}>
          {grid}
        </div>
      ) : (
        grid
      )}

      <EditorField hint="Выделите ячейки мышью, Shift+кликом или Ctrl+кликом (несмежные ячейки), затем объедините. «Заливка» на панели красит выделенные ячейки, форматирование текста — там же и применяется ко всем выделенным ячейкам. «Удалить строку» убирает все выделенные строки целиком, как в Google Таблицах; последнюю строку тоже можно удалить — таблица останется пустой. «Строка» добавляет строку выше выделенной, «Колонка» — столбец слева от выделенного.">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={data.headerRow}
            onChange={(event) => update({ ...data, headerRow: event.target.checked })}
          />
          <span>Первая строка — заголовок</span>
        </label>
      </EditorField>

      {notice && (
        <p className="table-editor__notice" role="status">
          {notice}
        </p>
      )}

      {/* Что произошло с порядком строк и столбцов — для программ чтения с экрана */}
      <span className="visually-hidden" role="status" aria-live="polite">
        {grabNotice}
      </span>

      <p className="content-field__hint">
        {data.rows} × {data.columns} · не больше {LIMITS.rows} строк и {LIMITS.columns} колонок
      </p>

      {tip && <NoteTip tip={tip} onClose={closeTip} />}

      {pendingMerge && (
        <ConfirmModal
          title="Объединить ячейки?"
          message="В выбранных ячейках есть текст. Он будет удалён при объединении. Продолжить?"
          confirmLabel="Объединить"
          cancelLabel="Отмена"
          variant="primary"
          onConfirm={() => {
            const target = pendingMerge;
            setPendingMerge(null);
            applyMerge(target);
          }}
          onCancel={() => setPendingMerge(null)}
        />
      )}
    </div>
  );
}
