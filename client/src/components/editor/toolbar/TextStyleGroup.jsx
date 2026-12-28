import ToolbarDropdown from './ToolbarDropdown.jsx';
import { useCellCommands } from './useCellCommands.js';
import { CELL_COMMAND } from '../../../utils/cellCommands.js';

const STYLES = [
  { key: 'paragraph', label: 'Обычный текст', hint: 'Ctrl+Shift+N' },
  { key: 'h1', label: 'Заголовок 1', hint: 'Ctrl+Alt+1' },
  { key: 'h2', label: 'Заголовок 2', hint: 'Ctrl+Alt+2' },
  { key: 'h3', label: 'Заголовок 3', hint: 'Ctrl+Alt+3' },
];

/** Текущий стиль абзаца: «Обычный текст» или «Заголовок N». */
function currentStyle(editor) {
  if (!editor || editor.isDestroyed) return STYLES[0];

  for (const level of [1, 2, 3]) {
    if (editor.isActive('heading', { level })) return STYLES[level];
  }

  return STYLES[0];
}

/** Выбор стиля текста (обычный/заголовки 1–3). */
export default function TextStyleGroup({ editor }) {
  // При выделении ячеек стиль абзаца применяется к каждой выделенной ячейке
  // (п. 3, 6 ТЗ); активный Tiptap тогда к ячейкам отношения не имеет
  const { cells, ready, run } = useCellCommands(editor);
  const style = cells ? { key: 'cells', label: 'Стиль ячеек' } : currentStyle(editor);

  const apply = (key) => {
    if (key === 'paragraph') {
      run(CELL_COMMAND.BLOCK, { level: 0 }, () => editor.chain().focus().setParagraph().run());
      return;
    }

    const level = Number(key.slice(1));
    run(CELL_COMMAND.BLOCK, { level }, () =>
      editor
        .chain()
        .focus()
        .toggleHeading({ level })
        .run(),
    );
  };

  return (
    <ToolbarDropdown icon="type" label={style.label} title="Стиль текста" disabled={!ready} className="tool-dropdown--wide">
      {({ close }) => (
        <div className="tool-menu">
          {STYLES.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={!cells && style.key === item.key ? 'tool-menu__item is-active' : 'tool-menu__item'}
              onClick={() => {
                apply(item.key);
                close();
              }}
            >
              <span className="tool-menu__label">{item.label}</span>
              <span className="tool-menu__hint">{item.hint}</span>
            </button>
          ))}
        </div>
      )}
    </ToolbarDropdown>
  );
}
