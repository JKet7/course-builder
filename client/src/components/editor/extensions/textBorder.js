import { Mark, mergeAttributes } from '@tiptap/core';
import {
  BORDER_DEFAULT,
  BORDER_MARK_TYPE,
  borderStyle,
  hasBorder,
  normalizeBorder,
} from '../../../utils/border.js';
import { isBorderDark } from '../../../store/borderStore.js';

/**
 * Рамка выделенного текста (ТЗ «Рамка», п. 3.1): метка border в rich-text поле.
 *
 * Поля те же, что у рамки фрагмента (utils/border.js): color, width, radius,
 * style. В документе хранятся только сами настройки, а CSS рамки (и её
 * затемнение в тёмной теме) считает общая функция borderStyle при отрисовке —
 * поэтому редактор, чтение и печать показывают рамку одинаково. Тёмная тема
 * затемняет рамку в момент отрисовки метки (isBorderDark): уже нарисованные
 * слова перекрасятся при следующей правке.
 *
 * Метка не продолжается при наборе текста (inclusive: false), а транзакция
 * setMark/unsetMark идёт в общую историю Tiptap — Ctrl+Z отменяет рамку
 * вместе с остальным форматированием (п. 5.1 ТЗ).
 */
/** Имя CSS-свойства для строки style: borderRadius → border-radius. */
const cssName = (name) => name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

export const TextBorder = Mark.create({
  name: BORDER_MARK_TYPE,

  // Продолжение набора после обведённого слова — обычный текст, без рамки
  inclusive: false,
  keepOnSplit: false,

  addAttributes() {
    return {
      color: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-border-color') ?? '',
        renderHTML: (attributes) => (attributes.color ? { 'data-border-color': attributes.color } : {}),
      },
      width: {
        default: BORDER_DEFAULT.width,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-border-width');
          const value = Number(raw);
          return raw !== null && Number.isFinite(value) ? value : BORDER_DEFAULT.width;
        },
        renderHTML: (attributes) => ({ 'data-border-width': attributes.width ?? BORDER_DEFAULT.width }),
      },
      radius: {
        default: BORDER_DEFAULT.radius,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-border-radius');
          const value = Number(raw);
          return raw !== null && Number.isFinite(value) ? value : BORDER_DEFAULT.radius;
        },
        renderHTML: (attributes) => ({ 'data-border-radius': attributes.radius ?? BORDER_DEFAULT.radius }),
      },
      style: {
        default: BORDER_DEFAULT.style,
        parseHTML: (element) => element.getAttribute('data-border-style') ?? BORDER_DEFAULT.style,
        renderHTML: (attributes) => ({ 'data-border-style': attributes.style ?? BORDER_DEFAULT.style }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-border-color]' }];
  },

  renderHTML({ mark, HTMLAttributes }) {
    // HTMLAttributes — уже отрендеренные data-*; настройки метки лежат в mark.attrs
    const border = normalizeBorder(mark?.attrs ?? HTMLAttributes);
    const style = hasBorder(border) ? borderStyle(border, { dark: isBorderDark() }) : {};
    const styleText = Object.entries(style)
      .map(([name, value]) => `${cssName(name)}: ${value}`)
      .join('; ');

    return [
      'span',
      mergeAttributes({ class: 'text-border' }, HTMLAttributes, styleText ? { style: styleText } : {}),
      0,
    ];
  },

  addCommands() {
    return {
      setTextBorder:
        (value) =>
        ({ commands }) => {
          const border = normalizeBorder(value);
          // «Без рамки» — снимаем метку, а не пишем пустой цвет (п. 2.3 ТЗ)
          if (!hasBorder(border)) return commands.unsetMark(this.name);
          return commands.setMark(this.name, border);
        },
      unsetTextBorder: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },
});

/** Рамка выделенного текста под курсором (BORDER_DEFAULT — метки нет). */
export function textBorderAtSelection(editor) {
  if (!editor || editor.isDestroyed) return BORDER_DEFAULT;

  const border = normalizeBorder(editor.getAttributes(BORDER_MARK_TYPE));
  return hasBorder(border) ? border : BORDER_DEFAULT;
}

/** Применить рамку к выделенному тексту; без цвета — снять метку. */
export function applyTextBorder(editor, value) {
  if (!editor || editor.isDestroyed) return false;

  const border = normalizeBorder(value);
  const chain = editor.chain().focus();
  return hasBorder(border) ? chain.setTextBorder(border).run() : chain.unsetTextBorder().run();
}
