import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Placeholder from '@tiptap/extension-placeholder';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { CourseLink } from './extensions/courseLink.js';
import { InlineNote, InlineNoteNumbering } from './extensions/inlineNote.js';
import {
  ListNumbering,
  MultiLevelBulletList,
  MultiLevelOrderedList,
} from './extensions/multiLevelList.js';
import { PendingMarks } from './extensions/pendingMarks.js';
import { TextFill } from './extensions/textFill.js';
import { useTextFillTarget } from './useTextFillTarget.js';
import { TextBorder } from './extensions/textBorder.js';
import { useTextBorderTarget } from './useTextBorderTarget.js';
import { useEditorStore } from '../../store/editorStore.js';

/** Пустой Tiptap-документ (совпадает с server/src/utils/content.js). */
export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

/** Сквозной счётчик rich-text полей: по нему стор заливки отличает места. */
let fieldCounter = 0;

/** То же для рамки выделенного текста (свой номер — у своего места). */
let borderFieldCounter = 0;

/**
 * Набор расширений редактора теории.
 * Underline входит в StarterKit (Tiptap 3), поэтому отдельно его не подключаем.
 * Списки заменены на многоуровневые (Правка 4): свои bulletList/orderedList
 * с настройками уровней и плагином нумерации, ListItem и ListKeymap берём из StarterKit.
 * Ссылка — своё расширение CourseLink (Правка 6): внешняя или внутренняя,
 * с подсказкой «Ведёт на: …»; ссылка из StarterKit отключена, чтобы не
 * дублировать метку.
 * Примечания к тексту (Правка 5) — метка InlineNote и плагин InlineNoteNumbering.
 * noteOffset — сколько примечаний уже было на слайде до этого фрагмента (номера сквозные).
 * Заливка выделенного текста (ТЗ «Заливка») — метка TextFill.
 * Рамка выделенного текста (ТЗ «Рамка») — метка TextBorder.
 * «Повисшие» метки пустой ячейки (ТЗ «Общее редактирование нескольких ячеек
 * таблицы», п. 3) — атрибут абзаца PendingMarks.
 * Экспортируется для scripts/editor-check.mjs.
 */
export function buildExtensions(placeholder = 'Начните печатать текст…', noteOffset = 0, { trailingNode = true } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: false,
      orderedList: false,
      bulletList: false,
      ...(trailingNode ? {} : { trailingNode: false }),
    }),
    CourseLink,
    MultiLevelOrderedList,
    MultiLevelBulletList,
    ListNumbering,
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    Highlight.configure({ multicolor: true }),
    TextFill,
    TextBorder,
    PendingMarks,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    InlineNote,
    InlineNoteNumbering.configure({ offset: Math.max(0, Number(noteOffset) || 0) }),
    Placeholder.configure({ placeholder }),
  ];
}

/**
 * Расширения редактора ячейки таблицы: тот же набор, что у «Текста», но без
 * «хвостового» абзаца (TrailingNode из StarterKit). Ячейка — маленький
 * документ: если её содержимое заканчивается списком или заголовком, лишний
 * пустой абзац в конце только мешает (он появляется сам после любой правки).
 */
export function buildCellExtensions(placeholder = '', noteOffset = 0) {
  return buildExtensions(placeholder, noteOffset, { trailingNode: false });
}

/**
 * Текстовый редактор слайда (Tiptap).
 * value — Tiptap JSON из TheoryContent.data, onChange получает актуальный JSON.
 * noteOffset — примечания предыдущих фрагментов слайда: от него зависят номера.
 * onFillFallback — заливка без выделенных слов относится не к тексту, а к
 *   фрагменту вокруг поля (его цель возвращает этот колбэк): так «Текст»
 *   красится по клику в текст, а выделенные слова — меткой fill.
 * onBorderFallback — то же для «Рамки»: без выделенных слов рамка обводит
 *   карточку фрагмента, а выделенные слова — меткой border.
 * immediatelyRender: false — чтобы редактор не создавался при SSR-проверке.
 */
export default function TiptapEditor({
  value,
  editable = true,
  placeholder = 'Начните печатать текст…',
  className = '',
  noteOffset = 0,
  onChange,
  onFocus,
  onFillFallback,
  onBorderFallback,
}) {
  const offset = Math.max(0, Number(noteOffset) || 0);
  const editor = useEditor({
    extensions: buildExtensions(placeholder, offset),
    content: value ?? EMPTY_DOC,
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: ['tiptap', className].filter(Boolean).join(' '),
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': placeholder,
      },
    },
    onUpdate: ({ editor: instance }) => onChange?.(instance.getJSON()),
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
  }, [editor, editable]);

  // Поле — место заливки: пока в нём выделены слова, кнопка красит их меткой
  // fill (п. 1.3 ТЗ). Без выделения заливка относится к фрагменту вокруг поля —
  // его цель возвращает onFillFallback (так же работает ячейка таблицы,
  // п. 4.6 ТЗ): иначе выбор цвета с курсором в тексте не красил ничего.
  const fillToken = useRef(`text-field-${(fieldCounter += 1)}`).current;
  useTextFillTarget(editor, fillToken, {
    needsSelection: Boolean(onFillFallback),
    fallback: onFillFallback,
  });

  // Поле — место рамки: выделенные слова обводит метка border, без выделения
  // рамка относится к фрагменту вокруг поля (onBorderFallback) — как у заливки
  const borderToken = useRef(`text-border-field-${(borderFieldCounter += 1)}`).current;
  useTextBorderTarget(editor, borderToken, {
    needsSelection: Boolean(onBorderFallback),
    fallback: onBorderFallback,
  });

  // Слайд пересчитали (добавили примечание в другой фрагмент) — обновляем номера
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const storage = editor.storage.inlineNoteNumbering;
    if (!storage || storage.offset === offset) return;

    storage.offset = offset;
    // Пустая транзакция перерисовывает декорации, документ при этом не меняется
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [editor, offset]);

  // Колбэк держим в ref: иначе эффект пересоздаётся на каждый рендер родителя
  const focusRef = useRef(onFocus);

  // Общая панель инструментов подключается к тому полю, где стоит курсор
  const setActiveEditor = useEditorStore((state) => state.setActiveEditor);
  const releaseEditor = useEditorStore((state) => state.releaseEditor);

  useEffect(() => {
    focusRef.current = onFocus;
  }, [onFocus]);

  useEffect(() => {
    if (!editor) return undefined;

    const handleFocus = () => {
      setActiveEditor(editor);
      focusRef.current?.(editor);
    };

    editor.on('focus', handleFocus);

    // Первый созданный редактор сразу становится активным для тулбара
    if (!useEditorStore.getState().activeEditor) setActiveEditor(editor);
    focusRef.current?.(editor);

    return () => {
      editor.off('focus', handleFocus);
      releaseEditor(editor);
    };
  }, [editor, setActiveEditor, releaseEditor]);

  return <EditorContent editor={editor} />;
}
