import { Mark, mergeAttributes } from '@tiptap/core';
import { FILL_DEFAULT, FILL_MARK_TYPE, fillStyle, hasFill, normalizeFill } from '../../../utils/fill.js';
import { isFillDark } from '../../../store/fillStore.js';

/**
 * Заливка выделенного текста (п. 1.3 ТЗ): метка fill в rich-text поле.
 *
 * Поля те же, что у заливки фрагмента (utils/fill.js): color, color2,
 * direction, opacity. В документе хранятся только сами цвета, а фон, градиент,
 * прозрачность и цвет текста (по яркости фона) считает общая функция fillStyle
 * при отрисовке — поэтому редактор, чтение и печать показывают заливку
 * одинаково. Тёмная тема затемняет заливку в момент отрисовки метки
 * (isFillDark): уже нарисованные слова перекрасятся при следующей правке.
 *
 * Метка не продолжается при наборе текста (inclusive: false), а транзакция
 * setMark/unsetMark идёт в общую историю Tiptap — Ctrl+Z отменяет заливку
 * вместе с остальным форматированием (п. 4.4 ТЗ).
 */
export const TextFill = Mark.create({
  name: FILL_MARK_TYPE,

  // Продолжение набора после залитого слова — обычный текст, без заливки
  inclusive: false,
  keepOnSplit: false,

  addAttributes() {
    return {
      color: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-fill-color') ?? '',
        renderHTML: (attributes) => (attributes.color ? { 'data-fill-color': attributes.color } : {}),
      },
      color2: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-fill-color2') ?? '',
        renderHTML: (attributes) => (attributes.color2 ? { 'data-fill-color2': attributes.color2 } : {}),
      },
      direction: {
        default: FILL_DEFAULT.direction,
        parseHTML: (element) => element.getAttribute('data-fill-direction') ?? FILL_DEFAULT.direction,
        renderHTML: (attributes) => ({ 'data-fill-direction': attributes.direction ?? FILL_DEFAULT.direction }),
      },
      opacity: {
        default: FILL_DEFAULT.opacity,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-fill-opacity');
          const value = Number(raw);
          return raw !== null && Number.isFinite(value) ? value : FILL_DEFAULT.opacity;
        },
        renderHTML: (attributes) => ({ 'data-fill-opacity': attributes.opacity ?? FILL_DEFAULT.opacity }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-fill-color]' }];
  },

  renderHTML({ mark, HTMLAttributes }) {
    // HTMLAttributes — уже отрендеренные data-*; цвета метки лежат в mark.attrs
    const fill = normalizeFill(mark?.attrs ?? HTMLAttributes);
    const style = hasFill(fill) ? fillStyle(fill, { dark: isFillDark() }) : {};
    const styleText = Object.entries(style)
      .map(([name, value]) => `${name}: ${value}`)
      .join('; ');

    return [
      'span',
      mergeAttributes({ class: 'text-fill' }, HTMLAttributes, styleText ? { style: styleText } : {}),
      0,
    ];
  },

  addCommands() {
    return {
      setTextFill:
        (value) =>
        ({ commands }) => {
          const fill = normalizeFill(value);
          // «Без заливки» — снимаем метку, а не пишем пустой цвет (п. 4.3 ТЗ)
          if (!hasFill(fill)) return commands.unsetMark(this.name);
          return commands.setMark(this.name, fill);
        },
      unsetTextFill: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },
});

/** Заливка выделенного текста под курсором (FILL_DEFAULT — метки нет). */
export function textFillAtSelection(editor) {
  if (!editor || editor.isDestroyed) return FILL_DEFAULT;

  const fill = normalizeFill(editor.getAttributes(FILL_MARK_TYPE));
  return hasFill(fill) ? fill : FILL_DEFAULT;
}

/** Применить заливку к выделенному тексту; без цвета — снять метку. */
export function applyTextFill(editor, value) {
  if (!editor || editor.isDestroyed) return false;

  const fill = normalizeFill(value);
  const chain = editor.chain().focus();
  return hasFill(fill) ? chain.setTextFill(fill).run() : chain.unsetTextFill().run();
}
