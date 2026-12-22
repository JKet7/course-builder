import { useThemeStore } from '../../../store/themeStore.js';
import { DEFAULT_THEME_COLORS } from '../../../utils/themes.js';
import { IMAGE_SHAPE_SYSTEM_COLORS } from '../../../utils/image.js';
import Icon from '../../ui/Icon.jsx';
import BorderGroup from './BorderGroup.jsx';
import FillGroup from './FillGroup.jsx';
import ToolbarButton from './ToolbarButton.jsx';
import ToolbarDropdown from './ToolbarDropdown.jsx';

/** «Цвета системы» — тот же набор с названиями, что у рамок выделения. */
const SYSTEM_COLORS = IMAGE_SHAPE_SYSTEM_COLORS;

/** Начертание, цвет и выравнивание. Списки — в ListGroup.jsx. */
export default function FormatGroup({ editor }) {
  const ready = Boolean(editor) && !editor.isDestroyed;

  // Палитра «Цвета темы» приходит из активной темы (Шаг 12)
  const themeColors = useThemeStore(
    (state) => state.themes.find((theme) => theme.id === state.activeThemeId)?.colors?.themeColors,
  );
  const palette = themeColors?.length ? themeColors : DEFAULT_THEME_COLORS.themeColors;

  const isActive = (name, attrs) => ready && editor.isActive(name, attrs);
  const chain = () => editor.chain().focus();

  // Выравнивание живёт в attrs абзаца или заголовка
  const blockName = ready && editor.isActive('heading') ? 'heading' : 'paragraph';
  const align = (ready && editor.getAttributes(blockName).textAlign) || 'left';

  // Текущий цвет текста (метка textStyle). Полоска на кнопке показывает его
  // сразу после выбора в палитре: Toolbar перерисовывает группы на транзакции.
  const rawColor = ready ? editor.getAttributes('textStyle').color : '';
  const textColor = rawColor ? String(rawColor).toUpperCase() : '';

  return (
    <>
      <ToolbarButton
        icon="bold"
        label="Жирный"
        hint="Ctrl+B"
        active={isActive('bold')}
        disabled={!ready}
        onClick={() => chain().toggleBold().run()}
      />
      <ToolbarButton
        icon="italic"
        label="Курсив"
        hint="Ctrl+I"
        active={isActive('italic')}
        disabled={!ready}
        onClick={() => chain().toggleItalic().run()}
      />
      <ToolbarButton
        icon="underline"
        label="Подчёркнутый"
        hint="Ctrl+U"
        active={isActive('underline')}
        disabled={!ready}
        onClick={() => chain().toggleUnderline().run()}
      />
      <ToolbarButton
        icon="strike"
        label="Зачёркнутый"
        active={isActive('strike')}
        disabled={!ready}
        onClick={() => chain().toggleStrike().run()}
      />
      <ToolbarButton
        icon="code"
        label="Моноширинный"
        active={isActive('code')}
        disabled={!ready}
        onClick={() => chain().toggleCode().run()}
      />

      <ToolbarDropdown
        icon="highlight"
        label=""
        title="Выделение цветом"
        buttonClassName="toolbar-color-highlight"
        disabled={!ready}
      >
        {({ close }) => (
          <div className="tool-colors">
            <span className="tool-colors__title">Цвета темы</span>
            <div className="tool-colors__grid">
              {palette.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="tool-colors__swatch"
                  style={{ background: color }}
                  aria-label={`Выделить ${color}`}
                  onClick={() => {
                    chain().toggleHighlight({ color }).run();
                    close();
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="tool-menu__item"
              onClick={() => {
                chain().unsetHighlight().run();
                close();
              }}
            >
              Убрать выделение
            </button>
          </div>
        )}
      </ToolbarDropdown>

      <ToolbarDropdown
        icon={
          <span className="toolbar-color-text__glyph">
            <Icon name="textColor" size={16} className="toolbar-color-text__letter" />
            <span
              className={`toolbar-color-text__bar${textColor ? '' : ' toolbar-color-text__bar--default'}`}
              style={textColor ? { backgroundColor: textColor } : undefined}
            />
          </span>
        }
        title={textColor ? `Цвет текста: ${textColor}` : 'Цвет текста: по умолчанию'}
        ariaLabel="Цвет текста"
        buttonClassName="toolbar-color-text"
        disabled={!ready}
      >
        {({ close }) => (
          <div className="tool-colors">
            <span className="tool-colors__title">Цвет текста</span>
            <div className="tool-colors__grid">
              {palette.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="tool-colors__swatch"
                  style={{ background: color }}
                  aria-label={`Цвет ${color}`}
                  onClick={() => {
                    chain().setColor(color).run();
                    close();
                  }}
                />
              ))}
            </div>
            <span className="tool-colors__title">Цвета системы</span>
            <div className="tool-colors__grid">
              {SYSTEM_COLORS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="tool-colors__swatch"
                  style={{ background: item.value }}
                  title={item.name}
                  aria-label={`Цвет ${item.name}`}
                  onClick={() => {
                    chain().setColor(item.value).run();
                    close();
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="tool-menu__item"
              onClick={() => {
                chain().unsetColor().run();
                close();
              }}
            >
              Цвет по умолчанию
            </button>
          </div>
        )}
      </ToolbarDropdown>

      {/* «Заливка» — общая кнопка для фрагментов, ячеек, реплик и заголовков (п. 1.1 ТЗ) */}
      <FillGroup />

      {/* «Рамка» — отдельная кнопка рядом с «Заливкой» (п. 1.1 ТЗ «Рамка») */}
      <BorderGroup />

      <ToolbarButton
        icon="eraser"
        label="Очистить формат"
        disabled={!ready}
        onClick={() => chain().unsetAllMarks().clearNodes().run()}
      />

      <span className="toolbar__divider" aria-hidden="true" />

      <ToolbarButton
        icon="alignLeft"
        label="По левому краю"
        active={align === 'left'}
        disabled={!ready}
        onClick={() => chain().setTextAlign('left').run()}
      />
      <ToolbarButton
        icon="alignCenter"
        label="По центру"
        active={align === 'center'}
        disabled={!ready}
        onClick={() => chain().setTextAlign('center').run()}
      />
      <ToolbarButton
        icon="alignRight"
        label="По правому краю"
        active={align === 'right'}
        disabled={!ready}
        onClick={() => chain().setTextAlign('right').run()}
      />
    </>
  );
}
