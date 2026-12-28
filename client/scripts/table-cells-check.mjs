/**
 * Проверка общего редактирования нескольких ячеек таблицы (ТЗ «Общее
 * редактирование нескольких ячеек таблицы»): команды по документу ячейки,
 * пакет по набору ключей, заливка набора, ссылка/примечание, история таблицы
 * и маршрутизация панели инструментов из выделения ячеек.
 *
 * jsdom + те же модули, что и приложение.
 *
 * Запуск: node scripts/table-cells-check.mjs
 */
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});

globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Node = dom.window.Node;
globalThis.getSelection = dom.window.getSelection.bind(dom.window);
globalThis.localStorage = dom.window.localStorage;
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);

// jsdom не умеет измерять Range, а ProseMirror при focus/выделении это делает
if (!dom.window.Range.prototype.getClientRects) {
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.Range.prototype.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
  });
}

const root = fileURLToPath(new URL('..', import.meta.url));
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const waitFor = async (fn, tries = 60) => {
  for (let index = 0; index < tries; index += 1) {
    if (fn()) return true;
    await tick();
  }
  return false;
};

const LIMITS = { columns: 6, rows: 30 };

/** Текстовые узлы документа ячейки. */
function textNodes(doc) {
  const nodes = [];
  const walk = (node) => {
    if (!node) return;
    if (node.type === 'text') {
      nodes.push(node);
      return;
    }
    (node.content ?? []).forEach(walk);
  };
  walk(doc);
  return nodes;
}

/** Метки всех текстов ячейки: ['bold', 'italic', …]. */
function markNames(doc) {
  return textNodes(doc).flatMap((node) => (node.marks ?? []).map((mark) => mark.type));
}

/** Метка нужного типа на всех текстах ячейки. */
function everyTextHas(doc, type) {
  const nodes = textNodes(doc);
  if (nodes.length === 0) return false;
  return nodes.every((node) => (node.marks ?? []).some((mark) => mark.type === type));
}

