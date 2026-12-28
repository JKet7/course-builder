import { Editor } from '@tiptap/core';
import { buildCellExtensions, EMPTY_DOC } from '../components/editor/TiptapEditor.jsx';
import { PENDING_MARKS_ATTR } from '../components/editor/extensions/pendingMarks.js';
import { createListId, normalizeListLevels } from './listNumbering.js';
import { linkToMarkAttrs } from './links.js';
import { createNoteId, normalizeNoteText } from './notes.js';
import { docToPlainText, keyCell, normalizeCell, normalizeKeys, setCellDoc } from './table.js';

/**
 * Команды панели инструментов по документу ячейки (ТЗ «Общее редактирование
 * нескольких ячеек таблицы», п. 3, 6).
 *
 * Ячейка таблицы — обычный Tiptap-документ, поэтому команды панели выполняются
 * над ним как над текстом, в котором выделено всё содержимое сразу: жирный,
 * курсив, подчёркивание, зачёркивание, моноширинный, цвет и выделение цветом,
 * шрифт и размер, стиль абзаца, выравнивание каждого абзаца, списки, отступы и
 * очистка формата. Команды идут через служебный редактор Tiptap (вне экрана):
 * так используется ровно тот же набор расширений, что и в редакторе ячейки, и
 * результат совпадает с правкой вручную.
 *
 * Пустая ячейка: применять метку не к чему, поэтому метка «повисает» — её
 * список хранится в атрибуте абзаца pendingMarks (расширение PendingMarks), а
 * когда в ячейке появляется текст, редактор ячейки навешивает эти метки
 * (applyPendingMarks). Исключение — выравнивание, стиль абзаца, списки и
 * отступы: это не метки, они применяются к абзацам даже пустой ячейки.
 *
 * Функции чистые: документ и data таблицы не меняются, возвращаются новые
 * объекты (или null / тот же объект, если команда ничего не изменила).
 */

/** Имена команд, которые понимает applyCellCommand (их же зовёт панель). */
export const CELL_COMMAND = {
  BOLD: 'bold',
  ITALIC: 'italic',
  UNDERLINE: 'underline',
  STRIKE: 'strike',
  CODE: 'code',
  HIGHLIGHT: 'highlight',
  COLOR: 'color',
  FONT_FAMILY: 'fontFamily',
  FONT_SIZE: 'fontSize',
  BLOCK: 'block',
  ALIGN: 'align',
  LIST: 'list',
  INDENT: 'indent',
  OUTDENT: 'outdent',
  LINK: 'link',
  UNLINK: 'unlink',
  NOTE: 'note',
  LIST_LEVELS: 'listLevels',
  CLEAR: 'clear',
};

/** Типы списков в документе (расширения MultiLevelBulletList/MultiLevelOrderedList). */
const LIST_TYPES = ['bulletList', 'orderedList'];

/* --------------------------------------------------- служебный редактор Tiptap */

/** Служебный редактор: элемента нет в документе, он нужен только для команд. */
let scratch = null;

function scratchEditor() {
  if (scratch && !scratch.isDestroyed) return scratch;

  scratch = new Editor({
    element: document.createElement('div'),
    extensions: buildCellExtensions('', 0),
    content: EMPTY_DOC,
    editable: false,
  });

  return scratch;
}

/**
 * Прогнать команду по документу ячейки в служебном редакторе.
 * Возвращает новый документ или null, если документ не изменился.
 */
function runOnDoc(doc, run) {
  const editor = scratchEditor();
  editor.commands.setContent(doc, { emitUpdate: false });

  const before = JSON.stringify(editor.getJSON());
  run(editor);
  const after = editor.getJSON();

  return JSON.stringify(after) === before ? null : after;
}

/* --------------------------------------------------------- «повисшие» метки */

/** Пустая ячейка: в документе нет ни одного символа. */
export function isBlankCell(doc) {
  return docToPlainText(doc) === '';
}

/** «Повисшие» метки ячейки: список меток ProseMirror или []. */
export function pendingMarksOf(doc) {
  const paragraph = (doc?.content ?? []).find((node) => node?.type === 'paragraph');
  const marks = paragraph?.attrs?.[PENDING_MARKS_ATTR];

  return Array.isArray(marks) ? marks : [];
}

/**
 * Документ с «повисшими» метками на абзацах ячейки.
 * Пустой список меток убирает атрибут совсем — документ остаётся чистым.
 */
