import { useFillDark, useFillStore } from '../../../store/fillStore.js';
import { useThemeStore } from '../../../store/themeStore.js';
import { DEFAULT_THEME_COLORS } from '../../../utils/themes.js';
import { FILL_DEFAULT, fillBackgroundValue, fillTitle, hasFill, normalizeFill } from '../../../utils/fill.js';
import Icon from '../../ui/Icon.jsx';
import FillPalette from './FillPalette.jsx';
import ToolbarDropdown from './ToolbarDropdown.jsx';

/**
 * Кнопка «Заливка» (ТЗ «Заливка», п. 1.1, 1.4, 1.5, 4.1): одна на все места —
 * фрагменты, ячейки таблиц, облачка реплик, заголовки.
 *
 * Полоска под ведром показывает заливку текущего места, а если её нет —
 * последний выбранный цвет; пока цвет не выбран — цвет темы. Кнопка
 * неактивна, пока не выбрано место (п. 1.4 ТЗ).
 *
 * Выбор в палитре применяется сразу и запоминается как последний цвет
 * (п. 4.1 ТЗ); «Без заливки» снимает фон, но последний цвет не стирает —
 * иначе полоска кнопки теряла бы выбранный автором цвет (п. 4.3 ТЗ).
 */
export default function FillGroup() {
  const last = useFillStore((state) => state.last);
  const target = useFillStore((state) => state.target);
  const applyFill = useFillStore((state) => state.applyFill);
  const setLast = useFillStore((state) => state.setLast);
  const dark = useFillDark();

  // Палитра «Цвета темы» — как у «Цвета текста» и «Выделения цветом»
  const themeColors = useThemeStore(
    (state) => state.themes.find((theme) => theme.id === state.activeThemeId)?.colors?.themeColors,
  );
  const palette = themeColors?.length ? themeColors : DEFAULT_THEME_COLORS.themeColors;

  const enabled = Boolean(target);
  const place = enabled ? normalizeFill(target.fill) : FILL_DEFAULT;
  const shown = hasFill(place) ? place : normalizeFill(last);
  const background = fillBackgroundValue(shown, { dark });
  const title = fillTitle(place, { enabled });

  // Выбор в палитре: сразу в место и в память последнего цвета (п. 4.1 ТЗ)
  const pick = (next) => {
    const value = normalizeFill(next);
    applyFill(value);
    setLast(value);
  };

  return (
    <ToolbarDropdown
      icon={
        <span className="toolbar-fill__glyph">
          <Icon name="fill" size={16} className="toolbar-fill__bucket" />
          <span
            className={`toolbar-fill__bar${background ? '' : ' toolbar-fill__bar--default'}`}
            style={background ? { background } : undefined}
          />
        </span>
      }
      title={title}
      ariaLabel="Заливка"
      buttonClassName="toolbar-fill"
      disabled={!enabled}
    >
      {({ close }) => (
        <FillPalette
          fill={place}
          palette={palette}
          onPick={pick}
          onClear={() => applyFill(FILL_DEFAULT)}
          onClose={close}
        />
      )}
    </ToolbarDropdown>
  );
}
