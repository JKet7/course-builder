import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { buildCellExtensions, EMPTY_DOC } from '../../editor/TiptapEditor.jsx';
import { useTextBorderTarget } from '../../editor/useTextBorderTarget.js';
import { useTextFillTarget } from '../../editor/useTextFillTarget.js';
import { applyPendingMarks, pendingMarksOf } from '../../../utils/cellCommands.js';
import { useEditorStore } from '../../../store/editorStore.js';

/** Сквозной счётчик ячеек: по нему сторы заливки и рамки отличают места. */
let cellCounter = 0;

/**
 * Редактор одной ячейки таблицы (Tiptap).
 *
 * Ячейка — такой же документ, как фрагмент «Текст», поэтому в ней работают
 * жирный, курсив, цвет, размер, списки, ссылки и примечания. Редактор
 * смонтирован только у той ячейки, которую сейчас правят: 30×6 настоящих
 * ProseMirror-редакторов на таблицу — это лишние тормоза, а статичную ячейку
 * рисует ContentRenderer.
 *
 * Панель инструментов одна на блок и работает с активным редактором, поэтому
 * при фокусе ячейка сообщает о себе и в store, и родителю (onActivate) — так же
 * делает TiptapEditor.
 */
export default function CellEditor({
  value,
  noteOffset = 0,
  label = 'Текст ячейки',
  onChange,
  onActivate,
  onKeyDown,
  onFillFallback,
  onBorderFallback,
}) {
  // Колбэки держим в ref: useEditor запоминает обработчики при создании,
  // иначе каждый ввод уходил бы в устаревшую копию data родителя.
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  // Документ на момент открытия ячейки: useEditor запоминает content один раз
  const valueRef = useRef(value);
  valueRef.current = value;

  const editor = useEditor({
    extensions: buildCellExtensions('Текст ячейки…', noteOffset),
    content: value ?? EMPTY_DOC,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'tiptap tiptap--cell',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
      },
    },
    onUpdate: ({ editor: instance }) => changeRef.current?.(instance.getJSON()),
  });

  // Ячейка — тоже rich-text поле: заливка красит выделенный текст (п. 1.3 ТЗ).
  // Без выделения слов заливка относится к самой ячейке (п. 4.6 ТЗ): метка fill
  // ставится только выделенным словам, а курсор в ячейке возвращает её фон.
  const fillToken = useRef(`cell-field-${(cellCounter += 1)}`).current;
  useTextFillTarget(editor, fillToken, { needsSelection: true, fallback: onFillFallback });

  // Ячейка — тоже rich-text поле: рамка обводит выделенные слова (п. 4.1 ТЗ),
  // как в «Тексте». Без выделения слов рамка относится ко всей таблице
  // (п. 4.2 ТЗ): отдельная ячейка или диапазон ячеек рамкой не обводятся —
  // метка border на схлопнутом курсоре ничего не обводит, поэтому место
  // возвращает таблице её цель (onBorderFallback, как onFillFallback у заливки)
  const borderToken = useRef(`cell-border-field-${(cellCounter += 1)}`).current;
  useTextBorderTarget(editor, borderToken, { needsSelection: true, fallback: onBorderFallback });

  const setActiveEditor = useEditorStore((state) => state.setActiveEditor);
  const releaseEditor = useEditorStore((state) => state.releaseEditor);

  // Колбэк держим в ref: иначе эффект пересоздаётся на каждый рендер родителя
  const activateRef = useRef(onActivate);
  activateRef.current = onActivate;

  useEffect(() => {
    if (!editor) return undefined;

    const handleFocus = () => {
      setActiveEditor(editor);
      activateRef.current?.(editor);
    };

    editor.on('focus', handleFocus);

    return () => {
      editor.off('focus', handleFocus);
      releaseEditor(editor);
    };
  }, [editor, setActiveEditor, releaseEditor]);

  // Клик по ячейке сразу ставит курсор: ввод начинается без второго клика.
  // Метки, «повисшие» на пустой ячейке после общей команды (ТЗ «Общее
  // редактирование нескольких ячеек таблицы», п. 3), навешиваем сразу: текст,
  // набранный в ячейке, получит это форматирование.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.commands.focus('end');
    applyPendingMarks(editor, pendingMarksOf(valueRef.current));
  }, [editor]);

  // Документ ячейки изменился снаружи — общая команда панели по выделенным
  // ячейкам (п. 3, 6 ТЗ): показываем новый текст и метки в открытом редакторе,
  // иначе он остался бы со старым содержимым и затёр бы команду при наборе.
  // Свои же правки (onUpdate) приходят сюда тем же документом — их пропускаем.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !value) return;
    if (JSON.stringify(editor.getJSON()) === JSON.stringify(value)) return;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  // Номера примечаний сквозные по слайду: offset уточняется, когда в соседних
  // ячейках появились примечания. Пустая транзакция перерисовывает декорации.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const storage = editor.storage.inlineNoteNumbering;
    const offset = Math.max(0, Number(noteOffset) || 0);
    if (!storage || storage.offset === offset) return;

    storage.offset = offset;
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [editor, noteOffset]);

  const handleKeyDown = (event) => {
    // Tab внутри списка — вложенность пункта (как в «Тексте»), иначе — переход
    if (event.key === 'Tab' && editor?.isActive('listItem')) return;
    onKeyDown?.(event);
  };

  return (
    <div className="table-editor__editor" onKeyDown={handleKeyDown}>
      <EditorContent editor={editor} />
    </div>
  );
}
