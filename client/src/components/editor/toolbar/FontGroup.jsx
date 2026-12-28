import ToolbarButton from './ToolbarButton.jsx';
import { useCellCommands } from './useCellCommands.js';
import { CELL_COMMAND } from '../../../utils/cellCommands.js';

const FONT_FAMILIES = ['Montserrat', 'Arial', 'Times New Roman', 'Calibri', 'Courier New'];
const MIN_SIZE = 8;
const MAX_SIZE = 72;

/** Гарнитура и размер шрифта (метка textStyle). */
export default function FontGroup({ editor }) {
  // При выделении ячеек таблицы команда идёт в обработчик таблицы (п. 6 ТЗ)
  const { cells, editorReady, ready, run } = useCellCommands(editor);
  const attrs = editorReady && !cells ? editor.getAttributes('textStyle') : {};
  const family = attrs.fontFamily ?? '';
  const size = Number.parseInt(attrs.fontSize, 10) || 14;

  const applyFamily = (value) => {
    run(CELL_COMMAND.FONT_FAMILY, { fontFamily: value }, () =>
      editor.chain().focus().setMark('textStyle', { fontFamily: value || null }).run(),
    );
  };

  const applySize = (value) => {
    const next = Math.min(Math.max(value, MIN_SIZE), MAX_SIZE);
    run(CELL_COMMAND.FONT_SIZE, { fontSize: next }, () =>
      editor.chain().focus().setMark('textStyle', { fontSize: `${next}pt` }).run(),
    );
  };

  return (
    <div className="tool-group">
      <select
        className="tool-select"
        aria-label="Шрифт"
        title="Шрифт — Ctrl+Shift+F"
        value={family}
        disabled={!ready}
        onChange={(event) => applyFamily(event.target.value)}
      >
        <option value="">Шрифт по умолчанию</option>
        {FONT_FAMILIES.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>

      <input
        className="tool-input tool-input--size"
        type="number"
        aria-label="Размер шрифта"
        title="Размер шрифта — Ctrl+Shift+P"
        min={MIN_SIZE}
        max={MAX_SIZE}
        value={size}
        disabled={!ready}
        onChange={(event) => applySize(Number(event.target.value) || 14)}
      />

      <ToolbarButton
        icon="plus"
        label="Увеличить шрифт"
        disabled={!ready || size >= MAX_SIZE}
        onClick={() => applySize(size + 1)}
      />
    </div>
  );
}
