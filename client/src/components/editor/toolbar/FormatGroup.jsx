import { useThemeStore } from '../../../store/themeStore.js';
import { DEFAULT_THEME_COLORS } from '../../../utils/themes.js';
import { IMAGE_SHAPE_SYSTEM_COLORS } from '../../../utils/image.js';
import { CELL_COMMAND } from '../../../utils/cellCommands.js';
import ColorCustomRow from '../../ui/ColorCustomRow.jsx';
import Icon from '../../ui/Icon.jsx';
import RecentColors from '../../ui/RecentColors.jsx';
import BorderGroup from './BorderGroup.jsx';
import FillGroup from './FillGroup.jsx';
import ToolbarButton from './ToolbarButton.jsx';
import ToolbarDropdown from './ToolbarDropdown.jsx';
import { useCellCommands } from './useCellCommands.js';

/** «Цвета системы» — тот же набор с названиями, что у рамок выделения. */
const SYSTEM_COLORS = IMAGE_SHAPE_SYSTEM_COLORS;

/** Начертание, цвет и выравнивание. Списки — в ListGroup.jsx. */
export default function FormatGroup({ editor }) {
  // ready — команду можно выполнить: активный редактор или выделение ячеек
  // таблицы (ТЗ «Общее редактирование нескольких ячеек таблицы», п. 6)
  const { cells, editorReady, ready, run, active } = useCellCommands(editor);

  // Палитра «Цвета темы» приходит из активной темы (Шаг 12)
  const themeColors = useThemeStore(
    (state) => state.themes.find((theme) => theme.id === state.activeThemeId)?.colors?.themeColors,
  );
  const palette = themeColors?.length ? themeColors : DEFAULT_THEME_COLORS.themeColors;

  const isActive = (name, attrs) => active(name, attrs);
  const chain = () => editor.chain().focus();

  // Выравнивание живёт в attrs абзаца или заголовка. При выделении ячеек
  // активный редактор к ним отношения не имеет — ни одна кнопка не нажата
  const blockName = editorReady && editor.isActive('heading') ? 'heading' : 'paragraph';
  const align = cells ? '' : (editorReady && editor.getAttributes(blockName).textAlign) || 'left';

  // Текущий цвет текста (метка textStyle). Полоска на кнопке показывает его
  // сразу после выбора в палитре: Toolbar перерисовывает группы на транзакции.
  const rawColor = editorReady && !cells ? editor.getAttributes('textStyle').color : '';
  const textColor = rawColor ? String(rawColor).toUpperCase() : '';

  // Текущий цвет выделения (метка highlight). По нему «Последние» и палитры
  // показывают, какой цвет уже выбран.
  const rawHighlight = editorReady && !cells ? editor.getAttributes('highlight').color : '';
  const highlightColor = rawHighlight ? String(rawHighlight).toUpperCase() : '';

  return (
    <>
      <ToolbarButton
        icon="bold"
        label="Жирный"
        hint="Ctrl+B"
        active={isActive('bold')}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.BOLD, undefined, () => chain().toggleBold().run())}
      />
      <ToolbarButton
        icon="italic"
        label="Курсив"
        hint="Ctrl+I"
        active={isActive('italic')}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.ITALIC, undefined, () => chain().toggleItalic().run())}
      />
      <ToolbarButton
        icon="underline"
        label="Подчёркнутый"
        hint="Ctrl+U"
        active={isActive('underline')}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.UNDERLINE, undefined, () => chain().toggleUnderline().run())}
      />
      <ToolbarButton
        icon="strike"
        label="Зачёркнутый"
        active={isActive('strike')}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.STRIKE, undefined, () => chain().toggleStrike().run())}
      />
      <ToolbarButton
        icon="code"
        label="Моноширинный"
        active={isActive('code')}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.CODE, undefined, () => chain().toggleCode().run())}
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
            <span className="tool-colors__title">Выделение цветом</span>

            {/* «Последние» — общий список приложения (п. 2, 4 ТЗ) */}
            <RecentColors
              ariaPrefix="Выделение"
              ariaLabel="Последние цвета выделения"
              activeColor={highlightColor}
              onPick={(color) => {
                run(CELL_COMMAND.HIGHLIGHT, { color }, () => chain().setHighlight({ color }).run());
                close();
              }}
            />

            <span className="tool-colors__title">Цвета темы</span>
            <div className="tool-colors__grid">
              {palette.map((color) => {
                const active = highlightColor === color.toUpperCase();

                return (
                  <button
                    key={color}
                    type="button"
                    className={`tool-colors__swatch${active ? ' is-active' : ''}`}
                    style={{ background: color }}
                    aria-label={`Выделить ${color}`}
                    aria-pressed={active}
                    onClick={() => {
                      // setHighlight, а не toggleHighlight: повторный выбор того
                      // же цвета не снимает выделение — для этого есть «Убрать выделение»
                      run(CELL_COMMAND.HIGHLIGHT, { color }, () => chain().setHighlight({ color }).run());
                      close();
                    }}
                  />
                );
              })}
            </div>

            <span className="tool-colors__title">Цвета системы</span>
            <div className="tool-colors__grid">
              {SYSTEM_COLORS.map((item) => {
                const active = highlightColor === item.value.toUpperCase();

                return (
                  <button
                    key={item.value}
                    type="button"
                    className={`tool-colors__swatch${active ? ' is-active' : ''}`}
                    style={{ background: item.value }}
                    title={item.name}
                    aria-label={`Выделить: ${item.name}`}
                    aria-pressed={active}
                    onClick={() => {
                      run(CELL_COMMAND.HIGHLIGHT, { color: item.value }, () =>
                        chain().setHighlight({ color: item.value }).run(),
                      );
                      close();
                    }}
                  />
                );
              })}
            </div>

            {/* «Свой цвет»: пипетка + HEX (п. 2, 6 ТЗ). Палитра остаётся открытой,
                чтобы цвет можно было добрать пипеткой или дописать HEX */}
            <span className="tool-colors__title">Свой цвет</span>
            <ColorCustomRow
              color={highlightColor}
              shown={highlightColor}
              onPick={(hex) => run(CELL_COMMAND.HIGHLIGHT, { color: hex }, () => chain().setHighlight({ color: hex }).run())}
              colorLabel="Свой цвет выделения"
              hexLabel="HEX-код выделения"
              pipetteLabel="Взять цвет выделения пипеткой"
            />

            <button
              type="button"
              className="tool-menu__item"
              onClick={() => {
                run(CELL_COMMAND.HIGHLIGHT, { color: null }, () => chain().unsetHighlight().run());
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

            {/* «Последние» — общий список приложения (п. 2, 4 ТЗ) */}
            <RecentColors
              ariaPrefix="Цвет текста"
              ariaLabel="Последние цвета текста"
              activeColor={textColor}
              onPick={(color) => {
                run(CELL_COMMAND.COLOR, { color }, () => chain().setColor(color).run());
                close();
              }}
            />

            <span className="tool-colors__title">Цвета темы</span>
            <div className="tool-colors__grid">
              {palette.map((color) => {
                const active = textColor === color.toUpperCase();

                return (
                  <button
                    key={color}
                    type="button"
                    className={`tool-colors__swatch${active ? ' is-active' : ''}`}
                    style={{ background: color }}
                    aria-label={`Цвет ${color}`}
                    aria-pressed={active}
                    onClick={() => {
                      run(CELL_COMMAND.COLOR, { color }, () => chain().setColor(color).run());
                      close();
                    }}
                  />
                );
              })}
            </div>

            <span className="tool-colors__title">Цвета системы</span>
            <div className="tool-colors__grid">
              {SYSTEM_COLORS.map((item) => {
                const active = textColor === item.value.toUpperCase();

                return (
                  <button
                    key={item.value}
                    type="button"
                    className={`tool-colors__swatch${active ? ' is-active' : ''}`}
                    style={{ background: item.value }}
                    title={item.name}
                    aria-label={`Цвет ${item.name}`}
                    aria-pressed={active}
                    onClick={() => {
                      run(CELL_COMMAND.COLOR, { color: item.value }, () => chain().setColor(item.value).run());
                      close();
                    }}
                  />
                );
              })}
            </div>

            {/* «Свой цвет»: пипетка + HEX (п. 2, 6 ТЗ). Палитра остаётся открытой,
                чтобы цвет можно было добрать пипеткой или дописать HEX */}
            <span className="tool-colors__title">Свой цвет</span>
            <ColorCustomRow
              color={textColor}
              shown={textColor}
              onPick={(hex) => run(CELL_COMMAND.COLOR, { color: hex }, () => chain().setColor(hex).run())}
              colorLabel="Свой цвет текста"
              hexLabel="HEX-код цвета текста"
              pipetteLabel="Взять цвет текста пипеткой"
            />

            <button
              type="button"
              className="tool-menu__item"
              onClick={() => {
                run(CELL_COMMAND.COLOR, { color: null }, () => chain().unsetColor().run());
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
        onClick={() => run(CELL_COMMAND.CLEAR, undefined, () => chain().unsetAllMarks().clearNodes().run())}
      />

      <span className="toolbar__divider" aria-hidden="true" />

      <ToolbarButton
        icon="alignLeft"
        label="По левому краю"
        active={align === 'left'}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.ALIGN, { align: 'left' }, () => chain().setTextAlign('left').run())}
      />
      <ToolbarButton
        icon="alignCenter"
        label="По центру"
        active={align === 'center'}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.ALIGN, { align: 'center' }, () => chain().setTextAlign('center').run())}
      />
      <ToolbarButton
        icon="alignRight"
        label="По правому краю"
        active={align === 'right'}
        disabled={!ready}
        onClick={() => run(CELL_COMMAND.ALIGN, { align: 'right' }, () => chain().setTextAlign('right').run())}
      />
    </>
  );
}