/** Есть ли у ячейки метка textStyle с нужным атрибутом. */
function everyTextStyled(doc, attr, value) {
  const nodes = textNodes(doc);
  if (nodes.length === 0) return false;
  return nodes.every((node) =>
    (node.marks ?? []).some((mark) => mark.type === 'textStyle' && mark.attrs[attr] === value),
  );
}

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const table = await vite.ssrLoadModule('/src/utils/table.js');
  const cellCommands = await vite.ssrLoadModule('/src/utils/cellCommands.js');
  const fillUtils = await vite.ssrLoadModule('/src/utils/fill.js');
  const store = await vite.ssrLoadModule('/src/store/tableSelectionStore.js');
  const { applyCellsCommand, applyCellCommand, pendingMarksOf, CELL_COMMAND } = cellCommands;
  const { normalizeTableData, applyCellsFill, cellsFill } = table;
  const { useTableSelectionStore, cellsTargetActive, TABLE_HISTORY_COMMAND, CELLS_COMMAND_MIN } = store;

  /** Таблица из матрицы строк: пустая строка — пустая ячейка. */
  const tableData = (matrix, extra = {}) =>
    normalizeTableData({ rows: matrix.length, columns: matrix[0].length, cells: matrix, ...extra }, LIMITS);

  const cellAt = (data, row, column) => data.cells[row][column];
  const keysOf = (data) =>
    data.cells.flatMap((row, rowIndex) => row.map((_, columnIndex) => `${rowIndex}:${columnIndex}`));

  /* ------------------------------------- команды по документу одной ячейки */

  const one = tableData([['Текст']]);
  const boldDoc = applyCellCommand(cellAt(one, 0, 0), CELL_COMMAND.BOLD);
  check('ячейка: жирный на весь текст', everyTextHas(boldDoc, 'bold'), markNames(boldDoc).join(','));

  const boldTwice = applyCellCommand(boldDoc, CELL_COMMAND.BOLD);
  check(
    'ячейка: повторный жирный снимает метку',
    !markNames(boldTwice).includes('bold'),
    markNames(boldTwice).join(','),
  );

  const blank = applyCellCommand(cellAt(tableData([['']]), 0, 0), CELL_COMMAND.BOLD);
  check(
    'ячейка: пустая — метка «повисает» (pendingMarks)',
    JSON.stringify(pendingMarksOf(blank)) === JSON.stringify([{ type: 'bold' }]),
    JSON.stringify(pendingMarksOf(blank)),
  );

  const blankLink = applyCellCommand(cellAt(tableData([['']]), 0, 0), CELL_COMMAND.LINK, {
    link: { kind: 'external', href: 'https://a.b' },
  });
  check(
    'ячейка: пустая не получает ссылку и не копит метку',
    blankLink === null || (!markNames(blankLink).includes('link') && pendingMarksOf(blankLink).length === 0),
    String(blankLink === null),
  );

  /* ---------------------------------------- пакет команд по набору ячеек */

  const matrix = [
    ['Один', 'Два', ''],
    ['Три', 'Четыре', 'Пять'],
  ];
  const data = tableData(matrix);
  const allKeys = keysOf(data);
  const filled = [[0, 0], [0, 1], [1, 0], [1, 1], [1, 2]];

  const bold = applyCellsCommand(data, allKeys, CELL_COMMAND.BOLD);
  check(
    'набор: жирный — весь текст каждой непустой ячейки',
    filled.every(([row, column]) => everyTextHas(cellAt(bold, row, column), 'bold')),
    filled.map(([row, column]) => markNames(cellAt(bold, row, column)).join('+')).join(' | '),
  );
  check(
    'набор: пустая ячейка получает «повисшую» метку',
    JSON.stringify(pendingMarksOf(cellAt(bold, 0, 2))) === JSON.stringify([{ type: 'bold' }]),
    JSON.stringify(pendingMarksOf(cellAt(bold, 0, 2))),
  );

  const italic = applyCellsCommand(bold, allKeys, CELL_COMMAND.ITALIC);
  check(
    'набор: команды складываются (жирный + курсив)',
    filled.every(([row, column]) => everyTextHas(cellAt(italic, row, column), 'italic')),
    markNames(cellAt(italic, 0, 0)).join(','),
  );

  for (const command of ['UNDERLINE', 'STRIKE', 'CODE']) {
    const applied = applyCellsCommand(data, allKeys, CELL_COMMAND[command]);
    check(
      `набор: ${command.toLowerCase()} на весь текст`,
      filled.every(([row, column]) => everyTextHas(cellAt(applied, row, column), CELL_COMMAND[command])),
    );
  }

  const family = applyCellsCommand(data, allKeys, CELL_COMMAND.FONT_FAMILY, { fontFamily: 'Arial' });
  check(
    'набор: шрифт на весь текст каждой ячейки',
    filled.every(([row, column]) => everyTextStyled(cellAt(family, row, column), 'fontFamily', 'Arial')),
  );

  const sized = applyCellsCommand(data, allKeys, CELL_COMMAND.FONT_SIZE, { fontSize: 20 });
  check(
    'набор: размер шрифта на весь текст',
    filled.every(([row, column]) => everyTextStyled(cellAt(sized, row, column), 'fontSize', '20pt')),
  );

  const colored = applyCellsCommand(data, allKeys, CELL_COMMAND.COLOR, { color: '#FF0000' });
  check(
    'набор: цвет текста на весь текст',
    filled.every(([row, column]) => everyTextStyled(cellAt(colored, row, column), 'color', '#FF0000')),
  );

  const highlighted = applyCellsCommand(data, allKeys, CELL_COMMAND.HIGHLIGHT, { color: '#FFE066' });
  check(
    'набор: выделение цветом на весь текст',
    filled.every(([row, column]) => everyTextHas(cellAt(highlighted, row, column), 'highlight')),
  );

  /* ------------------------------- выравнивание, стиль абзаца, списки */

  const twoParagraphs = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Первый' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Второй' }] },
    ],
  };
  const paragraphs = tableData([['']], { cells: [[twoParagraphs]] });
  const aligned = applyCellsCommand(paragraphs, ['0:0'], CELL_COMMAND.ALIGN, { align: 'center' });
  check(
    'набор: выравнивание — каждый абзац ячейки',
    cellAt(aligned, 0, 0).content.every((node) => node.attrs?.textAlign === 'center'),
    JSON.stringify(cellAt(aligned, 0, 0).content.map((node) => node.attrs?.textAlign)),
  );

  const heading = applyCellsCommand(data, allKeys, CELL_COMMAND.BLOCK, { level: 2 });
  check(
    'набор: стиль абзаца — заголовок 2',
    filled.every(([row, column]) => cellAt(heading, row, column).content[0]?.type === 'heading'),
    cellAt(heading, 0, 0).content[0]?.type,
  );
  const paragraphAgain = applyCellsCommand(heading, allKeys, CELL_COMMAND.BLOCK, { level: 0 });
  check(
    'набор: стиль абзаца — обратно обычный текст',
    filled.every(([row, column]) => cellAt(paragraphAgain, row, column).content[0]?.type === 'paragraph'),
  );

  const bulleted = applyCellsCommand(data, allKeys, CELL_COMMAND.LIST, { list: 'bullet' });
  check(
    'набор: маркированный список в каждой ячейке',
    filled.every(
      ([row, column]) =>
        cellAt(bulleted, row, column).content[0]?.type === 'bulletList' &&
        Boolean(cellAt(bulleted, row, column).content[0]?.attrs?.listId),
    ),
    cellAt(bulleted, 0, 0).content[0]?.type,
  );

  const listTwoItems = tableData([['']], { cells: [[twoParagraphs]] });
  const asList = applyCellsCommand(listTwoItems, ['0:0'], CELL_COMMAND.LIST, { list: 'ordered' });
  const indented = applyCellsCommand(asList, ['0:0'], CELL_COMMAND.INDENT);
  check(
    'набор: отступ — пункт уходит на уровень ниже',
    JSON.stringify(cellAt(indented, 0, 0)).split('orderedList').length > 2 &&
      JSON.stringify(cellAt(asList, 0, 0)).split('orderedList').length === 2,
    JSON.stringify(cellAt(indented, 0, 0)).split('orderedList').length - 1,
  );
  const outdented = applyCellsCommand(indented, ['0:0'], CELL_COMMAND.OUTDENT);
  check(
    'набор: повышение уровня возвращает пункт обратно',
    JSON.stringify(cellAt(outdented, 0, 0)).split('orderedList').length === 2,
  );

  const cleared = applyCellsCommand(italic, allKeys, CELL_COMMAND.CLEAR);
  check(
    'набор: очистка формата снимает метки во всех ячейках',
    filled.every(([row, column]) => markNames(cellAt(cleared, row, column)).length === 0),
    markNames(cellAt(cleared, 0, 0)).join(','),
  );

  /* --------------------------------------------- ссылка и примечание */

  const linkPayload = { link: { kind: 'external', href: 'https://example.com/page', newTab: true, text: 'Подпись' } };
  const linked = applyCellsCommand(data, allKeys, CELL_COMMAND.LINK, linkPayload);
  check(
    'набор: ссылка — на весь текст каждой непустой ячейки',
    filled.every(([row, column]) =>
      textNodes(cellAt(linked, row, column)).every((node) =>
        (node.marks ?? []).some((mark) => mark.type === 'link' && mark.attrs.href === 'https://example.com/page'),
      ),
    ),
  );
  check(
    'набор: ссылка не меняет текст ячеек на подпись из диалога',
    textNodes(cellAt(linked, 0, 0))[0]?.text === 'Один',
    textNodes(cellAt(linked, 0, 0))[0]?.text,
  );
  check(
    'набор: пустая ячейка ссылку пропускает',
    markNames(cellAt(linked, 0, 2)).length === 0 && pendingMarksOf(cellAt(linked, 0, 2)).length === 0,
    markNames(cellAt(linked, 0, 2)).join(','),
  );

  const unlinked = applyCellsCommand(linked, allKeys, CELL_COMMAND.UNLINK);
  check(
    'набор: ссылка снимается во всех ячейках',
    filled.every(([row, column]) => !markNames(cellAt(unlinked, row, column)).includes('link')),
  );

  const noted = applyCellsCommand(data, allKeys, CELL_COMMAND.NOTE, { text: 'Короткое пояснение' });
  const noteIds = filled.map(([row, column]) =>
    textNodes(cellAt(noted, row, column))
      .flatMap((node) => node.marks ?? [])
      .filter((mark) => mark.type === 'inlineNote')
      .map((mark) => mark.attrs.noteId),
  );
  check(
    'набор: примечание — к тексту каждой непустой ячейки',
    noteIds.every((ids) => ids.length > 0 && ids.every(Boolean)),
  );
  check(
    'набор: у каждой ячейки свой номер примечания',
    new Set(noteIds.flat()).size === new Set(noteIds.flatMap((ids) => ids)).size &&
      new Set(noteIds.flat()).size >= 5,
    new Set(noteIds.flat()).size,
  );
  check(
    'набор: пустая ячейка примечание пропускает',
    !markNames(cellAt(noted, 0, 2)).includes('inlineNote'),
  );

  /* ------------------------------------------------- уровни списка */

  const customLevels = Array.from({ length: 9 }, () => ({
    kind: 'ordered',
    style: 'decimal',
    template: '%1.',
    suffix: ')',
    indent: 1,
    start: 1,
  }));
  const leveled = applyCellsCommand(bulleted, allKeys, CELL_COMMAND.LIST_LEVELS, { levels: customLevels });
  check(
    'набор: настройки уровней — у каждого списка ячейки',
    filled.every(
      ([row, column]) =>
        cellAt(leveled, row, column).content[0]?.attrs?.levels?.length === 9 &&
        cellAt(leveled, row, column).content[0].attrs.levels[0].suffix === ')',
    ),
  );

  /* --------------------------------------------- объединённые ячейки (п. 5) */

  const merged = tableData([['Верх', ''], ['', 'Низ']], {
    merges: [{ row: 0, col: 0, rowSpan: 2, colSpan: 1 }],
  });
  const mergedBold = applyCellsCommand(merged, ['0:0', '1:0', '1:1'], CELL_COMMAND.BOLD);
  check(
    'набор: объединённая ячейка обрабатывается один раз',
    textNodes(cellAt(mergedBold, 0, 0)).length === 1 && everyTextHas(cellAt(mergedBold, 0, 0), 'bold'),
    textNodes(cellAt(mergedBold, 0, 0)).length,
  );
  check(
    'набор: закрытая ячейка объединения в набор не попадает',
    markNames(cellAt(mergedBold, 1, 0)).length === 0 && pendingMarksOf(cellAt(mergedBold, 1, 0)).length === 0,
    markNames(cellAt(mergedBold, 1, 0)).join(','),
  );
  check('набор: соседняя ячейка тоже получила команду', everyTextHas(cellAt(mergedBold, 1, 1), 'bold'));

  /* ------------------------------------------------- заливка набора (п. 4) */

  const paint = fillUtils.normalizeFill({ color: '#FFE066' });
  const painted = applyCellsFill(data, ['0:0', '1:2'], paint);
  const fillAt = (value, row, column) => value.cellFills[row][column];

  check(
    'заливка: красится весь набор, а не охватывающий прямоугольник',
    fillAt(painted, 0, 0)?.color === '#FFE066' &&
      fillAt(painted, 1, 2)?.color === '#FFE066' &&
      fillAt(painted, 0, 1) === null &&
      fillAt(painted, 1, 0) === null &&
      fillAt(painted, 1, 1) === null,
    JSON.stringify(painted.cellFills),
  );
  check(
    'заливка: набор одноцветный — кнопка показывает этот цвет',
    cellsFill(painted, ['0:0', '1:2']).color === '#FFE066',
    JSON.stringify(cellsFill(painted, ['0:0', '1:2'])),
  );
  check(
    'заливка: набор разноцветный — общего цвета нет',
    cellsFill(painted, ['0:0', '0:1']).color === '' &&
      JSON.stringify(cellsFill(painted, ['0:0', '0:1'])) === JSON.stringify(fillUtils.FILL_DEFAULT),
  );
  check(
    'заливка: «без заливки» снимает фон набора',
    applyCellsFill(painted, ['0:0', '1:2'], fillUtils.FILL_DEFAULT).cellFills.flat().every((cell) => cell === null),
  );

  const mergedPaint = applyCellsFill(merged, ['0:0', '1:1'], paint);
  check(
    'заливка: объединённая ячейка — фон у верхней левой, закрытая пуста',
    fillAt(mergedPaint, 0, 0)?.color === '#FFE066' && fillAt(mergedPaint, 1, 0) === null,
    JSON.stringify(mergedPaint.cellFills),
  );

  /* -------------------------------------------- стор выделения (п. 2, 6 ТЗ) */

  let received = null;
  const handlerA = (command, payload) => {
    received = { command, payload };
    return true;
  };

  const storeApi = () => useTableSelectionStore.getState();
  storeApi().setSelection({ id: 'table:a', keys: ['0:0', '0:1'], rect: null, count: 2 });
  storeApi().setHandler({ id: 'table:a', apply: handlerA });

  check('стор: выделение из нескольких ячеек — цель панели', cellsTargetActive(storeApi()));
  check(
    'стор: команда уходит в обработчик таблицы',
    storeApi().applyToSelectedCells('bold', undefined) === true && received?.command === 'bold',
    JSON.stringify(received),
  );

  storeApi().setSelection({ id: 'table:a', keys: null, rect: { top: 0, left: 0, bottom: 0, right: 0 }, count: 1 });
  check(
    'стор: одна ячейка — команда идёт в активный Tiptap, как раньше',
    !cellsTargetActive(storeApi()) && storeApi().applyToSelectedCells('bold') === false,
  );

  storeApi().setSelection({ id: 'table:b', keys: null, rect: null, count: 3 });
  check(
    'стор: выделение другой таблицы не уходит в чужой обработчик',
    !cellsTargetActive(storeApi()) && storeApi().applyToSelectedCells('bold') === false,
  );

  storeApi().setSelection({ id: 'table:a', keys: null, rect: null, count: 3, canUndo: true, canRedo: false });
  check(
    'стор: возможность отмены хранится с выделением (п. 7 ТЗ)',
    storeApi().selection.canUndo === true && storeApi().selection.canRedo === false,
  );
  check('стор: порог цели — две ячейки', CELLS_COMMAND_MIN === 2, CELLS_COMMAND_MIN);
  check('стор: команды истории таблицы — undo/redo', TABLE_HISTORY_COMMAND.UNDO === 'undo' && TABLE_HISTORY_COMMAND.REDO === 'redo');

  storeApi().clearHandler('table:a');
  check(
    'стор: без обработчика команды идут в активный Tiptap',
    table !== undefined && storeApi().handler === null && storeApi().applyToSelectedCells('bold') === false,
  );

  useTableSelectionStore.setState({ selection: null, handler: null });

  /* ------------------------------------------ панель инструментов и таблица */

  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { default: Toolbar } = await vite.ssrLoadModule('/src/components/editor/toolbar/Toolbar.jsx');
  const { default: TableEditor } = await vite.ssrLoadModule('/src/components/content/editors/TableEditor.jsx');
  const { useFillStore } = await vite.ssrLoadModule('/src/store/fillStore.js');
  const { useLinkStore } = await vite.ssrLoadModule('/src/store/linkStore.js');

  const host = document.createElement('div');
  document.body.appendChild(host);
  const appRoot = createRoot(host);

  let latest = null;
  const initialData = { rows: 2, columns: 3, cells: matrix, merges: [], cellFills: [], headerRow: false };

  appRoot.render(
    createElement(
      'div',
      null,
      createElement(Toolbar, { editor: null }),
      createElement(TableEditor, {
        content: { id: 'content-1', type: 'table', data: initialData },
        noteOffset: 0,
        onChange: (next) => {
          latest = next;
        },
      }),
    ),
  );

  await waitFor(() => Boolean(host.querySelector('.table-editor__table')));
  await tick();

  const cells = () => [...host.querySelectorAll('td.table-editor__cell')];
  const button = (label) => host.querySelector(`.toolbar [aria-label="${label}"]`);
  const mouseDown = (element, options = {}) =>
    element.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...options }));

  check(
    'панель: таблица и панель инструментов на экране',
    cells().length === 6 && Boolean(host.querySelector('.toolbar')),
    cells().length,
  );

  // Ctrl+клик: набор из трёх ячеек первой строки — 0:0, 0:1 и пустая 0:2
  mouseDown(cells()[1], { ctrlKey: true });
  await tick();
  mouseDown(cells()[2], { ctrlKey: true });
  await waitFor(() => Boolean(host.querySelector('.table-editor__counter')));

  const counter = host.querySelector('.table-editor__counter');
  check(
    'панель: счётчик «Выбрано N ячеек» после Ctrl-клика',
    Boolean(counter) && counter.textContent.replace(/\s+/g, ' ').trim() === 'Выбрано 3 ячейки',
    counter?.textContent,
  );
  check(
    'панель: выделение ячеек опубликовано и обработчик зарегистрирован',
    cellsTargetActive(storeApi()) && storeApi().selection.count === 3 && storeApi().handler?.id === 'table:content-1',
    JSON.stringify({ count: storeApi().selection?.count, handler: storeApi().handler?.id }),
  );

  const boldButton = button('Жирный');
  check('панель: без активного редактора кнопки активны при выделении ячеек', Boolean(boldButton) && !boldButton.disabled);

  boldButton.click();
  await waitFor(() => Boolean(latest));

  const bolded = latest;
  check(
    'панель: «Жирный» — во всех выделенных ячейках, невыделенные не тронуты',
    bolded &&
      everyTextHas(bolded.cells[0][0], 'bold') &&
      everyTextHas(bolded.cells[0][1], 'bold') &&
      !everyTextHas(bolded.cells[1][0], 'bold') &&
      !everyTextHas(bolded.cells[1][2], 'bold'),
    JSON.stringify(markNames(bolded?.cells[0][0] ?? {})),
  );
  check(
    'панель: пустая выделенная ячейка получила «повисшую» метку',
    JSON.stringify(pendingMarksOf(bolded.cells[0][2])) === JSON.stringify([{ type: 'bold' }]),
    JSON.stringify(pendingMarksOf(bolded.cells[0][2])),
  );
  check('панель: выделение после команды сохраняется', storeApi().selection?.count === 3);

  const italicButton = button('Курсив');
  italicButton.click();
  await waitFor(() => Boolean(latest && everyTextHas(latest.cells[0][0], 'italic')));
  check(
    'панель: следующая команда подряд ложится на те же ячейки',
    everyTextHas(latest.cells[0][0], 'bold') && everyTextHas(latest.cells[0][0], 'italic'),
    markNames(latest.cells[0][0]).join(','),
  );

  await waitFor(() => Boolean(button('Отменить')) && !button('Отменить').disabled);
  const undoButton = button('Отменить');
  check('панель: «Отменить» доступна после пакетной команды (п. 7 ТЗ)', !undoButton.disabled);

  undoButton.click();
  await waitFor(() => Boolean(latest && !everyTextHas(latest.cells[0][0], 'italic')));
  check(
    'панель: одна отмена снимает всю пакетную команду',
    everyTextHas(latest.cells[0][0], 'bold') &&
      !everyTextHas(latest.cells[0][1], 'italic') &&
      !everyTextHas(latest.cells[0][0], 'italic'),
    markNames(latest.cells[0][0]).join(','),
  );

  await waitFor(() => Boolean(button('Повторить')) && !button('Повторить').disabled);
  button('Повторить').click();
  await waitFor(() => Boolean(latest && everyTextHas(latest.cells[0][0], 'italic')));
  check('панель: «Повторить» возвращает пакетную команду', everyTextHas(latest.cells[0][0], 'italic'));

  /* -------------------------------------------------- заливка набора (п. 4) */

  host.querySelector('.table-editor').dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  await waitFor(() => useFillStore.getState().target?.kind === 'table');
  check(
    'заливка: кнопка работает с выделенными ячейками таблицы',
    useFillStore.getState().target?.kind === 'table',
    JSON.stringify(useFillStore.getState().target?.id),
  );

  useFillStore.getState().applyFill(paint);
  await waitFor(() => Boolean(latest?.cellFills?.flat().some((cell) => cell?.color === '#FFE066')));
  check(
    'заливка: покрашены ровно выделенные ячейки (несмежный набор)',
    latest.cellFills[0][0]?.color === '#FFE066' &&
      latest.cellFills[0][1]?.color === '#FFE066' &&
      latest.cellFills[0][2]?.color === '#FFE066' &&
      latest.cellFills[1][0] === null &&
      latest.cellFills[1][1] === null &&
      latest.cellFills[1][2] === null,
    JSON.stringify(latest.cellFills),
  );

  /* ---------------------------------------------- ссылка и примечание (п. 3) */

  const linkButton = button('Ссылка');
  check('ссылка: кнопка доступна при выделении ячеек', Boolean(linkButton) && !linkButton.disabled);

  linkButton.click();
  await waitFor(() => Boolean(useLinkStore.getState().dialog));
  const linkDialog = useLinkStore.getState().dialog;
  check('ссылка: диалог открывается один раз на всё выделение', Boolean(linkDialog?.apply));

  const linkApplied = linkDialog.apply({ kind: 'external', href: 'https://example.com/page', text: '', newTab: true });
  await waitFor(() => Boolean(latest && everyTextHas(latest.cells[0][0], 'link')));
  check(
    'ссылка: применена ко всем непустым ячейкам, пустая пропущена',
    linkApplied === true &&
      everyTextHas(latest.cells[0][0], 'link') &&
      everyTextHas(latest.cells[0][1], 'link') &&
      markNames(latest.cells[0][2]).length === 0 &&
      !everyTextHas(latest.cells[1][0], 'link'),
    markNames(latest.cells[0][0]).join(','),
  );
  useLinkStore.getState().closeDialog();

  const noteButton = button('Примечание');
  check('примечание: кнопка доступна при выделении ячеек', Boolean(noteButton) && !noteButton.disabled);

  noteButton.click();
  await waitFor(() => Boolean(host.querySelector('.note-popover')));
  check('примечание: поле открывается один раз на всё выделение', Boolean(host.querySelector('.note-popover')));

  const area = host.querySelector('.note-popover__text');
  const areaSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set;
  areaSetter.call(area, 'Общее пояснение');
  area.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  await tick();

  const saveNote = [...host.querySelectorAll('.note-popover button')].find((item) =>
    item.textContent.includes('Сохранить'),
  );
  saveNote.click();
  await waitFor(() => Boolean(latest && everyTextHas(latest.cells[0][0], 'inlineNote')));
  check(
    'примечание: поставлено всем непустым ячейкам набора',
    everyTextHas(latest.cells[0][0], 'inlineNote') &&
      everyTextHas(latest.cells[0][1], 'inlineNote') &&
      !markNames(latest.cells[0][2]).includes('inlineNote') &&
      !markNames(latest.cells[1][0]).includes('inlineNote'),
    markNames(latest.cells[0][0]).join(','),
  );
  check(
    'примечание: у ячеек разные идентификаторы примечаний',
    new Set(
      [0, 1].map((column) => {
        const node = textNodes(latest.cells[0][column])[0];
        const mark = (node?.marks ?? []).find((item) => item.type === 'inlineNote');
        return mark?.attrs?.noteId;
      }),
    ).size === 2,
  );

  appRoot.unmount();
  await tick();

  /* ------------------- без выделения ячеек панель работает с активным Tiptap */

  const { Editor } = await vite.ssrLoadModule('@tiptap/core');
  const { buildExtensions } = await vite.ssrLoadModule('/src/components/editor/TiptapEditor.jsx');
  const editorHost = document.createElement('div');
  document.body.appendChild(editorHost);
  const editor = new Editor({
    element: editorHost,
    extensions: buildExtensions('Начните печатать…'),
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст теории' }] }] },
  });
  editor.commands.selectAll();

  const plainHost = document.createElement('div');
  document.body.appendChild(plainHost);
  const plainRoot = createRoot(plainHost);
  plainRoot.render(createElement(Toolbar, { editor }));
  await waitFor(() => Boolean(plainHost.querySelector('.toolbar')));
  await tick();

  plainHost.querySelector('.toolbar [aria-label="Жирный"]').click();
  await tick();
  check('без выделения ячеек: жирный идёт в активный Tiptap, как раньше', editor.isActive('bold'));
  check('без выделения ячеек: таблица не цель панели', !cellsTargetActive(storeApi()));

  // Выделение ячеек приоритетнее активного Tiptap (п. 6 ТЗ)
  editor.commands.unsetAllMarks();
  let stubCalls = 0;
  storeApi().setSelection({ id: 'table:stub', keys: ['0:0', '0:1'], rect: null, count: 2 });
  storeApi().setHandler({
    id: 'table:stub',
    apply: () => {
      stubCalls += 1;
      return true;
    },
  });
  await tick();
  plainHost.querySelector('.toolbar [aria-label="Курсив"]').click();
  await tick();
  check(
    'выделение ячеек важнее активного Tiptap',
    stubCalls === 1 && !editor.isActive('italic'),
    JSON.stringify({ stubCalls, italic: editor.isActive('italic') }),
  );

  useTableSelectionStore.setState({ selection: null, handler: null });
  plainRoot.unmount();
  editor.destroy();
  await tick();

  /* ===== Строка выше выделения и перестановка строк и столбцов ===== */

  // ТЗ «Добавление строки выше выделения + перетаскивание строк и столбцов»:
  // вставка пустой строки/столбца на позицию at (объединения сдвигаются или
  // растягиваются, заливка едет вместе с ячейкой) и перестановка строк/столбцов
  // по порядку order[новый] = старый (объединение переезжает целиком или рвётся).

  const plainOf = (value) =>
    value.cells.map((row) => row.map((doc) => table.docToPlainText(doc)).join('|')).join(';');

  const base = tableData(
    [
      ['Шаг', 'Срок', 'Кто'],
      ['Первый', '1 день', 'Инженер'],
      ['Второй', '2 дня', 'Мастер'],
    ],
    { headerRow: true },
  );

  const rowAt1 = table.insertTableRow(base, 1);
  check(
    'вставка строки: новая пустая строка на месте at, прежние сдвигаются вниз',
    rowAt1.rows === 4 &&
      plainOf(rowAt1) === 'Шаг|Срок|Кто;||;Первый|1 день|Инженер;Второй|2 дня|Мастер' &&
      rowAt1.cells.every((row) => row.length === 3) &&
      rowAt1.headerRow === true &&
      base.rows === 3,
    plainOf(rowAt1),
  );

  const rowAt0 = table.insertTableRow(base, 0);
  check(
    'вставка строки сверху: новая строка становится первой, шапка уходит в тело',
    rowAt0.rows === 4 &&
      plainOf(rowAt0) === '||;Шаг|Срок|Кто;Первый|1 день|Инженер;Второй|2 дня|Мастер' &&
      rowAt0.headerRow === true,
    plainOf(rowAt0),
  );

  const rowAtEnd = table.insertTableRow(base, 99);
  check(
    'вставка строки: at за пределами таблицы — строка в конец',
    rowAtEnd.rows === 4 && plainOf(rowAtEnd).endsWith(';Второй|2 дня|Мастер;||'),
    plainOf(rowAtEnd),
  );

  const colAt1 = table.insertTableColumn(base, 1);
  check(
    'вставка столбца: пустой столбец на месте at, прежние сдвигаются вправо',
    colAt1.columns === 4 &&
      plainOf(colAt1) === 'Шаг||Срок|Кто;Первый||1 день|Инженер;Второй||2 дня|Мастер' &&
      colAt1.cells.every((row) => row.length === 4),
    plainOf(colAt1),
  );

  const colAtEnd = table.insertTableColumn(base, 99);
  check(
    'вставка столбца: at за пределами — столбец перед последним',
    colAtEnd.columns === 4 &&
      plainOf(colAtEnd) === 'Шаг|Срок||Кто;Первый|1 день||Инженер;Второй|2 дня||Мастер',
    plainOf(colAtEnd),
  );

  const emptyGrid = table.normalizeTableData(
    { columns: 3, rows: 0, headerRow: true, cells: [], merges: [] },
    LIMITS,
  );
  const firstRow = table.insertTableRow(emptyGrid, 0);
  check(
    'вставка строки в пустую таблицу: появляется первая строка из пустых ячеек',
    firstRow.rows === 1 &&
      firstRow.cells.length === 1 &&
      firstRow.cells[0].length === 3 &&
      plainOf(firstRow) === '||',
    plainOf(firstRow),
  );

  // Объединение B1:B2: вставка внутри него растягивает его, выше — сдвигает,
  // ниже — не трогает; закрытые ячейки объединения остаются пустыми
  const mergedRows = tableData(
    [
      ['A1', 'B1', 'C1'],
      ['A2', '', 'C2'],
      ['A3', 'B3', 'C3'],
    ],
    { merges: [{ row: 0, col: 1, rowSpan: 2, colSpan: 1 }] },
  );
  const stretched = table.insertTableRow(mergedRows, 1);
  check(
    'вставка строки внутри объединения: объединение растягивается на новую строку',
    stretched.rows === 4 &&
      stretched.merges.length === 1 &&
      stretched.merges[0].row === 0 &&
      stretched.merges[0].rowSpan === 3 &&
      plainOf(stretched) === 'A1|B1|C1;||;A2||C2;A3|B3|C3',
    `${JSON.stringify(stretched.merges)} | ${plainOf(stretched)}`,
  );
  const shifted = table.insertTableRow(mergedRows, 0);
  check(
    'вставка строки выше объединения: объединение сдвигается вместе со строкой',
    shifted.merges.length === 1 &&
      shifted.merges[0].row === 1 &&
      shifted.merges[0].rowSpan === 2 &&
      plainOf(shifted) === '||;A1|B1|C1;A2||C2;A3|B3|C3',
    `${JSON.stringify(shifted.merges)} | ${plainOf(shifted)}`,
  );
  const below = table.insertTableRow(mergedRows, 2);
  check(
    'вставка строки ниже объединения: объединение остаётся на месте',
    below.merges.length === 1 &&
      below.merges[0].row === 0 &&
      below.merges[0].rowSpan === 2 &&
      plainOf(below) === 'A1|B1|C1;A2||C2;||;A3|B3|C3',
    `${JSON.stringify(below.merges)} | ${plainOf(below)}`,
  );

  const mergedCols = tableData(
    [
      ['A1', 'B1', 'C1'],
      ['A2', 'B2', 'C2'],
    ],
    { merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }] },
  );
  const widened = table.insertTableColumn(mergedCols, 1);
  check(
    'вставка столбца внутри объединения: объединение растягивается на столбец',
    widened.columns === 4 &&
      widened.merges.length === 1 &&
      widened.merges[0].col === 0 &&
      widened.merges[0].colSpan === 3 &&
      plainOf(widened) === 'A1|||C1;A2||B2|C2',
    `${JSON.stringify(widened.merges)} | ${plainOf(widened)}`,
  );
  const movedCols = table.insertTableColumn(mergedCols, 0);
  check(
    'вставка столбца левее объединения: объединение сдвигается вправо',
    movedCols.merges.length === 1 &&
      movedCols.merges[0].col === 1 &&
      movedCols.merges[0].colSpan === 2 &&
      plainOf(movedCols) === '|A1||C1;|A2|B2|C2',
    `${JSON.stringify(movedCols.merges)} | ${plainOf(movedCols)}`,
  );

  // Заливка — свойство ячейки: при вставке она едет вместе с ячейкой
  const rowPainted = table.insertTableRow(applyCellsFill(mergedRows, ['2:0', '0:2'], paint), 1);
  check(
    'вставка строки: заливка переезжает вместе со строкой, новая строка пустая',
    fillAt(rowPainted, 3, 0)?.color === '#FFE066' &&
      fillAt(rowPainted, 0, 2)?.color === '#FFE066' &&
      fillAt(rowPainted, 1, 0) === null,
    JSON.stringify(rowPainted.cellFills),
  );
  const colPainted = table.insertTableColumn(applyCellsFill(base, ['0:2', '1:0'], paint), 1);
  check(
    'вставка столбца: заливка переезжает вместе со столбцом, новый столбец пустой',
    fillAt(colPainted, 0, 3)?.color === '#FFE066' &&
      fillAt(colPainted, 1, 0)?.color === '#FFE066' &&
      fillAt(colPainted, 0, 1) === null,
    JSON.stringify(colPainted.cellFills),
  );

  const dense = tableData(
    Array.from({ length: 30 }, () => Array.from({ length: 6 }, () => 'ячейка')),
  );
  check(
    'вставка: на пределе 30 × 6 возвращается та же таблица (кнопки в панели выключены)',
    table.insertTableRow(dense, 0) === dense && table.insertTableColumn(dense, 0) === dense,
  );
  check(
    'вставка: на своём лимите строк и колонок таблица тоже не меняется',
    table.insertTableRow(base, 0, { rows: 3, columns: 6 }) === base &&
      table.insertTableColumn(base, 0, { rows: 30, columns: 3 }) === base,
  );

  /* ----- перестановка строк и столбцов ----- */

  const swappedRows = table.permuteRows(base, [1, 0, 2]);
  check(
    'перестановка строк: order[новый] = старый — строки меняются местами',
    plainOf(swappedRows) === 'Первый|1 день|Инженер;Шаг|Срок|Кто;Второй|2 дня|Мастер' &&
      swappedRows.rows === 3 &&
      // headerRow — свойство таблицы, а не строки: флаг не меняется
      swappedRows.headerRow === true,
    plainOf(swappedRows),
  );
  check(
    'перестановка строк: тот же и битый порядок — та же таблица (лишнего шага истории нет)',
    table.permuteRows(base, [0, 1, 2]) === base &&
      table.permuteRows(base, [0, 0, 1]) === base &&
      table.permuteRows(base, [0, 1]) === base &&
      table.permuteRows(base, null) === base,
  );

  const swappedCols = table.permuteColumns(base, [2, 1, 0]);
  check(
    'перестановка столбцов: order[новый] = старый — столбцы меняются местами',
    plainOf(swappedCols) === 'Кто|Срок|Шаг;Инженер|1 день|Первый;Мастер|2 дня|Второй' &&
      swappedCols.columns === 3,
    plainOf(swappedCols),
  );
  check(
    'перестановка столбцов: тот же и битый порядок — та же таблица',
    table.permuteColumns(base, [0, 1, 2]) === base &&
      table.permuteColumns(base, [0, 2, 2]) === base &&
      table.permuteColumns(base, [3, 0, 1]) === base,
  );
  check(
    'перестановка: пустая таблица (rows: 0) не меняется',
    table.permuteRows(emptyGrid, [0]) === emptyGrid &&
      table.permuteColumns(emptyGrid, [0]) === emptyGrid,
  );

  const paintedRows = table.permuteRows(applyCellsFill(base, ['0:0', '2:2'], paint), [2, 1, 0]);
  check(
    'перестановка строк: заливка едет вместе со строкой',
    fillAt(paintedRows, 2, 0)?.color === '#FFE066' &&
      fillAt(paintedRows, 0, 2)?.color === '#FFE066' &&
      fillAt(paintedRows, 0, 0) === null,
    JSON.stringify(paintedRows.cellFills),
  );
  const paintedCols = table.permuteColumns(applyCellsFill(base, ['0:0', '1:2'], paint), [2, 1, 0]);
  check(
    'перестановка столбцов: заливка едет вместе со столбцом',
    fillAt(paintedCols, 0, 2)?.color === '#FFE066' &&
      fillAt(paintedCols, 1, 0)?.color === '#FFE066' &&
      fillAt(paintedCols, 0, 0) === null,
    JSON.stringify(paintedCols.cellFills),
  );

  // Объединение A2:A3: ряды с ним переезжают вниз целиком (и текст едет за
  // верхним левым углом), а врозь — объединение рвётся
  const mergedTall = tableData(
    [
      ['A1', 'B1'],
      ['A2', 'B2'],
      ['', 'B3'],
      ['A4', 'B4'],
    ],
    { merges: [{ row: 1, col: 0, rowSpan: 2, colSpan: 1 }] },
  );
  const movedMerge = table.permuteRows(mergedTall, [0, 3, 2, 1]);
  check(
    'перестановка строк: объединение переезжает целиком, текст едет за верхним левым углом',
    movedMerge.merges.length === 1 &&
      movedMerge.merges[0].row === 2 &&
      movedMerge.merges[0].rowSpan === 2 &&
      table.docToPlainText(cellAt(movedMerge, 2, 0)) === 'A2' &&
      table.docToPlainText(cellAt(movedMerge, 3, 0)) === '',
    `${JSON.stringify(movedMerge.merges)} | ${plainOf(movedMerge)}`,
  );
  const tornMerge = table.permuteRows(mergedTall, [1, 0, 2, 3]);
  check(
    'перестановка строк: разъехавшиеся ряды рвут объединение — ячейки обычные',
    tornMerge.merges.length === 0 && plainOf(tornMerge) === 'A2|B2;A1|B1;|B3;A4|B4',
    `${JSON.stringify(tornMerge.merges)} | ${plainOf(tornMerge)}`,
  );

  const mergedWide = tableData(
    [
      ['A1', 'B1', '', 'D1'],
      ['A2', 'B2', 'C2', 'D2'],
    ],
    { merges: [{ row: 0, col: 1, rowSpan: 1, colSpan: 2 }] },
  );
  const movedWide = table.permuteColumns(mergedWide, [0, 3, 2, 1]);
  check(
    'перестановка столбцов: объединение-шапка переезжает целиком вместе с текстом',
    movedWide.merges.length === 1 &&
      movedWide.merges[0].col === 2 &&
      movedWide.merges[0].colSpan === 2 &&
      plainOf(movedWide) === 'A1|D1|B1|;A2|D2|C2|B2',
    `${JSON.stringify(movedWide.merges)} | ${plainOf(movedWide)}`,
  );
  const tornWide = table.permuteColumns(mergedWide, [0, 1, 3, 2]);
  check(
    'перестановка столбцов: разъехавшиеся столбцы рвут объединение',
    tornWide.merges.length === 0 && plainOf(tornWide) === 'A1|B1|D1|;A2|B2|D2|C2',
    `${JSON.stringify(tornWide.merges)} | ${plainOf(tornWide)}`,
  );

} finally {
  await vite.close();
}

const failed = results.filter((item) => !item.ok);
for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

await writeFile(
  fileURLToPath(new URL('../table-cells-check.json', import.meta.url)),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
