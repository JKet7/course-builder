import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * «Повисшие» метки пустой ячейки (ТЗ «Общее редактирование нескольких ячеек
 * таблицы», п. 3).
 *
 * Если команда панели (жирный, курсив, цвет, шрифт…) применяется к пустой
 * ячейке, применять метку не к чему: текста в документе нет. Чтобы метка не
 * потерялась, её список хранится в атрибуте абзаца `pendingMarks` — это JSON
 * меток ProseMirror: `[{ type: 'bold' }, { type: 'textStyle', attrs: { color } }]`.
 * Когда в ячейке появляется текст (его набрали в редакторе), метки забирает
 * набранный текст, а атрибут чистится: иначе он переехал бы на следующую
 * правку ячейки.
 *
 * Атрибут добавлен глобально (addGlobalAttributes), поэтому схема документа
 * остаётся прежней: абзац получает только необязательное поле attrs. В HTML
 * атрибут не выводится и из HTML не читается — это внутреннее состояние
 * редактора, а не разметка.
 */

/** Имя атрибута абзаца со списком «повисших» меток. */
export const PENDING_MARKS_ATTR = 'pendingMarks';

/** Ключ плагина, который чистит атрибут после появления текста. */
export const pendingMarksKey = new PluginKey('pendingMarks');

export const PendingMarks = Extension.create({
  name: 'pendingMarks',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          [PENDING_MARKS_ATTR]: {
            // default: undefined — пока меток нет, поле не попадает в JSON
            // документа (абзацы обычного текста остаются как были)
            default: undefined,
            parseHTML: () => undefined,
            renderHTML: () => ({}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pendingMarksKey,
        /**
         * Текст в абзаце появился — «повисшая» метка уже сработала (её взял
         * набранный текст), поэтому атрибут снимаем.
         */
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          if (!newState.doc.textContent) return null;

          let tr = null;

          newState.doc.descendants((node, pos) => {
            if (node.type.name !== 'paragraph' || !node.attrs[PENDING_MARKS_ATTR]) return;
            tr = tr ?? newState.tr;
            tr = tr.setNodeAttribute(pos, PENDING_MARKS_ATTR, undefined);
          });

          return tr;
        },
      }),
    ];
  },
});
