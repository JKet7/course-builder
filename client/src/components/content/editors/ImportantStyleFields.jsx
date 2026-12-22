import EditorField from './EditorField.jsx';
import { IMPORTANT_LIMITS, importantBorderColor, normalizeImportantStyle } from '../../../utils/important.js';
import { normalizeFill } from '../../../utils/fill.js';

/** Все значения диапазона: [8, 12] → [8, 9, 10, 11, 12]. */
const range = ([min, max]) => Array.from({ length: max - min + 1 }, (_, index) => min + index);

/**
 * Рамка блока «Важное»: цвет, толщина и скругление.
 *
 * Фон блока переехал в общую кнопку «Заливка» (ТЗ «Заливка», п. 4.7):
 * старая палитра цветов убрана, здесь остаётся только рамка. Заливка приходит
 * пропом `fill` — по ней color-picker показывает цвет рамки «Авто» (на 18 %
 * темнее фона), пока автор не выбрал свой.
 *
 * Значение — только `data.important` (см. utils/important.js), поэтому
 * компонент не знает про Tiptap: он отдаёт новое оформление наверх, а
 * ContentEditor сохраняет его вместе с документом.
 */
export default function ImportantStyleFields({ value, onChange, fill }) {
  const style = normalizeImportantStyle(value);

  return (
    <div className="important-style">
      <EditorField label="Рамка" className="content-field--grow">
        <div className="important-color">
          <input
            type="color"
            className="important-color__input"
            value={importantBorderColor(style, normalizeFill(fill))}
            aria-label="Цвет рамки блока"
            onChange={(event) => onChange({ ...style, borderColor: event.target.value.toUpperCase() })}
          />
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={!style.borderColor}
            onClick={() => onChange({ ...style, borderColor: '' })}
          >
            Авто
          </button>
        </div>
      </EditorField>

      <EditorField label="Толщина">
        <select
          className="tool-select tool-select--sm"
          value={style.borderWidth}
          aria-label="Толщина рамки блока"
          onChange={(event) => onChange({ ...style, borderWidth: Number(event.target.value) })}
        >
          {range(IMPORTANT_LIMITS.borderWidth).map((width) => (
            <option key={width} value={width}>
              {width} px
            </option>
          ))}
        </select>
      </EditorField>

      <EditorField label="Скругление">
        <select
          className="tool-select tool-select--sm"
          value={style.radius}
          aria-label="Скругление углов блока"
          onChange={(event) => onChange({ ...style, radius: Number(event.target.value) })}
        >
          {range(IMPORTANT_LIMITS.radius).map((radius) => (
            <option key={radius} value={radius}>
              {radius} px
            </option>
          ))}
        </select>
      </EditorField>
    </div>
  );
}
