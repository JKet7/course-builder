/**
 * Проверка редактора Tiptap без браузера: поднимает jsdom, создаёт Editor
 * с теми же расширениями, что и TiptapEditor.jsx, и прогоняет команды тулбара.
 *
 * Запуск: node scripts/editor-check.mjs
 */
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><html><body><div id="editor-host"></div></body></html>', {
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

const root = fileURLToPath(new URL('..', import.meta.url));
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const { buildExtensions } = await vite.ssrLoadModule('/src/components/editor/TiptapEditor.jsx');
  const { Editor } = await vite.ssrLoadModule('@tiptap/core');

  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Заголовок' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Текст теории' }] },
    ],
  };

  const editor = new Editor({
    element: document.getElementById('editor-host'),
    extensions: buildExtensions('Начните печатать…'),
    content: doc,
  });

  check('editor: создан с расширениями', Boolean(editor.view) && editor.extensionManager.extensions.length > 10, editor.extensionManager.extensions.length);

  // Выделяем весь документ и прогоняем команды тулбара
  editor.commands.selectAll();

  const commands = [
    ['bold', () => editor.chain().focus().toggleBold().run()],
    ['italic', () => editor.chain().focus().toggleItalic().run()],
    ['underline', () => editor.chain().focus().toggleUnderline().run()],
    ['strike', () => editor.chain().focus().toggleStrike().run()],
    ['code', () => editor.chain().focus().toggleCode().run()],
    ['highlight', () => editor.chain().focus().toggleHighlight({ color: '#fde68a' }).run()],
    ['textFill', () => editor.chain().focus().setTextFill({ color: '#fde68a' }).run()],
    ['color', () => editor.chain().focus().setColor('#2563eb').run()],
    ['fontFamily', () => editor.chain().focus().setMark('textStyle', { fontFamily: 'Arial' }).run()],
    ['fontSize', () => editor.chain().focus().setMark('textStyle', { fontSize: '16pt' }).run()],
    ['subscript', () => editor.chain().focus().toggleSubscript().run()],
    ['superscript', () => editor.chain().focus().toggleSuperscript().run()],
    ['alignCenter', () => editor.chain().focus().setTextAlign('center').run()],
    ['link', () => editor.chain().focus().setLink({ href: 'https://example.com' }).run()],
    ['bulletList', () => editor.chain().focus().toggleBulletList().run()],
    ['orderedList', () => editor.chain().focus().toggleOrderedList().run()],
    ['paragraph', () => editor.chain().focus().setParagraph().run()],
    ['heading3', () => editor.chain().focus().toggleHeading({ level: 3 }).run()],
    ['unsetAllMarks', () => editor.chain().focus().unsetAllMarks().clearNodes().run()],
    ['undo', () => editor.chain().focus().undo().run()],
    ['redo', () => editor.chain().focus().redo().run()],
    ['unsetColor', () => editor.chain().focus().unsetColor().run()],
    ['unsetHighlight', () => editor.chain().focus().unsetHighlight().run()],
    ['unsetTextFill', () => editor.chain().focus().unsetTextFill().run()],
    ['unsetLink', () => editor.chain().focus().unsetLink().run()],
  ];

  for (const [name, run] of commands) {
    try {
      run();
      check(`editor: команда ${name}`, true);
    } catch (error) {
      check(`editor: команда ${name}`, false, error.message);
    }
  }

  // Проверяем, что JSON сохраняется и читается обратно
  const json = editor.getJSON();
  check('editor: getJSON возвращает doc', json.type === 'doc' && Array.isArray(json.content));
  check('editor: isActive после сброса', editor.isActive('bold') === false);

  editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Новый текст' }] }] });
  check('editor: setContent + getText', editor.getText().includes('Новый текст'));

  // ===== Многоуровневые списки (Правка 4) =====
  const {
    collectListNumbering,
    computeNumbering,
    DEFAULT_LIST_LEVELS,
    MAX_LIST_LEVELS,
    formatListNumber,
  } = await vite.ssrLoadModule('/src/utils/listNumbering.js');
  const { applyListLevels, ensureRootListId, getCurrentListLevels } = await vite.ssrLoadModule(
    '/src/components/editor/extensions/multiLevelList.js',
  );

  const listItem = (text, extra = []) => ({
    type: 'listItem',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...extra],
  });

  const sample = {
    type: 'doc',
    content: [
      {
        type: 'orderedList',
        attrs: { listId: 'list-a' },
        content: [
          listItem('Первый'),
          listItem('Второй', [
            { type: 'orderedList', content: [listItem('Вложенный'), listItem('Ещё')] },
          ]),
          listItem('Третий'),
        ],
      },
      { type: 'orderedList', attrs: { listId: 'list-b' }, content: [listItem('Свой')] },
    ],
  };

  const labelsOf = (content, listId = null) => computeNumbering(content, listId).map((item) => item.label).join(' ');

  check('list: 9 уровней по умолчанию', MAX_LIST_LEVELS === 9 && DEFAULT_LIST_LEVELS.length === 9);
  check('list: иерархия номеров 1, 2, 2.1, 2.2, 3', labelsOf(sample.content) === '1. 2. 2.1. 2.2. 3. 1.', labelsOf(sample.content));
  check('list: второй список нумеруется с 1', labelsOf(sample.content, 'list-b') === '1.');
  check(
    'list: пункты фильтруются по listId',
    collectListNumbering(sample.content).items.filter((item) => item.listId === 'list-a').length === 5,
  );
  check(
    'list: форматы номеров',
    formatListNumber(3, 'lower-alpha') === 'c' &&
      formatListNumber(4, 'upper-roman') === 'IV' &&
      formatListNumber(2, 'decimal') === '2',
  );

  const findPos = (text) => {
    let found = null;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === text) found = pos;
    });
    return found;
  };
  const domLabels = () =>
    [...document.querySelectorAll('.tiptap li[data-list-label]')].map((item) => item.getAttribute('data-list-label'));
  const domLevelOf = (text) =>
    [...document.querySelectorAll('.tiptap li[data-list-level]')]
      .find((item) => item.textContent.trim() === text)
      ?.getAttribute('data-list-level');

  editor.commands.setContent(sample);
  check('list: подписи пунктов в DOM', domLabels().join(' ') === '1. 2. 2.1. 2.2. 3. 1.', domLabels().join(' '));
  check('list: уровень вложенного пункта в DOM', domLevelOf('Вложенный') === '1');

  editor.commands.setTextSelection(findPos('Третий') + 1);
  check('list: настройки списка под курсором', getCurrentListLevels(editor).length === MAX_LIST_LEVELS);

  const customLevels = DEFAULT_LIST_LEVELS.map((level, index) =>
    index === 0 ? { ...level, style: 'upper-roman', template: '%1', suffix: ')' } : level,
  );
  check('list: настройки применены к списку', applyListLevels(editor, customLevels));
  check('list: номера по настройкам списка', domLabels()[0] === 'I)' && domLabels()[2] === '2.1.', domLabels().join(' '));
  check('list: настройки уровней в JSON', editor.getJSON().content[0].attrs?.levels?.[0].style === 'upper-roman');
  check('list: уровни сохраняются в HTML', editor.getHTML().includes('data-levels'));

  // Enter / Tab / Backspace обрабатывает ListKeymap из StarterKit
  const pressKey = (key) => {
    const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event));
  };

  const oneItem = {
    type: 'doc',
    content: [{ type: 'orderedList', attrs: { listId: 'list-keys' }, content: [listItem('Пункт')] }],
  };

  editor.commands.setContent(oneItem);
  editor.commands.setTextSelection(findPos('Пункт') + 'Пункт'.length);
  pressKey('Enter');
  check('list: Enter создаёт следующий пункт', editor.getJSON().content[0].content.length === 2);

  pressKey('Tab');
  check(
    'list: Tab понижает уровень',
    (JSON.stringify(editor.getJSON()).match(/orderedList/g) ?? []).length === 2,
    JSON.stringify(editor.getJSON()).slice(0, 140),
  );

  editor.commands.setContent(oneItem);
  editor.commands.setTextSelection(findPos('Пункт') + 'Пункт'.length);
  pressKey('Enter');
  pressKey('Backspace');
  const afterBackspace = editor.getJSON();
  check(
    'list: Backspace в пустом пункте выводит из списка',
    afterBackspace.content.some((node) => node.type === 'paragraph') && afterBackspace.content[0].content.length === 1,
    JSON.stringify(afterBackspace).slice(0, 160),
  );

  editor.commands.setContent({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Новый список' }] }],
  });
  editor.commands.setTextSelection(findPos('Новый список') + 1);
  editor.chain().focus().toggleOrderedList().run();
  const newListId = ensureRootListId(editor);
  check(
    'list: listId появляется у нового списка',
    Boolean(newListId) && editor.getJSON().content[0].attrs?.listId === newListId,
  );

  // ===== Примечания к тексту (Правка 5) =====
  const { NOTE_MAX_LENGTH, annotateNotes, collectNotes, normalizeNoteText } = await vite.ssrLoadModule(
    '/src/utils/notes.js',
  );
  const {
    findInlineNote,
    getNoteAtSelection,
    insertInlineNote,
    removeInlineNote,
    updateInlineNote,
  } = await vite.ssrLoadModule('/src/components/editor/extensions/inlineNote.js');

  const noteDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Пожарная безопасность важна для всех' }],
      },
    ],
  };

  // Диапазон слова в документе: пригодится и для выделения, и для проверок
  const wordRange = (word) => {
    let range = null;
    editor.state.doc.descendants((node, position) => {
      if (!node.isText) return;

      const index = node.text.indexOf(word);
      if (index >= 0) range = { from: position + index, to: position + index + word.length };
    });
    return range;
  };

  editor.commands.setContent(noteDoc);
  const fireRange = wordRange('Пожарная');
  editor.commands.setTextSelection(fireRange);

  check('notes: примечание добавлено', insertInlineNote(editor, '  Термин из ГОСТ 12.1.004  '));
  check(
    'notes: метка и текст в JSON',
    editor.getJSON().content[0].content[0].marks?.[0]?.type === 'inlineNote' &&
      editor.getJSON().content[0].content[0].marks?.[0]?.attrs?.text === 'Термин из ГОСТ 12.1.004',
    JSON.stringify(editor.getJSON().content[0].content[0].marks),
  );
  check('notes: метка в HTML', editor.getHTML().includes('data-note-id="note-'));

  const markerOf = (number) =>
    [...editor.view.dom.querySelectorAll('.inline-note__mark')].find(
      (item) => item.getAttribute('data-note-number') === String(number),
    );

  check('notes: номер в DOM', Boolean(markerOf(1)) && markerOf(1).textContent === '1');

  editor.commands.setTextSelection(fireRange.from + 1);
  const noteAtCursor = getNoteAtSelection(editor);
  check(
    'notes: примечание под курсором',
    Boolean(noteAtCursor) && noteAtCursor.text === 'Термин из ГОСТ 12.1.004' && noteAtCursor.from === fireRange.from,
    JSON.stringify(noteAtCursor),
  );

  const safetyRange = wordRange('безопасность');
  editor.commands.setTextSelection(safetyRange);
  insertInlineNote(editor, 'Огнестойкость конструкций');
  check('notes: второе примечание получает номер 2', Boolean(markerOf(2)));
  check(
    'notes: нумерация в JSON',
    collectNotes(editor.getJSON())
      .map((note) => `${note.number}:${note.text}`)
      .join(' | ') === '1:Термин из ГОСТ 12.1.004 | 2:Огнестойкость конструкций',
    collectNotes(editor.getJSON())
      .map((note) => note.noteId)
      .join(','),
  );


  const firstNote = findInlineNote(editor, collectNotes(editor.getJSON())[0].noteId);
  check('notes: findInlineNote возвращает диапазон', Boolean(firstNote) && firstNote.from === fireRange.from);
  check('notes: текст примечания обновлён', updateInlineNote(editor, firstNote.noteId, 'Определение из ГОСТ'));
  check(
    'notes: новый текст в DOM',
    editor.view.dom.querySelector('.inline-note')?.getAttribute('data-note-text') === 'Определение из ГОСТ',
  );

  // Просмотру нужен признак «после этого слова рисуем номер»
  const annotatedNote = annotateNotes(editor.getJSON());
  check(
    'notes: annotateNotes ставит номер и признак маркера',
    annotatedNote.content[0].content[0].marks?.[0]?.attrs?.noteNumber === 1 &&
      annotatedNote.content[0].content[0].marks?.[0]?.attrs?.noteMarker === true,
    JSON.stringify(annotatedNote.content[0].content[0].marks),
  );

  // Ctrl+Alt+M: расширение сообщает панели инструментов событием редактора
  let requested = 0;
  const onRequest = () => {
    requested += 1;
  };
  editor.on('inline-note:request', onRequest);
  const hotkeyEvent = new dom.window.KeyboardEvent('keydown', {
    key: 'm',
    ctrlKey: true,
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  const handled = editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, hotkeyEvent));
  editor.off('inline-note:request', onRequest);
  check('notes: Ctrl+Alt+M открывает поле примечания', Boolean(handled) && requested === 1, `requested=${requested}`);

  check('notes: примечание удалено', removeInlineNote(editor, firstNote.noteId));
  check(
    'notes: нумерация пересчитана после удаления',
    editor.view.dom.querySelectorAll('.inline-note__mark').length === 1 &&
      markerOf(1)?.getAttribute('data-note-text') === 'Огнестойкость конструкций',
  );
  check(
    'notes: текст ограничен по длине',
    normalizeNoteText('  a  '.repeat(200)).length === NOTE_MAX_LENGTH,
    normalizeNoteText('  a  '.repeat(200)).length,
  );

  // Номера сквозные по слайду: фрагмент знает, сколько примечаний было до него
  const { collectSlideNotes, createPlainNote, plainNoteNumbers, splitNoteText } = await vite.ssrLoadModule(
    '/src/utils/notes.js',
  );

  const paraDoc = (noteId, text, word) => ({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: word, marks: [{ type: 'inlineNote', attrs: { noteId, text } }] }],
      },
    ],
  });

  const slideContents = [
    { id: 'c1', type: 'text', data: paraDoc('note-s1', 'Первое примечание', 'Пожарная') },
    {
      id: 'c2',
      type: 'table',
      data: {
        columns: 1,
        rows: 1,
        cells: [['Ячейка']],
        notes: [{ id: 'note-s2', text: 'Второе примечание', field: 'cell', ref: '0-0', from: 0, to: 6, word: 'Ячейка' }],
      },
    },
    {
      id: 'c3',
      type: 'checklist',
      data: {
        title: 'Чек-лист',
        columns: 1,
        items: [{ id: '1', text: 'Пункт', checked: false }],
        notes: [{ id: 'note-s3', text: 'Третье примечание', field: 'item', ref: '1', from: 0, to: 5, word: 'Пункт' }],
      },
    },
  ];

  const slideNotes = collectSlideNotes(slideContents);
  check(
    'notes: номера сквозные по слайду',
    slideNotes.total === 3 &&
      slideNotes.numberById.get('note-s1') === 1 &&
      slideNotes.numberById.get('note-s2') === 2 &&
      slideNotes.numberById.get('note-s3') === 3,
    JSON.stringify([...slideNotes.numberById]),
  );
  check(
    'notes: смещение считается по предыдущим фрагментам',
    slideNotes.offsetById.get('c1') === 0 &&
      slideNotes.offsetById.get('c2') === 1 &&
      slideNotes.offsetById.get('c3') === 2,
    JSON.stringify([...slideNotes.offsetById]),
  );
  check(
    'notes: номера обычного текста продолжают слайд',
    plainNoteNumbers(slideContents[1].data, 1).get('note-s2') === 2,
  );

  const splitParts = splitNoteText('Проверить огнетушитель', [
    { id: 'note-p1', text: 'Пункт инструкции', field: 'item', ref: '1', from: 10, to: 22, word: 'огнетушитель' },
  ]);
  check(
    'notes: слово с примечанием выделено',
    splitParts.length === 2 &&
      splitParts[1].note?.id === 'note-p1' &&
      splitParts[1].text === 'огнетушитель',
    JSON.stringify(splitParts),
  );
  check(
    'notes: слово ищется заново после правки текста',
    splitNoteText('Срочно проверить огнетушитель', [
      { id: 'note-p1', text: 'Пункт инструкции', field: 'item', ref: '1', from: 10, to: 22, word: 'огнетушитель' },
    ])[1].text === 'огнетушитель',
  );

  // Правка «Работа с таблицей»: ячейки — Tiptap-документы, объединения, буфер обмена
  const table = await vite.ssrLoadModule('/src/utils/table.js');

  const legacyTable = table.normalizeTableData({
    columns: 2,
    rows: 2,
    headerRow: true,
    cells: [
      ['Срок', 'Год'],
      ['Три года', ''],
    ],
    notes: [{ id: 'n-cell', text: 'Из ГОСТ', field: 'cell', ref: '0-0', from: 0, to: 4, word: 'Срок' }],
    links: [
      {
        id: 'l-cell',
        field: 'cell',
        ref: '0-1',
        from: 0,
        to: 3,
        word: 'Год',
        kind: 'internal',
        href: '/block/b1',
        targetType: 'block',
        targetBlockId: 'b1',
      },
    ],
  });

  check(
    'table: старые строки стали документами',
    table.isCellDoc(legacyTable.cells[0][0]) && table.docToPlainText(legacyTable.cells[0][0]) === 'Срок',
    JSON.stringify(legacyTable.cells[0][0]),
  );
  check(
    'table: примечание старого формата стало меткой',
    legacyTable.cells[0][0].content[0].content[0].marks?.[0]?.type === 'inlineNote' &&
      legacyTable.cells[0][0].content[0].content[0].marks[0].attrs.noteId === 'n-cell',
    JSON.stringify(legacyTable.cells[0][0]),
  );
  check(
    'table: ссылка старого формата стала меткой link',
    legacyTable.cells[0][1].content[0].content[0].marks?.[0]?.type === 'link' &&
      legacyTable.cells[0][1].content[0].content[0].marks[0].attrs.targetBlockId === 'b1',
    JSON.stringify(legacyTable.cells[0][1]),
  );

  const mergedTable = table.mergeRectCells(legacyTable, { top: 0, left: 0, bottom: 1, right: 1 });
  check(
    'table: объединение 2×2',
    mergedTable.merges.length === 1 &&
      mergedTable.merges[0].rowSpan === 2 &&
      mergedTable.merges[0].colSpan === 2 &&
      table.docToPlainText(mergedTable.cells[1][1]) === '',
    JSON.stringify(mergedTable.merges),
  );
  check('table: текст остаётся в верхней левой ячейке', table.docToPlainText(mergedTable.cells[0][0]) === 'Срок');
  check(
    'table: закрытые ячейки не рисуются',
    table.isCovered(mergedTable.merges, 0, 1) && !table.isCovered(mergedTable.merges, 0, 0),
  );
  check(
    'table: «Объединить» доступно только на диапазоне',
    table.canMerge(legacyTable, { top: 0, left: 0, bottom: 0, right: 1 }) &&
      !table.canMerge(legacyTable, { top: 0, left: 0, bottom: 0, right: 0 }),
  );
  check(
    'table: «Объединить» предупреждает о тексте в других ячейках',
    table.hasTextOutsideAnchor(legacyTable, { top: 0, left: 0, bottom: 1, right: 1 }),
  );
  check('table: разделение убирает объединение', table.unmergeRectCells(mergedTable, { top: 0, left: 0, bottom: 0, right: 0 }).merges.length === 0);

  const matrix = Array.from({ length: 7 }, (_, row) => ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((letter) => `${letter}${row + 1}`));
  const paste = table.pasteMatrix(
    table.normalizeTableData({ columns: 1, rows: 1, cells: [['']] }),
    { row: 0, col: 0 },
    matrix,
  );
  check(
    'table: вставка расширяет таблицу в пределах лимитов',
    paste.data.rows === 7 &&
      paste.data.columns === 6 &&
      table.docToPlainText(paste.data.cells[0][1]) === 'B1' &&
      table.docToPlainText(paste.data.cells[6][0]) === 'A7',
    JSON.stringify({ rows: paste.data.rows, columns: paste.data.columns, last: table.docToPlainText(paste.data.cells[6][0]) }),
  );

  const clearedTable = table.clearRect(legacyTable, { top: 0, left: 0, bottom: 1, right: 1 });
  check(
    'table: Delete очищает диапазон',
    clearedTable.cells.every((row) => row.every((doc) => table.docToPlainText(doc) === '')),
  );
  check(
    'table: копирование в TSV',
    table.tableToTsv(legacyTable) === 'Срок\tГод\nТри года\t',
    JSON.stringify(table.tableToTsv(legacyTable)),
  );
  check(
    'table: стрелки переходят между ячейками',
    table.nextAnchor(legacyTable, { row: 0, col: 1 }, 'down').row === 1 &&
      table.nextAnchor(legacyTable, { row: 0, col: 0 }, 'up').row === 0,
  );
  check('table: Tab идёт по порядку обхода', table.nextInOrder(legacyTable, { row: 0, col: 1 }, 1).row === 1);

  // Заливка ячеек (ТЗ «Заливка», п. 2, 4.6): data.cellFills — матрица rows × columns,
  // тот же формат, что на сервере (server/src/utils/content.js)
  const filledTable = table.normalizeTableData({
    columns: 2,
    rows: 2,
    cells: [
      ['Срок', 'Год'],
      ['Три года', ''],
    ],
    cellFills: [
      [{ color: '#dbeafe' }, null],
      [null, { color: '#FEF3C7', opacity: 50 }],
    ],
  });
  check(
    'table: заливка ячеек приходит матрицей rows × columns',
    filledTable.cellFills.length === 2 &&
      filledTable.cellFills[0].length === 2 &&
      filledTable.cellFills[0][0].color === '#DBEAFE' &&
      filledTable.cellFills[0][1] === null &&
      filledTable.cellFills[1][1].opacity === 50,
    JSON.stringify(filledTable.cellFills),
  );
  check(
    'table: пустая заливка не хранится',
    table.normalizeCellFill({ color: '' }) === null &&
      table.normalizeCellFill({ color: '#abc' }).color === '#AABBCC' &&
      table.normalizeTableData({ columns: 2, rows: 2 }).cellFills.every((row) => row.every((cell) => cell === null)),
  );

  const oneCellFill = table.applyRectFill(filledTable, { top: 1, left: 0, bottom: 1, right: 0 }, { color: '#2F6F6B' });
  check(
    'table: заливка одной ячейки — только её',
    oneCellFill.cellFills[1][0].color === '#2F6F6B' &&
      oneCellFill.cellFills[0][0].color === '#DBEAFE' &&
      oneCellFill.cellFills[1][1].color === '#FEF3C7',
    JSON.stringify(oneCellFill.cellFills),
  );

  const columnFill = table.applyRectFill(filledTable, { top: 0, left: 1, bottom: 1, right: 1 }, { color: '#E0A458' });
  check(
    'table: заливка столбца — вся колонка',
    columnFill.cellFills.every((row) => row[1].color === '#E0A458') && columnFill.cellFills[0][0].color === '#DBEAFE',
    JSON.stringify(columnFill.cellFills),
  );

  const wholeFill = table.applyRectFill(filledTable, { top: 0, left: 0, bottom: 1, right: 1 }, { color: '#E0A458' });
  check(
    'table: заливка всей таблицы — все ячейки',
    wholeFill.cellFills.every((row) => row.every((cell) => cell.color === '#E0A458')),
  );

  const clearedFill = table.applyRectFill(filledTable, { top: 0, left: 0, bottom: 0, right: 0 }, { color: '' });
  check(
    'table: «Без заливки» снимает фон ячейки, остальные целы',
    clearedFill.cellFills[0][0] === null && clearedFill.cellFills[1][1].color === '#FEF3C7',
    JSON.stringify(clearedFill.cellFills),
  );

  check(
    'table: заливка выделения — одна на все или «без заливки»',
    table.selectionFill(filledTable, { top: 0, left: 0, bottom: 0, right: 0 }).color === '#DBEAFE' &&
      table.selectionFill(wholeFill, { top: 0, left: 0, bottom: 1, right: 1 }).color === '#E0A458' &&
      table.selectionFill(filledTable, { top: 0, left: 0, bottom: 1, right: 1 }).color === '',
    JSON.stringify(table.selectionFill(filledTable, { top: 0, left: 0, bottom: 1, right: 1 })),
  );

  const filledMerged = table.mergeRectCells(filledTable, { top: 0, left: 0, bottom: 0, right: 1 });
  check(
    'table: объединение оставляет заливку у верхней левой ячейки',
    filledMerged.cellFills[0][0].color === '#DBEAFE' && filledMerged.cellFills[0][1] === null,
    JSON.stringify(filledMerged.cellFills),
  );
  check(
    'table: заливка объединённой ячейки — на весь диапазон',
    table.cellFillAt(filledMerged, 0, 1).color === '#DBEAFE' && table.cellFillAt(filledMerged, 1, 1).color === '#FEF3C7',
    JSON.stringify({ merged: table.cellFillAt(filledMerged, 0, 1), other: table.cellFillAt(filledMerged, 1, 1) }),
  );

  const resizedFilled = table.resizeTable(filledTable, 3, 1);
  check(
    'table: заливка переживает изменение размеров',
    resizedFilled.cellFills.length === 3 &&
      resizedFilled.cellFills[0].length === 1 &&
      resizedFilled.cellFills[0][0].color === '#DBEAFE' &&
      resizedFilled.cellFills[2][0] === null,
    JSON.stringify(resizedFilled.cellFills),
  );

  // ТЗ «Удалить строку» (п. 3, 5): удаляются все выделенные строки — utils/table.js
  const rowsTable = table.normalizeTableData({
    columns: 3,
    rows: 4,
    headerRow: true,
    cells: [
      ['Заголовок', 'B1', 'C1'],
      ['A2', 'B2', 'C2'],
      ['A3', 'B3', 'C3'],
      ['A4', 'B4', 'C4'],
    ],
  });
  const rowsOf = (data) => data.cells.map((row) => row.map((doc) => table.docToPlainText(doc)).join('|'));
  const rectSelection = (row, col, lastRow = row, lastCol = col) => ({
    anchor: { row, col },
    focus: { row: lastRow, col: lastCol },
    keys: null,
  });

  check(
    'rows: курсор в ячейке — удаляется её строка',
    JSON.stringify(table.selectedRows(rowsTable, rectSelection(1, 2))) === '[1]' &&
      JSON.stringify(table.selectedRows(rowsTable, rectSelection(2, 0))) === '[2]',
    JSON.stringify(table.selectedRows(rowsTable, rectSelection(1, 2))),
  );
  check(
    'rows: диапазон в одной строке — удаляется эта строка',
    JSON.stringify(table.selectedRows(rowsTable, rectSelection(1, 0, 1, 2))) === '[1]',
  );
  check(
    'rows: несколько выделенных строк — удаляются все',
    JSON.stringify(table.selectedRows(rowsTable, rectSelection(1, 0, 2, 2))) === '[1,2]',
  );
  check(
    'rows: несмежный набор (Ctrl+клик) — строки своих ячеек',
    JSON.stringify(
      table.selectedRows(rowsTable, { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 }, keys: ['0:0', '3:1'] }),
    ) === '[0,3]',
  );

  const twoRows = table.deleteTableRows(rowsTable, [1, 2]);
  check(
    'rows: две строки удалены, остальные сдвинулись вверх',
    twoRows.rows === 2 && rowsOf(twoRows).join(';') === 'Заголовок|B1|C1;A4|B4|C4',
    JSON.stringify(rowsOf(twoRows)),
  );
  const partialRows = table.deleteTableRows(rowsTable, table.selectedRows(rowsTable, rectSelection(1, 1, 2, 2)));
  check(
    'rows: частичное выделение 2×2 удаляет строки целиком',
    partialRows.rows === 2 && rowsOf(partialRows).join(';') === 'Заголовок|B1|C1;A4|B4|C4',
    JSON.stringify(rowsOf(partialRows)),
  );
  check(
    'rows: курсор встаёт на строку выше удалённых',
    table.cursorRowAfterDelete(rowsTable, [2]) === 1 &&
      table.cursorRowAfterDelete(rowsTable, [1, 2]) === 0 &&
      table.cursorRowAfterDelete(rowsTable, [0]) === 0,
    JSON.stringify([
      table.cursorRowAfterDelete(rowsTable, [2]),
      table.cursorRowAfterDelete(rowsTable, [1, 2]),
      table.cursorRowAfterDelete(rowsTable, [0]),
    ]),
  );

  const headerGone = table.deleteTableRows(rowsTable, [0]);
  check(
    'rows: заголовок переезжает на следующую строку',
    headerGone.rows === 3 && headerGone.headerRow === true && rowsOf(headerGone)[0] === 'A2|B2|C2',
    JSON.stringify(rowsOf(headerGone)[0]),
  );

  const emptyRows = table.deleteTableRows(rowsTable, [0, 1, 2, 3]);
  check(
    'rows: последняя строка удалена — таблица пустая',
    emptyRows.rows === 0 &&
      emptyRows.cells.length === 0 &&
      emptyRows.merges.length === 0 &&
      emptyRows.cellFills.length === 0 &&
      table.cursorRowAfterDelete(rowsTable, [0, 1, 2, 3]) === null,
    JSON.stringify({ rows: emptyRows.rows, cells: emptyRows.cells.length }),
  );
  check(
    'rows: пустой список строк ничего не меняет',
    table.deleteTableRows(rowsTable, []) === rowsTable && table.deleteTableRows(rowsTable, [7]) === rowsTable,
  );
  check(
    'rows: пустая таблица принимается normalizeTableData, объединений нет',
    table.normalizeTableData({ columns: 2, rows: 0, headerRow: true }).rows === 0 &&
      table.normalizeTableData({ columns: 2, rows: 0, merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }] }).merges
        .length === 0,
  );
  const grown = table.resizeTable(emptyRows, 1, 3);
  check(
    'rows: строка добавляется в пустую таблицу',
    grown.rows === 1 &&
      grown.cells.length === 1 &&
      grown.cells[0].length === 3 &&
      grown.cells[0].every((doc) => table.isCellDoc(doc)),
    JSON.stringify(rowsOf(grown)),
  );

  // Объединённые ячейки (п. 3.6): сжатие, обрезка, удаление
  const mergedRows = table.normalizeTableData({
    columns: 2,
    rows: 3,
    headerRow: true,
    cells: [
      ['Итог', ''],
      ['', ''],
      ['Низ', ''],
    ],
    merges: [{ row: 0, col: 0, rowSpan: 2, colSpan: 2 }],
    cellFills: [
      [{ color: '#dbeafe' }, null],
      [null, null],
      [null, null],
    ],
  });

  const topGone = table.deleteTableRows(mergedRows, [0]);
  check(
    'rows: удалена верхняя строка объединения — объединение сжалось и сдвинулось',
    topGone.rows === 2 &&
      topGone.merges.length === 1 &&
      topGone.merges[0].row === 0 &&
      topGone.merges[0].rowSpan === 1 &&
      topGone.merges[0].colSpan === 2,
    JSON.stringify(topGone.merges),
  );
  check(
    'rows: текст и заливка объединения переехали на новую верхнюю строку',
    table.docToPlainText(topGone.cells[0][0]) === 'Итог' && topGone.cellFills[0][0]?.color === '#DBEAFE',
    JSON.stringify({ text: table.docToPlainText(topGone.cells[0][0]), fill: topGone.cellFills[0] }),
  );
  const innerGone = table.deleteTableRows(mergedRows, [1]);
  check(
    'rows: удалена строка внутри объединения — объединение сжалось',
    innerGone.rows === 2 && innerGone.merges[0]?.rowSpan === 1 && innerGone.merges[0]?.colSpan === 2,
    JSON.stringify(innerGone.merges),
  );
  const mergeGone = table.deleteTableRows(mergedRows, [0, 1]);
  check(
    'rows: все строки объединения удалены — объединение удалено',
    mergeGone.merges.length === 0 && mergeGone.rows === 1 && rowsOf(mergeGone)[0] === 'Низ|',
    JSON.stringify({ merges: mergeGone.merges, rows: rowsOf(mergeGone) }),
  );
  check(
    'rows: объединение 1×1 после удаления строки уходит из merges',
    table.deleteTableRows(
      table.normalizeTableData({
        columns: 2,
        rows: 2,
        cells: [
          ['Столбец', ''],
          ['', ''],
        ],
        merges: [{ row: 0, col: 0, rowSpan: 2, colSpan: 1 }],
      }),
      [1],
    ).merges.length === 0,
  );

  const shiftedFills = table.deleteTableRows(filledTable, [0]);
  check(
    'rows: заливка переезжает вместе со строками',
    shiftedFills.rows === 1 &&
      shiftedFills.cellFills.length === 1 &&
      shiftedFills.cellFills[0][0] === null &&
      shiftedFills.cellFills[0][1].color === '#FEF3C7',
    JSON.stringify(shiftedFills.cellFills),
  );
  check(
    'rows: TSV и навигация работают по новой сетке',
    table.tableToTsv(twoRows) === 'Заголовок\tB1\tC1\nA4\tB4\tC4' &&
      table.nextInOrder(twoRows, { row: 1, col: 2 }, 1).row === 1 &&
      table.nextAnchor(twoRows, { row: 0, col: 0 }, 'down').row === 1,
    JSON.stringify(twoRows.cells.length),
  );

  const plainNote = createPlainNote({ field: 'cell', ref: '0-1', from: 2, to: 10, word: '  Пожарная  ', text: '  Термин  ' });
  check(
    'notes: примечание обычного текста нормализуется',
    plainNote?.id?.startsWith('note-') && plainNote.text === 'Термин' && plainNote.word === 'Пожарная' && plainNote.ref === '0-1',
    JSON.stringify(plainNote),
  );

  // Редактор получает смещение слайда: номер продолжается, а не начинается с 1
  const offsetHost = document.createElement('div');
  document.body.append(offsetHost);

  const offsetEditor = new Editor({
    element: offsetHost,
    extensions: buildExtensions('Начните печатать…', 2),
    content: noteDoc,
  });

  offsetEditor.commands.setTextSelection({ from: 1, to: 9 });
  insertInlineNote(offsetEditor, 'Термин из ГОСТ');
  check(
    'notes: редактор нумерует с учётом слайда',
    offsetEditor.view.dom.querySelector('.inline-note__mark')?.getAttribute('data-note-number') === '3',
    offsetEditor.view.dom.querySelector('.inline-note__mark')?.outerHTML,
  );

  // Изменение смещения (примечание добавили в предыдущий фрагмент) перерисовывает номер
  offsetEditor.storage.inlineNoteNumbering.offset = 0;
  offsetEditor.view.dispatch(offsetEditor.state.tr.setMeta('addToHistory', false));
  check(
    'notes: смена смещения пересчитывает номер',
    offsetEditor.view.dom.querySelector('.inline-note__mark')?.textContent === '1',
  );

  offsetEditor.destroy();

  // ===== Внутренние ссылки (Правка 6) =====
  const {
    applyPlainLink,
    buildTargetBadge,
    buildTargetLabel,
    createPlainLink,
    internalHref,
    linkToMarkAttrs,
  } = await vite.ssrLoadModule('/src/utils/links.js');
  const { annotateText } = await vite.ssrLoadModule('/src/utils/plainText.js');

  editor.commands.setContent({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Перейти к тесту' }] }],
  });
  editor.commands.selectAll();
  editor
    .chain()
    .focus()
    .setLink({
      href: '/block/b1?question=q1',
      linkKind: 'internal',
      targetType: 'question',
      targetId: 'q1',
      targetBlockId: 'b1',
      targetLabel: 'Тест → Вопрос 2',
      targetBadge: 'Вопрос',
    })
    .run();

  const internalAnchor = editor.view.dom.querySelector('a[data-link-kind]');
  check(
    'links: внутренняя ссылка помечена в HTML',
    internalAnchor?.getAttribute('data-link-kind') === 'internal' &&
      internalAnchor?.getAttribute('data-target-type') === 'question' &&
      internalAnchor?.getAttribute('data-target-id') === 'q1' &&
      internalAnchor?.getAttribute('data-target-block') === 'b1',
    internalAnchor?.outerHTML,
  );
  check(
    'links: подсказка «Ведёт на …»',
    internalAnchor?.getAttribute('title') === 'Ведёт на: Тест → Вопрос 2',
    internalAnchor?.getAttribute('title'),
  );
  check(
    'links: метка типа цели не попадает в текст ссылки',
    internalAnchor?.getAttribute('data-target-badge') === 'Вопрос' &&
      !internalAnchor?.getAttribute('data-show-type'),
    internalAnchor?.outerHTML,
  );
  check('links: у внутренней ссылки нет target', !internalAnchor?.getAttribute('target'));

  editor.commands.selectAll();
  editor.chain().focus().setLink({ href: 'https://example.com', linkKind: 'external', newTab: true }).run();
  const externalAnchor = editor.view.dom.querySelector('a[data-link-kind]');
  check(
    'links: внешняя ссылка открывается в новой вкладке',
    externalAnchor?.getAttribute('data-link-kind') === 'external' &&
      externalAnchor?.getAttribute('target') === '_blank' &&
      externalAnchor?.getAttribute('rel') === 'noopener noreferrer',
    externalAnchor?.outerHTML,
  );

  const plainLink = createPlainLink({
    kind: 'internal',
    href: '/block/b1?slide=s1',
    field: 'cell',
    ref: '0-0',
    from: 0,
    to: 5,
    word: '  Слово  ',
    targetType: 'slide',
    targetId: 's1',
    targetBlockId: 'b1',
    targetLabel: 'Теория → Слайд 1',
    targetBadge: 'Слайд',
  });
  check(
    'links: ссылка обычного текста нормализуется',
    plainLink?.id?.startsWith('link-') &&
      plainLink.kind === 'internal' &&
      plainLink.word === 'Слово' &&
      plainLink.targetBlockId === 'b1' &&
      plainLink.newTab === false,
    JSON.stringify(plainLink),
  );
  check(
    'links: адрес цели собирается из типа и id',
    internalHref({ targetType: 'slide', targetId: 's1', targetBlockId: 'b1' }) ===
      '/block/b1?slide=s1' && internalHref({ targetType: 'block', targetId: 'b1', targetBlockId: 'b1' }) === '/block/b1',
  );
  check(
    'links: описание и метка цели',
    buildTargetLabel({ title: 'Тест' }, { index: 1 }, 'question') === 'Тест → Вопрос 2' &&
      buildTargetBadge({ type: 'test' }, 'block') === 'Тест' &&
      buildTargetBadge({ type: 'theory' }, 'slide') === 'Слайд',
  );
  check(
    'links: атрибуты метки Tiptap',
    linkToMarkAttrs(plainLink).linkKind === 'internal' &&
      linkToMarkAttrs(plainLink).targetType === 'slide' &&
      linkToMarkAttrs(plainLink).targetLabel === 'Теория → Слайд 1' &&
      !('showType' in linkToMarkAttrs(plainLink)),
  );

  const sourceText = 'Проверить огнетушитель срочно';
  const wordFrom = sourceText.indexOf('огнетушитель');
  const noteFrom = sourceText.indexOf('срочно');
  const applied = applyPlainLink({
    value: sourceText,
    notes: [
      { id: 'note-a1', text: 'Примечание', field: 'item', ref: '1', from: noteFrom, to: noteFrom + 6, word: 'срочно' },
    ],
    links: [],
    field: 'item',
    ref: '1',
    from: wordFrom,
    to: wordFrom + 'огнетушитель'.length,
    label: 'огнетушитель и кран',
    payload: { kind: 'external', href: 'https://example.com', newTab: true },
  });
  const expectedShift = 'огнетушитель и кран'.length - 'огнетушитель'.length;
  check(
    'links: текст ссылки заменяется, примечание сдвигается',
    applied?.value === 'Проверить огнетушитель и кран срочно' &&
      applied.links[0]?.word === 'огнетушитель и кран' &&
      applied.links[0]?.href === 'https://example.com' &&
      applied.notes[0]?.from === noteFrom + expectedShift,
    JSON.stringify(applied),
  );
  check(
    'links: без выделения ссылка не создаётся',
    applyPlainLink({
      value: 'текст',
      field: 'cell',
      from: 2,
      to: 2,
      payload: { kind: 'external', href: 'https://example.com' },
    }) === null,
  );

  const driftedText = 'Срочно проверить огнетушитель';
  const driftStart = driftedText.indexOf('огнетушитель');
  const driftedLink = {
    id: 'link-drift',
    field: 'item',
    ref: '1',
    from: 0,
    to: 5,
    word: 'огнетушитель',
    kind: 'external',
    href: 'https://example.com',
    newTab: true,
  };
  const drifted = applyPlainLink({
    value: driftedText,
    links: [driftedLink],
    field: 'item',
    ref: '1',
    from: driftedLink.from,
    to: driftedLink.to,
    label: 'огнетушитель и кран',
    payload: { kind: 'external', href: 'https://example.com' },
    editingId: driftedLink.id,
  });
  check(
    'links: изменение ссылки находит слово по сохранённому word',
    drifted?.value === 'Срочно проверить огнетушитель и кран' &&
      drifted.links.length === 1 &&
      drifted.links[0].id === driftedLink.id &&
      drifted.links[0].from === driftStart &&
      drifted.links[0].to === driftedText.length + ' и кран'.length,
    JSON.stringify(drifted),
  );

  const sharedWord = applyPlainLink({
    value: driftedText,
    notes: [
      {
        id: 'note-same',
        text: 'Примечание',
        field: 'item',
        ref: '1',
        from: driftStart,
        to: driftedText.length,
        word: 'огнетушитель',
      },
    ],
    field: 'item',
    ref: '1',
    from: driftStart,
    to: driftedText.length,
    label: 'огнетушитель и кран',
    payload: { kind: 'internal', href: '/block/b1', targetBlockId: 'b1' },
  });
  check(
    'links: примечание на том же слове растягивается вместе со ссылкой',
    sharedWord?.value === 'Срочно проверить огнетушитель и кран' &&
      sharedWord.notes[0]?.from === driftStart &&
      sharedWord.notes[0].to === driftStart + 'огнетушитель и кран'.length,
    JSON.stringify(sharedWord),
  );

  const annotated = annotateText(
    'Срочно проверить огнетушитель',
    [{ id: 'note-l1', text: 'Примечание', field: 'item', ref: '1', from: 0, to: 6, word: 'Срочно' }],
    [
      {
        id: 'link-l1',
        kind: 'external',
        href: 'https://example.com',
        field: 'item',
        ref: '1',
        from: 16,
        to: 28,
        word: 'огнетушитель',
      },
    ],
  );
  check(
    'links: текст делится на примечание и ссылку',
    annotated.length === 3 &&
      annotated[0].note?.id === 'note-l1' &&
      annotated[0].noteEnd === true &&
      annotated[2].link?.id === 'link-l1',
    JSON.stringify(annotated),
  );

  editor.destroy();

  // ===== Реальный рендер TheoryBlock в jsdom =====
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { default: TheoryBlock } = await vite.ssrLoadModule('/src/components/editor/TheoryBlock.jsx');
  const { useAuthStore } = await vite.ssrLoadModule('/src/store/authStore.js');
  const { useContentStore } = await vite.ssrLoadModule('/src/store/contentStore.js');
  const { useUiStore } = await vite.ssrLoadModule('/src/store/uiStore.js');

  useAuthStore.setState({ isEditor: true, isAuthenticated: true, user: { id: 'u1', login: 'admin', role: 'admin' } });
  useUiStore.setState({ uiMode: 'edit' });
  useContentStore.setState({
    // Эффект загрузки не должен ходить в сеть во время проверки
    fetchSlides: async () => [],
    blockId: 'block-1',
    activeSlideId: 'slide-1',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-1',
        blockId: 'block-1',
        title: 'Введение',
        order: 0,
        contentCount: 3,
        contents: [
          {
            id: 'content-1',
            slideId: 'slide-1',
            type: 'text',
            data: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст' }] }] },
            dataVersion: 1,
            width: 50,
            order: 0,
          },
          {
            id: 'content-2',
            slideId: 'slide-1',
            type: 'checklist',
            data: { title: 'Чек-лист', columns: 1, items: [{ id: '1', text: 'Пункт', checked: false }] },
            dataVersion: 1,
            width: 50,
            order: 1,
          },
          {
            id: 'content-3',
            slideId: 'slide-1',
            type: 'text',
            data: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Третий текст' }] }],
            },
            dataVersion: 1,
            width: 100,
            order: 2,
          },
        ],
      },
    ],
  });

  // Сохранение фрагмента не должно ходить в сеть: Tiptap отдаёт документ сразу
  // при создании, поэтому первое автосохранение уходит ещё до первых проверок.
  // Заглушка ставится до монтирования: настоящий updateContent делает PUT и
  // висит, а flush ждёт уже отправленный запрос (inFlight) — следующая правка
  // «Текста» встала бы в очередь за зависшим запросом и не сохранилась.
  let savedThird = null;
  let thirdSaves = 0;
  // Журнал всех сохранений: у одного фрагмента их бывает несколько подряд, и
  // последнее может прийти не своим (фоновое автосохранение Tiptap со старым
  // data.fill), поэтому свои сохранения ищем здесь, а не в последнем.
  const thirdSaveLog = [];
  useContentStore.setState({
    updateContent: async (slideId, contentId, patch) => {
      thirdSaves += 1;
      savedThird = { slideId, contentId, patch, n: thirdSaves };
      thirdSaveLog.push(savedThird);
      // Как сервер: сразу кладём новые данные в стор, чтобы редактор показал
      // применённую заливку
      const state = useContentStore.getState();
      const current = state.slides.flatMap((slide) => slide.contents).find((item) => item.id === contentId);
      const content = { ...current, data: patch.data };
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? { ...slide, contents: slide.contents.map((item) => (item.id === contentId ? content : item)) }
            : slide,
        ),
      });
      return { ok: true, content };
    },
  });

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(createElement(TheoryBlock, { block: { id: 'block-1', type: 'theory', title: 'Теория', contentCount: 3 } }));

  // Tiptap создаётся в эффекте, а в dev-режиме Vite первый рендер идёт с задержкой:
  // ждём появления редактора (до 3 с), иначе проверка ловит ещё не смонтированный DOM.
  const waitFor = async (predicate, timeout = 3000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return predicate();
  };

  await waitFor(() => Boolean(host.querySelector('.tiptap')));

  check('render: панель инструментов в DOM', Boolean(host.querySelector('.toolbar')));
  check('render: кнопка примечания в панели', Boolean(host.querySelector('.toolbar [aria-label="Примечание"]')));
  check('render: три фрагмента контента', host.querySelectorAll('.content-card').length === 3);
  check('render: Tiptap-редактор создан', Boolean(host.querySelector('.tiptap')));
  check('render: содержание и навигация', Boolean(host.querySelector('.slide-list')) && Boolean(host.querySelector('.slide-nav')));
  check('render: редактор чек-листа', Boolean(host.querySelector('.checklist-editor')));
  check(
    'render: форма чек-листа помечена для заливки',
    Boolean(host.querySelector('.checklist-editor-form .checklist-editor')) &&
      Boolean(host.querySelector('.checklist-editor-form .input')),
  );
  check('render: нет ошибок в разметке', host.querySelectorAll('.alert--error').length === 0);

  // «Плюсик» последнего ряда вставлял фрагмент туда же, куда нижний (в конец):
  // два значка подряд открывали меню и делали одно и то же. У последнего ряда
  // своего «плюсика» теперь нет — остаётся один нижний.
  const rowCount = host.querySelectorAll('.slide-row').length;
  const rowAdderCount = host.querySelectorAll('.slide-row > .content-plus').length;
  check(
    'render: «плюсик» только у рядов, за которыми есть продолжение',
    rowAdderCount === rowCount - 1 &&
      host.querySelectorAll('.slide-row--add').length === rowAdderCount &&
      host.querySelectorAll('.content-plus--row').length === 1,
  );

  // «Плюсик» добавления — контролируемая панель: после выбора типа она
  // закрывается (раньше это был <details>, и меню «залипало» открытым).
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  // добавление не должно ходить в сеть — подменяем действие стора
  useContentStore.setState({
    addContent: async () => ({ ok: true, content: { id: 'content-new', type: 'text' } }),
  });

  const bottomAdder = host.querySelector('.content-plus--row');
  const bottomTrigger = bottomAdder?.querySelector('.content-plus__trigger');
  const bottomPanel = bottomAdder?.querySelector('.content-plus__panel');

  bottomTrigger?.click();
  await tick();
  const menuOpened = bottomPanel?.hidden === false && bottomTrigger?.getAttribute('aria-expanded') === 'true';

  bottomAdder?.querySelector('.content-types__item')?.click();
  await tick();
  const menuClosed = bottomPanel?.hidden === true && bottomTrigger?.getAttribute('aria-expanded') === 'false';

  check('render: меню «плюсика» закрывается после выбора типа', menuOpened && menuClosed);

  // Клик мимо и Esc тоже закрывают меню
  bottomTrigger?.click();
  await tick();
  const menuReopened = bottomPanel?.hidden === false;

  document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  await tick();
  const closedByOutsideClick = bottomPanel?.hidden === true;

  bottomTrigger?.click();
  await tick();
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick();
  const closedByEscape = bottomPanel?.hidden === true;

  check(
    'render: меню «плюсика» закрывается по клику мимо и Esc',
    menuReopened && closedByOutsideClick && closedByEscape,
  );

  // «Содержание слайда» (ТЗ, п. 3.1, 3.4, 9): список фрагментов активного
  // слайда в правой панели. Клик по пункту прокручивает к карточке
  // [data-content-id], подсвечивает её и не запускает drag карточки.
  const scrollCalls = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView(options) {
    scrollCalls.push({ id: this.getAttribute('data-content-id'), options });
  };

  const outline = host.querySelector('.theory__side .slide-outline');
  const outlineButtons = () => [...host.querySelectorAll('.slide-outline__btn')];
  const outlineLabels = () =>
    outlineButtons()
      .map((button) => button.querySelector('.slide-outline__label')?.textContent)
      .join('|');

  check(
    'содержание слайда: список под списком слайдов, по пункту на фрагмент',
    Boolean(outline) &&
      Boolean(host.querySelector('.slide-list')?.compareDocumentPosition(outline) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      outline.querySelector('.slide-outline__count')?.textContent === '3' &&
      outlineButtons().length === 3,
    `пунктов: ${outlineButtons().length}, счётчик: ${outline.querySelector('.slide-outline__count')?.textContent}`,
  );
  check(
    'содержание слайда: подписи и типы пунктов',
    outlineLabels() === 'Текст|Чек-лист|Третий текст' &&
      outlineButtons()
        .map((button) => button.getAttribute('data-content-type'))
        .join('|') === 'text|checklist|text',
    outlineLabels(),
  );
  check(
    'содержание слайда: первый пункт активен сразу',
    outlineButtons()[0]?.getAttribute('aria-current') === 'true' &&
      outlineButtons()[0]?.classList.contains('is-active'),
  );

  // Клик по третьему пункту: прокрутка к карточке, подсветка, активный пункт
  const outlineTarget = outlineButtons()[2];
  outlineTarget?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  outlineTarget?.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true }));
  outlineTarget?.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
  outlineTarget?.click();
  await tick();

  check(
    'содержание слайда: клик прокручивает к карточке [data-content-id]',
    scrollCalls.length === 1 &&
      scrollCalls[0].id === 'content-3' &&
      scrollCalls[0].options?.behavior === 'smooth',
    JSON.stringify(scrollCalls.map((call) => ({ id: call.id, options: call.options }))),
  );
  check(
    'содержание слайда: клик ставит content-card--found и активный пункт',
    Boolean(host.querySelector('[data-content-id="content-3"]')?.classList.contains('content-card--found')) &&
      outlineButtons()[2]?.getAttribute('aria-current') === 'true' &&
      host.querySelectorAll('.slide-outline__btn.is-active').length === 1,
  );
  check(
    'содержание слайда: клик по пункту не начинает drag карточки',
    !host.querySelector('.content-card.is-dragging') &&
      !host.querySelector('.slide-list__item.is-dragging') &&
      !host.querySelector('.row-drag-ghost') &&
      !document.body.classList.contains('row-dragging'),
  );

  // Кнопка «Показать содержание слайда» (≤900px): aria-expanded и класс is-open
  const outlineToggle = host.querySelector('.outline-toggle');
  const outlineList = host.querySelector('.slide-outline__list');
  outlineToggle?.click();
  await tick();
  const outlineOpened = outlineToggle?.getAttribute('aria-expanded') === 'true' && outlineList?.classList.contains('is-open');
  outlineToggle?.click();
  await tick();
  check(
    'содержание слайда: кнопка «Показать содержание слайда» открывает и закрывает список',
    outlineOpened &&
      outlineToggle?.getAttribute('aria-expanded') === 'false' &&
      !outlineList?.classList.contains('is-open'),
    JSON.stringify({ expanded: outlineToggle?.getAttribute('aria-expanded'), className: outlineList?.className }),
  );

  // Заливка и рамка третьего фрагмента — общие кнопки «Заливка» (ТЗ «Заливка»,
  // п. 2, 4.7) и «Рамка» (ТЗ «Рамка», п. 3.5, 5.5): своей панели у «Текста»
  // нет, выбор цвета в палитре пишет data.fill и сохраняется вместе с
  // документом.
  const thirdCard = host.querySelector('[data-content-id="content-3"]');
  check(
    'render: третий фрагмент — обычный «Текст» без своей подложки карточки',
    Boolean(thirdCard?.querySelector('.tiptap')) &&
      !thirdCard?.classList.contains('content-card--important') &&
      !host.querySelector('.content-important'),
    thirdCard?.className ?? 'карточки нет',
  );

  const { useFillStore } = await vite.ssrLoadModule('/src/store/fillStore.js');
  const { useBorderStore } = await vite.ssrLoadModule('/src/store/borderStore.js');
  const { useEditorStore } = await vite.ssrLoadModule('/src/store/editorStore.js');
  const { DEFAULT_THEME_COLORS, contrastText, mixHex } = await vite.ssrLoadModule('/src/utils/themes.js');

  // Что именно ушло последним сохранением: номер, заливка, рамка фрагмента
  // и хвост документа (текст правки) — для подробностей упавшей проверки
  const thirdDigest = () =>
    JSON.stringify({
      n: savedThird?.n ?? null,
      fill: savedThird?.patch?.data?.fill?.color ?? null,
      border: savedThird?.patch?.data?.border?.color ?? null,
      cardBorder: savedThird?.patch?.data?.cardBorder?.color ?? null,
      tail: String(savedThird?.patch?.data?.content ?? '').slice(-120),
      // Где сейчас правка: статус автосохранения фрагмента и текст активного
      // редактора — по ним видно, ушла ли правка в то поле, которое ждёт тест
      status: thirdCard?.querySelector('.content-editor__status')?.textContent ?? null,
      active: String(useEditorStore.getState().activeEditor?.getText() ?? '').slice(0, 60),
      activeHere: useEditorStore.getState().activeEditor?.view?.dom?.closest('.content-card') === thirdCard,
    });

  // Автосохранение отправляет правку через 700 мс: ждём, пока придёт именно
  // своё сохранение «Текста» — с правкой текста (marker — вставленный символ).
  // Рядом идут и фоновые сохранения других фрагментов (Tiptap отдаёт документ
  // при монтировании), поэтому по одному счётчику сохранений своё не отличить:
  // проверка падала бы без вины кода.
  const waitThirdSave = async (marker, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    const saved = () =>
      savedThird?.contentId === 'content-3' &&
      JSON.stringify(savedThird?.patch?.data?.content ?? '').includes(`"${marker}`);

    while (!saved() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    await tick();
  };

  // Ждём своё сохранение в журнале: заливка и рамка уходят не мгновенно, а
  // фоновое автосохранение Tiptap приходит следом и перекрывает последнее
  // сохранение — по нему одному цвет из палитры не увидеть.
  const waitSaved = async (done, timeout = 5000) => {
    const deadline = Date.now() + timeout;

    while (!done() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    await tick();
  };

  const fillButton = host.querySelector('.toolbar-fill');
  const borderButton = host.querySelector('.toolbar-border');
  // Тело карточки — место рамки тела фрагмента (data.border); шапка — место
  // рамки самой карточки (data.cardBorder, подзадача 10 ТЗ)
  thirdCard?.querySelector('.content-card__body')
    ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();

  check(
    'render: клик по телу карточки «Текста» — место заливки «фрагмент»',
    useFillStore.getState().target?.kind === 'fragment' && fillButton?.disabled === false,
    JSON.stringify({ kind: useFillStore.getState().target?.kind, disabled: fillButton?.disabled }),
  );
  check(
    'render: клик по телу карточки «Текста» — место рамки «фрагмент»',
    useBorderStore.getState().target?.kind === 'fragment' && borderButton?.disabled === false,
    JSON.stringify({ kind: useBorderStore.getState().target?.kind, disabled: borderButton?.disabled }),
  );
  check(
    'render: у «Текста» без заливки кнопка показывает «без заливки»',
    fillButton?.getAttribute('title') === 'Заливка: без заливки',
    fillButton?.getAttribute('title'),
  );

  // Выбор цвета в общей палитре: «Заливка» пишет data.fill
  const fillColor = DEFAULT_THEME_COLORS.themeColors[0];
  fillButton?.click();
  await tick();
  const fillFrom = thirdSaveLog.length;
  host.querySelector('.tool-fill__theme .tool-colors__swatch')?.click();
  const fillSaved = () =>
    thirdSaveLog
      .slice(fillFrom)
      .filter((item) => item.contentId === 'content-3' && item.patch?.data?.fill?.color === fillColor)
      .at(-1) ?? null;
  await waitSaved(() => Boolean(fillSaved()));

  check(
    'render: заливка «Текста» из палитры сохраняется в data.fill',
    fillSaved()?.patch?.data?.type === 'doc',
    JSON.stringify(fillSaved()?.patch?.data?.fill ?? null),
  );
  check(
    'render: «Текст» сразу красится заливкой',
    String(thirdCard?.querySelector('.content-fill')?.getAttribute('style') ?? '').includes('rgb(139, 35, 50)'),
    thirdCard?.querySelector('.content-fill')?.getAttribute('style') ?? 'плашки нет',
  );

  // Текст фрагмента сохраняется вместе с заливкой: Tiptap отдаёт только
  // документ, поэтому заливка и рамка приклеиваются заново. Автосохранение
  // ждёт 700 мс — столько же, сколько в useAutoSave.
  thirdCard?.querySelector('.tiptap')?.dispatchEvent(new dom.window.Event('focus'));
  await tick();
  const thirdEditor = useEditorStore.getState().activeEditor;
  thirdEditor?.view.dispatch(thirdEditor.state.tr.insertText('!', 1));
  await waitThirdSave('!');

  check(
    'render: заливка «Текста» не теряется при сохранении текста',
    savedThird?.patch?.data?.fill?.color === fillColor &&
      JSON.stringify(savedThird?.patch?.data?.content ?? '').includes('"!'),
    thirdDigest(),
  );

  // Рамка фрагмента — общая кнопка «Рамка» (п. 3.5, 5.5 ТЗ): своей панели у
  // «Текста» нет, рамка пишется в data.border. Курсор в тексте без выделенных
  // слов возвращает цель фрагменту (onBorderFallback), поэтому кнопка снова
  // обводит блок.
  check(
    'render: курсор в «Тексте» без выделения — рамка снова у блока',
    useBorderStore.getState().target?.kind === 'fragment' && borderButton?.disabled === false,
    JSON.stringify({ kind: useBorderStore.getState().target?.kind, disabled: borderButton?.disabled }),
  );

  const borderColor = DEFAULT_THEME_COLORS.themeColors[1] ?? DEFAULT_THEME_COLORS.themeColors[0];
  borderButton?.click();
  await tick();
  const borderSwatches = [...host.querySelectorAll('.tool-border__theme .tool-colors__swatch')];
  const borderFrom = thirdSaveLog.length;
  borderSwatches[borderSwatches.length > 1 ? 1 : 0]?.click();
  const borderSaved = () =>
    thirdSaveLog
      .slice(borderFrom)
      .filter(
        (item) =>
          item.contentId === 'content-3' &&
          item.patch?.data?.border?.color === borderColor &&
          item.patch?.data?.border?.width === 1 &&
          item.patch?.data?.border?.radius === 10,
      )
      .at(-1) ?? null;
  await waitSaved(() => Boolean(borderSaved()));

  check(
    'render: рамка «Текста» из палитры сохраняется в data.border',
    Boolean(borderSaved()),
    JSON.stringify(borderSaved()?.patch?.data?.border ?? savedThird?.patch?.data?.border ?? null),
  );
  const thirdFrameStyle = String(thirdCard?.querySelector('.content-fill')?.getAttribute('style') ?? '');
  check(
    'render: «Текст» сразу обводится рамкой из data.border',
    thirdFrameStyle.includes('solid') && thirdFrameStyle.includes('1px'),
    thirdFrameStyle || 'плашки нет',
  );
  check(
    'render: кнопка «Рамка» показывает выбранную рамку (п. 1.3 ТЗ)',
    borderButton?.getAttribute('title') === 'Рамка выбрана',
    borderButton?.getAttribute('title'),
  );

  // Правка текста после рамки: Tiptap отдаёт только документ, рамка
  // приклеивается заново (applyFragmentBorder) и не теряется
  thirdEditor?.view.dispatch(thirdEditor.state.tr.insertText('?', 1));
  await waitThirdSave('?');

  check(
    'render: рамка «Текста» не теряется при сохранении текста',
    savedThird?.patch?.data?.border?.color === borderColor &&
      JSON.stringify(savedThird?.patch?.data?.content ?? '').includes('"?'),
    thirdDigest(),
  );

  // ===== Рамка карточки фрагмента на слайде (п. 3.1 ТЗ, подзадача 10) =====
  // Шапка карточки — место рамки самой карточки (data.cardBorder, kind 'card'):
  // она обводит карточку целиком, шапку и тело. Рамка карточки и рамка тела
  // (data.border) независимы: выбор одной не стирает другую, а правка текста
  // рамку карточки не теряет.
  const cardHead = thirdCard?.querySelector('.content-card__head');
  cardHead?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();

  check(
    'render: клик по шапке карточки — место рамки карточки',
    useBorderStore.getState().target?.id === 'card:content-3' &&
      useBorderStore.getState().target?.kind === 'card' &&
      borderButton?.disabled === false,
    JSON.stringify({
      id: useBorderStore.getState().target?.id,
      kind: useBorderStore.getState().target?.kind,
      disabled: borderButton?.disabled,
    }),
  );

  savedThird = null;
  useBorderStore.getState().applyBorder({ color: '#0ca678', width: 1, radius: 8, style: 'dotted' });
  await tick();

  check(
    'render: рамка карточки из палитры сохраняется в data.cardBorder, рамка тела на месте',
    savedThird?.contentId === 'content-3' &&
      savedThird?.patch?.data?.cardBorder?.color === '#0CA678' &&
      savedThird?.patch?.data?.cardBorder?.width === 1 &&
      savedThird?.patch?.data?.cardBorder?.radius === 8 &&
      savedThird?.patch?.data?.cardBorder?.style === 'dotted' &&
      savedThird?.patch?.data?.border?.color === borderColor,
    JSON.stringify(savedThird?.patch?.data?.cardBorder ?? null),
  );

  const thirdCardStyle = String(thirdCard?.getAttribute('style') ?? '');
  check(
    'render: карточка «Текста» сразу обводится рамкой карточки',
    thirdCard?.classList.contains('content-card--bordered') &&
      thirdCardStyle.includes('dotted') &&
      thirdCardStyle.includes('rgb(12, 166, 120)'),
    thirdCardStyle || 'карточки нет',
  );

  // Правка текста: Tiptap отдаёт только документ, рамка карточки
  // приклеивается заново и не теряется
  thirdEditor?.view.dispatch(thirdEditor.state.tr.insertText('+', 1));
  await waitThirdSave('+');

  check(
    'render: рамка карточки не теряется при сохранении текста',
    savedThird?.patch?.data?.cardBorder?.color === '#0CA678' &&
      savedThird?.patch?.data?.cardBorder?.style === 'dotted' &&
      JSON.stringify(savedThird?.patch?.data?.content ?? '').includes('"+'),
    thirdDigest(),
  );

  // ===== Чек-лист: рамка через общую «Рамку» (п. 3.1 ТЗ) =====
  // Чек-лист — форма, а не Tiptap: рамка обводит тело фрагмента (плашку
  // .content-fill вокруг формы) и пишется в data.border, как у «Текста».
  const checklistCard = host.querySelector('.checklist-editor')?.closest('.content-card');
  checklistCard
    ?.querySelector('.content-card__body')
    ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();

  check(
    'render: клик по карточке «Чек-листа» — место рамки «фрагмент»',
    useBorderStore.getState().target?.id === 'fragment:content-2' &&
      useBorderStore.getState().target?.kind === 'fragment',
    JSON.stringify({
      id: useBorderStore.getState().target?.id,
      kind: useBorderStore.getState().target?.kind,
    }),
  );

  // Палитра рамки остаётся открытой после выбора цвета (закрывает её только
  // «Без рамки» и клик мимо), поэтому открываем её, только если она закрыта
  savedThird = null;
  if (!host.querySelector('.tool-border__theme .tool-colors__swatch')) {
    borderButton?.click();
    await tick();
  }
  // Другой цвет темы, чем у «Текста», — проверка видит, что рамка чек-листа
  // пишется в его собственные data
  const checklistBorderColor = DEFAULT_THEME_COLORS.themeColors[0];
  const checklistSwatches = [...host.querySelectorAll('.tool-border__theme .tool-colors__swatch')];
  checklistSwatches[0]?.click();
  await new Promise((resolve) => setTimeout(resolve, 50));

  check(
    'render: рамка «Чек-листа» из палитры сохраняется в data.border',
    checklistBorderColor !== borderColor &&
      savedThird?.contentId === 'content-2' &&
      savedThird?.patch?.data?.border?.color === checklistBorderColor &&
      savedThird?.patch?.data?.border?.width === 1 &&
      savedThird?.patch?.data?.border?.radius === 10 &&
      savedThird?.patch?.data?.border?.style === 'solid',
    JSON.stringify(savedThird?.patch?.data?.border ?? null),
  );

  const checklistFrame = checklistCard?.querySelector('.content-fill');
  const checklistFrameStyle = String(checklistFrame?.getAttribute('style') ?? '');
  check(
    'render: «Чек-лист» в редакторе обведён плашкой с рамкой',
    checklistFrameStyle.includes('solid') &&
      checklistFrameStyle.includes('1px') &&
      checklistFrameStyle.includes('10px') &&
      Boolean(checklistFrame?.querySelector('.checklist-editor-form')),
    checklistFrameStyle || 'плашки нет',
  );

  // Правка формы после рамки: форма отдаёт свои данные целиком, рамка
  // приклеивается заново (applyFragmentBorder) и не теряется
  const checklistTitle = checklistCard?.querySelector('.checklist-editor-form .input');
  if (checklistTitle) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(checklistTitle, 'Перед стартом');
    checklistTitle.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  }
  await new Promise((resolve) => setTimeout(resolve, 900));

  check(
    'render: рамка «Чек-листа» не теряется при правке формы',
    savedThird?.contentId === 'content-2' &&
      savedThird?.patch?.data?.border?.color === checklistBorderColor &&
      savedThird?.patch?.data?.title === 'Перед стартом',
    JSON.stringify({
      border: savedThird?.patch?.data?.border ?? null,
      title: savedThird?.patch?.data?.title ?? null,
    }),
  );

  // ===== Медиа: рамка подложки вместе с подписью (п. 3.1 ТЗ, подзадача 7) =====
  // Картинка, видео и аудио — формы, как чек-лист: рамка обводит подложку
  // .content-fill--media (вместе с подписью) и пишется в data.border. Клик по
  // карточке делает фрагмент местом кнопки «Рамка», а правка полей формы
  // рамку не теряет.
  const { default: ContentGrid } = await vite.ssrLoadModule('/src/components/content/ContentGrid.jsx');
  const { useState: useStateHook } = await import('react');

  const mediaSaves = [];
  const mediaContents = [
    {
      id: 'media-image',
      slideId: 'slide-1',
      type: 'image',
      data: {
        url: '/uploads/photo.png',
        caption: 'Схема эвакуации',
        width: 100,
        align: 'center',
        notes: [],
        links: [],
      },
      dataVersion: 1,
      width: 100,
      order: 0,
    },
    {
      id: 'media-video',
      slideId: 'slide-1',
      type: 'video',
      // Встраиваемая ссылка: плеер рисуется iframe, медиаэлемент в jsdom не нужен
      data: {
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        caption: 'Ролик о безопасности',
        align: 'center',
        notes: [],
        links: [],
      },
      dataVersion: 1,
      width: 100,
      order: 1,
    },
    {
      id: 'media-audio',
      slideId: 'slide-1',
      type: 'audio',
      // Черновик без ссылки: форма аудио без медиаэлемента (jsdom его не играет)
      data: { fileId: null, url: '', title: '', duration: 0, mimeType: '', size: 0, align: 'center' },
      dataVersion: 1,
      width: 100,
      order: 2,
    },
  ];

  function MediaGrid() {
    const [contents, setContents] = useStateHook(mediaContents);
    return createElement(ContentGrid, {
      contents,
      canEdit: true,
      onAddContent: () => {},
      onDeleteContent: () => {},
      onWidthChange: () => {},
      onSaveContent: (contentId, data) => {
        mediaSaves.push({ contentId, data });
        // Как стор после ответа сервера: новые данные сразу попадают в карточку
        setContents((list) => list.map((item) => (item.id === contentId ? { ...item, data } : item)));
      },
    });
  }

  const mediaHost = document.createElement('div');
  document.body.appendChild(mediaHost);
  const mediaRoot = createRoot(mediaHost);
  mediaRoot.render(createElement(MediaGrid));

  await waitFor(() => Boolean(mediaHost.querySelector('.content-card[data-content-id="media-image"] .image-dropzone--editor')));

  const cardOfMedia = (id) => mediaHost.querySelector(`.content-card[data-content-id="${id}"]`);
  // Тело карточки — место рамки тела фрагмента (data.border), шапка — место
  // рамки самой карточки (data.cardBorder, подзадача 10 ТЗ)
  const clickMediaBody = async (id) => {
    cardOfMedia(id)
      ?.querySelector('.content-card__body')
      ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    await tick();
  };
  const clickMediaHead = async (id) => {
    cardOfMedia(id)
      ?.querySelector('.content-card__head')
      ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    await tick();
  };

  await clickMediaBody('media-image');
  check(
    'render: клик по телу карточки картинки — место рамки «фрагмент»',
    useBorderStore.getState().target?.id === 'fragment:media-image' &&
      useBorderStore.getState().target?.kind === 'fragment',
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#2f71c8', width: 2, radius: 12, style: 'dashed' });
  await tick();

  const imageBorderSave = mediaSaves.find((item) => item.contentId === 'media-image');
  check(
    'render: рамка картинки из палитры сохраняется в data.border',
    imageBorderSave?.data?.border?.color === '#2F71C8' &&
      imageBorderSave?.data?.border?.width === 2 &&
      imageBorderSave?.data?.border?.radius === 12 &&
      imageBorderSave?.data?.border?.style === 'dashed',
    JSON.stringify(imageBorderSave?.data?.border ?? null),
  );

  const imagePlate = cardOfMedia('media-image')?.querySelector('.content-fill.content-fill--media');
  const imagePlateStyle = String(imagePlate?.getAttribute('style') ?? '');
  check(
    'render: картинка в редакторе обведена подложкой с рамкой',
    imagePlateStyle.includes('dashed') &&
      imagePlateStyle.includes('2px') &&
      imagePlateStyle.includes('12px') &&
      Boolean(imagePlate?.querySelector('.image-dropzone--editor')),
    imagePlateStyle || 'подложки нет',
  );

  // Правка формы после рамки: форма отдаёт свои данные целиком, рамка
  // приклеивается заново (applyFragmentBorder) и не теряется
  const imageAltInput = cardOfMedia('media-image')?.querySelector('input[placeholder="Что изображено на картинке"]');
  if (imageAltInput) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(imageAltInput, 'План эвакуации');
    imageAltInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  }
  await new Promise((resolve) => setTimeout(resolve, 900));

  const imageAfterEdit = mediaSaves.filter((item) => item.contentId === 'media-image').at(-1);
  check(
    'render: рамка картинки не теряется при правке полей формы',
    imageAfterEdit?.data?.border?.color === '#2F71C8' &&
      imageAfterEdit?.data?.border?.style === 'dashed' &&
      imageAfterEdit?.data?.alt === 'План эвакуации',
    JSON.stringify({ border: imageAfterEdit?.data?.border ?? null, alt: imageAfterEdit?.data?.alt ?? null }),
  );

  await clickMediaBody('media-video');
  check(
    'render: клик по телу карточки видео — место рамки «фрагмент»',
    useBorderStore.getState().target?.id === 'fragment:media-video' &&
      useBorderStore.getState().target?.kind === 'fragment',
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#e03131', width: 1, radius: 8, style: 'dotted' });
  await tick();

  const videoBorderSave = mediaSaves.find((item) => item.contentId === 'media-video');
  const videoPlate = cardOfMedia('media-video')?.querySelector('.content-fill.content-fill--media');
  const videoPlateStyle = String(videoPlate?.getAttribute('style') ?? '');
  check(
    'render: рамка видео сохраняется в data.border и обводит подложку',
    videoBorderSave?.data?.border?.color === '#E03131' &&
      videoBorderSave?.data?.border?.style === 'dotted' &&
      videoPlateStyle.includes('dotted') &&
      videoPlateStyle.includes('8px') &&
      Boolean(videoPlate?.querySelector('.video-dropzone')),
    JSON.stringify({ border: videoBorderSave?.data?.border ?? null, style: videoPlateStyle }),
  );

  await clickMediaBody('media-audio');
  check(
    'render: клик по телу карточки аудио — место рамки «фрагмент»',
    useBorderStore.getState().target?.id === 'fragment:media-audio' &&
      useBorderStore.getState().target?.kind === 'fragment',
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#0ca678', width: 2, radius: 10, style: 'solid' });
  await tick();

  const audioBorderSave = mediaSaves.find((item) => item.contentId === 'media-audio');
  const audioPlate = cardOfMedia('media-audio')?.querySelector('.content-fill.content-fill--media');
  const audioPlateStyle = String(audioPlate?.getAttribute('style') ?? '');
  check(
    'render: рамка аудио сохраняется в data.border и обводит подложку',
    audioBorderSave?.data?.border?.color === '#0CA678' &&
      audioBorderSave?.data?.border?.style === 'solid' &&
      audioPlateStyle.includes('10px') &&
      Boolean(audioPlate?.querySelector('.audio-dropzone')),
    JSON.stringify({ border: audioBorderSave?.data?.border ?? null, style: audioPlateStyle }),
  );

  // ===== Карточка фрагмента на слайде: рамка карточки (п. 3.1 ТЗ, подзадача 10) =====
  // Своя рамка у карточки любого фрагмента — data.cardBorder. Место кнопки
  // «Рамка» — шапка и отступы карточки (kind 'card'), клик по телу фрагмента
  // переключает кнопку обратно на рамку тела (data.border). Рамка карточки
  // видна на карточке сразу, а «Без рамки» её снимает, не трогая рамку тела.
  await clickMediaHead('media-image');
  check(
    'render: клик по шапке карточки — место рамки карточки (kind card)',
    useBorderStore.getState().target?.id === 'card:media-image' &&
      useBorderStore.getState().target?.kind === 'card' &&
      useBorderStore.getState().target?.border?.color === '',
    JSON.stringify({
      id: useBorderStore.getState().target?.id,
      kind: useBorderStore.getState().target?.kind,
      border: useBorderStore.getState().target?.border ?? null,
    }),
  );

  useBorderStore.getState().applyBorder({ color: '#0ca678', width: 1, radius: 8, style: 'dotted' });
  await tick();

  const imageCardSave = mediaSaves.filter((item) => item.contentId === 'media-image').at(-1);
  check(
    'render: рамка карточки из палитры сохраняется в data.cardBorder, рамка тела на месте',
    imageCardSave?.data?.cardBorder?.color === '#0CA678' &&
      imageCardSave?.data?.cardBorder?.width === 1 &&
      imageCardSave?.data?.cardBorder?.radius === 8 &&
      imageCardSave?.data?.cardBorder?.style === 'dotted' &&
      imageCardSave?.data?.border?.color === '#2F71C8' &&
      imageCardSave?.data?.border?.style === 'dashed',
    JSON.stringify({ cardBorder: imageCardSave?.data?.cardBorder ?? null, border: imageCardSave?.data?.border ?? null }),
  );

  const imageCardStyle = String(cardOfMedia('media-image')?.getAttribute('style') ?? '');
  check(
    'render: карточка картинки сразу обводится рамкой карточки',
    cardOfMedia('media-image')?.classList.contains('content-card--bordered') &&
      imageCardStyle.includes('dotted') &&
      imageCardStyle.includes('rgb(12, 166, 120)') &&
      imageCardStyle.includes('grid-column: span 12'),
    imageCardStyle || 'карточки нет',
  );

  await clickMediaBody('media-image');
  check(
    'render: клик по телу карточки возвращает место рамки тела фрагмента',
    useBorderStore.getState().target?.id === 'fragment:media-image' &&
      useBorderStore.getState().target?.kind === 'fragment' &&
      useBorderStore.getState().target?.border?.color === '#2F71C8',
    JSON.stringify({
      id: useBorderStore.getState().target?.id,
      kind: useBorderStore.getState().target?.kind,
      border: useBorderStore.getState().target?.border ?? null,
    }),
  );

  await clickMediaHead('media-image');
  useBorderStore.getState().applyBorder({ color: '' });
  await tick();

  const imageCardCleared = mediaSaves.filter((item) => item.contentId === 'media-image').at(-1);
  check(
    'render: «Без рамки» у карточки — пустая рамка карточки, рамка тела на месте',
    imageCardCleared?.data?.cardBorder?.color === '' &&
      imageCardCleared?.data?.border?.color === '#2F71C8' &&
      !cardOfMedia('media-image')?.classList.contains('content-card--bordered') &&
      !String(cardOfMedia('media-image')?.getAttribute('style') ?? '').includes('dotted'),
    String(cardOfMedia('media-image')?.getAttribute('style') ?? ''),
  );

  // Рамка карточки не мешает рамке тела: у видео обе сразу
  await clickMediaHead('media-video');
  useBorderStore.getState().applyBorder({ color: '#e03131', width: 2, radius: 12, style: 'dashed' });
  await tick();
  await clickMediaBody('media-video');
  useBorderStore.getState().applyBorder({ color: '#2f71c8', width: 1, radius: 8, style: 'dotted' });
  await tick();

  const videoBothBorders = mediaSaves.filter((item) => item.contentId === 'media-video').at(-1);
  check(
    'render: рамка карточки и рамка тела видео независимы',
    videoBothBorders?.data?.cardBorder?.color === '#E03131' &&
      videoBothBorders?.data?.cardBorder?.style === 'dashed' &&
      videoBothBorders?.data?.border?.color === '#2F71C8' &&
      videoBothBorders?.data?.border?.style === 'dotted',
    JSON.stringify({
      cardBorder: videoBothBorders?.data?.cardBorder ?? null,
      border: videoBothBorders?.data?.border ?? null,
    }),
  );

  // ===== Диалог: рамка облачка реплики (п. 3.2, 5.6 ТЗ, подзадача 8) =====
  // Своя рамка у каждой реплики: клик по реплике делает её облачко местом кнопки
  // «Рамка», выбор пишется в data.lines[].border. Своя панель рамки из настроек
  // сцены («Цвет рамки», «Толщина рамки», «Скругление») убрана — хвостик и его
  // направление остались. Старая рамка сцены (borderColor, borderWidth, radius)
  // показывается в кнопке как текущая, пока у реплики своей рамки нет (п. 6.2
  // ТЗ), а «Без рамки» у реплики гасит обводку облачка и хвостика (п. 2.3 ТЗ).
  const dialogSaves = [];
  const dialogContents = [
    {
      id: 'dialog-card',
      slideId: 'slide-1',
      type: 'replica',
      data: {
        lines: [
          {
            id: 'line-1',
            character: 'Клиент',
            side: 'left',
            position: 'auto',
            avatar: '',
            avatarFocus: { x: 50, y: 50 },
            avatarZoom: 1,
            text: 'Здравствуйте',
          },
          {
            id: 'line-2',
            character: 'Менеджер',
            side: 'right',
            position: 'auto',
            avatar: '',
            avatarFocus: { x: 50, y: 50 },
            avatarZoom: 1,
            text: 'Добрый день',
          },
        ],
        avatarSize: 72,
        bubbleColor: '',
        borderColor: '#2563EB',
        borderWidth: 4,
        radius: 20,
        showTail: true,
        tail: 'auto',
        textAlign: 'left',
        notes: [],
        links: [],
      },
      dataVersion: 1,
      width: 100,
      order: 0,
    },
  ];

  function DialogGrid() {
    const [contents, setContents] = useStateHook(dialogContents);
    return createElement(ContentGrid, {
      contents,
      canEdit: true,
      onAddContent: () => {},
      onDeleteContent: () => {},
      onWidthChange: () => {},
      onSaveContent: (contentId, data) => {
        dialogSaves.push({ contentId, data });
        // Как стор после ответа сервера: новые данные сразу попадают в карточку
        setContents((list) => list.map((item) => (item.id === contentId ? { ...item, data } : item)));
      },
    });
  }

  const dialogGridHost = document.createElement('div');
  document.body.appendChild(dialogGridHost);
  const dialogGridRoot = createRoot(dialogGridHost);
  dialogGridRoot.render(createElement(DialogGrid));

  await waitFor(() => Boolean(dialogGridHost.querySelector('.dialog-line')));

  const dialogSettingsText = dialogGridHost.querySelector('.dialog-settings')?.textContent ?? '';
  check(
    'render: у диалога своей панели рамки нет — рамка через общую «Рамку»',
    !dialogGridHost.querySelector('.dialog-color') &&
      !dialogSettingsText.includes('Цвет рамки') &&
      !dialogSettingsText.includes('Толщина рамки') &&
      !dialogSettingsText.includes('Скругление') &&
      dialogSettingsText.includes('Хвостик') &&
      Boolean(dialogGridHost.querySelector('.dialog-settings select')),
    dialogSettingsText.slice(0, 200),
  );

  const dialogLineOf = (index) => dialogGridHost.querySelectorAll('.dialog-line')[index];
  const clickDialogLine = async (index) => {
    dialogLineOf(index)
      ?.querySelector('.dialog-line__title')
      ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    await tick();
  };

  await clickDialogLine(0);
  check(
    'render: клик по реплике — место рамки «диалог»',
    useBorderStore.getState().target?.kind === 'dialog' &&
      useBorderStore.getState().target?.id === 'dialog:dialog-card:line-1',
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );
  check(
    'render: старая рамка сцены видна в кнопке как текущая (п. 6.2 ТЗ)',
    useBorderStore.getState().target?.border?.color === '#2563EB',
    JSON.stringify(useBorderStore.getState().target?.border ?? null),
  );

  useBorderStore.getState().applyBorder({ color: '#e03131', width: 2, radius: 12, style: 'dashed' });
  await tick();
  // Сохранение идёт через автосохранение (700 мс) — ждём, пока данные уйдут
  await new Promise((resolve) => setTimeout(resolve, 900));

  const dialogBorderSave = dialogSaves.filter((item) => item.contentId === 'dialog-card').at(-1);
  check(
    'render: рамка реплики из палитры сохраняется в data.lines[].border',
    dialogBorderSave?.data?.lines?.[0]?.border?.color === '#E03131' &&
      dialogBorderSave?.data?.lines?.[0]?.border?.width === 2 &&
      dialogBorderSave?.data?.lines?.[0]?.border?.radius === 12 &&
      dialogBorderSave?.data?.lines?.[0]?.border?.style === 'dashed' &&
      dialogBorderSave?.data?.lines?.[1]?.border === null &&
      dialogBorderSave?.data?.borderColor === '#2563EB',
    JSON.stringify({
      lines: dialogBorderSave?.data?.lines?.map((line) => line.border) ?? null,
      scene: dialogBorderSave?.data?.borderColor,
    }),
  );

  const dialogBubbles = () => [...dialogGridHost.querySelectorAll('.content-dialog__bubble')];
  const firstDialogBubbleStyle = String(dialogBubbles()[0]?.getAttribute('style') ?? '');
  check(
    'render: предпросмотр обводит облачко выбранной реплики',
    firstDialogBubbleStyle.includes('--dialog-bubble-border: #E03131') &&
      firstDialogBubbleStyle.includes('--dialog-border-width: 2px') &&
      firstDialogBubbleStyle.includes('--dialog-radius: 12px') &&
      firstDialogBubbleStyle.includes('--dialog-border-style: dashed'),
    firstDialogBubbleStyle || 'облачка нет',
  );

  await clickDialogLine(1);
  check(
    'render: клик по другой реплике — своя рамка (пока старая рамка сцены)',
    useBorderStore.getState().target?.id === 'dialog:dialog-card:line-2' &&
      useBorderStore.getState().target?.border?.color === '#2563EB',
    `${useBorderStore.getState().target?.id} | ${JSON.stringify(useBorderStore.getState().target?.border ?? null)}`,
  );

  useBorderStore.getState().applyBorder({ color: '' });
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 900));

  const dialogClearSave = dialogSaves.filter((item) => item.contentId === 'dialog-card').at(-1);
  check(
    'render: «Без рамки» у реплики — пустая рамка, рамка соседа и сцена на месте',
    dialogClearSave?.data?.lines?.[1]?.border?.color === '' &&
      dialogClearSave?.data?.lines?.[0]?.border?.color === '#E03131' &&
      dialogClearSave?.data?.borderColor === '#2563EB' &&
      dialogClearSave?.data?.borderWidth === 4,
    JSON.stringify({
      lines: dialogClearSave?.data?.lines?.map((line) => line.border) ?? null,
      scene: [dialogClearSave?.data?.borderColor, dialogClearSave?.data?.borderWidth],
    }),
  );
  const secondDialogBubbleStyle = String(dialogBubbles()[1]?.getAttribute('style') ?? '');
  check(
    'render: облачко «Без рамки» гасит обводку облачка и хвостика',
    secondDialogBubbleStyle.includes('--dialog-border-width: 0px') &&
      !secondDialogBubbleStyle.includes('--dialog-bubble-border') &&
      useBorderStore.getState().target?.border?.color === '',
    secondDialogBubbleStyle || 'облачка нет',
  );

  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();
  check(
    'render: клик мимо снимает место рамки реплики',
    useBorderStore.getState().target === null,
    JSON.stringify(useBorderStore.getState().target),
  );

  dialogGridRoot.unmount();
  await tick();


  // ===== Аудио (п. 10.8 ТЗ): черновик без годной ссылки не уходит на сервер =====
  // Сервер строго требует url (normalizeAudio → 400 на пустую ссылку), поэтому
  // подпись, выравнивание и недописанный адрес остаются в форме, а автосохранение
  // срабатывает только после того, как появилась ссылка /uploads/… или прямой
  // http(s)-адрес с аудио-расширением.
  const { default: ContentEditor } = await vite.ssrLoadModule('/src/components/content/ContentEditor.jsx');
  const audioSaves = [];
  const audioHost = document.createElement('div');
  document.body.appendChild(audioHost);
  const audioRoot = createRoot(audioHost);
  audioRoot.render(
    createElement(ContentEditor, {
      content: {
        id: 'content-audio',
        type: 'audio',
        data: { fileId: null, url: '', title: '', duration: 0, mimeType: '', size: 0, align: 'center' },
      },
      onSave: (data) => audioSaves.push(data),
    }),
  );

  await waitFor(() => Boolean(audioHost.querySelector('.audio-dropzone__btn')));

  const urlInput = audioHost.querySelector('input[type="url"]');
  const titleInput = audioHost.querySelector('input[type="text"]');
  const alignSelect = audioHost.querySelector('select');

  const typeInto = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const chooseOption = (select, value) => {
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };

  check(
    'audio: черновик открывается с зоной загрузки',
    Boolean(audioHost.querySelector('.audio-dropzone__btn')) && urlInput?.value === '',
  );

  // 1. Подпись без ссылки: сервер такое не примет — сохранения быть не должно.
  typeInto(titleInput, 'Вводный инструктаж');
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 900));

  check(
    'audio: подпись без ссылки не сохраняется (черновик не создаёт запись)',
    audioSaves.length === 0 && Boolean(audioHost.querySelector('.audio-dropzone__btn')) && titleInput?.value === 'Вводный инструктаж',
    `${audioSaves.length} сохранений`,
  );

  // 2. Ссылка не на аудиофайл (встраиваемый плеер YouTube): ошибка под полем,
  //    плеер не рисуется, сохранения по-прежнему нет.
  typeInto(urlInput, 'https://youtu.be/dQw4w9WgXcQ');
  await tick();

  const urlError = audioHost.querySelector('.content-field__error')?.textContent ?? '';
  check(
    'audio: ссылка не на аудиофайл — ошибка и нет плеера',
    urlError.includes('Нужна прямая ссылка на аудиофайл') && !audioHost.querySelector('.audio-bubble__play'),
    urlError,
  );

  await new Promise((resolve) => setTimeout(resolve, 900));
  check('audio: неверная ссылка не уходит на сервер', audioSaves.length === 0, `${audioSaves.length} сохранений`);

  // 3. Прямая ссылка на mp3: сразу появляется плеер-пузырь, через 700 мс —
  //    сохранение с подписью и выравниванием (п. 6.3–6.5 ТЗ).
  typeInto(urlInput, 'https://cdn.example.com/urok.mp3');
  await tick();

  check(
    'audio: после ссылки появляется предпросмотр плеера',
    Boolean(audioHost.querySelector('.audio-bubble__play')) && !audioHost.querySelector('.content-field__error'),
  );

  await new Promise((resolve) => setTimeout(resolve, 900));

  const firstSave = audioSaves[0];
  check(
    'audio: годная ссылка сохраняется с подписью и полями',
    audioSaves.length === 1 &&
      firstSave?.url === 'https://cdn.example.com/urok.mp3' &&
      firstSave?.title === 'Вводный инструктаж' &&
      firstSave?.align === 'center' &&
      firstSave?.duration === 0 &&
      firstSave?.fileId === null &&
      firstSave?.size === 0 &&
      firstSave?.mimeType === 'audio/mpeg',
    JSON.stringify(firstSave ?? null),
  );

  // 4. Выравнивание сохраняется отдельным изменением (п. 6.4 ТЗ).
  chooseOption(alignSelect, 'right');
  await new Promise((resolve) => setTimeout(resolve, 900));

  check(
    'audio: выравнивание сохраняется',
    audioSaves.length === 2 && audioSaves[1]?.align === 'right' && audioSaves[1]?.url === 'https://cdn.example.com/urok.mp3',
    JSON.stringify(audioSaves[1] ?? null),
  );

  // 4.1. Скорость воспроизведения (0.25x / 0.5x / 1x / 1.5x / 2x): селект в
  //      строке плеера, по умолчанию 1x; выбор меняет playbackRate и в data не
  //      уходит (скорость — настройка плеера, а не фрагмента).
  const speedSelect = audioHost.querySelector('select.audio-bubble__speed');
  const speedAudio = audioHost.querySelector('audio.audio-bubble__media');
  check(
    'audio: скорость — пять вариантов, по умолчанию 1x',
    speedSelect?.options?.length === 5 &&
      Array.from(speedSelect?.options ?? [])
        .map((option) => option.textContent)
        .join('/') === '0.25x/0.5x/1x/1.5x/2x' &&
      speedSelect?.value === '1' &&
      speedAudio?.playbackRate === 1 &&
      !String(speedSelect?.className).includes('is-changed'),
    `${speedSelect?.value} | rate=${speedAudio?.playbackRate}`,
  );

  chooseOption(speedSelect, '1.5');
  await waitFor(() => speedAudio?.playbackRate === 1.5);
  check(
    'audio: скорость 1.5x применяется к записи и подсвечена',
    speedAudio?.playbackRate === 1.5 &&
      speedAudio?.defaultPlaybackRate === 1.5 &&
      String(speedSelect?.className).includes('is-changed'),
    `rate=${speedAudio?.playbackRate}`,
  );

  await new Promise((resolve) => setTimeout(resolve, 900));
  check(
    'audio: скорость не сохраняется в data и не шлёт сохранений',
    audioSaves.length === 2 && !('speed' in (audioSaves[1] ?? {})),
    `${audioSaves.length} сохранений`,
  );

  // 5. Drag&drop (п. 6.1 ТЗ): файл из проводника идёт тем же путём, что и «Выбрать файл».
  //    Битый формат отсекается клиентской валидацией до сети — ошибка под формой.
  const dropzone = audioHost.querySelector('.audio-dropzone');
  dropzone.dispatchEvent(new dom.window.Event('dragover', { bubbles: true, cancelable: true }));
  await tick();
  check(
    'audio: перетаскивание подсвечивает зону загрузки',
    String(dropzone.className).includes('is-dragging'),
    dropzone.className,
  );

  const badDropFile = new dom.window.File([new Uint8Array([1, 2, 3])], 'voice.exe', { type: 'audio/mpeg' });
  const dropEvent = new dom.window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [badDropFile] } });
  dropzone.dispatchEvent(dropEvent);
  await tick();
  const dropError = audioHost.querySelector('.content-field__error')?.textContent ?? '';
  check(
    'audio: drop файла неверного формата — ошибка и загрузка не началась',
    dropError.includes('Формат не поддерживается') &&
      !String(dropzone.className).includes('is-dragging') &&
      !audioHost.querySelector('.audio-upload'),
    dropError,
  );

  // 6. Ошибка воспроизведения (п. 5.4 ТЗ): спокойная плашка с «Повторить» вместо плеера,
  //    «Повторить» пересоздаёт медиаэлемент и возвращает пузырь.
  const previewAudio = audioHost.querySelector('audio.audio-bubble__media');
  previewAudio?.dispatchEvent(new dom.window.Event('error'));
  await tick();
  const failedAlert = audioHost.querySelector('.audio-bubble__error');
  check(
    'audio: ошибка воспроизведения — плашка «Не удалось воспроизвести аудио» с «Повторить»',
    failedAlert?.getAttribute('role') === 'alert' &&
      (failedAlert.textContent ?? '').includes('Не удалось воспроизвести аудио') &&
      (failedAlert.textContent ?? '').includes('Повторить') &&
      !audioHost.querySelector('.audio-bubble__play'),
    failedAlert?.textContent ?? '',
  );

  failedAlert?.querySelector('button')?.click();
  await tick();
  check(
    'audio: «Повторить» убирает плашку и пересоздаёт плеер',
    !audioHost.querySelector('.audio-bubble__error') &&
      Boolean(audioHost.querySelector('.audio-bubble__play')) &&
      audioHost.querySelector('audio.audio-bubble__media') !== previewAudio,
  );

  // Новый медиаэлемент после «Повторить» получает выбранную скорость заново,
  // а селект остаётся на 1.5x (выбор относится к плееру, а не к элементу).
  await waitFor(() => audioHost.querySelector('audio.audio-bubble__media')?.playbackRate === 1.5);
  const retriedAudio = audioHost.querySelector('audio.audio-bubble__media');
  check(
    'audio: «Повторить» возвращает выбранную скорость 1.5x',
    retriedAudio !== previewAudio &&
      retriedAudio?.playbackRate === 1.5 &&
      audioHost.querySelector('select.audio-bubble__speed')?.value === '1.5',
    `rate=${retriedAudio?.playbackRate} | select=${audioHost.querySelector('select.audio-bubble__speed')?.value}`,
  );

  // Переключение слайда перестраивает «Содержание слайда» (ТЗ, п. 3.4): пункты
  // нового активного слайда, активный — первый фрагмент, старая подсветка снята.
  const savedSlides = useContentStore.getState().slides;
  const savedActiveSlideId = useContentStore.getState().activeSlideId;
  const secondSlide = {
    id: 'slide-2',
    blockId: 'block-1',
    title: 'Основы',
    order: 1,
    contentCount: 2,
    contents: [
      {
        id: 'content-4',
        slideId: 'slide-2',
        type: 'text',
        data: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Правила на рабочем месте' }] }],
        },
        dataVersion: 1,
        width: 50,
        order: 0,
      },
      {
        id: 'content-5',
        slideId: 'slide-2',
        type: 'checklist',
        data: {
          title: 'Чек-лист по ёмкостям',
          columns: 1,
          items: [{ id: '1', text: 'Слить жидкость', checked: false }],
        },
        dataVersion: 1,
        width: 50,
        order: 1,
      },
    ],
  };

  useContentStore.setState({ slides: [...savedSlides, secondSlide] });
  await tick();
  const nextSlideButton = [...host.querySelectorAll('.slide-nav button')].find((button) =>
    button.textContent.includes('Вперёд'),
  );
  nextSlideButton?.click();
  await waitFor(() => outlineButtons().length === 2 && outlineLabels().startsWith('Правила на рабочем месте'));

  check(
    'содержание слайда: переключение слайда перестраивает список',
    outlineLabels() === 'Правила на рабочем месте|Чек-лист по ёмкостям' &&
      outline.querySelector('.slide-outline__count')?.textContent === '2' &&
      outlineButtons().every((button) => button.getAttribute('data-content-type') !== 'card'),
    outlineLabels(),
  );
  check(
    'содержание слайда: активный пункт сброшен на первый фрагмент нового слайда',
    outlineButtons()[0]?.getAttribute('aria-current') === 'true' &&
      outlineButtons().filter((button) => button.getAttribute('aria-current') === 'true').length === 1 &&
      !host.querySelector('.content-card--found'),
    `активный: ${outlineButtons().findIndex((button) => button.getAttribute('aria-current') === 'true')}`,
  );

  const prevSlideButton = [...host.querySelectorAll('.slide-nav button')].find((button) =>
    button.textContent.includes('Назад'),
  );
  prevSlideButton?.click();
  await waitFor(() => outlineButtons().length === 3);
  useContentStore.setState({ slides: savedSlides, activeSlideId: savedActiveSlideId });
  await tick();

  audioRoot.unmount();
  root.unmount();

  // ===== Кнопка «Цвет текста»: буква A + полоска текущего цвета + ▾ =====
  // Раньше на кнопке были иконка T и подпись A — непонятно, что это цвет букв.
  // Теперь под буквой A полоска выбранного цвета, палитра открывается по клику
  // и закрывается по Esc, а выбор цвета сразу перекрашивает полоску.
  const { default: Toolbar } = await vite.ssrLoadModule('/src/components/editor/toolbar/Toolbar.jsx');
  const colorEditorHost = document.createElement('div');
  document.body.appendChild(colorEditorHost);
  const colorEditor = new Editor({
    element: colorEditorHost,
    extensions: buildExtensions('Начните печатать…'),
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Цвет' }] }] },
  });
  colorEditor.commands.selectAll();

  const colorHost = document.createElement('div');
  document.body.appendChild(colorHost);
  const colorRoot = createRoot(colorHost);
  colorRoot.render(createElement(Toolbar, { editor: colorEditor }));

  await waitFor(() => Boolean(colorHost.querySelector('.toolbar-color-text')));
  await tick();

  const colorButton = colorHost.querySelector('.toolbar-color-text');
  const colorBar = () => colorHost.querySelector('.toolbar-color-text__bar');
  const colorPanel = () => colorHost.querySelector('.tool-dropdown__panel');

  check(
    'тулбар: «Цвет текста» — буква A, полоска и ▾ (без T рядом с A)',
    Boolean(colorButton) &&
      colorButton.getAttribute('aria-label') === 'Цвет текста' &&
      colorButton.getAttribute('aria-haspopup') === 'menu' &&
      colorButton.getAttribute('aria-expanded') === 'false' &&
      Boolean(colorButton.querySelector('.toolbar-color-text__letter')) &&
      Boolean(colorBar()) &&
      // два svg: линейная буква A и стрелка ▾; иконки «Type» (T) в кнопке нет
      colorButton.querySelectorAll('svg').length === 2 &&
      !colorButton.querySelector('.lucide-type'),
    colorButton?.outerHTML?.slice(0, 200) ?? 'кнопка не найдена',
  );

  check(
    'тулбар: полоска по умолчанию — цвет темы',
    Boolean(colorBar()) &&
      colorBar().classList.contains('toolbar-color-text__bar--default') &&
      !colorBar().style.backgroundColor,
    colorBar()?.getAttribute('class') ?? 'полоски нет',
  );

  // Клик открывает палитру: заголовок «Цвет текста» и набор «Цвета системы»
  colorButton?.click();
  await tick();
  const colorTitles = [...colorHost.querySelectorAll('.tool-dropdown__panel .tool-colors__title')].map(
    (node) => node.textContent,
  );

  check(
    'тулбар: палитра «Цвет текста» с заголовками «Цвет текста» и «Цвета системы»',
    colorButton?.getAttribute('aria-expanded') === 'true' &&
      colorTitles.includes('Цвет текста') &&
      colorTitles.includes('Цвета системы'),
    colorTitles.join(' | ') || 'палитра не открылась',
  );

  // Стрелки водят фокус по пунктам палитры: из кнопки — в первый, дальше по кругу
  const colorSwatches = () => [...colorHost.querySelectorAll('.tool-dropdown__panel .tool-colors__swatch')];
  const pressKeyOn = (node, key) =>
    node.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  pressKeyOn(colorPanel(), 'ArrowDown');
  await tick();
  const focusFirst = document.activeElement;
  pressKeyOn(focusFirst, 'ArrowDown');
  await tick();
  const focusSecond = document.activeElement;
  pressKeyOn(focusSecond, 'ArrowUp');
  await tick();
  const focusBack = document.activeElement;

  check(
    'тулбар: стрелки переводят фокус по палитре «Цвет текста»',
    Boolean(colorSwatches()[0]) &&
      focusFirst === colorSwatches()[0] &&
      focusSecond === colorSwatches()[1] &&
      focusBack === colorSwatches()[0],
    `${colorSwatches().indexOf(focusFirst)} → ${colorSwatches().indexOf(focusSecond)} → ${colorSwatches().indexOf(focusBack)}`,
  );

  // Выбор цвета применяет метку textStyle и сразу перекрашивает полоску
  colorHost.querySelector('.tool-dropdown__panel [aria-label="Цвет красный"]')?.click();
  await waitFor(() => colorBar()?.style.backgroundColor === 'rgb(224, 49, 49)', 1000);

  check(
    'тулбар: выбор цвета меняет цвет полоски на кнопке',
    colorEditor.getAttributes('textStyle').color === '#E03131' &&
      colorBar()?.style.backgroundColor === 'rgb(224, 49, 49)' &&
      !colorBar()?.classList.contains('toolbar-color-text__bar--default') &&
      colorButton?.getAttribute('aria-expanded') === 'false',
    `${colorEditor.getAttributes('textStyle').color} | ${colorBar()?.getAttribute('style') ?? 'полоски нет'}`,
  );

  // Esc закрывает палитру
  colorButton?.click();
  await tick();
  const colorReopened = colorButton?.getAttribute('aria-expanded') === 'true';
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick();

  check(
    'тулбар: палитра «Цвет текста» закрывается по Esc',
    colorReopened && colorButton?.getAttribute('aria-expanded') === 'false' && !colorPanel(),
  );

  // «Цвет по умолчанию» снимает метку и возвращает полоску цвета темы
  colorButton?.click();
  await tick();
  [...colorHost.querySelectorAll('.tool-dropdown__panel .tool-menu__item')]
    .find((node) => node.textContent === 'Цвет по умолчанию')
    ?.click();
  await waitFor(() => !colorEditor.getAttributes('textStyle').color, 1000);

  check(
    'тулбар: «Цвет по умолчанию» возвращает полоску цвета темы',
    !colorEditor.getAttributes('textStyle').color &&
      colorBar()?.classList.contains('toolbar-color-text__bar--default') &&
      !colorBar()?.style.backgroundColor,
    colorBar()?.getAttribute('class') ?? 'полоски нет',
  );

  // Кнопка выделения отличается от «Цвет текста»: другая иконка и свой класс
  const highlightButton = colorHost.querySelector('.toolbar-color-highlight');
  check(
    'тулбар: кнопка выделения отличима от «Цвет текста»',
    Boolean(highlightButton) &&
      highlightButton.getAttribute('aria-label') === 'Выделение цветом' &&
      !highlightButton.classList.contains('toolbar-color-text') &&
      !highlightButton.querySelector('.toolbar-color-text__bar'),
    highlightButton?.getAttribute('aria-label') ?? 'кнопки выделения нет',
  );

  colorRoot.unmount();
  colorEditor.destroy();

  // ===== Перестановка строк вопроса указателем (jsdom) =====
  // Строки вариантов и пар тянутся указателем, а не нативным HTML5-drag: поля
  // ввода занимают почти всю строку и блокировали бы его. Жест слушает документ,
  // поэтому проверяем его целиком: нажатие на поле, сдвиг вниз, линия-индикатор,
  // бросок и один запрос reorder.
  const { default: QuestionCard } = await vite.ssrLoadModule('/src/components/test/QuestionCard.jsx');

  const pointerEvent = (type, init = {}) => {
    const event = new dom.window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: init.x ?? 0,
      clientY: init.y ?? 0,
      button: init.button ?? 0,
    });
    // MouseEvent в jsdom не знает полей указателя — жест читает их сам.
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1, configurable: true });
    Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse', configurable: true });
    Object.defineProperty(event, 'isPrimary', { value: true, configurable: true });
    return event;
  };

  // Строки вопроса идут стопкой по 40 px: центр i-й — 120 + i * 50, верхняя
  // половина строки — слот «до», нижняя — «после».
  const ROW_TOP = 100;
  const ROW_STEP = 50;
  const rowCenter = (index) => ROW_TOP + index * ROW_STEP + 20;
  const stubRowRects = (hostNode, selector) => {
    const rows = [...hostNode.querySelectorAll(selector)];
    rows.forEach((row, index) => {
      const top = ROW_TOP + index * ROW_STEP;
      row.getBoundingClientRect = () => {
        const rect = { top, bottom: top + 40, left: 0, right: 400, width: 400, height: 40, x: 0, y: top };
        rect.toJSON = () => rect;
        return rect;
      };
    });
    return rows;
  };

  const singleQuestion = {
    id: 'q-1',
    type: 'single',
    data: { text: 'Вопрос' },
    options: [
      { id: 'o-1', text: 'Первый', isCorrect: true },
      { id: 'o-2', text: 'Второй', isCorrect: false },
      { id: 'o-3', text: 'Третий', isCorrect: false },
    ],
    pairs: [],
    explanation: null,
    groupId: null,
  };
  const matchQuestion = {
    id: 'q-2',
    type: 'match',
    data: { text: 'Соответствие' },
    options: [],
    pairs: [
      { id: 'p-1', left: 'Понятие 1', right: 'Значение 1' },
      { id: 'p-2', left: 'Понятие 2', right: 'Значение 2' },
    ],
    explanation: null,
    groupId: null,
  };

  const mountQuestion = async (question) => {
    const hostNode = document.createElement('div');
    document.body.appendChild(hostNode);
    const rootNode = createRoot(hostNode);
    const calls = { options: [], pairs: [] };

    rootNode.render(
      createElement(QuestionCard, {
        question,
        index: 0,
        onSave: async () => ({ ok: true }),
        onReorderOptions: async (id, from, to) => {
          calls.options.push({ id, from, to });
          return { ok: true };
        },
        onReorderPairs: async (id, from, to) => {
          calls.pairs.push({ id, from, to });
          return { ok: true };
        },
      }),
    );

    await waitFor(() => Boolean(hostNode.querySelector('.question-card')));
    // Слушатели жеста строк висят на документе и ставятся пассивным эффектом
    // после первой отрисовки: без пары тактов первый же сдвиг мыши в тесте
    // пропал бы, не начав перестановку.
    await tick();
    await tick();
    return { hostNode, rootNode, calls };
  };

  const rowTexts = (hostNode, selector) =>
    [...hostNode.querySelectorAll(selector)].map((node) => node.value ?? '').join(',');
  const singleCard = await mountQuestion(singleQuestion);
  const optionRows = stubRowRects(singleCard.hostNode, '.option-row');
  const optionField = optionRows[0].querySelector('.option-row__text');

  // Нажатие на поле ввода и сдвиг вниз: строку тянем из любого её места.
  optionField.dispatchEvent(pointerEvent('pointerdown', { x: 60, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(0) + 9 }));
  await waitFor(() => Boolean(singleCard.hostNode.querySelector('.option-row.is-dragging')));
  check(
    'строки вопроса: строка варианта тянется из поля ввода вниз',
    optionRows[0].classList.contains('is-dragging') &&
      document.body.classList.contains('row-dragging'),
    `${optionRows[0].className} / body=${document.body.className}`,
  );

  // Пока указатель на строке, родной drag карточки выключен: иначе Chromium
  // начинает тащить карточку, шлёт pointercancel — и жест строки умирает.
  const singleCardNode = singleCard.hostNode.querySelector('.question-card');
  check(
    'строки вопроса: пока кнопка нажата на строке, карточка не тянется родным drag',
    singleCardNode.draggable === false,
    `draggable=${singleCardNode.draggable}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(2) + 10 }));
  await waitFor(() => optionRows[2].classList.contains('is-drop-after'));
  check(
    'строки вопроса: место вставки — под строкой под курсором',
    optionRows[2].classList.contains('is-drop-after') &&
      !optionRows[0].classList.contains('is-drop-before') &&
      !optionRows[1].classList.contains('is-drop-after'),
    optionRows.map((row) => row.className).join(' | '),
  );

  document.dispatchEvent(pointerEvent('pointerup', { x: 60, y: rowCenter(2) + 10 }));
  await waitFor(() => singleCard.calls.options.length > 0);
  await tick();
  check(
    'строки вопроса: бросок меняет порядок и шлёт один reorder',
    singleCard.calls.options.length === 1 &&
      singleCard.calls.options[0].id === 'q-1' &&
      singleCard.calls.options[0].from === 0 &&
      singleCard.calls.options[0].to === 2 &&
      rowTexts(singleCard.hostNode, '.option-row__text') === 'Второй,Третий,Первый' &&
      !singleCard.hostNode.querySelector('.option-row.is-dragging') &&
      !document.body.classList.contains('row-dragging'),
    `${JSON.stringify(singleCard.calls.options)} / ${rowTexts(singleCard.hostNode, '.option-row__text')}`,
  );

  check(
    'строки вопроса: после броска карточку снова можно тащить за свободные места',
    singleCardNode.draggable === true,
    `draggable=${singleCardNode.draggable}`,
  );

  // Клик, которым закончилось перетаскивание, не отмечает верный вариант.
  const firstMark = singleCard.hostNode.querySelector('.option-row__mark input');
  firstMark.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick();
  check(
    'строки вопроса: клик после броска не отмечает верный вариант',
    firstMark.checked === false,
    `checked=${firstMark.checked}`,
  );

  singleCard.rootNode.unmount();
  singleCard.hostNode.remove();
  // Сдвиг вбок в поле ввода — выделение текста, а не перестановка.
  const fieldCard = await mountQuestion(singleQuestion);
  const fieldCardNode = fieldCard.hostNode.querySelector('.question-card');
  const fieldRows = stubRowRects(fieldCard.hostNode, '.option-row');
  const fieldInput = fieldRows[0].querySelector('.option-row__text');
  fieldInput.dispatchEvent(pointerEvent('pointerdown', { x: 60, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 74, y: rowCenter(0) }));
  await tick();
  // Карточка не должна «уехать» вместо выделения: её родной drag ещё выключен.
  const horizontalDraggable = fieldCardNode.draggable;
  document.dispatchEvent(pointerEvent('pointerup', { x: 74, y: rowCenter(0) }));
  await tick();
  check(
    'строки вопроса: сдвиг вбок в поле — выделение текста, а не перестановка',
    !fieldCard.hostNode.querySelector('.option-row.is-dragging') && fieldCard.calls.options.length === 0,
    fieldCard.calls.options.length ? JSON.stringify(fieldCard.calls.options) : 'перестановки нет',
  );
  check(
    'строки вопроса: сдвиг вбок в поле держит карточку неподвижной до отпускания кнопки',
    horizontalDraggable === false && fieldCardNode.draggable === true,
    `во время сдвига draggable=${horizontalDraggable}, после отпускания=${fieldCardNode.draggable}`,
  );

  // Рука уходит наискосок (вбок и вниз поровну): жест не бросаем — строка
  // всё равно едет, а выделение, начатое этим нажатием, гасится.
  fieldInput.dispatchEvent(pointerEvent('pointerdown', { x: 60, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 72, y: rowCenter(0) + 12 }));
  await waitFor(() => Boolean(fieldCard.hostNode.querySelector('.option-row.is-dragging')));
  check(
    'строки вопроса: наклонный сдвиг из поля вниз тоже тянет строку',
    fieldRows[0].classList.contains('is-dragging') && fieldCard.calls.options.length === 0,
    `${fieldRows[0].className} / запросов=${fieldCard.calls.options.length}`,
  );
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !fieldCard.hostNode.querySelector('.option-row.is-dragging'));
  document.dispatchEvent(pointerEvent('pointerup', { x: 72, y: rowCenter(0) + 12 }));
  await tick();

  // Выше списка места для вставки нет: бросок туда ничего не меняет.
  fieldRows[1].querySelector('.option-row__text').dispatchEvent(
    pointerEvent('pointerdown', { x: 60, y: rowCenter(1) }),
  );
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(1) + 9 }));
  await waitFor(() => Boolean(fieldCard.hostNode.querySelector('.option-row.is-dragging')));
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: ROW_TOP - 60 }));
  await tick();
  const outsideIndicator = fieldCard.hostNode.querySelector('.is-drop-before, .is-drop-after');
  document.dispatchEvent(pointerEvent('pointerup', { x: 60, y: ROW_TOP - 60 }));
  await tick();
  check(
    'строки вопроса: выше списка места вставки нет — порядок не меняется',
    !outsideIndicator &&
      fieldCard.calls.options.length === 0 &&
      rowTexts(fieldCard.hostNode, '.option-row__text') === 'Первый,Второй,Третий',
    outsideIndicator ? outsideIndicator.className : 'индикатора нет',
  );

  // Esc отменяет перестановку, начатую указателем.
  fieldInput.dispatchEvent(pointerEvent('pointerdown', { x: 60, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(0) + 9 }));
  await waitFor(() => Boolean(fieldCard.hostNode.querySelector('.option-row.is-dragging')));
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !fieldCard.hostNode.querySelector('.option-row.is-dragging'));
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(2) + 10 }));
  document.dispatchEvent(pointerEvent('pointerup', { x: 60, y: rowCenter(2) + 10 }));
  await tick();
  check(
    'строки вопроса: Esc отменяет перетаскивание',
    fieldCard.calls.options.length === 0 &&
      rowTexts(fieldCard.hostNode, '.option-row__text') === 'Первый,Второй,Третий' &&
      !document.body.classList.contains('row-dragging'),
    fieldCard.calls.options.length ? JSON.stringify(fieldCard.calls.options) : 'запросов нет',
  );

  // Родной drag карточки: dragstart приходит на саму карточку, поэтому смотрим,
  // где нажали, — из поля ввода карточка не тянется, а за шапку тянется.
  const cardDragStart = (downTarget) => {
    downTarget.dispatchEvent(pointerEvent('pointerdown', { x: 10, y: 10 }));
    const start = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
    fieldCardNode.dispatchEvent(start);
    return start.defaultPrevented;
  };
  const dragFromQuestion = cardDragStart(fieldCard.hostNode.querySelector('.question-card__question'));
  const dragFromHead = cardDragStart(fieldCard.hostNode.querySelector('.question-card__head'));
  check(
    'карточка вопроса: из поля drag отменяется, за шапку карточка тянется',
    dragFromQuestion === true && dragFromHead === false,
    `из поля prevented=${dragFromQuestion}, из шапки prevented=${dragFromHead}`,
  );

  // Родной drag из строки и из списка строк отменяется на перехвате документа:
  // даже если браузер всё же решит тащить карточку, её призрак не мелькнёт, а
  // жест строки не умрёт от pointercancel.
  const rowDragStart = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
  fieldRows[0].querySelector('.option-row__text').dispatchEvent(rowDragStart);
  const listDragStart = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
  fieldCard.hostNode.querySelector('.option-list').dispatchEvent(listDragStart);
  check(
    'строки вопроса: родной drag из строки и списка отменяется на перехвате',
    rowDragStart.defaultPrevented && listDragStart.defaultPrevented,
    `поле=${rowDragStart.defaultPrevented}, список=${listDragStart.defaultPrevented}`,
  );

  fieldCard.rootNode.unmount();
  fieldCard.hostNode.remove();
  // Пары «Понятие ↔ Значение» тянутся тем же жестом.
  const matchCard = await mountQuestion(matchQuestion);
  const pairRows = stubRowRects(matchCard.hostNode, '.pair-row');
  pairRows[0].querySelector('input').dispatchEvent(pointerEvent('pointerdown', { x: 30, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 30, y: rowCenter(1) + 10 }));
  await waitFor(() => Boolean(matchCard.hostNode.querySelector('.pair-row.is-dragging')));
  document.dispatchEvent(pointerEvent('pointermove', { x: 30, y: rowCenter(1) + 10 }));
  await waitFor(() => pairRows[1].classList.contains('is-drop-after'));
  check(
    'строки вопроса: пара тянется из поля и показывает место вставки',
    pairRows[0].classList.contains('is-dragging') &&
      pairRows[1].classList.contains('is-drop-after') &&
      // Призрак пары — обе её части через стрелку: строка одна, едут вместе.
      document.querySelector('.row-drag-ghost')?.textContent === 'Понятие 1 → Значение 1',
    `${pairRows.map((row) => row.className).join(' | ')} / призрак=${document
      .querySelector('.row-drag-ghost')
      ?.textContent ?? 'нет'}`,
  );
  document.dispatchEvent(pointerEvent('pointerup', { x: 30, y: rowCenter(1) + 10 }));
  await waitFor(() => matchCard.calls.pairs.length > 0);
  await tick();
  const pairLefts = [...matchCard.hostNode.querySelectorAll('.pair-row')]
    .map((row) => row.querySelector('input').value)
    .join(',');
  check(
    'строки вопроса: бросок пары меняет порядок и шлёт reorder пар',
    matchCard.calls.pairs.length === 1 &&
      matchCard.calls.pairs[0].id === 'q-2' &&
      matchCard.calls.pairs[0].from === 0 &&
      matchCard.calls.pairs[0].to === 1 &&
      pairLefts === 'Понятие 2,Понятие 1' &&
      matchCard.calls.options.length === 0,
    `${JSON.stringify(matchCard.calls.pairs)} / ${pairLefts}`,
  );

  matchCard.rootNode.unmount();
  matchCard.hostNode.remove();

  // Призрак строки, подсветка и блокировка ввода во время перестановки:
  // пока строку ведут, за указателем едет её копия, поле подсвечено акцентом
  // (is-dragging), курсор на всей странице — grabbing (класс row-dragging у
  // body), а фокус с полей карточки снят.
  const ghostCard = await mountQuestion(singleQuestion);
  const ghostRows = stubRowRects(ghostCard.hostNode, '.option-row');
  const ghostMark = ghostRows[1].querySelector('.option-row__mark input');

  // Короткое нажатие на отметку без сдвига — клик, а не перестановка.
  ghostMark.dispatchEvent(pointerEvent('pointerdown', { x: 12, y: rowCenter(1) }));
  document.dispatchEvent(pointerEvent('pointerup', { x: 12, y: rowCenter(1) }));
  await tick();
  ghostMark.click();
  await waitFor(() => ghostMark.checked === true);
  const ghostMarks = [...ghostCard.hostNode.querySelectorAll('.option-row__mark input')];
  check(
    'строки вопроса: короткий клик по отметке переключает верный вариант, а не тянет строку',
    ghostMarks[1].checked === true &&
      ghostMarks[0].checked === false &&
      !ghostCard.hostNode.querySelector('.option-row.is-dragging') &&
      ghostCard.calls.options.length === 0,
    `checked=${ghostMarks.map((input) => input.checked).join(',')} / reorder=${ghostCard.calls.options.length}`,
  );

  // Тянем первый вариант из поля вниз: призрак встаёт под указатель сразу.
  const ghostField = ghostRows[0].querySelector('.option-row__text');
  ghostField.dispatchEvent(pointerEvent('pointerdown', { x: 60, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(0) + 9 }));
  await waitFor(() => Boolean(document.querySelector('.row-drag-ghost')));
  const ghostNode = document.querySelector('.row-drag-ghost');
  check(
    'строки вопроса: пока строку ведут, за указателем едет призрак, а строка подсвечена',
    ghostNode?.textContent === 'Первый' &&
      ghostNode?.getAttribute('aria-hidden') === 'true' &&
      ghostNode?.style.left === '60px' &&
      ghostNode?.style.top === `${rowCenter(0) + 9}px` &&
      ghostRows[0].classList.contains('is-dragging') &&
      document.body.classList.contains('row-dragging'),
    `${ghostNode?.textContent ?? 'призрака нет'} @ ${ghostNode?.style.left},${ghostNode?.style.top} / body=${document.body.className}`,
  );

  // Тот же слот вставки, но указатель сдвинулся — призрак идёт за ним.
  document.dispatchEvent(pointerEvent('pointermove', { x: 60, y: rowCenter(2) + 10 }));
  await waitFor(() => ghostRows[2].classList.contains('is-drop-after'));
  document.dispatchEvent(pointerEvent('pointermove', { x: 95, y: rowCenter(2) + 14 }));
  await tick();
  check(
    'строки вопроса: призрак идёт за указателем, даже когда место вставки не изменилось',
    document.querySelector('.row-drag-ghost')?.style.left === '95px' &&
      document.querySelector('.row-drag-ghost')?.style.top === `${rowCenter(2) + 14}px`,
    `призрак @ ${document.querySelector('.row-drag-ghost')?.style.left ?? '—'},${document
      .querySelector('.row-drag-ghost')
      ?.style.top ?? '—'}`,
  );

  document.dispatchEvent(pointerEvent('pointerup', { x: 95, y: rowCenter(2) + 14 }));
  await waitFor(() => ghostCard.calls.options.length > 0);
  await tick();
  check(
    'строки вопроса: после броска призрак исчезает, подсветка и grabbing снимаются',
    !document.querySelector('.row-drag-ghost') &&
      !document.body.classList.contains('row-dragging') &&
      !ghostCard.hostNode.querySelector('.option-row.is-dragging') &&
      rowTexts(ghostCard.hostNode, '.option-row__text') === 'Второй,Третий,Первый',
    `призрак=${document.querySelector('.row-drag-ghost') ? 'есть' : 'нет'} / body=${
      document.body.className
    } / порядок=${rowTexts(ghostCard.hostNode, '.option-row__text')}`,
  );

  // Каретка осталась в другом варианте: жест с пустого места строки снимает
  // фокус, поэтому печатать во время перестановки некуда.
  const strayField = ghostRows[1].querySelector('.option-row__text');
  strayField.focus();
  const strayFocused = document.activeElement === strayField;
  ghostRows[0].dispatchEvent(pointerEvent('pointerdown', { x: 2, y: rowCenter(0) }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 2, y: rowCenter(0) + 9 }));
  await waitFor(() => Boolean(ghostCard.hostNode.querySelector('.option-row.is-dragging')));
  check(
    'строки вопроса: взятая строка снимает фокус с полей карточки — печатать нельзя',
    strayFocused &&
      document.activeElement !== strayField &&
      Boolean(document.querySelector('.row-drag-ghost')),
    `фокус до=${strayFocused}, после=${document.activeElement !== strayField} / active=${
      document.activeElement?.tagName
    }`,
  );

  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !ghostCard.hostNode.querySelector('.option-row.is-dragging'));
  document.dispatchEvent(pointerEvent('pointerup', { x: 2, y: rowCenter(0) + 9 }));
  await tick();

  // Строка тянется и за отметку верного, и за корзину: сдвиг начинает
  // перестановку, а короткий клик без сдвига делает своё (отметка переключает
  // верный вариант — проверено выше, корзина удаляет строку).
  const rowDragStarts = async (target, x) => {
    target.dispatchEvent(pointerEvent('pointerdown', { x, y: rowCenter(0) }));
    document.dispatchEvent(pointerEvent('pointermove', { x, y: rowCenter(0) + 9 }));
    await waitFor(() => Boolean(ghostCard.hostNode.querySelector('.option-row.is-dragging')));
    const started =
      ghostCard.hostNode.querySelector('.option-row.is-dragging')?.contains(target) ?? false;
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => !ghostCard.hostNode.querySelector('.option-row.is-dragging'));
    document.dispatchEvent(pointerEvent('pointerup', { x, y: rowCenter(0) + 9 }));
    await tick();
    return started;
  };

  const markStarted = await rowDragStarts(ghostRows[0].querySelector('.option-row__mark input'), 12);
  const trashStarted = await rowDragStarts(ghostRows[0].querySelector('button.icon-btn--danger'), 380);
  check(
    'строки вопроса: жест начинается и с отметки верного, и с корзины',
    markStarted &&
      trashStarted &&
      ghostCard.calls.options.length === 1 &&
      rowTexts(ghostCard.hostNode, '.option-row__text') === 'Второй,Третий,Первый',
    `отметка=${markStarted}, корзина=${trashStarted} / reorder=${ghostCard.calls.options.length}`,
  );

  ghostCard.rootNode.unmount();
  ghostCard.hostNode.remove();

  // ===== Рамка термина глоссария (ТЗ «Рамка», п. 3.1, подзадача 9) =====
  // Общая кнопка «Рамка» работает и в глоссарии: заголовок и определение
  // термина — свои места (titleBorder и border). Вложенное место перекрывает
  // внешнее: фрагменты — раньше определения.
  const { default: BorderGroup } = await vite.ssrLoadModule('/src/components/editor/toolbar/BorderGroup.jsx');
  const { default: TermCard } = await vite.ssrLoadModule('/src/components/glossary/TermCard.jsx');

  const borderSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clickTag = (node) =>
    node?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  const resetBorderStore = () =>
    useBorderStore.setState({ target: null, last: { color: '', width: 1, radius: 10, style: 'solid' } });

  // --- Термин глоссария: заголовок (titleBorder) и определение (border) ---
  const termBorderSaves = [];
  const termBorderFixture = {
    id: 'term-border',
    term: 'Выручка',
    titleDoc: null,
    titleFill: null,
    titleBorder: null,
    border: null,
    definition: { version: 2, contents: [] },
    related: [],
  };

  function TermCardBorderEditor() {
    const [term, setTerm] = useStateHook(termBorderFixture);

    return createElement(
      'div',
      { className: 'term-card-border-editor' },
      createElement(BorderGroup),
      createElement(TermCard, {
        term,
        canEdit: true,
        onSave: (termId, patch) => {
          termBorderSaves.push({ termId, patch });
          setTerm((current) => ({ ...current, ...patch }));
          return Promise.resolve({ ok: true });
        },
        onDelete: () => {},
        related: [],
        sections: [],
        onSelectRelated: () => {},
      }),
    );
  }

  const termBorderHost = document.createElement('div');
  document.body.appendChild(termBorderHost);
  const termBorderRoot = createRoot(termBorderHost);
  termBorderRoot.render(createElement(TermCardBorderEditor));
  await waitFor(() => Boolean(termBorderHost.querySelector('.term-card__title-editor')));
  resetBorderStore();

  const termBorderButton = termBorderHost.querySelector('.toolbar-border');
  const termTitleBox = () => termBorderHost.querySelector('.term-card__input');
  const termBodyEl = () => termBorderHost.querySelector('.term-card__body');

  clickTag(termTitleBox());
  await tick();
  check(
    'рамка термина: клик по заголовку — место рамки «заголовок»',
    useBorderStore.getState().target?.kind === 'title' &&
      useBorderStore.getState().target?.id === 'term-title:term-border' &&
      termBorderButton?.disabled === false,
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#2f71c8', width: 1, radius: 8, style: 'dotted' });
  await tick();
  await borderSleep(900);
  const termTitleBorderSave = termBorderSaves.filter((item) => item.termId === 'term-border').at(-1);
  check(
    'рамка термина: рамка заголовка пишется в titleBorder, определение не тронуто',
    termTitleBox()?.classList.contains('term-card__input--border') &&
      termTitleBorderSave?.patch?.titleBorder?.color === '#2F71C8' &&
      termTitleBorderSave?.patch?.border === null &&
      termTitleBorderSave?.patch?.term === 'Выручка',
    JSON.stringify(termTitleBorderSave?.patch?.titleBorder ?? null),
  );

  // Клик по телу определения (пустое — ни фрагмента, ни заголовка) — место
  // рамки определения термина
  clickTag(termBodyEl());
  await tick();
  check(
    'рамка термина: клик по определению — место рамки «определение термина»',
    useBorderStore.getState().target?.kind === 'term-definition' &&
      useBorderStore.getState().target?.id === 'term-definition:term-border',
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#e03131', width: 2, radius: 12, style: 'dashed' });
  await tick();
  await borderSleep(900);
  const termDefinitionBorderSave = termBorderSaves.filter((item) => item.termId === 'term-border').at(-1);
  check(
    'рамка термина: рамка определения пишется в border, заголовок на месте',
    termBodyEl()?.classList.contains('term-card__body--border') &&
      String(termBodyEl()?.getAttribute('style') ?? '').includes('2px dashed rgb(224, 49, 49)') &&
      termDefinitionBorderSave?.patch?.border?.color === '#E03131' &&
      termDefinitionBorderSave?.patch?.border?.style === 'dashed' &&
      termDefinitionBorderSave?.patch?.titleBorder?.color === '#2F71C8',
    JSON.stringify(termDefinitionBorderSave?.patch?.border ?? null),
  );

  document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();
  check(
    'рамка термина: клик мимо снимает место, кнопка неактивна',
    useBorderStore.getState().target === null && termBorderButton?.disabled === true,
    JSON.stringify({ target: useBorderStore.getState().target, disabled: termBorderButton?.disabled }),
  );

  termBorderRoot.unmount();
  await tick();

  // --- Слайд теории: заголовок (titleBorder) через настоящий TheoryBlock ---
  const theoryBorderSaves = [];
  useAuthStore.setState({ isEditor: true, isAuthenticated: true, user: { id: 'u1', login: 'admin', role: 'admin' } });
  useUiStore.setState({ uiMode: 'edit' });
  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-border',
    activeSlideId: 'slide-border',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-border',
        blockId: 'block-border',
        title: 'Слайд с рамкой',
        titleBorder: null,
        order: 0,
        contentCount: 0,
        contents: [],
      },
    ],
    updateSlide: async (slideId, patch) => {
      const body = typeof patch === 'string' ? { title: patch } : patch;
      theoryBorderSaves.push({ slideId, patch: body });

      const slides = useContentStore
        .getState()
        .slides.map((slide) => (slide.id === slideId ? { ...slide, ...body } : slide));
      useContentStore.setState({ slides });
      return { ok: true, slide: slides.find((slide) => slide.id === slideId) };
    },
  });
  resetBorderStore();

  const theoryBorderHost = document.createElement('div');
  document.body.appendChild(theoryBorderHost);
  const theoryBorderRoot = createRoot(theoryBorderHost);
  theoryBorderRoot.render(
    createElement(TheoryBlock, { block: { id: 'block-border', type: 'theory', title: 'Теория', contentCount: 0 } }),
  );
  await waitFor(() => Boolean(theoryBorderHost.querySelector('input.slide-head__title')));

  const theoryBorderButton = theoryBorderHost.querySelector('.toolbar-border');
  const theoryTitleInput = () => theoryBorderHost.querySelector('input.slide-head__title');

  theoryTitleInput()?.focus();
  await tick();
  check(
    'рамка заголовка слайда теории: фокус в названии — место рамки «заголовок»',
    useBorderStore.getState().target?.kind === 'title' &&
      useBorderStore.getState().target?.id === 'slide-title:slide-border' &&
      theoryBorderButton?.disabled === false,
    JSON.stringify({ id: useBorderStore.getState().target?.id, kind: useBorderStore.getState().target?.kind }),
  );

  useBorderStore.getState().applyBorder({ color: '#e03131', width: 2, radius: 12, style: 'dashed' });
  await tick();
  check(
    'рамка заголовка слайда теории: название обведено выбранной рамкой',
    String(theoryTitleInput()?.getAttribute('style') ?? '').includes('2px dashed rgb(224, 49, 49)'),
    theoryTitleInput()?.getAttribute('style') ?? 'стиля нет',
  );
  const theoryBorderSave = theoryBorderSaves.filter((item) => item.slideId === 'slide-border').at(-1);
  check(
    'рамка заголовка слайда теории: рамка пишется в titleBorder слайда',
    theoryBorderSave?.patch?.titleBorder?.color === '#E03131' &&
      theoryBorderSave?.patch?.titleBorder?.width === 2 &&
      theoryBorderSave?.patch?.titleBorder?.radius === 12 &&
      theoryBorderSave?.patch?.titleBorder?.style === 'dashed',
    JSON.stringify(theoryBorderSave?.patch ?? null),
  );

  theoryBorderRoot.unmount();
  await tick();

  // ===== Карточка-контейнер: редактор (ТЗ «Карточка», п. 4.1, 8) =====
  // Подзадача 16 ТЗ: добавление карточки, reorder внутри, автосохранение,
  // черновик и удаление с подтверждением. Монтируется настоящий TheoryBlock,
  // сеть подменяется действиями стора — проверяется вся цепочка
  // SlideGrid → ContentGrid → ContentEditor → CardEditor → сетка тела.
  const { normalizeCardData: normalizeCard } = await vite.ssrLoadModule('/src/utils/helpers.js');
  const cardTitleDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Меры безопасности' }] }],
  };
  const cardTextDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст внутри карточки' }] }],
  };
  const cardData = normalizeCard(
    {
      titleDoc: cardTitleDoc,
      header: { icon: 'book', showToggle: true },
      padding: 16,
      contents: [
        {
          id: 'cf-1',
          type: 'checklist',
          width: 50,
          data: { title: 'Список', columns: 1, items: [{ id: '1', text: 'Пункт', checked: false }] },
        },
        { id: 'cf-2', type: 'text', width: 50, data: cardTextDoc },
        // Черновик аудио без ссылки: в форме остаётся, на сервер не уходит (п. 6.5 ТЗ)
        {
          id: 'cf-audio',
          type: 'audio',
          width: 100,
          data: { fileId: null, url: '', title: 'Черновик', duration: 0, mimeType: '', size: 0, align: 'center' },
        },
      ],
    },
    1,
  );

  const cardCalls = { add: [], update: [], del: [], reorder: [] };
  const cardSlide = {
    id: 'slide-card',
    blockId: 'block-card',
    title: 'Карточка',
    titleBorder: null,
    order: 0,
    contentCount: 1,
    contents: [
      { id: 'c-card', slideId: 'slide-card', type: 'card', data: cardData, dataVersion: 2, width: 100, order: 0 },
    ],
  };

  useAuthStore.setState({ isEditor: true, isAuthenticated: true, user: { id: 'u1', login: 'admin', role: 'admin' } });
  useUiStore.setState({ uiMode: 'edit' });
  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-card',
    activeSlideId: 'slide-card',
    loading: false,
    loaded: true,
    error: null,
    // Пустой слайд: «Карточка» — первый пункт добавления (п. 4.1 ТЗ)
    slides: [{ ...cardSlide, contentCount: 0, contents: [] }],
    updateContent: async (slideId, contentId, patch) => {
      cardCalls.update.push({ slideId, contentId, patch, at: Date.now() });

      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? {
              ...slide,
              contents: slide.contents.map((item) => (item.id === contentId ? { ...item, ...patch } : item)),
            }
            : slide,
        ),
      });
      return { ok: true };
    },
    addContent: async (slideId, type) => {
      cardCalls.add.push({ slideId, type });
      return { ok: true, content: { id: 'c-new', type } };
    },
    deleteContent: async (slideId, contentId) => {
      cardCalls.del.push({ slideId, contentId });
      return { ok: true };
    },
    reorderContents: async (slideId, ids) => {
      cardCalls.reorder.push({ slideId, ids });
      return { ok: true };
    },
  });

  // --- Пустой слайд «Теории»: «Карточка» — первый пункт ---
  const emptyCardHost = document.createElement('div');
  document.body.appendChild(emptyCardHost);
  const emptyCardRoot = createRoot(emptyCardHost);
  emptyCardRoot.render(
    createElement(TheoryBlock, { block: { id: 'block-card', type: 'theory', title: 'Теория', contentCount: 0 } }),
  );
  await waitFor(() => Boolean(emptyCardHost.querySelector('.slide-empty .content-types__item')));

  const emptyCardTypes = [...emptyCardHost.querySelectorAll('.slide-empty .content-types__item')];
  check(
    'карточка: на пустом слайде «Теории» первым пунктом предлагается «Карточка»',
    emptyCardTypes[0]?.textContent.trim() === 'Карточка' &&
      emptyCardTypes.length === 9 &&
      emptyCardTypes.at(-1)?.textContent.trim() === 'Диалог',
    emptyCardTypes.map((item) => item.textContent.trim()).join('|'),
  );

  emptyCardTypes[0]?.click();
  await tick();
  check(
    'карточка: выбор «Карточки» на пустом слайде добавляет фрагмент card',
    cardCalls.add.length === 1 &&
      cardCalls.add[0].slideId === 'slide-card' &&
      cardCalls.add[0].type === 'card',
    JSON.stringify(cardCalls.add),
  );

  emptyCardRoot.unmount();
  await tick();

  // --- Слайд с карточкой: правка, reorder, автосохранение, удаление ---
  cardCalls.add.length = 0;
  useContentStore.setState({ slides: [cardSlide] });
  await tick();

  const cardHost = document.createElement('div');
  document.body.appendChild(cardHost);
  const cardRoot = createRoot(cardHost);
  cardRoot.render(
    createElement(TheoryBlock, { block: { id: 'block-card', type: 'theory', title: 'Теория', contentCount: 1 } }),
  );
  await waitFor(() => Boolean(cardHost.querySelector('[data-content-id="c-card"] .card-block__head .tiptap')));

  const cardNode = () => cardHost.querySelector('[data-content-id="c-card"]');
  const cardBlock = () => cardHost.querySelector('[data-content-id="c-card"] .card-block');
  const nestedOf = (id) => cardHost.querySelector(`.card-block__body [data-content-id="${id}"]`);
  // Сохранения карточки (updateContent): порядок вложений из data.contents
  const savedIds = (save) => (save?.patch?.data?.contents ?? []).map((item) => item.id).join('|');

  check(
    'карточка: в правке — контейнер с шапкой-названием и своей сеткой тела',
    cardNode()?.classList.contains('content-card--card') &&
      Boolean(cardHost.querySelector('[data-content-id="c-card"] .card-block__head .card-block__title .tiptap')) &&
      Boolean(cardHost.querySelector('[data-content-id="c-card"] .card-block__body .slide-grid')) &&
      cardHost.querySelectorAll('[data-content-id="c-card"] .card-block__body .slide-row').length === 2 &&
      Boolean(nestedOf('cf-1')) &&
      Boolean(nestedOf('cf-2')) &&
      Boolean(nestedOf('cf-audio')?.querySelector('.audio-dropzone')),
    JSON.stringify({
      rows: cardHost.querySelectorAll('[data-content-id="c-card"] .card-block__body .slide-row').length,
      nested: ['cf-1', 'cf-2', 'cf-audio'].filter((id) => Boolean(nestedOf(id))).join('|'),
    }),
  );

  // --- Добавление карточки из «плюсика» слайда ---
  const topGrid = cardHost.querySelector('.slide-grid');
  const topAdder = [...(topGrid?.children ?? [])].find((node) => node.classList.contains('content-plus--row'));
  topAdder?.querySelector('.content-plus__trigger')?.click();
  await tick();
  const topTypes = [...(topAdder?.querySelectorAll('.content-types__item') ?? [])].map((item) => item.textContent.trim());
  check(
    'карточка: «плюсик» слайда предлагает «Карточку» последним пунктом',
    topTypes.length === 9 && topTypes[0] === 'Текст' && topTypes.at(-1) === 'Карточка',
    topTypes.join('|'),
  );

  [...(topAdder?.querySelectorAll('.content-types__item') ?? [])].at(-1)?.click();
  await tick();
  check(
    'карточка: «Карточка» из «плюсика» слайда уходит в addContent',
    cardCalls.add.length === 1 &&
      cardCalls.add[0].slideId === 'slide-card' &&
      cardCalls.add[0].type === 'card' &&
      topAdder?.querySelector('.content-plus__panel')?.hidden === true,
    JSON.stringify(cardCalls.add),
  );

  // --- Меню «Действия с карточкой» ---
  const cardMenuTrigger = cardHost.querySelector('[data-content-id="c-card"] .card-block__head .menu__trigger');
  const cardMenuList = cardHost.querySelector('[data-content-id="c-card"] .card-block__head .menu__list');
  cardMenuTrigger?.click();
  await tick();
  const cardMenuItems = [...(cardMenuList?.querySelectorAll('.menu__item') ?? [])].map((item) => item.textContent.trim());
  const cardMenuOpened = cardMenuList?.hidden === false;
  cardMenuTrigger?.click();
  await tick();
  check(
    'карточка: в меню «Действия с карточкой» есть «Добавить подкарточку» и «Свернуть»',
    cardMenuItems.join('|') === 'Добавить подкарточку|Свернуть' && cardMenuOpened && cardMenuList?.hidden === true,
    cardMenuItems.join('|'),
  );

  // --- reorder внутри: перетаскивание вложенного фрагмента ---
  // Тянем текст (cf-2) на чек-лист (cf-1): порядок вложений меняется, и вся
  // карточка уходит в автосохранение. dragend — как в браузере после drop.
  const dragSource = nestedOf('cf-2');
  const dropTarget = nestedOf('cf-1');
  dragSource?.dispatchEvent(new dom.window.Event('dragstart', { bubbles: true }));
  await tick();
  const dragHighlighted = Boolean(dragSource?.classList.contains('is-dragging'));
  dropTarget?.dispatchEvent(new dom.window.Event('dragover', { bubbles: true, cancelable: true }));
  dropTarget?.dispatchEvent(new dom.window.Event('drop', { bubbles: true, cancelable: true }));
  dragSource?.dispatchEvent(new dom.window.Event('dragend', { bubbles: true }));
  await tick();
  const dragCleared = !cardHost.querySelector('.content-card.is-dragging');
  // Сохранение ищем по порядку вложений: у карточки бывает и фоновое
  // автосохранение (вложенные редакторы отдают своё), поэтому последним
  // записанным оно может и не быть
  const reorderSaves = () => cardCalls.update.filter((save) => savedIds(save) === 'cf-2|cf-1');
  await waitFor(() => reorderSaves().length > 0, 3000);

  const reorderSave = reorderSaves().at(-1);
  check(
    'карточка: перетаскивание внутри карточки меняет порядок вложений',
    dragHighlighted &&
      dragCleared &&
      reorderSave?.contentId === 'c-card' &&
      savedIds(reorderSave) === 'cf-2|cf-1' &&
      reorderSave?.patch?.data?.title === 'Меры безопасности' &&
      reorderSave?.patch?.data?.contents?.[0]?.type === 'text' &&
      reorderSave?.patch?.data?.contents?.[1]?.data?.title === 'Список',
    JSON.stringify({ dragging: dragHighlighted, cleared: dragCleared, ids: savedIds(reorderSave) }),
  );

  // --- Автосохранение: настройки шапки и отступов (шестерёнка) ---
  // Настройки считаем по данным сохранений, а не по их числу: автосохранений
  // у карточки может быть несколько (вложенные редакторы тоже отдают свои).
  const paddingSaves = () => cardCalls.update.filter((save) => save.patch?.data?.padding === 24);
  const paddingCountBefore = paddingSaves().length;
  cardHost
    .querySelector('[data-content-id="c-card"] .card-block__head button[aria-label="Настройки карточки"]')
    ?.click();
  await tick();
  const settingsPanel = cardHost.querySelector('[data-content-id="c-card"] .card-block__settings');
  const paddingRange = settingsPanel?.querySelector('input.card-block__range');
  check(
    'карточка: шестерёнка открывает настройки шапки и отступов',
    Boolean(settingsPanel) &&
      settingsPanel?.querySelectorAll('select option').length === 7 &&
      paddingRange?.getAttribute('min') === '8' &&
      paddingRange?.getAttribute('max') === '32',
    JSON.stringify({
      icons: settingsPanel?.querySelectorAll('select option').length ?? 0,
      range: `${paddingRange?.getAttribute('min') ?? '?'}–${paddingRange?.getAttribute('max') ?? '?'}`,
    }),
  );

  typeInto(paddingRange, '24');
  await tick();
  check(
    'карточка: правка настроек ждёт автосохранение (700 мс), а не пишет сразу',
    paddingCountBefore === 0 && paddingSaves().length === 0,
    `${paddingSaves().length} сохранений с отступом 24`,
  );

  await waitFor(() => paddingSaves().length === 1, 3000);
  const paddingSave = paddingSaves().at(-1);
  check(
    'карточка: автосохранение отдаёт карточку целиком — отступ, название, шапка и порядок вложений',
    paddingSaves().length === 1 &&
      paddingSave?.contentId === 'c-card' &&
      paddingSave?.patch?.data?.padding === 24 &&
      paddingSave?.patch?.data?.title === 'Меры безопасности' &&
      paddingSave?.patch?.data?.titleDoc?.type === 'doc' &&
      paddingSave?.patch?.data?.header?.icon === 'book' &&
      savedIds(paddingSave) === 'cf-2|cf-1',
    JSON.stringify({
      paddings: paddingSaves().map((save) => save.patch?.data?.padding),
      ids: savedIds(paddingSave),
    }),
  );
  check(
    'карточка: тело карточки сразу перерисовывается с новым отступом',
    String(cardBlock()?.querySelector('.card-block__body')?.getAttribute('style') ?? '').includes('padding: 24px'),
    cardBlock()?.querySelector('.card-block__body')?.getAttribute('style') ?? 'тела нет',
  );

  // --- Черновик аудио внутри карточки ---
  // normalizeAudio на сервере строгий: черновик без ссылки не уходит (иначе 400
  // на всю карточку), но остаётся в форме — зона загрузки на месте
  const draftSave = paddingSave;
  check(
    'карточка: черновик аудио без ссылки остаётся в форме и не уходит на сервер',
    !(draftSave?.patch?.data?.contents ?? []).some((item) => item.type === 'audio') &&
      Boolean(cardHost.querySelector('.card-block__body [data-content-id="cf-audio"] .audio-dropzone')),
    JSON.stringify((draftSave?.patch?.data?.contents ?? []).map((item) => item.type)),
  );

  // --- Заливка шапки карточки — общей кнопкой «Заливка» (подзадача 1 ТЗ) ---
  // Своей панели цветов у карточки нет: шапка — такое же место кнопки
  // «Заливка», как заголовок слайда или термина. Клик по шапке
  // (название, иконка, стрелка) делает её местом заливки: заливка (цвет,
  // градиент, прозрачность) пишется в header.fill — тем же форматом, что
  // data.fill фрагмента, — а текст шапки всегда по контрасту (header.color
  // пуст). Без заливки (header.fill пустая) шапка снова цвета темы. Вся
  // карточка (data.fill) остаётся отдельным местом той же кнопки — клик по её
  // телу.
  // Стиль шапки читаем по свойствам: jsdom отдаёт цвета в rgb(...), а цвет
  // темы остаётся CSS-переменной — сравниваем с тем же видом значения
  const cardHeadEl = () => cardHost.querySelector('[data-content-id="c-card"] .card-block__head');
  const cardHeadStyle = () => String(cardHeadEl()?.getAttribute('style') ?? '');
  const cardHeadCss = (name) => cardHeadEl()?.style?.getPropertyValue(name) ?? '';
  const cssRgb = (hex) => {
    const value = String(hex).replace('#', '');
    const full = value.length === 3 ? [...value].map((ch) => ch + ch).join('') : value;
    const channel = (from) => parseInt(full.slice(from, from + 2), 16);
    return `rgb(${channel(0)}, ${channel(2)}, ${channel(4)})`;
  };
  const cardSettingsPanel = () => cardHost.querySelector('[data-content-id="c-card"] .card-block__settings');
  // Правки до этого блока тоже сохраняют карточку целиком, а в ней уже лежит
  // header с пустыми полями — поэтому считаем только новые записи
  const headerSaveBase = cardCalls.update.length;
  const sameHeaderFill = (a, b) =>
    a.color === b.color &&
    a.color2 === b.color2 &&
    a.direction === b.direction &&
    a.opacity === b.opacity;
  const headerSaves = (header) =>
    cardCalls.update
      .slice(headerSaveBase)
      .filter((save) =>
        Object.entries(header).every(([key, value]) => (
          key === 'fill'
            ? sameHeaderFill(save.patch?.data?.header?.fill ?? {}, value)
            : save.patch?.data?.header?.[key] === value
        )),
      );

  check(
    'карточка: шапка по умолчанию залита цветом темы, текст — по контрасту',
    cardHeadCss('background') === 'var(--color-primary)'
      && cardHeadCss('color') === 'var(--color-primary-text)',
    cardHeadStyle() || 'шапки нет',
  );
  check(
    'карточка: в настройках нет палитры шапки — цвета красит общая «Заливка»',
    Boolean(cardSettingsPanel()) &&
      !cardSettingsPanel()?.querySelector('input[type="color"]') &&
      !cardSettingsPanel()?.querySelector('.card-block__color, .card-block__reset') &&
      !cardSettingsPanel()?.textContent.includes('Заливка шапки'),
    cardSettingsPanel()?.textContent.trim() ?? 'настроек нет',
  );

  // Клик по шапке (иконка, отступы, название) — место заливки «шапка карточки»
  useFillStore.setState({ target: null });
  cardHeadEl()?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();
  check(
    'карточка: клик по шапке — место заливки «шапка карточки» (header.fill)',
    useFillStore.getState().target?.id === 'card-head:c-card' &&
      useFillStore.getState().target?.kind === 'card-header' &&
      useFillStore.getState().target?.fill?.color === '' &&
      useFillStore.getState().target?.fill?.color2 === '',
    JSON.stringify({
      id: useFillStore.getState().target?.id,
      kind: useFillStore.getState().target?.kind,
      color: useFillStore.getState().target?.fill?.color ?? null,
    }),
  );

  // Выбор цвета в общей палитре: «Заливка» пишет заливку шапки в header.fill
  // (тот же формат, что data.fill фрагмента), старый одиночный цвет
  // header.background гасится, а текст шапки остаётся по контрасту
  // (header.color = ''); сохранение — то же самое, карточкой целиком, через
  // автосохранение (700 мс)
  const solidHeaderFill = { color: '#2F71C8', color2: '', direction: 'down', opacity: 100 };
  useFillStore.getState().applyFill({ color: '#2f71c8' });
  await waitFor(() => headerSaves({ fill: solidHeaderFill }).length > 0, 3000);
  await tick();
  check(
    'карточка: «Заливка» пишет цвет шапки в header.fill, текст — по контрасту',
    headerSaves({ fill: solidHeaderFill, background: '', color: '' }).length === 1 &&
      useFillStore.getState().target?.fill?.color === '#2F71C8' &&
      cardHeadCss('background') === cssRgb('#2F71C8') &&
      cardHeadCss('color') === cssRgb(contrastText('#2F71C8')),
    cardHeadStyle(),
  );

  // Градиент шапки (подзадача 1 ТЗ): второй цвет и направление едут в
  // header.fill, фон шапки — linear-gradient, текст — по контрасту к среднему
  // цвету градиента (как у заливки фрагмента)
  const gradientHeaderFill = { color: '#2F71C8', color2: '#FFEECC', direction: 'right', opacity: 100 };
  useFillStore.getState().applyFill({ color: '#2f71c8', color2: '#ffeecc', direction: 'right' });
  await waitFor(() => headerSaves({ fill: gradientHeaderFill }).length > 0, 3000);
  await tick();
  check(
    'карточка: градиент шапки пишется в header.fill и красит шапку linear-gradient',
    headerSaves({ fill: gradientHeaderFill, background: '', color: '' }).length === 1 &&
      useFillStore.getState().target?.fill?.color2 === '#FFEECC' &&
      cardHeadCss('background').startsWith('linear-gradient(') &&
      cardHeadCss('background').includes(cssRgb('#2F71C8')) &&
      cardHeadCss('background').includes(cssRgb('#FFEECC')) &&
      cardHeadCss('color') === cssRgb(contrastText(mixHex('#2F71C8', '#FFEECC', 0.5))),
    cardHeadStyle(),
  );

  // «Без заливки» снимает заливку шапки: header.fill пустая — снова цвет темы
  const emptyHeaderFill = { color: '', color2: '', direction: 'down', opacity: 100 };
  useFillStore.getState().applyFill({ color: '' });
  await waitFor(() => headerSaves({ fill: emptyHeaderFill }).length > 0, 3000);
  await tick();
  check(
    'карточка: «Без заливки» возвращает шапке цвет темы и текст по контрасту',
    headerSaves({ fill: emptyHeaderFill, background: '', color: '' }).length === 1 &&
      cardHeadCss('background') === 'var(--color-primary)' &&
      cardHeadCss('color') === 'var(--color-primary-text)',
    cardHeadStyle(),
  );

  // Клик по телу карточки — прежнее место «Заливки» фрагмента: красится вся
  // карточка (data.fill), шапка тогда прозрачная
  cardBlock()
    ?.querySelector('.card-block__body')
    ?.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
  await tick();
  check(
    'карточка: клик по телу — место заливки «фрагмент» (залита вся карточка)',
    useFillStore.getState().target?.id === 'fragment:c-card' &&
      useFillStore.getState().target?.kind === 'fragment',
    JSON.stringify({
      id: useFillStore.getState().target?.id,
      kind: useFillStore.getState().target?.kind,
    }),
  );
  useFillStore.setState({ target: null });

  // --- Подкарточка: «плюсик» тела карточки ---
  const bodyAdder = cardBlock()?.querySelector('.card-block__body > .slide-grid > .content-plus--row');
  bodyAdder?.querySelector('.content-plus__trigger')?.click();
  await tick();
  const bodyTypes = [...(bodyAdder?.querySelectorAll('.content-types__item') ?? [])].map((item) => item.textContent.trim());
  check(
    'карточка: «плюсик» тела предлагает «Подкарточку» вместо «Карточки»',
    bodyTypes.length === 9 && bodyTypes.at(-1) === 'Подкарточка' && !bodyTypes.includes('Карточка'),
    bodyTypes.join('|'),
  );

  [...(bodyAdder?.querySelectorAll('.content-types__item') ?? [])].at(-1)?.click();
  await tick();

  // Ждём автосохранение с новой подкарточкой в конце тела
  const subcardSaves = () =>
    cardCalls.update.filter((save) => {
      const items = save.patch?.data?.contents ?? [];
      return items.length === 3 && items.at(-1)?.type === 'card';
    });
  await waitFor(() => subcardSaves().length > 0, 3000);

  const subcardSave = subcardSaves().at(-1);
  const subcardItems = subcardSave?.patch?.data?.contents ?? [];
  const subcardItem = subcardItems.at(-1);
  const subcardId = subcardItem?.id;
  check(
    'карточка: «Подкарточка» встаёт в конец тела во всю ширину и сохраняется вместе с карточкой',
    !subcardItems.some((item) => item.type === 'audio') &&
      subcardItems.map((item) => item.id).slice(0, 2).join('|') === 'cf-2|cf-1' &&
      subcardItem?.type === 'card' &&
      subcardItem?.width === 100 &&
      Array.isArray(subcardItem?.data?.contents) &&
      subcardItem.data.contents.length === 0 &&
      subcardItem?.data?.title === '',
    JSON.stringify({ id: subcardId ?? null, width: subcardItem?.width ?? null, title: subcardItem?.data?.title ?? null }),
  );

  // Третий уровень запрещён (п. 2 ТЗ): в теле подкарточки «Карточки» и
  // «Подкарточки» нет
  const subBlock = subcardId ? cardHost.querySelector(`.card-block__body [data-content-id="${subcardId}"] .card-block`) : null;
  const subBlockTypes = [...(subBlock?.querySelectorAll('.slide-empty .content-types__item') ?? [])].map((item) =>
    item.textContent.trim(),
  );
  check(
    'карточка: в теле подкарточки «Карточки» и «Подкарточки» нет (третий уровень запрещён)',
    Boolean(subBlock) &&
      subBlockTypes.length === 8 &&
      !subBlockTypes.includes('Карточка') &&
      !subBlockTypes.includes('Подкарточка'),
    subBlockTypes.join('|'),
  );

  // --- Удаление с подтверждением (п. 4.1 ТЗ) ---
  // Карточка с фрагментами спрашивает подтверждение (фрагменты пропадут вместе
  // с ней), пустая и вложенный фрагмент удаляются сразу.
  const cardTrash = () =>
    cardHost.querySelector('[data-content-id="c-card"] .content-card__head button[aria-label="Удалить фрагмент"]');
  cardTrash()?.click();
  await tick();
  const modalTitle = document.querySelector('.modal-overlay .modal__title')?.textContent ?? '';
  const modalText = document.querySelector('.modal-overlay .modal__text')?.textContent ?? '';
  // Счёт в подтверждении — по сохранённым фрагментам карточки (data из стора):
  // черновик аудио в сохранённые не входит, поэтому трое, а не четверо
  check(
    'карточка: удаление карточки с фрагментами спрашивает подтверждение',
    modalTitle === 'Удалить карточку?' &&
      modalText.includes('Карточка «Меры безопасности»') &&
      modalText.includes('фрагментами (3)') &&
      cardCalls.del.length === 0,
    `${modalTitle} | ${modalText}`,
  );

  document.querySelector('.modal-overlay .modal__footer button')?.click();
  await tick();
  check(
    'карточка: «Отмена» в подтверждении оставляет карточку на месте',
    !document.querySelector('.modal-overlay') && cardCalls.del.length === 0,
    `${cardCalls.del.length} удалений`,
  );

  cardTrash()?.click();
  await tick();
  [...document.querySelectorAll('.modal-overlay .modal__footer button')].at(-1)?.click();
  await tick();
  check(
    'карточка: «Удалить» в подтверждении удаляет карточку (deleteContent)',
    cardCalls.del.length === 1 &&
      cardCalls.del[0].slideId === 'slide-card' &&
      cardCalls.del[0].contentId === 'c-card' &&
      !document.querySelector('.modal-overlay'),
    JSON.stringify(cardCalls.del),
  );

  // Вложенный фрагмент удаляется без подтверждения, но карточка сохраняется
  cardHost
    .querySelector('.card-block__body [data-content-id="cf-1"] .content-card__head button[aria-label="Удалить фрагмент"]')
    ?.click();
  await tick();
  const confirmShown = Boolean(document.querySelector('.modal-overlay'));
  const deletedSaves = () => cardCalls.update.filter((save) => savedIds(save) === `cf-2|${subcardId}`);
  await waitFor(() => deletedSaves().length > 0, 3000);
  check(
    'карточка: вложенный фрагмент удаляется без подтверждения и карточка сохраняется',
    !confirmShown && deletedSaves().length > 0,
    JSON.stringify({ confirm: confirmShown, ids: deletedSaves().at(-1) ? savedIds(deletedSaves().at(-1)) : null }),
  );

  cardRoot.unmount();
  await tick();

  // --- Перенос фрагмента из карточки в карточку (ТЗ «Карточка», п. 4.1) ---
  // На слайде три карточки: чек-лист cf-1 тянут из первой и бросают на текст
  // cf-9 во второй — он встаёт перед ним и исчезает из первой. Проверяется вся
  // цепочка на настоящих карточках: dragstart/dragover/drop → contentDragStore
  // → черновики CardEditor → автосохранение обеих карточек. Правила приёма
  // (цикл, третий уровень, лимит 50 вложений) — прямо по реестру сеток.
  const { gridAccepts, useContentDragStore } = await vite.ssrLoadModule('/src/store/contentDragStore.js');
  const crossCalls = { update: [] };
  const audioDraft = { fileId: null, url: '', title: '', duration: 0, mimeType: '', size: 0, align: 'center' };
  const crossCards = [
    {
      id: 'c-one',
      data: normalizeCard(
        {
          titleDoc: cardTitleDoc,
          header: { icon: 'book', showToggle: true },
          padding: 16,
          contents: [
            {
              id: 'cf-1',
              type: 'checklist',
              width: 50,
              data: { title: 'Список', columns: 1, items: [{ id: '1', text: 'Пункт', checked: false }] },
            },
            { id: 'cf-2', type: 'text', width: 50, data: cardTextDoc },
            // Пустая подкарточка: её тело — отдельная сетка приёма (.../cf-sub)
            { id: 'cf-sub', type: 'card', width: 100, data: normalizeCard({ title: 'Подкарточка' }, 2) },
          ],
        },
        1,
      ),
    },
    {
      id: 'c-two',
      data: normalizeCard(
        {
          titleDoc: cardTitleDoc,
          header: { icon: 'book', showToggle: true },
          contents: [{ id: 'cf-9', type: 'text', width: 100, data: cardTextDoc }],
        },
        1,
      ),
    },
    {
      // Полная карточка: 50 вложений — больше не примет (п. 2 ТЗ).
      // Черновики аудио: форму без файла карточка не сохраняет, а для лимита
      // вложений важен сам черновик
      id: 'c-full',
      data: normalizeCard(
        {
          titleDoc: cardTitleDoc,
          contents: Array.from({ length: 50 }, (unused, index) => ({
            id: `cf-full-${index + 1}`,
            type: 'audio',
            width: 100,
            data: audioDraft,
          })),
        },
        1,
      ),
    },
  ];

  useAuthStore.setState({ isEditor: true, isAuthenticated: true, user: { id: 'u1', login: 'admin', role: 'admin' } });
  useUiStore.setState({ uiMode: 'edit' });
  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-cross',
    activeSlideId: 'slide-cross',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-cross',
        blockId: 'block-cross',
        title: 'Перенос',
        titleBorder: null,
        order: 0,
        contentCount: crossCards.length,
        contents: crossCards.map((card, index) => ({
          id: card.id,
          slideId: 'slide-cross',
          type: 'card',
          data: card.data,
          dataVersion: 2,
          width: 100,
          order: index,
        })),
      },
    ],
    updateContent: async (slideId, contentId, patch) => {
      crossCalls.update.push({ slideId, contentId, patch });

      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? {
              ...slide,
              contents: slide.contents.map((item) => (item.id === contentId ? { ...item, ...patch } : item)),
            }
            : slide,
        ),
      });
      return { ok: true };
    },
    addContent: async () => ({ ok: true, content: { id: 'c-new', type: 'card' } }),
    deleteContent: async () => ({ ok: true }),
    reorderContents: async () => ({ ok: true }),
  });

  const crossHost = document.createElement('div');
  document.body.appendChild(crossHost);
  const crossRoot = createRoot(crossHost);
  crossRoot.render(
    createElement(TheoryBlock, {
      block: { id: 'block-cross', type: 'theory', title: 'Теория', contentCount: crossCards.length },
    }),
  );
  await waitFor(() => Boolean(crossHost.querySelector('[data-content-id="cf-2"] .tiptap')));

  const crossBody = (cardId) => crossHost.querySelector(`[data-content-id="${cardId}"] .card-block__body`);
  const crossFragment = (cardId, id) => crossBody(cardId)?.querySelector(`[data-content-id="${id}"]`);
  const crossSaves = (cardId) => crossCalls.update.filter((save) => save.contentId === cardId);
  const crossIds = (save) => (save?.patch?.data?.contents ?? []).map((item) => item.id).join('|');

  const crossSource = crossFragment('c-one', 'cf-1');
  const crossTarget = crossFragment('c-two', 'cf-9');

  crossSource?.dispatchEvent(new dom.window.Event('dragstart', { bubbles: true }));
  await tick();
  const startedDrag = useContentDragStore.getState().drag;
  check(
    'перенос между карточками: взятый фрагмент помнит свою карточку',
    startedDrag?.gridId === 'slide/c-one' && startedDrag?.item?.id === 'cf-1',
    JSON.stringify({ gridId: startedDrag?.gridId ?? null, item: startedDrag?.item?.id ?? null }),
  );

  const crossOverEvent = new dom.window.Event('dragover', { bubbles: true, cancelable: true });
  crossTarget?.dispatchEvent(crossOverEvent);
  await tick();
  check(
    'перенос между карточками: цель из другой карточки разрешает бросок и подсвечивается',
    crossOverEvent.defaultPrevented &&
      useContentDragStore.getState().over === 'cf-9' &&
      crossTarget?.classList.contains('is-drop-target') === true,
    JSON.stringify({
      prevented: crossOverEvent.defaultPrevented,
      over: useContentDragStore.getState().over ?? null,
      target: crossTarget?.className ?? null,
    }),
  );

  crossTarget?.dispatchEvent(new dom.window.Event('drop', { bubbles: true, cancelable: true }));
  crossSource?.dispatchEvent(new dom.window.Event('dragend', { bubbles: true }));
  await tick();

  const movedTo = () => crossSaves('c-two').some((save) => crossIds(save) === 'cf-1|cf-9');
  const movedFrom = () => crossSaves('c-one').some((save) => crossIds(save) === 'cf-2|cf-sub');
  await waitFor(() => movedTo() && movedFrom(), 4000);
  check(
    'перенос между карточками: фрагмент встаёт перед указанным и исчезает из прежней карточки',
    movedTo() &&
      movedFrom() &&
      Boolean(crossFragment('c-two', 'cf-1')) &&
      !crossFragment('c-one', 'cf-1') &&
      useContentDragStore.getState().drag === null,
    JSON.stringify({
      to: crossIds(crossSaves('c-two').at(-1)),
      from: crossIds(crossSaves('c-one').at(-1)),
      drag: useContentDragStore.getState().drag?.item?.id ?? null,
    }),
  );

  // --- Правила приёма чужого фрагмента (реестр сеток, contentDragStore) ---
  const storedContents = (cardId) =>
    useContentStore
      .getState()
      .slides[0].contents.find((card) => card.id === cardId)?.data?.contents ?? [];
  const crossSubcard = storedContents('c-one').find((item) => item.id === 'cf-sub');
  const crossText = storedContents('c-two').find((item) => item.id === 'cf-9');
  const acceptsFrom = (targetGrid, sourceGrid, item) => gridAccepts(targetGrid, { gridId: sourceGrid, item });

  check(
    'перенос между карточками: пустую подкарточку можно перенести в другую карточку',
    Boolean(crossSubcard) && acceptsFrom('slide/c-two', 'slide/c-one', crossSubcard) === true,
    JSON.stringify({
      subcard: crossSubcard?.id ?? null,
      accepts: acceptsFrom('slide/c-two', 'slide/c-one', crossSubcard),
    }),
  );

  check(
    'перенос между карточками: подкарточку не бросают в неё саму (цикл запрещён)',
    acceptsFrom('slide/c-one/cf-sub', 'slide/c-one', crossSubcard) === false,
    JSON.stringify({ accepts: acceptsFrom('slide/c-one/cf-sub', 'slide/c-one', crossSubcard) }),
  );

  const subcardWithContent = crossSubcard
    ? { ...crossSubcard, data: { ...crossSubcard.data, contents: [{ ...crossText }] } }
    : null;
  check(
    'перенос между карточками: третий уровень вложенности не принимается',
    Boolean(subcardWithContent) &&
      acceptsFrom('slide/c-one/cf-sub', 'slide/c-two', subcardWithContent) === false,
    JSON.stringify({
      accepts: subcardWithContent
        ? acceptsFrom('slide/c-one/cf-sub', 'slide/c-two', subcardWithContent)
        : null,
    }),
  );

  check(
    'перенос между карточками: карточка с 50 вложениями чужой фрагмент не принимает',
    acceptsFrom('slide/c-full', 'slide/c-two', crossText) === false &&
      acceptsFrom('slide/c-one', 'slide/c-two', crossText) === true,
    JSON.stringify({
      full: acceptsFrom('slide/c-full', 'slide/c-two', crossText),
      room: acceptsFrom('slide/c-one', 'slide/c-two', crossText),
    }),
  );

  crossRoot.unmount();
  await tick();

  // --- Лимит карточек на слайд (20, считая вложенные; п. 2 ТЗ) ---
  // Мест не осталось — ни «Карточки» на слайде, ни «Подкарточки» в теле, ни
  // пункта «Добавить подкарточку» в меню карточки.
  const limitHost = document.createElement('div');
  document.body.appendChild(limitHost);
  const limitRoot = createRoot(limitHost);
  limitRoot.render(
    createElement(ContentGrid, {
      contents: [
        {
          id: 'limit-card',
          type: 'card',
          width: 100,
          data: normalizeCard({ title: 'Двадцатая карточка' }, 1),
        },
      ],
      canEdit: true,
      allowCard: true,
      cardDepth: 1,
      cardSlots: 0,
      onAddContent: () => {},
      onSaveContent: () => {},
      onDeleteContent: () => {},
      onWidthChange: () => {},
      onReorder: () => {},
    }),
  );
  await waitFor(() => Boolean(limitHost.querySelector('.card-block__head')));

  const limitSlideTypes = [...limitHost.querySelectorAll('.content-plus--row .content-types__item')].map((item) =>
    item.textContent.trim(),
  );
  const limitBodyTypes = [...limitHost.querySelectorAll('.slide-empty .content-types__item')].map((item) =>
    item.textContent.trim(),
  );
  limitHost.querySelector('[aria-label="Действия с карточкой"]')?.click();
  await tick();
  const limitMenuItems = [...limitHost.querySelectorAll('.menu__item')].map((item) => item.textContent.trim());
  check(
    'карточка: при исчерпанном лимите (20) «Карточки» и «Подкарточки» в меню нет',
    limitSlideTypes.length === 8 &&
      !limitSlideTypes.includes('Карточка') &&
      limitBodyTypes.length === 8 &&
      !limitBodyTypes.includes('Подкарточка') &&
      limitMenuItems.join('|') === 'Свернуть',
    JSON.stringify({
      slide: limitSlideTypes.at(-1) ?? null,
      body: limitBodyTypes.at(-1) ?? null,
      menu: limitMenuItems.join('|'),
    }),
  );

  limitRoot.unmount();
  await tick();

  // ===== Дублирование фрагментов слайда (ТЗ «Дублирование фрагментов и карточек», п. 1–2, 8) =====
  // Настоящий TheoryBlock: «Дублировать» есть в меню «⋮» у всех типов контента
  // слайда, копия встаёт сразу после оригинала, порядок берётся из ответа
  // сервера, а несохранённые правки фрагмента уходят до запроса копии.
  const { normalizeContentData } = await vite.ssrLoadModule('/src/utils/helpers.js');

  const dupDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  const dupTypes = ['text', 'checklist', 'image', 'video', 'audio', 'table', 'code', 'replica', 'card'];
  const dupContents = dupTypes.map((type, index) => ({
    id: `dup-${type}`,
    slideId: 'slide-dup',
    type,
    // Данные по умолчанию те же, что готовит normalizeContentData (utils/helpers.js)
    data: normalizeContentData(type, type === 'text' ? dupDoc(`Фрагмент ${type}`) : {}),
    dataVersion: 2,
    // Текст и чек-лист — в одном ряду (50 + 50): копия текста встаёт в тот же ряд
    width: index < 2 ? 50 : 100,
    order: index,
  }));
  const dupBaseSlide = {
    id: 'slide-dup',
    blockId: 'block-dup',
    title: 'Дублирование',
    order: 0,
    contentCount: dupContents.length,
    contents: dupContents,
  };

  const dupCalls = { update: [], duplicate: [] };
  let dupSaveDelay = 0;
  let dupSaveFail = false;
  let dupLimit = false;

  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-dup',
    activeSlideId: 'slide-dup',
    loading: false,
    loaded: true,
    error: null,
    slides: [dupBaseSlide],
    // Сохранение фрагмента: пишет в стор, может «тормозить» и «падать»
    updateContent: async (slideId, contentId, patch) => {
      const call = { slideId, contentId, patch, at: Date.now(), done: null };
      dupCalls.update.push(call);
      if (dupSaveDelay) await new Promise((resolve) => setTimeout(resolve, dupSaveDelay));
      call.done = Date.now();
      if (dupSaveFail) return { ok: false, message: 'Не удалось сохранить контент' };

      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? {
              ...slide,
              contents: slide.contents.map((item) =>
                item.id === contentId ? { ...item, data: patch.data } : item,
              ),
            }
            : slide,
        ),
      });
      return { ok: true };
    },
    // Ответ сервера на копию: копия уже стоит в contents сразу после оригинала
    // (п. 8 ТЗ) — стор обязан взять порядок из ответа, свои номера не считает
    duplicateContent: async (slideId, contentId) => {
      dupCalls.duplicate.push({ slideId, contentId, at: Date.now() });
      if (dupLimit) return { ok: false, message: 'Карточка: не более 50 фрагментов' };

      const state = useContentStore.getState();
      const slide = state.slides.find((item) => item.id === slideId);
      const source = slide?.contents.find((item) => item.id === contentId);
      if (!source) return { ok: false, message: 'Фрагмент не найден' };

      const copy = { ...source, id: `${contentId}-copy`, order: source.order + 1 };
      const next = [...slide.contents];
      next.splice(next.findIndex((item) => item.id === contentId) + 1, 0, copy);
      const ordered = next.map((item, order) => ({ ...item, order }));

      useContentStore.setState({
        slides: state.slides.map((item) =>
          item.id === slideId ? { ...item, contents: ordered, contentCount: ordered.length } : item,
        ),
      });
      return { ok: true, content: copy, contents: ordered, cards: [] };
    },
  });

  const dupHost = document.createElement('div');
  document.body.appendChild(dupHost);
  const dupRoot = createRoot(dupHost);
  dupRoot.render(
    createElement(TheoryBlock, {
      block: { id: 'block-dup', type: 'theory', title: 'Теория', contentCount: dupContents.length },
    }),
  );
  await waitFor(
    () =>
      dupHost.querySelectorAll('.slide-grid > .slide-row > .content-card .content-card__head').length ===
      dupContents.length,
  );

  const dupCardNode = (id) => dupHost.querySelector(`[data-content-id="${id}"]`);
  const dupGridIds = () =>
    [...dupHost.querySelectorAll('.slide-grid > .slide-row > .content-card')]
      .map((node) => node.dataset.contentId)
      .join('|');
  const dupMenuTrigger = (id) =>
    dupCardNode(id)?.querySelector('.content-card__actions .menu__trigger') ?? null;
  const dupMenuItems = (id) => [
    ...(dupCardNode(id)?.querySelectorAll('.content-card__actions .menu__item') ?? []),
  ];

  const dupMenuLabels = [...dupHost.querySelectorAll('.content-card__actions .menu__trigger')].map(
    (node) => node.getAttribute('aria-label'),
  );
  check(
    'дублирование: меню «⋮» с пунктом «Дублировать» есть у всех 9 типов контента',
    dupMenuLabels.length === 9 &&
      dupMenuLabels.every((label) => label?.startsWith('Действия с фрагментом «')) &&
      dupTypes.every(
        (type) => dupMenuItems(`dup-${type}`).map((item) => item.textContent.trim()).join('|') === 'Дублировать',
      ),
    dupMenuLabels.join('|'),
  );

  dupMenuTrigger('dup-text')?.click();
  await tick();
  const dupTextMenu = dupMenuItems('dup-text');
  check(
    'дублирование: «⋮» фрагмента открывает меню с пунктом «Дублировать»',
    dupTextMenu.length === 1 &&
      dupTextMenu[0].textContent.trim() === 'Дублировать' &&
      dupCardNode('dup-text')
        ?.querySelector('.content-card__actions .menu')
        ?.classList.contains('menu--open') === true,
    dupTextMenu.map((item) => item.textContent.trim()).join('|'),
  );

  dupTextMenu[0]?.click();
  await waitFor(() => dupCalls.duplicate.length === 1);
  await waitFor(() => Boolean(dupCardNode('dup-text-copy')));
  await tick();

  const dupTextContents = useContentStore.getState().slides[0]?.contents ?? [];
  const dupTextRow = [...dupHost.querySelectorAll('.slide-grid > .slide-row')][0];
  check(
    'дублирование: копия «Текста» встаёт сразу после оригинала, в том же ряду',
    dupCalls.duplicate.length === 1 &&
      dupCalls.duplicate[0].slideId === 'slide-dup' &&
      dupCalls.duplicate[0].contentId === 'dup-text' &&
      dupGridIds() ===
        dupTypes
          .flatMap((type) => (type === 'text' ? ['dup-text', 'dup-text-copy'] : [`dup-${type}`]))
          .join('|') &&
      dupTextRow?.querySelectorAll('.content-card').length === 2 &&
      dupTextRow?.querySelector('[data-content-id="dup-text-copy"]')?.previousElementSibling?.getAttribute(
        'data-content-id',
      ) === 'dup-text',
    JSON.stringify({ ids: dupGridIds(), calls: dupCalls.duplicate }),
  );
  check(
    'дублирование: порядок и счётчик фрагментов взяты из ответа сервера (п. 8)',
    dupTextContents.map((item) => item.id).join('|') === dupGridIds() &&
      dupTextContents.map((item) => item.order).join(',') ===
        dupTextContents.map((_, index) => index).join(',') &&
      useContentStore.getState().slides[0]?.contentCount === dupContents.length + 1,
    JSON.stringify({
      orders: dupTextContents.map((item) => item.order),
      count: useContentStore.getState().slides[0]?.contentCount,
    }),
  );

  // Несохранённые правки фрагмента: «Дублировать» сначала отправляет их на
  // сервер (иначе копия повторила бы старые данные), и только потом просит копию
  useContentStore.setState({ slides: [dupBaseSlide] });
  dupCalls.update.length = 0;
  dupCalls.duplicate.length = 0;
  dupSaveDelay = 120;
  await waitFor(() => !dupCardNode('dup-text-copy'));

  dupCardNode('dup-checklist')?.querySelector('input[aria-label="Отметить пункт 1"]')?.click();
  await tick();
  dupMenuTrigger('dup-checklist')?.click();
  await tick();
  const dupChecklistMenu = dupMenuItems('dup-checklist');
  dupChecklistMenu[0]?.click();
  await waitFor(() => dupCalls.duplicate.length === 1);
  await waitFor(() => Boolean(dupCardNode('dup-checklist-copy')));
  await tick();

  // Сохранения соседних фрагментов (Tiptap отдаёт документ при
  // монтировании) к правке чек-листа отношения не имеют — считаем только его
  const dupChecklistUpdates = dupCalls.update.filter((call) => call.contentId === 'dup-checklist');
  const dupFlushSave = dupChecklistUpdates[0];
  const dupFlushCopy = dupCalls.duplicate[0];
  check(
    'дублирование: несохранённые правки фрагмента уходят на сервер до запроса копии',
    dupChecklistUpdates.length === 1 &&
      dupFlushSave?.patch?.data?.items?.[0]?.checked === true &&
      Boolean(dupFlushCopy) &&
      dupFlushCopy.at >= dupFlushSave.done &&
      useContentStore
        .getState()
        .slides[0]?.contents.find((item) => item.id === 'dup-checklist-copy')?.data?.items?.[0]?.checked === true,
    JSON.stringify({
      updates: dupChecklistUpdates.map((call) => ({
        checked: call.patch?.data?.items?.[0]?.checked ?? null,
        at: call.at,
        done: call.done,
      })),
      duplicate: dupFlushCopy ?? null,
      copy: (useContentStore.getState().slides[0]?.contents ?? [])
        .filter((item) => item.id.startsWith('dup-checklist'))
        .map((item) => ({ id: item.id, checked: item.data?.items?.[0]?.checked ?? null })),
    }),
  );

  // Сохранение не удалось — копию не запрашиваем (иначе копия отстала бы от текста)
  useContentStore.setState({ slides: [dupBaseSlide] });
  dupCalls.update.length = 0;
  dupCalls.duplicate.length = 0;
  dupSaveDelay = 0;
  dupSaveFail = true;
  await waitFor(() => !dupCardNode('dup-checklist-copy'));

  dupCardNode('dup-checklist')?.querySelector('input[aria-label="Отметить пункт 1"]')?.click();
  await tick();
  dupMenuTrigger('dup-checklist')?.click();
  await tick();
  dupMenuItems('dup-checklist')[0]?.click();
  await tick();
  await tick();
  dupSaveFail = false;
  check(
    'дублирование: при ошибке сохранения правок копия не запрашивается',
    dupCalls.update.length === 1 && dupCalls.duplicate.length === 0,
    JSON.stringify({ update: dupCalls.update.length, duplicate: dupCalls.duplicate.length }),
  );

  // Отказ сервера (лимит, 400): сообщение показываем плашкой, копия не появляется
  dupCalls.update.length = 0;
  dupCalls.duplicate.length = 0;
  dupLimit = true;
  dupMenuTrigger('dup-card')?.click();
  await tick();
  dupMenuItems('dup-card')[0]?.click();
  await waitFor(() => Boolean(dupHost.querySelector('.alert--error .alert__text')));
  dupLimit = false;
  check(
    'дублирование: отказ сервера (лимит) показан понятной плашкой',
    [...dupHost.querySelectorAll('.alert--error .alert__text')].some(
      (node) => node.textContent.trim() === 'Карточка: не более 50 фрагментов',
    ) && !dupCardNode('dup-card-copy'),
    [...dupHost.querySelectorAll('.alert--error .alert__text')].map((node) => node.textContent.trim()).join('|'),
  );

  dupRoot.unmount();
  await tick();

  // ===== Дублирование внутри карточки: фрагменты и подкарточки (подзадача 3) =====
  // Сетка тела карточки получает onDuplicateContent (CardEditor): копия встаёт
  // сразу после оригинала в data.contents, id у копии и всех её вложений новые,
  // а сохраняется карточка целиком — новых фрагментов слайда не появляется.
  const ndTitleDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Подкарточка' }] }],
  };
  const ndSubTextDoc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст подкарточки' }] }],
  };
  const ndCardData = normalizeCard(
    {
      titleDoc: cardTitleDoc,
      header: { icon: 'book', showToggle: true },
      padding: 16,
      contents: [
        {
          id: 'nd-check',
          type: 'checklist',
          width: 50,
          data: { title: 'Список', columns: 1, items: [{ id: '1', text: 'Пункт', checked: true }] },
        },
        { id: 'nd-text', type: 'text', width: 50, data: cardTextDoc },
        // Подкарточка свёрнута: копия должна прийти раскрытой (п. 3 ТЗ)
        {
          id: 'nd-sub',
          type: 'card',
          width: 100,
          data: normalizeCard(
            {
              titleDoc: ndTitleDoc,
              collapsed: true,
              contents: [{ id: 'nd-sub-text', type: 'text', width: 100, data: ndSubTextDoc }],
            },
            2,
          ),
        },
      ],
    },
    1,
  );

  const ndCalls = { update: [], add: [] };
  const ndSlide = {
    id: 'slide-nd',
    blockId: 'block-nd',
    title: 'Карточка',
    titleBorder: null,
    order: 0,
    contentCount: 1,
    contents: [
      { id: 'nd-card', slideId: 'slide-nd', type: 'card', data: ndCardData, dataVersion: 2, width: 100, order: 0 },
    ],
  };

  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-nd',
    activeSlideId: 'slide-nd',
    loading: false,
    loaded: true,
    error: null,
    slides: [ndSlide],
    // Сохранение карточки: CardEditor отдаёт data целиком, как и на сервере
    updateContent: async (slideId, contentId, patch) => {
      ndCalls.update.push({ slideId, contentId, patch, at: Date.now() });

      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? {
              ...slide,
              contents: slide.contents.map((item) => (item.id === contentId ? { ...item, ...patch } : item)),
            }
            : slide,
        ),
      });
      return { ok: true };
    },
    // «Дублировать» в карточке — правка её черновика: фрагмент слайда не добавляется
    addContent: async (slideId, type) => {
      ndCalls.add.push({ slideId, type });
      return { ok: true };
    },
  });

  const ndHost = document.createElement('div');
  document.body.appendChild(ndHost);
  const ndRoot = createRoot(ndHost);
  ndRoot.render(
    createElement(TheoryBlock, { block: { id: 'block-nd', type: 'theory', title: 'Теория', contentCount: 1 } }),
  );
  await waitFor(() => Boolean(ndHost.querySelector('[data-content-id="nd-card"] .card-block__body .slide-grid')));

  /** Вложенный фрагмент (сетка тела карточки) и его меню «⋮». */
  const ndNested = (id, host = ndHost) => host.querySelector(`.card-block__body [data-content-id="${id}"]`);
  const ndMenu = (id, host = ndHost) => [
    ...(ndNested(id, host)?.querySelectorAll('.content-card__actions .menu__item') ?? []),
  ];
  // Автосохранение карточки отложено на 700 мс: перед действием ждём, пока
  // осядут фоновые сохранения (Tiptap отдаёт документ при монтировании).
  // Карточка с 50 вложениями монтируется долго, и её сохранения идут цепочкой,
  // поэтому ждём не фиксированные 900 мс, а тишину: счётчик сохранений не
  // меняется 900 мс (дольше задержки автосохранения).
  const ndSettle = async (timeout = 6000, quiet = 900) => {
    const started = Date.now();
    let last = ndCalls.update.length;
    let since = Date.now();

    while (Date.now() - started < timeout) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const now = ndCalls.update.length;
      if (now !== last) {
        last = now;
        since = Date.now();
      } else if (Date.now() - since >= quiet) {
        break;
      }
    }

    await tick();
  };
  const ndClickDuplicate = async (id, host = ndHost) => {
    ndNested(id, host)?.querySelector('.content-card__actions .menu__trigger')?.click();
    await tick();
    ndMenu(id, host)[0]?.click();
    await tick();
  };
  // «Дублировать» у вложенного фрагмента: копия остаётся в черновике карточки,
  // на сервер уходит вся карточка — ждём именно своё сохранение: в нём вложений
  // стало больше (фоновые автосохранения карточки идут своим чередом, и по
  // одному счётчику сохранений своё не отличить)
  const ndCount = (items) =>
    (items ?? []).reduce((total, item) => total + 1 + ndCount(item?.data?.contents), 0);
  const ndDuplicate = async (id, host = ndHost) => {
    const before = ndCalls.update.length;
    const countBefore = ndCount(ndSaved());
    await ndClickDuplicate(id, host);
    await waitFor(
      () => ndCalls.update.length > before && ndCount(ndSaved()) > countBefore,
      4000,
    );
    await tick();
  };
  // Сохранённая карточка — data.contents последнего сохранения
  const ndSaved = () => ndCalls.update.at(-1)?.patch?.data?.contents ?? [];
  const ndGridIds = (host = ndHost) => [
    ...host.querySelectorAll('.card-block__body > .slide-grid > .slide-row > .content-card'),
  ]
    .map((node) => node.dataset.contentId)
    .join('|');

  check(
    'дублирование в карточке: «⋮» с пунктом «Дублировать» есть у вложенных фрагментов и подкарточки',
    ['nd-check', 'nd-text', 'nd-sub'].every(
      (id) =>
        ndNested(id)?.querySelectorAll('.content-card__actions .menu__trigger').length === 1 &&
        ndMenu(id).map((item) => item.textContent.trim()).join('|') === 'Дублировать',
    ),
    ['nd-check', 'nd-text', 'nd-sub']
      .map((id) => `${id}:${ndMenu(id).map((item) => item.textContent.trim()).join('|')}`)
      .join(' '),
  );

  await ndSettle();
  await ndDuplicate('nd-check');
  const ndCheckIds = ndSaved().map((item) => item.id);
  const ndCheckCopy = ndSaved()[1];
  check(
    'дублирование в карточке: копия фрагмента встаёт после оригинала, с новым id и тем же data',
    ndCalls.update.at(-1)?.contentId === 'nd-card' &&
      ndCheckIds.join('|') === `nd-check|${ndCheckCopy?.id}|nd-text|nd-sub` &&
      ndCheckCopy?.id !== 'nd-check' &&
      /^cf-[A-Za-z0-9-]+$/.test(ndCheckCopy?.id ?? '') &&
      ndCheckCopy?.type === 'checklist' &&
      ndCheckCopy?.width === 50 &&
      ndCheckCopy?.data?.title === 'Список' &&
      ndCheckCopy?.data?.items?.[0]?.checked === true &&
      ndCheckCopy?.data !== ndSaved()[0].data &&
      ndSaved()[0]?.id === 'nd-check' &&
      ndGridIds() === `nd-check|${ndCheckCopy?.id}|nd-text|nd-sub` &&
      ndCalls.add.length === 0,
    JSON.stringify({ ids: ndCheckIds, dom: ndGridIds(), add: ndCalls.add.length }),
  );

  await ndDuplicate('nd-sub');
  const ndSubIds = ndSaved().map((item) => item.id);
  const ndSubCopy = ndSaved()[4];
  const ndSubChild = ndSubCopy?.data?.contents?.[0];
  check(
    'дублирование в карточке: копия подкарточки раскрыта, без « (копия) », с новыми id вложений',
    ndSubIds.length === 5 &&
      ndSubIds[3] === 'nd-sub' &&
      ndSubCopy?.id !== 'nd-sub' &&
      ndSubCopy?.type === 'card' &&
      ndSubCopy?.width === 100 &&
      ndSubCopy?.data?.collapsed === false &&
      ndSubCopy?.data?.title === 'Подкарточка' &&
      ndSubCopy?.data?.title?.endsWith('(копия)') === false &&
      ndSubChild?.id !== 'nd-sub-text' &&
      /^cf-[A-Za-z0-9-]+$/.test(ndSubChild?.id ?? '') &&
      ndSubChild?.type === 'text' &&
      // оригинал подкарточки не изменился
      ndSaved()[3]?.data?.collapsed === true &&
      ndSaved()[3]?.data?.contents?.[0]?.id === 'nd-sub-text' &&
      // копия встала в сетку тела карточки, фрагментов слайда не прибавилось
      ndCalls.add.length === 0 &&
      Boolean(
        ndHost.querySelector(`.card-block__body [data-content-id="${ndSubCopy?.id}"] .card-block__body .slide-grid`),
      ),
    JSON.stringify({
      ids: ndSubIds,
      collapsed: ndSubCopy?.data?.collapsed,
      title: ndSubCopy?.data?.title,
      child: ndSubChild?.id ?? null,
    }),
  );

  ndRoot.unmount();
  await tick();

  // Лимит 50 фрагментов в карточке (п. 7 ТЗ): «Дублировать» копию не создаёт,
  // а показывает понятный отказ под телом карточки
  const ndFullData = normalizeCard(
    {
      titleDoc: cardTitleDoc,
      contents: Array.from({ length: 50 }, (_, index) => ({
        id: `nd-full-${index + 1}`,
        type: 'checklist',
        width: 100,
        data: { title: `Пункт ${index + 1}`, columns: 1, items: [{ id: '1', text: '', checked: false }] },
      })),
    },
    1,
  );
  // Отдельный id карточки: «хвосты» автосохранений размонтированной карточки
  // (cf-… и nd-card) не должны попасть в этот слайд
  useContentStore.setState({
    slides: [
      { ...ndSlide, contents: [{ ...ndSlide.contents[0], id: 'nd-full-card', data: ndFullData }] },
    ],
  });

  const ndLimitHost = document.createElement('div');
  document.body.appendChild(ndLimitHost);
  const ndLimitRoot = createRoot(ndLimitHost);
  ndLimitRoot.render(
    createElement(TheoryBlock, { block: { id: 'block-nd', type: 'theory', title: 'Теория', contentCount: 1 } }),
  );
  const ndLimitCards = () =>
    ndLimitHost.querySelectorAll('.card-block__body > .slide-grid > .slide-row > .content-card').length;
  await waitFor(() => ndLimitCards() === 50, 15000);

  await ndSettle();
  const ndBeforeLimit = ndCalls.update.length;
  await ndClickDuplicate('nd-full-1', ndLimitHost);
  await tick();
  const ndLimitAlert = ndLimitHost.querySelector('.card-block__limit--alert');
  check(
    'дублирование в карточке: при 50 фрагментах копия не создаётся, показан понятный отказ',
    ndLimitCards() === 50 &&
      ndCalls.update.length === ndBeforeLimit &&
      ndLimitAlert?.getAttribute('role') === 'alert' &&
      ndLimitAlert?.textContent.trim() === 'В карточке уже 50 фрагментов — дублировать больше нельзя.',
    JSON.stringify({
      cards: ndLimitCards(),
      updates: ndCalls.update.length - ndBeforeLimit,
      alert: ndLimitAlert?.textContent.trim() ?? null,
    }),
  );

  ndLimitRoot.unmount();
  await tick();

  // ===== Переименование в «Содержании» (ТЗ «Переименование в содержании», подзадача 4) =====
  // Настоящий TheoryBlock: «Переименовать» есть в меню «⋮» слайда и у карточки
  // (подкарточки) в «Содержании слайда». Слайд меняет Slide.title (п. 3 ТЗ),
  // карточка — только свою подпись пункта (data.outlineTitle): шапка карточки,
  // порядок, вложенность и активный пункт остаются прежними (п. 4, 7, 8 ТЗ).
  const renDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

  // Слайд: чек-лист (своей подписи пункта у него нет), карточка с подкарточкой
  // и карточка без названия в шапке — для неё «Содержание» пишет «Карточка без
  // названия» (п. 6 ТЗ), а пустое имя в поле возвращает подпись к ней
  const renContents = [
    {
      id: 'ren-check',
      slideId: 'slide-ren',
      type: 'checklist',
      data: normalizeContentData('checklist', { title: 'Список' }),
      dataVersion: 1,
      width: 100,
      order: 0,
    },
    {
      id: 'ren-card',
      slideId: 'slide-ren',
      type: 'card',
      data: normalizeContentData('card', {
        titleDoc: renDoc('Карточка A'),
        contents: [
          {
            id: 'ren-sub',
            type: 'card',
            width: 100,
            data: {
              titleDoc: renDoc('Подкарточка'),
              contents: [{ id: 'ren-sub-check', type: 'checklist', width: 100, data: { title: 'Пункт' } }],
            },
          },
        ],
      }),
      dataVersion: 2,
      width: 100,
      order: 1,
    },
    {
      id: 'ren-empty',
      slideId: 'slide-ren',
      type: 'card',
      data: normalizeContentData('card', {}),
      dataVersion: 2,
      width: 100,
      order: 2,
    },
  ];
  const renBaseSlide = {
    id: 'slide-ren',
    blockId: 'block-ren',
    title: 'Слайд для переименования',
    order: 0,
    contentCount: renContents.length,
    contents: renContents,
  };

  const renCalls = { slides: [], contents: [] };

  useContentStore.setState({
    fetchSlides: async () => [],
    blockId: 'block-ren',
    activeSlideId: 'slide-ren',
    loading: false,
    loaded: true,
    error: null,
    slides: [renBaseSlide],
    // Переименование слайда: PUT /slides/:id — меняет Slide.title (п. 3 ТЗ)
    updateSlide: async (slideId, patch) => {
      const body = typeof patch === 'string' ? { title: patch } : patch;
      renCalls.slides.push({ slideId, patch: body });
      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) => (slide.id === slideId ? { ...slide, ...body } : slide)),
      });
      return { ok: true };
    },
    // Переименование карточки (подкарточки): PUT /contents/:id с новой data —
    // подпись пункта лежит в data.outlineTitle (п. 4, 5 ТЗ)
    updateContent: async (slideId, contentId, patch) => {
      renCalls.contents.push({ slideId, contentId, patch });
      const state = useContentStore.getState();
      useContentStore.setState({
        slides: state.slides.map((slide) =>
          slide.id === slideId
            ? {
              ...slide,
              contents: slide.contents.map((item) =>
                item.id === contentId ? { ...item, data: patch.data } : item,
              ),
            }
            : slide,
        ),
      });
      return { ok: true, content: { id: contentId, data: patch.data } };
    },
  });

  const renHost = document.createElement('div');
  document.body.appendChild(renHost);
  const renRoot = createRoot(renHost);
  renRoot.render(
    createElement(TheoryBlock, {
      block: { id: 'block-ren', type: 'theory', title: 'Теория', contentCount: renContents.length },
    }),
  );
  await waitFor(
    () => renHost.querySelectorAll('#slide-outline-list > .slide-outline__item').length === renContents.length,
  );

  const renRows = () => [...renHost.querySelectorAll('.slide-outline__row')];
  const renRow = (label) =>
    renRows().find((row) => row.querySelector('.slide-outline__label')?.textContent.trim() === label) ??
    null;
  const renLabels = () =>
    [...renHost.querySelectorAll('.slide-outline__label')].map((node) => node.textContent.trim());
  const renTrigger = (label) =>
    renRow(label)?.querySelector('.slide-outline__actions .menu__trigger') ?? null;
  const renMenuItems = (label) => [
    ...(renRow(label)?.querySelectorAll('.slide-outline__actions .menu__item') ?? []),
  ];
  const renInput = () => renHost.querySelector('.slide-outline__btn--edit input');
  const renType = (input, value) => {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const renKey = (node, key) =>
    node?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const renTopIds = () =>
    useContentStore
      .getState()
      .slides[0].contents.map((item) => item.id)
      .join('|');
  const renLastCard = () => useContentStore.getState().slides[0].contents.find((item) => item.id === 'ren-card');
  // Сохранение карточки слайда с нужными данными (updateContent с data): у
  // «Переименовать» и у автосохранения тела карточки один и тот же адресат
  // (карточка слайда), поэтому своё сохранение отличаем по данным, а не по
  // номеру вызова — автосохранение встаёт в очередь ещё при загрузке блока и
  // приходит когда угодно
  const renSaveWith = (predicate, from = 0) =>
    renCalls.contents
      .slice(from)
      .find((call) => call.contentId === 'ren-card' && predicate(call.patch?.data)) ?? null;

  check(
    'переименование: «⋮» с пунктом «Переименовать» есть у карточки, у чек-листа его нет',
    renMenuItems('Карточка A').map((item) => item.textContent.trim()).join('|') === 'Переименовать' &&
      Boolean(renTrigger('Карточка A')) &&
      Boolean(renTrigger('Карточка без названия')) &&
      !renRow('Список')?.querySelector('.slide-outline__actions'),
    JSON.stringify({
      labels: renLabels(),
      cardMenu: renMenuItems('Карточка A').map((item) => item.textContent.trim()),
      checklistActions: Boolean(renRow('Список')?.querySelector('.slide-outline__actions')),
    }),
  );

  // Подкарточка лежит во вложенном списке карточки — раскрываем её стрелкой
  renRow('Карточка A')
    ?.closest('.slide-outline__item')
    ?.querySelector('.slide-outline__chevron')
    ?.click();
  await tick();

  check(
    'переименование: у подкарточки свой пункт и своё «⋮»',
    Boolean(renRow('Подкарточка')) &&
      renMenuItems('Подкарточка').map((item) => item.textContent.trim()).join('|') ===
        'Переименовать' &&
      renHost.querySelectorAll('.slide-outline__list--nested .slide-outline__item').length === 1,
    JSON.stringify({ labels: renLabels(), nested: renHost.querySelectorAll('.slide-outline__list--nested .slide-outline__item').length }),
  );

  // «Переименовать» у карточки: поле встаёт на место подписи пункта, в нём —
  // текущая подпись (п. 2 ТЗ), Enter сохраняет (п. 2, 7 ТЗ). Пока идёт правка,
  // активный пункт не рисуется (на месте подписи поле), поэтому «до» читаем
  // сразу после выбора пункта, а «после» — когда поле закрылось
  renRow('Карточка A')?.querySelector('.slide-outline__btn')?.click();
  await tick();

  const renOrderBefore = renTopIds();
  const renActiveBefore =
    renHost.querySelector('.slide-outline__btn.is-active')?.textContent.trim() ?? null;

  renTrigger('Карточка A')?.click();
  await tick();
  renMenuItems('Карточка A')[0]?.click();
  await tick();

  const renCardInput = renInput();
  check(
    'переименование: «Переименовать» открывает поле с текущей подписью пункта',
    Boolean(renCardInput) &&
      renCardInput.value === 'Карточка A' &&
      renHost.querySelector('.slide-outline__btn--edit')?.getAttribute('data-content-type') === 'card' &&
      renHost.querySelector('.slide-outline__btn--edit')?.getAttribute('data-outline-level') === '1',
    JSON.stringify({
      value: renCardInput?.value ?? null,
      level: renHost.querySelector('.slide-outline__btn--edit')?.getAttribute('data-outline-level') ?? null,
    }),
  );

  renType(renCardInput, 'Новое имя карточки');
  await tick();
  const renCardFrom = renCalls.contents.length;
  renKey(renCardInput, 'Enter');
  await waitFor(() =>
    renSaveWith((data) => data?.outlineTitle === 'Новое имя карточки', renCardFrom),
  );
  await tick();

  const renCardCall = renSaveWith((data) => data?.outlineTitle === 'Новое имя карточки', renCardFrom);
  const renCardData = renCardCall?.patch?.data ?? null;
  check(
    'переименование: карточка сохраняет свою подпись в data.outlineTitle (п. 4, 5 ТЗ)',
    renCardCall?.slideId === 'slide-ren' &&
      renCardCall?.patch?.data?.outlineTitle === 'Новое имя карточки' &&
      renCardData?.titleDoc?.content?.[0]?.content?.[0]?.text === 'Карточка A' &&
      renCardData?.title === 'Карточка A' &&
      renCardData?.contents?.[0]?.id === 'ren-sub' &&
      renCardData?.contents?.[0]?.data?.outlineTitle === '',
    JSON.stringify({
      outlineTitle: renCardData?.outlineTitle ?? null,
      header: renCardData?.titleDoc?.content?.[0]?.content?.[0]?.text ?? null,
      nested: renCardData?.contents?.[0]?.id ?? null,
    }),
  );

  await waitFor(() => Boolean(renRow('Новое имя карточки')));
  const renActiveAfter =
    renHost.querySelector('.slide-outline__btn.is-active')?.textContent.trim() ?? null;
  check(
    'переименование: меняется только подпись пункта — порядок, вложенность и активный пункт прежние (п. 7 ТЗ)',
    renLabels().join('|') === 'Список|Новое имя карточки|Подкарточка|Карточка без названия' &&
      renTopIds() === renOrderBefore &&
      renActiveBefore === 'Карточка A' &&
      renActiveAfter === 'Новое имя карточки' &&
      !renInput() &&
      renHost.querySelector('[data-content-id="ren-card"]')?.textContent.includes('Карточка A') === true,
    JSON.stringify({
      labels: renLabels(),
      order: renTopIds(),
      orderBefore: renOrderBefore,
      activeBefore: renActiveBefore,
      activeAfter: renActiveAfter,
      field: Boolean(renInput()),
    }),
  );

  // Подкарточка переименовывается так же, своим пунктом (п. 8 ТЗ): на сервер
  // уходит вся карточка слайда, поэтому своя подпись внешней карточки и её
  // фрагменты должны остаться на месте
  renTrigger('Подкарточка')?.click();
  await tick();
  renMenuItems('Подкарточка')[0]?.click();
  await tick();

  const renSubInput = renInput();
  renType(renSubInput, '  Подпись  подкарточки ');
  await tick();
  const renSubFrom = renCalls.contents.length;
  renKey(renSubInput, 'Enter');
  await waitFor(() =>
    renSaveWith((data) => data?.contents?.[0]?.data?.outlineTitle === 'Подпись подкарточки', renSubFrom),
  );
  await tick();

  const renSubData =
    renSaveWith((data) => data?.contents?.[0]?.data?.outlineTitle === 'Подпись подкарточки', renSubFrom)
      ?.patch?.data ?? null;
  const renSubNode = renHost.querySelector('.slide-outline__list--nested .slide-outline__btn');
  check(
    'переименование: подкарточка меняет только свою подпись, внешняя карточка прежняя (п. 8 ТЗ)',
    renSubData?.outlineTitle === 'Новое имя карточки' &&
      renSubData?.contents?.[0]?.id === 'ren-sub' &&
      renSubData?.contents?.[0]?.data?.outlineTitle === 'Подпись подкарточки' &&
      renSubData?.contents?.[0]?.data?.contents?.[0]?.id === 'ren-sub-check' &&
      renLabels().join('|') === 'Список|Новое имя карточки|Подпись подкарточки|Карточка без названия' &&
      renSubNode?.getAttribute('data-outline-level') === '2' &&
      !renInput(),
    JSON.stringify({
      labels: renLabels(),
      outer: renSubData?.outlineTitle ?? null,
      sub: renSubData?.contents?.[0]?.data?.outlineTitle ?? null,
      level: renSubNode?.getAttribute('data-outline-level') ?? null,
    }),
  );

  check(
    'переименование: после правки подкарточки внешняя карточка сохраняет своё имя (п. 8 ТЗ)',
    Boolean(renRow('Новое имя карточки')) && Boolean(renTrigger('Новое имя карточки')),
    JSON.stringify({
      labels: renLabels(),
      rows: renRows().length,
      store: renLastCard()?.data?.outlineTitle ?? null,
      calls: renCalls.contents.map((call) => call.contentId),
    }),
  );

  // Esc отменяет правку: ни сохранения, ни новой подписи (п. 2 ТЗ).
  // Автосохранения тела карточки — не в счёт: сначала даём очереди (700 мс)
  // опустеть, и только потом считаем сохранения до и после Esc.
  // Правка подкарточки сохраняет всю внешнюю карточку, а её редактор затем
  // пересохраняет её ещё раз через 700 мс — поэтому ждём не фиксированные
  // 800 мс, а тишину: счётчик сохранений карточки не меняется 900 мс.
  const renCardSavesBefore = () => renCalls.contents.filter((call) => call.contentId === 'ren-card').length;
  const renSavesQuiet = async (timeout = 4000, quiet = 900) => {
    const started = Date.now();
    let last = renCardSavesBefore();
    let since = Date.now();

    while (Date.now() - started < timeout) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const now = renCardSavesBefore();
      if (now !== last) {
        last = now;
        since = Date.now();
      } else if (Date.now() - since >= quiet) {
        break;
      }
    }
  };
  await renSavesQuiet();
  const renBeforeEsc = renCardSavesBefore();
  renTrigger('Новое имя карточки')?.click();
  await tick();
  renMenuItems('Новое имя карточки')[0]?.click();
  await tick();
  const renEscInput = renInput();
  renType(renEscInput, 'Отменённое имя');
  await tick();
  renKey(renEscInput, 'Escape');
  await new Promise((resolve) => setTimeout(resolve, 50));
  await tick();
  check(
    'переименование: Esc отменяет правку — сохранения нет, подпись прежняя (п. 2 ТЗ)',
    renCardSavesBefore() === renBeforeEsc &&
      !renInput() &&
      Boolean(renRow('Новое имя карточки')),
    JSON.stringify({ saves: renCardSavesBefore(), before: renBeforeEsc, labels: renLabels() }),
  );

  // Пустое имя разрешено (п. 6 ТЗ): своё название пункта стирается, и
  // «Содержание» показывает название из шапки карточки
  renTrigger('Новое имя карточки')?.click();
  await tick();
  renMenuItems('Новое имя карточки')[0]?.click();
  await tick();
  const renEmptyInput = renInput();
  renType(renEmptyInput, '   ');
  await tick();
  const renEmptyFrom = renCalls.contents.length;
  renKey(renEmptyInput, 'Enter');
  await waitFor(() => renSaveWith((data) => data?.outlineTitle === '', renEmptyFrom));
  await tick();
  const renEmptyData =
    renSaveWith((data) => data?.outlineTitle === '', renEmptyFrom)?.patch?.data ?? null;
  check(
    'переименование: пустое имя допустимо — подпись возвращается к названию из шапки (п. 6 ТЗ)',
    renEmptyData?.outlineTitle === '' &&
      Boolean(renRow('Карточка A')) &&
      renLabels().join('|') === 'Список|Карточка A|Подпись подкарточки|Карточка без названия',
    JSON.stringify({ outlineTitle: renEmptyData?.outlineTitle ?? null, labels: renLabels() }),
  );

  // Слайд: «Переименовать» в «⋮» строки «Содержания» — то же название слайда,
  // что и в шапке (п. 2, 3 ТЗ)
  const renSlideItem = () => renHost.querySelector('.slide-list__item');
  const renSlideTrigger = () =>
    renSlideItem()?.querySelector('.slide-list__actions .menu__trigger') ?? null;
  const renSlideItems = () => [
    ...(renSlideItem()?.querySelectorAll('.slide-list__actions .menu__item') ?? []),
  ];

  check(
    'переименование: у слайда в «Содержании» есть «⋮» с пунктом «Переименовать»',
    renSlideItems().map((item) => item.textContent.trim()).join('|') ===
      'Переименовать|Дублировать|Удалить' && Boolean(renSlideTrigger()),
    renSlideItems().map((item) => item.textContent.trim()).join('|'),
  );

  renSlideTrigger()?.click();
  await tick();
  renSlideItems()[0]?.click();
  await tick();

  const renSlideInput = renSlideItem()?.querySelector('.slide-list__input') ?? null;
  check(
    'переименование: поле слайда открывается с текущим названием (п. 2 ТЗ)',
    Boolean(renSlideInput) && renSlideInput.value === 'Слайд для переименования',
    renSlideInput?.value ?? 'поля нет',
  );

  renType(renSlideInput, 'Новое название слайда');
  await tick();
  renKey(renSlideInput, 'Enter');
  await waitFor(() => renCalls.slides.some((call) => call.slideId === 'slide-ren'));
  await tick();

  const renSlideCall = renCalls.slides.filter((call) => call.slideId === 'slide-ren').pop() ?? null;
  check(
    'переименование: название слайда сохраняется в Slide.title и видно в списке и шапке (п. 3 ТЗ)',
    renSlideCall?.patch?.title === 'Новое название слайда' &&
      renSlideItem()?.querySelector('.slide-list__title')?.textContent.trim() === 'Новое название слайда' &&
      renHost.querySelector('.slide-head__title')?.value === 'Новое название слайда' &&
      renSlideItem()?.classList.contains('is-active') === true &&
      useContentStore.getState().activeSlideId === 'slide-ren',
    JSON.stringify({
      call: renSlideCall?.patch ?? null,
      title: renHost.querySelector('.slide-list__title')?.textContent.trim() ?? null,
      head: renHost.querySelector('.slide-head__title')?.value ?? null,
    }),
  );

  // В чтении переименования нет (п. 1 ТЗ): «⋮» не рисуется ни у слайда, ни у
  // пунктов «Содержания слайда»
  useUiStore.setState({ uiMode: 'view' });
  await tick();
  await tick();
  check(
    'переименование: в режиме чтения пункта «Переименовать» нет (п. 1 ТЗ)',
    !renHost.querySelector('.slide-list__actions') &&
      !renHost.querySelector('.slide-outline__actions') &&
      !renHost.textContent.includes('Переименовать'),
    JSON.stringify({
      slideActions: Boolean(renHost.querySelector('.slide-list__actions')),
      outlineActions: Boolean(renHost.querySelector('.slide-outline__actions')),
    }),
  );

  useUiStore.setState({ uiMode: 'edit' });
  renRoot.unmount();
  await tick();

  /* ===== Удаление строк в TableEditor (ТЗ «Удалить строку», п. 3, 4) ===== */

  // Живой рендер редактора таблицы: кнопка «Удалить строку» / «Удалить строки»,
  // перенос курсора на строку выше, пустая таблица и добавление строки с нуля,
  // отмена удаления одним шагом (Ctrl+Z) с возвратом курсора.
  const { default: TableEditor } = await vite.ssrLoadModule('/src/components/content/editors/TableEditor.jsx');
  const { useTableSelectionStore } = await vite.ssrLoadModule('/src/store/tableSelectionStore.js');

  const rowDelCellDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  });
  const rowDelGrid = () => ({
    columns: 3,
    rows: 4,
    headerRow: true,
    cells: [
      [rowDelCellDoc('Шаг'), rowDelCellDoc('Срок'), rowDelCellDoc('Кто')],
      [rowDelCellDoc('Первый'), rowDelCellDoc('1 день'), rowDelCellDoc('Инженер')],
      [rowDelCellDoc('Второй'), rowDelCellDoc('2 дня'), rowDelCellDoc('Мастер')],
      [rowDelCellDoc('Третий'), rowDelCellDoc('3 дня'), rowDelCellDoc('Бригадир')],
    ],
    merges: [],
  });

  const rowDelHost = document.createElement('div');
  document.body.appendChild(rowDelHost);
  const rowDelRoot = createRoot(rowDelHost);

  let rowDelData = null;
  rowDelRoot.render(
    createElement(TableEditor, {
      content: { id: 'table-rows', type: 'table', data: rowDelGrid() },
      noteOffset: 0,
      onChange: (next) => {
        rowDelData = next;
      },
    }),
  );

  await waitFor(() => Boolean(rowDelHost.querySelector('.table-editor__table')));
  await tick();

  const rowDelCells = () => [...rowDelHost.querySelectorAll('td.table-editor__cell')];
  const rowDelRows = () => rowDelData.cells.map((row) => row.map((doc) => table.docToPlainText(doc)).join('|'));
  const rowDelButton = () =>
    [...rowDelHost.querySelectorAll('.content-editor-form button')].find((node) =>
      node.textContent.trim().startsWith('Удалить строк'),
    ) ?? null;
  const rowDelSelected = () =>
    rowDelHost.querySelector('td.table-editor__cell.is-selected')?.getAttribute('aria-label') ?? null;
  const rowDelMouseDown = (node, options = {}) =>
    node.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...options }));
  const rowDelKey = (node, key, options = {}) =>
    node.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }));

  check(
    'rows (live): кнопка «Удалить строку» есть и активна',
    Boolean(rowDelButton()) && rowDelButton().textContent.trim() === 'Удалить строку' && !rowDelButton().disabled,
    rowDelButton()?.textContent.trim() ?? 'кнопки нет',
  );

  // Курсор в ячейке 3×2 (строка «Второй») — удаляется её строка целиком
  rowDelMouseDown(rowDelCells()[7]);
  await tick();
  rowDelButton().click();
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 3));
  await tick();
  check(
    'rows (live): удалена строка активной ячейки, остальные сдвинулись вверх',
    rowDelData.rows === 3 &&
      rowDelRows().join(';') === 'Шаг|Срок|Кто;Первый|1 день|Инженер;Третий|3 дня|Бригадир' &&
      rowDelCells().length === 9,
    rowDelRows().join(';'),
  );
  check(
    'rows (live): курсор встал на строку выше удалённой, в ту же колонку (п. 3.3 ТЗ)',
    rowDelSelected() === 'Ячейка 2×2',
    rowDelSelected() ?? 'выделения нет',
  );

  // Отмена удаления: один шаг истории возвращает и строки, и курсор (п. 3.7 ТЗ)
  rowDelKey(rowDelHost.querySelector('.table-editor'), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 4));
  await tick();
  check(
    'rows (live): Ctrl+Z возвращает удалённую строку одной операцией',
    rowDelData.rows === 4 &&
      rowDelRows().join(';') === 'Шаг|Срок|Кто;Первый|1 день|Инженер;Второй|2 дня|Мастер;Третий|3 дня|Бригадир' &&
      rowDelCells().length === 12,
    rowDelRows().join(';'),
  );
  check(
    'rows (live): отмена возвращает курсор на прежнюю ячейку',
    rowDelSelected() === 'Ячейка 3×2',
    rowDelSelected() ?? 'выделения нет',
  );

  // Диапазон Shift+кликом по строкам 1–2 (не целиком строки: колонки 0 и 2)
  rowDelMouseDown(rowDelCells()[3]);
  await tick();
  rowDelMouseDown(rowDelCells()[8], { shiftKey: true });
  await tick();
  check(
    'rows (live): при мультивыделении подпись кнопки — «Удалить строки»',
    rowDelButton().textContent.trim() === 'Удалить строки',
    rowDelButton().textContent.trim(),
  );

  rowDelButton().click();
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 2));
  await tick();
  check(
    'rows (live): частичное выделение удаляет строки целиком (п. 3.2 ТЗ)',
    rowDelData.rows === 2 &&
      rowDelRows().join(';') === 'Шаг|Срок|Кто;Третий|3 дня|Бригадир' &&
      rowDelCells().length === 6,
    rowDelRows().join(';'),
  );
  check(
    'rows (live): курсор на строке выше удалённых, подпись кнопки снова в единственном числе',
    rowDelSelected() === 'Ячейка 1×1' && rowDelButton().textContent.trim() === 'Удалить строку',
    `${rowDelSelected() ?? 'выделения нет'} / ${rowDelButton().textContent.trim()}`,
  );

  // Ctrl+A и удаление: последнюю строку удалить можно — таблица пустая (п. 3.4 ТЗ)
  rowDelKey(rowDelHost.querySelector('.table-editor'), 'a', { ctrlKey: true });
  await tick();
  check(
    'rows (live): Ctrl+A выделяет все строки и даёт «Удалить строки»',
    rowDelButton().textContent.trim() === 'Удалить строки',
    rowDelButton().textContent.trim(),
  );

  rowDelButton().click();
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 0));
  await tick();
  const rowDelEmpty = rowDelHost.querySelector('.table-editor__empty');
  check(
    'rows (live): последняя строка удалена — таблица пустая',
    rowDelData.rows === 0 &&
      rowDelData.cells.length === 0 &&
      rowDelCells().length === 0 &&
      Boolean(rowDelEmpty) &&
      rowDelEmpty.textContent.includes('Таблица пуста') &&
      rowDelButton().disabled === true,
    JSON.stringify({
      rows: rowDelData.rows,
      cells: rowDelCells().length,
      empty: Boolean(rowDelEmpty),
      disabled: rowDelButton().disabled,
    }),
  );

  // Отмена из пустого состояния (п. 3.4, 3.7 ТЗ): Ctrl+Z возвращает удалённые
  // строки одним шагом — редактор остаётся на том же .table-editor, а Ctrl+Y
  // повторяет удаление
  rowDelKey(rowDelHost.querySelector('.table-editor'), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 2));
  await tick();
  check(
    'rows (live): Ctrl+Z из пустой таблицы возвращает удалённые строки',
    rowDelData.rows === 2 &&
      rowDelRows().join(';') === 'Шаг|Срок|Кто;Третий|3 дня|Бригадир' &&
      rowDelCells().length === 6,
    rowDelRows().join(';'),
  );

  rowDelKey(rowDelHost.querySelector('.table-editor'), 'y', { ctrlKey: true });
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 0));
  await tick();
  check(
    'rows (live): Ctrl+Y повторяет удаление всех строк',
    rowDelData.rows === 0 &&
      rowDelCells().length === 0 &&
      Boolean(rowDelHost.querySelector('.table-editor__empty')),
    JSON.stringify({ rows: rowDelData.rows, cells: rowDelCells().length }),
  );

  const rowDelAddButton = [...rowDelHost.querySelectorAll('.table-editor__empty button')].find((node) =>
    node.textContent.includes('Добавить строку'),
  );
  check('rows (live): в пустой таблице есть кнопка «Добавить строку»', Boolean(rowDelAddButton));

  rowDelAddButton?.click();
  await waitFor(() => Boolean(rowDelData && rowDelData.rows === 1));
  await tick();
  check(
    'rows (live): строка добавляется в пустую таблицу',
    rowDelData.rows === 1 && rowDelCells().length === 3 && rowDelData.cells[0].length === 3,
    JSON.stringify({ rows: rowDelData.rows, cells: rowDelCells().length }),
  );

  rowDelRoot.unmount();
  useTableSelectionStore.setState({ selection: null, handler: null });
  await tick();

  /* ===== Строка выше выделения и перетаскивание строк и столбцов ===== */

  // ТЗ «Добавление строки выше выделения + перетаскивание строк и столбцов в
  // таблице»: «Строка» встаёт над верхней выделенной строкой (курсор — в новую
  // строку, в ту же колонку), «Колонка» — слева от активного столбца. Заголовки
  // 1…N и A, B, C… — ручки перестановки: указателем (призрак, линия места
  // вставки, подсветка, body.row-dragging), с клавиатуры (пробел/Enter → стрелки
  // → Enter/Esc, подсказка через aria-describedby, ход — в роли status) и на
  // тач-экране долгим нажатием 350 мс. Перестановка — один шаг истории.

  const headCellDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  });
  const headGrid = () => ({
    columns: 3,
    rows: 4,
    headerRow: true,
    cells: [
      [headCellDoc('Шаг'), headCellDoc('Срок'), headCellDoc('Кто')],
      [headCellDoc('Первый'), headCellDoc('1 день'), headCellDoc('Инженер')],
      [headCellDoc('Второй'), headCellDoc('2 дня'), headCellDoc('Мастер')],
      [headCellDoc('Третий'), headCellDoc('3 дня'), headCellDoc('Бригадир')],
    ],
    merges: [],
  });
  // Исходный порядок ячеек одной строкой: сверка «порядок не изменился» и «как было»
  const headStart = 'Шаг|Срок|Кто;Первый|1 день|Инженер;Второй|2 дня|Мастер;Третий|3 дня|Бригадир';

  const headMount = async (data, id, wrap = false) => {
    // wrap — редактор внутри перетаскиваемой карточки, как в ContentGrid
    // (article.content-card с draggable): родной drag блока не должен
    // начинаться из таблицы
    let card = null;
    if (wrap) {
      card = document.createElement('div');
      card.className = 'content-card';
      card.setAttribute('draggable', 'true');
      document.body.appendChild(card);
    }
    const hostNode = document.createElement('div');
    (card ?? document.body).appendChild(hostNode);
    const rootNode = createRoot(hostNode);
    const state = { data: null };
    rootNode.render(
      createElement(TableEditor, {
        content: { id, type: 'table', data },
        noteOffset: 0,
        onChange: (next) => {
          state.data = next;
        },
      }),
    );
    await waitFor(() => Boolean(hostNode.querySelector('.table-editor__table')));
    // Слушатели жеста перетаскивания ставятся эффектом после первой отрисовки
    await tick();
    await tick();
    return { hostNode, rootNode, state, card };
  };

  const headTexts = (value) =>
    value ? value.cells.map((row) => row.map((doc) => table.docToPlainText(doc)).join('|')).join(';') : '';
  const headCellsOf = (hostNode) => [...hostNode.querySelectorAll('td.table-editor__cell')];
  const headSelected = (hostNode) =>
    hostNode.querySelector('td.table-editor__cell.is-selected')?.getAttribute('aria-label') ?? null;
  const headButton = (hostNode, title) =>
    [...hostNode.querySelectorAll('.content-editor-form button')].find((node) =>
      (node.getAttribute('title') ?? '').startsWith(title),
    ) ?? null;
  const headMouseDown = (node, options = {}) =>
    node.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...options }));
  const headKey = (node, key, options = {}) =>
    node.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }));

  const ins = await headMount(headGrid(), 'table-heads-insert');
  const insRow = () => headButton(ins.hostNode, 'Добавить строку выше');
  const insCol = () => headButton(ins.hostNode, 'Добавить столбец слева');

  check(
    'вставка (live): кнопки «Строка» и «Колонка» активны и объясняют, куда встанет новая',
    insRow()?.textContent?.trim() === 'Строка' &&
      insCol()?.textContent?.trim() === 'Колонка' &&
      insRow()?.title.includes('выше выделенной') === true &&
      insCol()?.title.includes('слева от выделенного') === true &&
      insRow()?.disabled === false &&
      insCol()?.disabled === false,
    `${insRow()?.title ?? 'кнопки «Строка» нет'} | ${insCol()?.title ?? 'кнопки «Колонка» нет'}`,
  );

  // Курсор в ячейке 3×2 («Второй») — новая строка встаёт на её место
  headMouseDown(headCellsOf(ins.hostNode)[7]);
  await tick();
  insRow().click();
  await waitFor(() => Boolean(ins.state.data && ins.state.data.rows === 5));
  await tick();
  check(
    'вставка (live): «Строка» добавляет строку выше активной, прежняя сдвигается вниз (п. 3.1 ТЗ)',
    ins.state.data.rows === 5 &&
      headTexts(ins.state.data) === 'Шаг|Срок|Кто;Первый|1 день|Инженер;||;Второй|2 дня|Мастер;Третий|3 дня|Бригадир' &&
      headCellsOf(ins.hostNode).length === 15,
    headTexts(ins.state.data),
  );
  check(
    'вставка (live): курсор встал в новую строку, в ту же колонку (п. 3.1 ТЗ)',
    headSelected(ins.hostNode) === 'Ячейка 3×2',
    headSelected(ins.hostNode) ?? 'выделения нет',
  );

  // Отмена вставки: один шаг истории возвращает и строки, и курсор
  headKey(ins.hostNode.querySelector('.table-editor'), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(ins.state.data && ins.state.data.rows === 4));
  await tick();
  check(
    'вставка (live): Ctrl+Z убирает новую строку одной операцией и возвращает курсор',
    ins.state.data.rows === 4 &&
      headTexts(ins.state.data) === headStart &&
      headSelected(ins.hostNode) === 'Ячейка 3×2',
    `${headTexts(ins.state.data)} / ${headSelected(ins.hostNode) ?? 'выделения нет'}`,
  );
  ins.rootNode.unmount();
  await tick();

  const ins2 = await headMount(headGrid(), 'table-heads-range');
  const ins2Row = () => headButton(ins2.hostNode, 'Добавить строку выше');
  const ins2Col = () => headButton(ins2.hostNode, 'Добавить столбец слева');

  // Диапазон Shift+кликом по строкам 2–4 (не целиком строки): новая строка — над
  // верхней выделенной (п. 3.2 ТЗ), курсор — в колонку начала выделения
  headMouseDown(headCellsOf(ins2.hostNode)[3]);
  await tick();
  headMouseDown(headCellsOf(ins2.hostNode)[10], { shiftKey: true });
  await tick();
  ins2Row().click();
  await waitFor(() => Boolean(ins2.state.data && ins2.state.data.rows === 5));
  await tick();
  check(
    'вставка (live): при выделении нескольких строк строка встаёт над верхней выделенной (п. 3.2 ТЗ)',
    ins2.state.data.rows === 5 &&
      headTexts(ins2.state.data) ===
        'Шаг|Срок|Кто;||;Первый|1 день|Инженер;Второй|2 дня|Мастер;Третий|3 дня|Бригадир',
    headTexts(ins2.state.data),
  );
  check(
    'вставка (live): курсор — в новую строку, в колонку начала выделения',
    headSelected(ins2.hostNode) === 'Ячейка 2×1',
    headSelected(ins2.hostNode) ?? 'выделения нет',
  );

  headKey(ins2.hostNode.querySelector('.table-editor'), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(ins2.state.data && ins2.state.data.rows === 4));
  await tick();

  // Курсор в ячейке 1×2 («Срок») — столбец встаёт слева от неё (п. 3.3 ТЗ)
  headMouseDown(headCellsOf(ins2.hostNode)[1]);
  await tick();
  ins2Col().click();
  await waitFor(() => Boolean(ins2.state.data && ins2.state.data.columns === 4));
  await tick();
  check(
    'вставка (live): «Колонка» добавляет столбец слева от активного (п. 3.3 ТЗ)',
    ins2.state.data.columns === 4 &&
      headTexts(ins2.state.data) ===
        'Шаг||Срок|Кто;Первый||1 день|Инженер;Второй||2 дня|Мастер;Третий||3 дня|Бригадир',
    headTexts(ins2.state.data),
  );
  check(
    'вставка (live): курсор остаётся на той же координате — это и есть новый пустой столбец',
    headSelected(ins2.hostNode) === 'Ячейка 1×2',
    headSelected(ins2.hostNode) ?? 'выделения нет',
  );

  headKey(ins2.hostNode.querySelector('.table-editor'), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(ins2.state.data && ins2.state.data.columns === 3));
  await tick();
  check(
    'вставка (live): Ctrl+Z убирает и новый столбец — таблица прежняя',
    ins2.state.data.columns === 3 &&
      headTexts(ins2.state.data) === headStart &&
      headCellsOf(ins2.hostNode).length === 12,
    headTexts(ins2.state.data),
  );

  ins2.rootNode.unmount();
  await tick();

  // Пустая таблица (rows: 0): «Строка» даёт первую строку, курсор — в 1×1
  const empty = await headMount(
    { columns: 3, rows: 0, headerRow: true, cells: [], merges: [] },
    'table-heads-empty',
  );
  check(
    'вставка (live): у пустой таблицы «Строка» активна, а сетки и заголовков нет',
    Boolean(empty.hostNode.querySelector('.table-editor__empty')) &&
      empty.hostNode.querySelectorAll('th.table-editor__head').length === 0 &&
      headButton(empty.hostNode, 'Добавить строку выше')?.disabled === false,
    JSON.stringify({
      empty: Boolean(empty.hostNode.querySelector('.table-editor__empty')),
      heads: empty.hostNode.querySelectorAll('th.table-editor__head').length,
    }),
  );

  headButton(empty.hostNode, 'Добавить строку выше').click();
  await waitFor(() => Boolean(empty.state.data && empty.state.data.rows === 1));
  await tick();
  check(
    'вставка (live): в пустую таблицу добавляется первая строка, курсор — в 1×1',
    empty.state.data.rows === 1 &&
      headTexts(empty.state.data) === '||' &&
      headSelected(empty.hostNode) === 'Ячейка 1×1' &&
      Boolean(empty.hostNode.querySelector('tbody th.table-editor__head--row')) &&
      Boolean(empty.hostNode.querySelector('thead th.table-editor__head--col')),
    headTexts(empty.state.data),
  );

  empty.rootNode.unmount();
  await tick();

  // Лимиты таблицы (30 строк, 6 колонок): кнопки вставки гаснут
  const limit = await headMount(
    {
      columns: 6,
      rows: 30,
      headerRow: true,
      cells: Array.from({ length: 30 }, () => Array.from({ length: 6 }, () => headCellDoc(''))),
      merges: [],
    },
    'table-heads-limit',
  );
  // Подсказка о размере — вторая на форме: первая принадлежит EditorField
  const limitHint =
    [...limit.hostNode.querySelectorAll('.content-field__hint')]
      .map((node) => node.textContent.trim())
      .find((text) => text.includes('не больше')) ?? '';
  check(
    'вставка (live): на пределе 30×6 кнопки «Строка» и «Колонка» выключены',
    headButton(limit.hostNode, 'Добавить строку выше')?.disabled === true &&
      headButton(limit.hostNode, 'Добавить столбец слева')?.disabled === true &&
      limitHint === '30 × 6 · не больше 30 строк и 6 колонок',
    limitHint || 'подсказки нет',
  );

  limit.rootNode.unmount();
  useTableSelectionStore.setState({ selection: null, handler: null });
  await tick();

  /* ----- Перетаскивание заголовков указателем ----- */

  const drag = await headMount(headGrid(), 'table-heads-drag');
  const dragGrid = () => drag.hostNode.querySelector('.table-editor');
  const dragRows = () => [...drag.hostNode.querySelectorAll('tbody tr')];
  const dragRowHead = (index) => drag.hostNode.querySelector(`tbody th[data-row="${index}"]`);
  const dragColHead = (index) => drag.hostNode.querySelector(`thead th[data-column="${index}"]`);
  const dragGhost = () => document.querySelector('.row-drag-ghost');
  const dragNotice = () => drag.hostNode.querySelector('.table-editor__notice')?.textContent.trim() ?? '';
  // Вежливая область для скринридера — рядом с сеткой, а не внутри неё
  const dragLive = () => drag.hostNode.querySelector('.visually-hidden[role="status"]');

  // Строки — по 50 px от 100 (центр i-й — rowCenter(i)), столбцы — по 120 px
  // от 100: середина j-го столбца 160 + j * 120
  stubRowRects(drag.hostNode, 'tbody tr');
  const colCenter = (index) => 160 + index * 120;
  [...drag.hostNode.querySelectorAll('thead th[data-column]')].forEach((cell, index) => {
    const left = 100 + index * 120;
    cell.getBoundingClientRect = () => {
      const rect = { top: 40, bottom: 70, left, right: left + 120, width: 120, height: 30, x: left, y: 40 };
      rect.toJSON = () => rect;
      return rect;
    };
  });

  // Строку 3 («Второй») ведут за номер: сдвиг на 5 px берёт её, сдвиг на 8 px
  // уже ищет место вставки, над строкой 2 оно «до» (первая половина строки)
  dragRowHead(2).dispatchEvent(pointerEvent('pointerdown', { x: 12, y: rowCenter(2), pointerId: 11 }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 12, y: rowCenter(2) + 8, pointerId: 11 }));
  await waitFor(() => Boolean(dragGhost()));
  // Классы строки и body ставит эффект после перерисовки — ждём кадр
  await tick();
  check(
    'перетаскивание (live): сдвиг берёт строку — призрак «Строка 3», подсветка и body.row-dragging',
    dragGhost()?.textContent === 'Строка 3' &&
      dragGhost()?.getAttribute('aria-hidden') === 'true' &&
      dragGhost()?.style.left === '12px' &&
      dragGhost()?.style.top === `${rowCenter(2) + 8}px` &&
      dragRows()[2].classList.contains('is-dragging') &&
      document.body.classList.contains('row-dragging'),
    `${dragGhost()?.textContent ?? 'призрака нет'} / ${dragRows()[2].className} / ${document.body.className}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: 12, y: 160, pointerId: 11 }));
  await tick();
  check(
    'перетаскивание (live): над строкой 2 — линия места вставки, призрак едет за указателем',
    dragRows()[1].classList.contains('is-drop-before') &&
      dragGhost()?.style.top === '160px' &&
      dragGhost()?.style.left === '12px',
    `${dragRows()[1].className} / ${dragGhost()?.style.top ?? 'призрака нет'}`,
  );

  document.dispatchEvent(pointerEvent('pointerup', { x: 12, y: 160, pointerId: 11 }));
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data).startsWith('Шаг|Срок|Кто;Второй')));
  await tick();
  check(
    'перетаскивание (live): бросок переставляет строки — «Второй» встаёт на место 2',
    headTexts(drag.state.data) ===
      'Шаг|Срок|Кто;Второй|2 дня|Мастер;Первый|1 день|Инженер;Третий|3 дня|Бригадир' &&
      drag.state.data.rows === 4,
    headTexts(drag.state.data),
  );
  check(
    'перетаскивание (live): после броска призрака нет, подсветка и body.row-dragging сняты',
    !dragGhost() &&
      !document.body.classList.contains('row-dragging') &&
      !dragGrid().querySelector('.is-dragging') &&
      !dragGrid().querySelector('.is-drop-before'),
    `${Boolean(dragGhost())} / ${document.body.className} / ${dragGrid().querySelectorAll('.is-dragging').length}`,
  );
  check(
    'перетаскивание (live): сообщение о перестановке и курсор в переставленной строке (п. 5 ТЗ)',
    dragNotice() === 'Строка 3 переставлена на место 2' &&
      dragGrid().querySelector('.is-selected')?.getAttribute('aria-label') === 'Ячейка 2×1',
    `${dragNotice() || 'сообщения нет'} / ${dragGrid().querySelector('.is-selected')?.getAttribute('aria-label') ?? 'выделения нет'}`,
  );

  headKey(dragGrid(), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data) === headStart));
  await tick();
  check(
    'перетаскивание (live): Ctrl+Z возвращает порядок строк одной операцией',
    headTexts(drag.state.data) === headStart,
    headTexts(drag.state.data),
  );

  // Столбец C ведут за букву влево: у столбца A линия «до» — бросок ставит C первым
  dragColHead(2).dispatchEvent(pointerEvent('pointerdown', { x: colCenter(2), y: 55, pointerId: 12 }));
  document.dispatchEvent(pointerEvent('pointermove', { x: colCenter(2) - 10, y: 55, pointerId: 12 }));
  await waitFor(() => Boolean(dragGhost()));
  check(
    'перетаскивание (live): столбец берётся за букву — призрак «Столбец C» и подсветка столбца',
    dragGhost()?.textContent === 'Столбец C' &&
      dragColHead(2).classList.contains('is-dragging') &&
      dragGrid().querySelectorAll('td.table-editor__cell.is-dragging').length === 4,
    `${dragGhost()?.textContent ?? 'призрака нет'} / ${dragGrid().querySelectorAll('td.is-dragging').length}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: 110, y: 55, pointerId: 12 }));
  await tick();
  check(
    'перетаскивание (live): слева от столбца A линия места вставки и у заголовка, и у ячеек',
    dragColHead(0).classList.contains('is-drop-before') &&
      dragGrid().querySelectorAll('td.table-editor__cell.is-drop-before').length === 4,
    dragColHead(0).className,
  );

  document.dispatchEvent(pointerEvent('pointerup', { x: 110, y: 55, pointerId: 12 }));
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data).startsWith('Кто|Шаг|Срок')));
  await tick();
  check(
    'перетаскивание (live): бросок переставляет столбцы — «C» встаёт первым',
    headTexts(drag.state.data) ===
      'Кто|Шаг|Срок;Инженер|Первый|1 день;Мастер|Второй|2 дня;Бригадир|Третий|3 дня' &&
      drag.state.data.columns === 3,
    headTexts(drag.state.data),
  );
  check(
    'перетаскивание (live): сообщение о столбце и курсор в переставленном столбце (п. 5 ТЗ)',
    dragNotice() === 'Столбец C переставлен на место 1' &&
      /^Ячейка \d+×1$/.test(dragGrid().querySelector('.is-selected')?.getAttribute('aria-label') ?? ''),
    `${dragNotice() || 'сообщения нет'} / ${dragGrid().querySelector('.is-selected')?.getAttribute('aria-label') ?? 'выделения нет'}`,
  );

  headKey(dragGrid(), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data) === headStart));
  await tick();
  check(
    'перетаскивание (live): Ctrl+Z возвращает порядок столбцов и текст ячеек',
    headTexts(drag.state.data) === headStart && drag.state.data.columns === 3,
    headTexts(drag.state.data),
  );

  /* ----- Доступность и клавиатура ----- */

  const headHintId = dragRowHead(0)?.getAttribute('aria-describedby') ?? null;
  const headHint = headHintId ? drag.hostNode.querySelector(`[id="${headHintId}"]`) : null;
  check(
    'заголовки (live): сетка — role="group" с подписью «Таблица 4×3»',
    dragGrid().getAttribute('role') === 'group' && dragGrid().getAttribute('aria-label') === 'Таблица 4×3',
    `${dragGrid().getAttribute('role')} / ${dragGrid().getAttribute('aria-label')}`,
  );
  check(
    'заголовки (live): подсказка о перестановке связана с заголовками через aria-describedby',
    Boolean(headHintId) &&
      headHint?.textContent.trim().startsWith('Заголовок строки или столбца в фокусе') === true &&
      dragColHead(0)?.getAttribute('aria-describedby') === headHintId &&
      dragRowHead(0)?.getAttribute('title')?.includes('Перетащите') === true &&
      dragColHead(0)?.getAttribute('title')?.includes('Перетащите') === true &&
      dragRowHead(0)?.getAttribute('tabindex') === '0',
    `${headHintId ?? 'нет aria-describedby'} / ${headHint?.textContent.trim().slice(0, 40) ?? 'нет подсказки'}`,
  );
  check(
    'заголовки (live): для программ чтения с экрана есть вежливая область role="status"',
    Boolean(dragLive()) && dragLive().getAttribute('aria-live') === 'polite',
    dragLive()?.outerHTML.slice(0, 60) ?? 'области нет',
  );

  // Пробел берёт строку 1, стрелки вниз ведут её без истории (предпросмотр),
  // Enter фиксирует перестановку и кладёт в историю один снимок «как было»
  dragRowHead(0).focus();
  headKey(dragRowHead(0), ' ');
  await tick();
  check(
    'клавиатура (live): пробел берёт строку — подсветка is-grabbed и подсказка в role="status"',
    dragRowHead(0)?.classList.contains('is-grabbed') === true &&
      dragLive()?.textContent.includes('Строка взята') === true &&
      document.activeElement === dragRowHead(0),
    `${dragRowHead(0)?.className} / ${dragLive()?.textContent ?? 'области нет'}`,
  );

  headKey(dragRowHead(0), 'ArrowDown');
  await tick();
  check(
    'клавиатура (live): стрелка вниз двигает строку сразу — порядок и «Позиция 2 из 4» (п. 4.1 ТЗ)',
    headTexts(drag.state.data).startsWith('Первый|1 день|Инженер;Шаг|Срок|Кто') &&
      dragRowHead(1)?.classList.contains('is-grabbed') === true &&
      dragLive()?.textContent === 'Позиция 2 из 4' &&
      document.activeElement === dragRowHead(1),
    `${dragLive()?.textContent ?? 'области нет'} / ${headTexts(drag.state.data)}`,
  );

  headKey(dragRowHead(1), 'ArrowDown');
  await tick();
  check(
    'клавиатура (live): второй шаг вниз — строка на позиции 3 из 4',
    headTexts(drag.state.data) ===
      'Первый|1 день|Инженер;Второй|2 дня|Мастер;Шаг|Срок|Кто;Третий|3 дня|Бригадир' &&
      dragLive()?.textContent === 'Позиция 3 из 4' &&
      dragRowHead(2)?.classList.contains('is-grabbed') === true,
    `${dragLive()?.textContent ?? 'области нет'} / ${headTexts(drag.state.data)}`,
  );

  headKey(dragRowHead(2), 'Enter');
  await tick();
  check(
    'клавиатура (live): Enter фиксирует перестановку — сообщение, фокус на месте, подсказка очищена',
    dragNotice() === 'Строка 1 переставлена на место 3' &&
      dragLive()?.textContent === '' &&
      dragRowHead(2)?.classList.contains('is-grabbed') === false &&
      document.activeElement === dragRowHead(2) &&
      headTexts(drag.state.data).startsWith('Первый|1 день|Инженер;Второй|2 дня|Мастер;Шаг|Срок|Кто'),
    `${dragNotice() || 'сообщения нет'} / ${dragLive()?.textContent ?? 'области нет'} / ${document.activeElement?.tagName}`,
  );

  headKey(dragGrid(), 'z', { ctrlKey: true });
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data) === headStart));
  await tick();
  check(
    'клавиатура (live): Ctrl+Z отменяет перестановку целиком, одним шагом истории',
    headTexts(drag.state.data) === headStart,
    headTexts(drag.state.data),
  );

  // Esc возвращает порядок, бывший до «взятия», и фокус на прежний заголовок
  dragRowHead(1).focus();
  headKey(dragRowHead(1), 'Enter');
  await tick();
  headKey(dragRowHead(1), 'ArrowUp');
  await tick();
  const escPreview = headTexts(drag.state.data);
  headKey(dragRowHead(0), 'Escape');
  await tick();
  check(
    'клавиатура (live): Esc возвращает порядок до «взятия» и фокус на прежнем заголовке',
    escPreview.startsWith('Первый|1 день|Инженер;Шаг') &&
      headTexts(drag.state.data) === headStart &&
      document.activeElement === dragRowHead(1) &&
      !dragGrid().querySelector('.is-grabbed'),
    `${escPreview} → ${headTexts(drag.state.data)} / ${document.activeElement?.tagName ?? 'фокуса нет'}`,
  );

  /* ----- Тач: долгое нажатие вместо сдвига ----- */

  // До долгого нажатия палец листает таблицу: сдвиг больше 10 px — это
  // прокрутка (п. 4.3 ТЗ), заголовок не берётся даже по прошествии 350 мс
  dragRowHead(1).dispatchEvent(
    pointerEvent('pointerdown', { x: 12, y: rowCenter(1), pointerId: 21, pointerType: 'touch' }),
  );
  await tick();
  document.dispatchEvent(
    pointerEvent('pointermove', { x: 12, y: rowCenter(1) + 14, pointerId: 21, pointerType: 'touch' }),
  );
  await new Promise((resolve) => setTimeout(resolve, 420));
  check(
    'тач (live): сдвиг больше 10 px до долгого нажатия — прокрутка, а не перестановка (п. 4.3 ТЗ)',
    !dragGhost() && !dragGrid().querySelector('.is-dragging') && headTexts(drag.state.data) === headStart,
    `${Boolean(dragGhost())} / ${headTexts(drag.state.data)}`,
  );

  // Долгое нажатие 350 мс берёт строку 2 без сдвига; дальше палец ведёт её так
  // же, как мышь
  dragRowHead(1).dispatchEvent(
    pointerEvent('pointerdown', { x: 12, y: rowCenter(1), pointerId: 22, pointerType: 'touch' }),
  );
  await tick();
  const pressBeforeLongPress = Boolean(dragGhost());
  await new Promise((resolve) => setTimeout(resolve, 420));
  await waitFor(() => Boolean(dragGhost()));
  check(
    'тач (live): долгое нажатие 350 мс берёт строку — призрак появляется без сдвига',
    !pressBeforeLongPress &&
      dragGhost()?.textContent === 'Строка 2' &&
      dragRows()[1].classList.contains('is-dragging'),
    `${pressBeforeLongPress} / ${dragGhost()?.textContent ?? 'призрака нет'}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: 12, y: 110, pointerId: 22, pointerType: 'touch' }));
  await tick();
  check(
    'тач (live): после «взятия» палец ведёт строку — линия места вставки над первой строкой',
    dragRows()[0].classList.contains('is-drop-before'),
    dragRows()[0].className,
  );

  document.dispatchEvent(pointerEvent('pointerup', { x: 12, y: 110, pointerId: 22, pointerType: 'touch' }));
  await waitFor(() => Boolean(drag.state.data && headTexts(drag.state.data).startsWith('Первый|1 день|Инженер;Шаг')));
  await tick();
  const touchMoved = 'Первый|1 день|Инженер;Шаг|Срок|Кто;Второй|2 дня|Мастер;Третий|3 дня|Бригадир';
  check(
    'тач (live): бросок пальцем переставляет строку — «Первый» встаёт первым, призрак снят',
    headTexts(drag.state.data) === touchMoved &&
      !dragGhost() &&
      !document.body.classList.contains('row-dragging'),
    headTexts(drag.state.data),
  );

  // Прерванный жест (pointercancel — телефон начал прокрутку) порядок не меняет
  dragRowHead(0).dispatchEvent(pointerEvent('pointerdown', { x: 12, y: rowCenter(0), pointerId: 23 }));
  document.dispatchEvent(pointerEvent('pointermove', { x: 12, y: rowCenter(0) + 10, pointerId: 23 }));
  await waitFor(() => Boolean(dragGhost()));
  document.dispatchEvent(pointerEvent('pointercancel', { x: 12, y: rowCenter(0) + 10, pointerId: 23 }));
  await tick();
  check(
    'перетаскивание (live): pointercancel отменяет бросок — порядок прежний, призрак и подсветка сняты',
    !dragGhost() &&
      !document.body.classList.contains('row-dragging') &&
      !dragGrid().querySelector('.is-dragging') &&
      headTexts(drag.state.data) === touchMoved,
    `${Boolean(dragGhost())} / ${headTexts(drag.state.data)}`,
  );

  drag.rootNode.unmount();
  useTableSelectionStore.setState({ selection: null, handler: null });
  await tick();

  /* ----- Нажатие на заголовок: весь столбец или вся строка ----- */

  // Как в Google Таблицах: нажал на букву B — выделился весь столбец B (и его
  // буква подсвечена), нажал на номер строки — выделилась вся строка. С этим
  // выделением работают счётчик и панель инструментов
  const pick = await headMount(headGrid(), 'table-heads-select');
  const pickGrid = () => pick.hostNode.querySelector('.table-editor');
  const pickColHead = (index) => pick.hostNode.querySelector(`thead th[data-column="${index}"]`);
  const pickRowHead = (index) => pick.hostNode.querySelector(`tbody th[data-row="${index}"]`);
  const pickCells = () => [...pick.hostNode.querySelectorAll('td.table-editor__cell')];
  const pickSelected = () =>
    pickCells()
      .filter((node) => node.classList.contains('is-selected'))
      .map((node) => node.getAttribute('aria-label'))
      .join(',');
  const pickCounter = () => pick.hostNode.querySelector('.table-editor__counter')?.textContent.trim() ?? '';

  pickColHead(1).dispatchEvent(pointerEvent('pointerdown', { x: colCenter(1), y: 55, pointerId: 41 }));
  await tick();
  check(
    'заголовок (live): нажатие на букву B выделяет весь столбец B, буква подсвечена',
    pickSelected() === 'Ячейка 1×2,Ячейка 2×2,Ячейка 3×2,Ячейка 4×2' &&
      pickColHead(1).classList.contains('is-active') === true &&
      pickColHead(0).classList.contains('is-active') === false &&
      pickCounter() === 'Выбрано 4 ячейки',
    `${pickSelected() || 'выделения нет'} / ${pickColHead(1).className} / ${pickCounter() || 'счётчика нет'}`,
  );
  document.dispatchEvent(pointerEvent('pointerup', { x: colCenter(1), y: 55, pointerId: 41 }));
  await tick();

  pickRowHead(2).dispatchEvent(pointerEvent('pointerdown', { x: 12, y: rowCenter(2), pointerId: 42 }));
  await tick();
  check(
    'заголовок (live): нажатие на номер строки выделяет всю строку, номер подсвечен',
    pickSelected() === 'Ячейка 3×1,Ячейка 3×2,Ячейка 3×3' &&
      pickRowHead(2).classList.contains('is-active') === true &&
      pickRowHead(0).classList.contains('is-active') === false &&
      pickCounter() === 'Выбрано 3 ячейки',
    `${pickSelected() || 'выделения нет'} / ${pickRowHead(2).className} / ${pickCounter() || 'счётчика нет'}`,
  );
  document.dispatchEvent(pointerEvent('pointerup', { x: 12, y: rowCenter(2), pointerId: 42 }));
  await tick();

  // По ТЗ заголовок не тянется, пока ячейка открыта (курсор в Tiptap), но
  // нажатие на заголовок и есть выход из ячейки: она закрывается, столбец
  // выделяется — и в этом же нажатии его уже можно тащить. jsdom не знает
  // раскладки: ProseMirror просит у узлов прямоугольники символов
  // (getClientRects), когда открытая ячейка ставит курсор в конец, — без них
  // его scrollIntoView падает. Даём ему ненулевой прямоугольник
  if (!dom.window.Node.prototype.getClientRects) {
    const box = { top: 0, left: 0, bottom: 1, right: 1, width: 1, height: 1, x: 0, y: 0 };
    dom.window.Node.prototype.getClientRects = () => [{ ...box }];
  }
  headMouseDown(pickCells()[1]);
  pickGrid().dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
  await waitFor(() => Boolean(pick.hostNode.querySelector('td.table-editor__cell.is-editing')));
  const cellWasOpen = Boolean(pick.hostNode.querySelector('td.table-editor__cell.is-editing'));

  stubRowRects(pick.hostNode, 'tbody tr');
  [...pick.hostNode.querySelectorAll('thead th[data-column]')].forEach((cell, index) => {
    const left = 100 + index * 120;
    cell.getBoundingClientRect = () => {
      const rect = { top: 40, bottom: 70, left, right: left + 120, width: 120, height: 30, x: left, y: 40 };
      rect.toJSON = () => rect;
      return rect;
    };
  });

  pickColHead(0).dispatchEvent(pointerEvent('pointerdown', { x: colCenter(0), y: 55, pointerId: 43 }));
  await tick();
  document.dispatchEvent(pointerEvent('pointermove', { x: colCenter(0) + 8, y: 55, pointerId: 43 }));
  await waitFor(() => Boolean(document.querySelector('.row-drag-ghost')));
  check(
    'заголовок (live): нажатие на заголовок закрывает открытую ячейку и тем же нажатием берёт столбец',
    cellWasOpen &&
      !pick.hostNode.querySelector('td.table-editor__cell.is-editing') &&
      document.querySelector('.row-drag-ghost')?.textContent === 'Столбец A' &&
      pickSelected() === 'Ячейка 1×1,Ячейка 2×1,Ячейка 3×1,Ячейка 4×1',
    `${cellWasOpen} / ${document.querySelector('.row-drag-ghost')?.textContent ?? 'призрака нет'} / ${pickSelected()}`,
  );
  document.dispatchEvent(pointerEvent('pointermove', { x: colCenter(1), y: 55, pointerId: 43 }));
  await tick();
  document.dispatchEvent(pointerEvent('pointerup', { x: colCenter(1), y: 55, pointerId: 43 }));
  await waitFor(() => Boolean(pick.state.data && headTexts(pick.state.data).startsWith('Срок|Шаг|Кто')));
  await tick();
  check(
    'заголовок (live): бросок этого же нажатия переставляет столбец A на место 2',
    headTexts(pick.state.data) ===
      'Срок|Шаг|Кто;1 день|Первый|Инженер;2 дня|Второй|Мастер;3 дня|Третий|Бригадир',
    headTexts(pick.state.data),
  );

  pick.rootNode.unmount();
  useTableSelectionStore.setState({ selection: null, handler: null });
  await tick();

  /* ----- Блок (карточка) не перетаскивается из таблицы ----- */

  // Фрагмент в ContentGrid — карточка с draggable: родной drag с заголовка
  // увозил бы всю таблицу вместо перестановки столбца (Chromium шлёт
  // pointercancel — и жест столбца умирает, не начавшись). Монтируем редактор
  // внутрь такого же перетаскиваемого предка
  const block = await headMount(headGrid(), 'table-heads-block', true);
  const blockColHead = (index) => block.hostNode.querySelector(`thead th[data-column="${index}"]`);
  const blockGhost = () => document.querySelector('.row-drag-ghost');

  stubRowRects(block.hostNode, 'tbody tr');
  [...block.hostNode.querySelectorAll('thead th[data-column]')].forEach((cell, index) => {
    const left = 100 + index * 120;
    cell.getBoundingClientRect = () => {
      const rect = { top: 40, bottom: 70, left, right: left + 120, width: 120, height: 30, x: left, y: 40 };
      rect.toJSON = () => rect;
      return rect;
    };
  });

  blockColHead(2).dispatchEvent(pointerEvent('pointerdown', { x: colCenter(2), y: 55, pointerId: 51 }));
  await tick();
  check(
    'блок (live): пока кнопка нажата на букве C, карточка не тянется родным drag',
    block.card.draggable === false,
    `draggable=${block.card.draggable}`,
  );

  // Даже если браузер всё же начнёт родной drag блока (dragstart приходит на
  // карточку, а не на заголовок), перехват на документе его гасит: призрак
  // блока не мелькнёт, а жест столбца не умрёт от pointercancel
  const blockedDrag = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
  block.card.dispatchEvent(blockedDrag);
  await tick();
  check(
    'блок (live): dragstart из таблицы погашен на перехвате',
    blockedDrag.defaultPrevented === true,
    `defaultPrevented=${blockedDrag.defaultPrevented}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: colCenter(2) - 10, y: 55, pointerId: 51 }));
  await waitFor(() => Boolean(blockGhost()));
  // Подсветку столбца ставит перерисовка после взятия — ждём кадр
  await tick();
  check(
    'блок (live): из того же нажатия столбец C спокойно берётся — призрак и подсветка столбца',
    blockGhost()?.textContent === 'Столбец C' &&
      block.hostNode.querySelectorAll('td.table-editor__cell.is-dragging').length === 4,
    `${blockGhost()?.textContent ?? 'призрака нет'} / ${block.hostNode.querySelectorAll('td.is-dragging').length}`,
  );

  document.dispatchEvent(pointerEvent('pointermove', { x: 110, y: 55, pointerId: 51 }));
  await tick();
  document.dispatchEvent(pointerEvent('pointerup', { x: 110, y: 55, pointerId: 51 }));
  await waitFor(() => Boolean(block.state.data && headTexts(block.state.data).startsWith('Кто|Шаг|Срок')));
  await tick();
  check(
    'блок (live): столбец C встаёт первым — таблица на месте, блок не уехал',
    blockGhost() === null &&
      headTexts(block.state.data) ===
        'Кто|Шаг|Срок;Инженер|Первый|1 день;Мастер|Второй|2 дня;Бригадир|Третий|3 дня',
    headTexts(block.state.data),
  );
  check(
    'блок (live): после отпускания кнопки карточку снова можно тащить',
    block.card.draggable === true,
    `draggable=${block.card.draggable}`,
  );

  // С шапки карточки (вне таблицы) блок по-прежнему перетаскивается: гасим
  // родной drag только из таблицы
  const cardDrag = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
  block.card.dispatchEvent(cardDrag);
  check(
    'блок (live): dragstart с шапки карточки не погашен — блок тащится как раньше',
    cardDrag.defaultPrevented === false,
    `defaultPrevented=${cardDrag.defaultPrevented}`,
  );

  // Правая кнопка мыши родного drag не начинает: её контекстное меню не должно
  // оставлять карточку без перетаскивания
  blockColHead(0).dispatchEvent(pointerEvent('pointerdown', { x: colCenter(0), y: 55, pointerId: 52, button: 2 }));
  await tick();
  const rightButtonDraggable = block.card.draggable;
  document.dispatchEvent(pointerEvent('pointerup', { x: colCenter(0), y: 55, pointerId: 52, button: 2 }));
  await tick();
  check(
    'блок (live): нажатие правой кнопкой не выключает drag карточки',
    rightButtonDraggable === true && block.card.draggable === true,
    `во время нажатия draggable=${rightButtonDraggable}, после=${block.card.draggable}`,
  );

  block.rootNode.unmount();
  block.card.remove();
  useTableSelectionStore.setState({ selection: null, handler: null });
  await tick();
} finally {
  await vite.close();
}

const failed = results.filter((item) => !item.ok);
for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

await writeFile(
  fileURLToPath(new URL('../editor-check.json', import.meta.url)),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