function withPendingMarks(doc, marks) {
  const content = Array.isArray(doc?.content) && doc.content.length > 0 ? doc.content : EMPTY_DOC.content;
  const list = Array.isArray(marks) && marks.length > 0 ? marks : null;

  return {
    ...doc,
    type: 'doc',
    content: content.map((node) => {
      if (node?.type !== 'paragraph') return node;

      const attrs = { ...(node.attrs ?? {}) };
      if (list) attrs[PENDING_MARKS_ATTR] = list;
      else delete attrs[PENDING_MARKS_ATTR];

      const next = { ...node };
      if (Object.keys(attrs).length > 0) next.attrs = attrs;
      else delete next.attrs;

      return next;
    }),
  };
}

/** Метка textStyle одна на абзац: цвет, шрифт и размер живут в её attrs. */
function withTextStyle(pending, patch) {
  const rest = pending.filter((mark) => mark.type !== 'textStyle');
  const current = pending.find((mark) => mark.type === 'textStyle')?.attrs ?? {};
  const attrs = { ...current, ...patch };

  for (const key of Object.keys(attrs)) {
    if (!attrs[key]) delete attrs[key];
  }

  return Object.keys(attrs).length > 0 ? [...rest, { type: 'textStyle', attrs }] : rest;
}

/** Цвет из значения команды: строка или { color }. */
function colorOf(payload) {
  if (typeof payload === 'string') return payload;
  return payload?.color ?? '';
}

/** Гарнитура из значения команды: строка или { fontFamily }. */
function familyOf(payload) {
  if (typeof payload === 'string') return payload;
  return payload?.fontFamily ?? '';
}

/** Размер шрифта в пунктах: число, «16» или «16pt» (0 — значение не задано). */
function sizeOf(payload) {
  const raw = typeof payload === 'object' && payload !== null ? payload.fontSize : payload;
  const value = Number.parseInt(String(raw ?? ''), 10);

  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Метки, которые «повиснут» на пустой ячейке после команды.
 * null — команда не про метки: её выполняет Tiptap (выравнивание, списки…).
 */
function pendingAfter(pending, command, payload) {
  switch (command) {
    case CELL_COMMAND.BOLD:
    case CELL_COMMAND.ITALIC:
    case CELL_COMMAND.UNDERLINE:
    case CELL_COMMAND.STRIKE:
    case CELL_COMMAND.CODE: {
      // Метка-переключатель: второй раз та же команда снимает метку
      return pending.some((mark) => mark.type === command)
        ? pending.filter((mark) => mark.type !== command)
        : [...pending, { type: command }];
    }

    case CELL_COMMAND.HIGHLIGHT: {
      const color = colorOf(payload);
      const rest = pending.filter((mark) => mark.type !== 'highlight');
      return color ? [...rest, { type: 'highlight', attrs: { color } }] : rest;
    }

    case CELL_COMMAND.COLOR:
      return withTextStyle(pending, { color: colorOf(payload) });

    case CELL_COMMAND.FONT_FAMILY:
      return withTextStyle(pending, { fontFamily: familyOf(payload) });

    case CELL_COMMAND.FONT_SIZE: {
      const size = sizeOf(payload);
      return withTextStyle(pending, { fontSize: size > 0 ? `${size}pt` : '' });
    }

    case CELL_COMMAND.CLEAR:
      return [];

    default:
      return null;
  }
}

/**
 * Навесить «повисшие» метки на редактор ячейки: текст, набранный следом,
 * сразу получит это форматирование (п. 3 ТЗ). Возвращает true, если метки есть.
 */
export function applyPendingMarks(editor, marks) {
  if (!editor || editor.isDestroyed) return false;

  let set = [];

  for (const item of Array.isArray(marks) ? marks : []) {
    const type = editor.schema.marks[item?.type];
    if (!type) continue;
    set = type.create(item.attrs ?? null).addToSet(set);
  }

  if (set.length === 0) return false;

  editor.view.dispatch(editor.state.tr.setStoredMarks(set));
  return true;
}

/* --------------------------------------------- команды в служебном редакторе */

/**
 * Пункты списков в порядке документа: позиция курсора (внутри первого абзаца
 * пункта — в самом пункте текста нет) и уровень вложенности.
 */
function listItems(doc) {
  const items = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== 'listItem') return true;

    const start = pos + 1;
    let position = start;

    node.descendants((child, childOffset) => {
      if (!child.isTextblock) return true;
      position = start + childOffset + 1;
      return false;
    });

    // Уровень считаем по курсору внутри пункта: сам пункт — его предок
    const $cursor = doc.resolve(position);
    let depth = 0;
    for (let level = 1; level <= $cursor.depth; level += 1) {
      if ($cursor.node(level).type.name === 'listItem') depth += 1;
    }

    items.push({ position, depth });
    return true;
  });

  return items;
}

/**
 * Отступ (п. 3 ТЗ: отступы применяются к содержимому каждой ячейки): каждый
 * пункт с предыдущим соседом уходит на уровень глубже.
 * Команда списка работает по пункту под курсором, поэтому курсор переносим в
 * каждый пункт по порядку документа. Сдвиг меняет позиции следующих пунктов,
 * но не их порядок и не их число — список пунктов просто считаем заново.
 */
function indentItems(editor) {
  const total = listItems(editor.state.doc).length;

  for (let index = 0; index < total; index += 1) {
    const item = listItems(editor.state.doc)[index];
    if (!item) return;

    editor.commands.setTextSelection(item.position);
    editor.chain().sinkListItem('listItem').run();
  }
}

/**
 * Вывести из отступа: пункты возвращаются на верхний уровень списка. За шаг
 * поднимается один пункт — самый глубокий, а среди равных последний: иначе
 * подъём пункта из середины списка оставил бы следующие пункты под ним и
 * порядок пунктов перепутался бы. Каждый шаг начинается с пересчёта позиций:
 * подъём сдвигает всё, что идёт следом.
 */
function outdentItems(editor) {
  for (let pass = 0; pass < 1000; pass += 1) {
    const nested = listItems(editor.state.doc).filter((item) => item.depth > 1);
    if (nested.length === 0) return;

    const deepest = Math.max(...nested.map((item) => item.depth));
    const target = nested.filter((entry) => entry.depth === deepest).pop();

    editor.commands.setTextSelection(target.position);
    if (!editor.chain().liftListItem('listItem').run()) return;
  }
}

/** Списки ячейки получают listId: нумерация списков независима (Правка 4). */
function ensureListIds(editor) {
  let tr = editor.state.tr;
  let changed = false;

  editor.state.doc.forEach((node, offset) => {
    if (!LIST_TYPES.includes(node.type.name) || node.attrs.listId) return;
    tr = tr.setNodeMarkup(offset, undefined, { ...node.attrs, listId: createListId() });
    changed = true;
  });

  if (changed) editor.view.dispatch(tr);
  return changed;
}

/**
 * Стиль абзаца: абзацы ячейки становятся заголовком нужного уровня или снова
 * обычными абзацами; выравнивание каждого абзаца сохраняется. Выделение не
 * используется: команда Tiptap с выделением всего документа дописывает в конец
 * пустой абзац, а в ячейке это лишняя строка.
 */
function setBlockStyle(editor, level) {
  const type = level ? editor.schema.nodes.heading : editor.schema.nodes.paragraph;
  if (!type) return;

  let tr = editor.state.tr;
  let changed = false;

  editor.state.doc.forEach((node, offset) => {
    if (!node.isTextblock) return;

    const attrs = { ...node.attrs };
    if (level) attrs.level = level;
    else delete attrs.level;

    if (node.hasMarkup(type, attrs)) return;

    tr = tr.setNodeMarkup(offset, type, attrs, node.marks);
    changed = true;
  });

  if (changed) editor.view.dispatch(tr);
}

/**
 * Настройки уровней многоуровневого списка (Правка 4): в общей команде их
 * получает каждый список ячейки — под курсором одного списка не выбрать, а
 * «Применить» в окне настроек должно работать для всех выделенных ячеек.
 */
function setListLevels(editor, levels) {
  const next = normalizeListLevels(levels);

  let tr = editor.state.tr;
  let changed = false;

  editor.state.doc.forEach((node, offset) => {
    if (!LIST_TYPES.includes(node.type.name)) return;

    const attrs = {
      ...node.attrs,
      listId: node.attrs.listId ?? createListId(),
      levels: next,
    };

    if (JSON.stringify(node.attrs.levels) === JSON.stringify(next) && node.attrs.listId) return;

    tr = tr.setNodeMarkup(offset, undefined, attrs);
    changed = true;
  });

  if (changed) editor.view.dispatch(tr);
}

/** Выполнить команду над всем содержимым ячейки (выделено целиком). */
function runInEditor(editor, command, payload) {
  const all = () => editor.chain().selectAll();

  switch (command) {
    case CELL_COMMAND.BOLD:
      all().toggleBold().run();
      return;
    case CELL_COMMAND.ITALIC:
      all().toggleItalic().run();
      return;
    case CELL_COMMAND.UNDERLINE:
      all().toggleUnderline().run();
      return;
    case CELL_COMMAND.STRIKE:
      all().toggleStrike().run();
      return;
    case CELL_COMMAND.CODE:
      all().toggleCode().run();
      return;

    case CELL_COMMAND.HIGHLIGHT: {
      const color = colorOf(payload);
      if (color) all().setHighlight({ color }).run();
      else all().unsetHighlight().run();
      return;
    }

    case CELL_COMMAND.COLOR: {
      const color = colorOf(payload);
      if (color) all().setColor(color).run();
      else all().unsetColor().run();
      return;
    }

    case CELL_COMMAND.FONT_FAMILY:
      all().setMark('textStyle', { fontFamily: familyOf(payload) || null }).run();
      return;

    case CELL_COMMAND.FONT_SIZE: {
      const size = sizeOf(payload);
      if (size > 0) all().setMark('textStyle', { fontSize: `${size}pt` }).run();
      return;
    }

    case CELL_COMMAND.CLEAR:
      // Как кнопка «Очистить формат»: снять метки и вернуть обычные абзацы
      all().unsetAllMarks().clearNodes().run();
      return;

    case CELL_COMMAND.BLOCK: {
      const level = Number((typeof payload === 'object' && payload !== null ? payload.level : payload) ?? 0);
      if (level >= 0 && level <= 3) setBlockStyle(editor, level);
      return;
    }

    case CELL_COMMAND.ALIGN: {
      const align = typeof payload === 'string' ? payload : payload?.align;
      if (align) all().setTextAlign(align).run();
      return;
    }

    case CELL_COMMAND.LIST: {
      const kind = typeof payload === 'string' ? payload : payload?.list;
      if (kind === 'bullet') all().toggleBulletList().run();
      else if (kind === 'ordered') all().toggleOrderedList().run();
      else return;
      ensureListIds(editor);
      return;
    }

    case CELL_COMMAND.INDENT:
      indentItems(editor);
      return;

    case CELL_COMMAND.OUTDENT:
      outdentItems(editor);
      return;

    case CELL_COMMAND.LINK: {
      // Ссылка — на весь текст ячейки: подпись ссылки из диалога не переносим,
      // иначе во всех ячейках оказался бы один и тот же текст (п. 3 ТЗ)
      const link = typeof payload === 'object' && payload !== null ? payload.link ?? payload : null;
      if (!link?.href) return;
      all().setLink(linkToMarkAttrs(link)).run();
      return;
    }

    case CELL_COMMAND.UNLINK:
      all().unsetLink().run();
      return;

    case CELL_COMMAND.NOTE: {
      // Примечание — к тексту ячейки целиком; у каждой ячейки свой номер
      const text = normalizeNoteText(typeof payload === 'string' ? payload : payload?.text);
      if (!text) return;
      all().setMark('inlineNote', { noteId: createNoteId(), text }).run();
      return;
    }

    case CELL_COMMAND.LIST_LEVELS:
      setListLevels(editor, typeof payload === 'object' && payload !== null ? payload.levels : payload);
      return;

    default:
  }
}

/* ------------------------------------------------------------------- API */

/**
 * Применить команду панели к документу одной ячейки (п. 3, 6 ТЗ).
 * Возвращает новый документ или null, если команда ничего не изменила.
 */
export function applyCellCommand(doc, command, payload) {
  const cell = normalizeCell(doc);

  // Пустая ячейка: текста нет — метка «повисает» и ждёт набора (п. 3 ТЗ)
  if (isBlankCell(cell)) {
    const current = pendingMarksOf(cell);
    const pending = pendingAfter(current, command, payload);

    if (pending) {
      if (JSON.stringify(pending) === JSON.stringify(current)) return null;
      return withPendingMarks(cell, pending);
    }
  }

  return runOnDoc(cell, (editor) => runInEditor(editor, command, payload));
}

/**
 * Применить команду ко всем выделенным ячейкам таблицы (п. 3, 6 ТЗ).
 * Ключи — набор «row:col» (прямоугольник уже развёрнут в набор, объединённая
 * ячейка в наборе одна — её верхняя левая). Возвращает новое data таблицы или
 * то же самое, если ни одна ячейка не изменилась.
 */
export function applyCellsCommand(data, keys, command, payload) {
  const anchors = normalizeKeys(data?.merges, keys);
  if (anchors.length === 0) return data;

  let next = data;

  for (const key of anchors) {
    const cell = keyCell(key);
    if (!cell) continue;

    const doc = next.cells?.[cell.row]?.[cell.col];
    if (!doc) continue;

    const applied = applyCellCommand(doc, command, payload);
    if (applied) next = setCellDoc(next, cell.row, cell.col, applied);
  }

  return next;
}
