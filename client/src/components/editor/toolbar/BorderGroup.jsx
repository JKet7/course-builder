import { useBorderDark, useBorderStore } from '../../../store/borderStore.js';
import { useThemeStore } from '../../../store/themeStore.js';
import { DEFAULT_THEME_COLORS } from '../../../utils/themes.js';
import { BORDER_DEFAULT, borderColorValue, borderTitle, hasBorder, normalizeBorder } from '../../../utils/border.js';
import Icon from '../../ui/Icon.jsx';
import BorderPalette from './BorderPalette.jsx';
import ToolbarDropdown from './ToolbarDropdown.jsx';

/**
 * Кнопка «Рамка» (ТЗ «Рамка», п. 1.1–1.3, 1.5): отдельная кнопка рядом с
 * «Заливкой», одна на все места — фрагменты, таблицы, чек-лист, код, медиа,
 * облачка реплик, памятку, глоссарий, заголовки и карточки.
 *
 * Значок — квадрат с рамкой, под ним полоска текущего цвета рамки. Если рамки
 * нет — полоска белая (п. 1.2 ТЗ). Подсказка — «Рамка выбрана» / «Рамка: нет»
 * без px и HEX (п. 1.3 ТЗ). Кнопка неактивна, пока не выбрано место
 * (п. 1.5 ТЗ).
 *
 * Выбор в палитре применяется сразу и запоминается как последний (как у
 * «Заливки»); «Без рамки» снимает рамку, но последний цвет не стирает —
 * иначе толщина и скругление следующей рамки начинали бы с нуля.
 */
export default function BorderGroup() {
  const last = useBorderStore((state) => state.last);
  const target = useBorderStore((state) => state.target);
  const applyBorder = useBorderStore((state) => state.applyBorder);
  const setLast = useBorderStore((state) => state.setLast);
  const dark = useBorderDark();

  // Палитра «Цвета темы» — как у «Заливки» и «Цвета текста»
  const themeColors = useThemeStore(
    (state) => state.themes.find((theme) => theme.id === state.activeThemeId)?.colors?.themeColors,
  );
  const palette = themeColors?.length ? themeColors : DEFAULT_THEME_COLORS.themeColors;

  const enabled = Boolean(target);
  const place = enabled ? normalizeBorder(target.border) : BORDER_DEFAULT;
  const chosen = hasBorder(place);
  // Место без рамки: цвет не выбран («Без рамки»), а толщина, скругление и
  // тип линии — из последнего выбора, чтобы не настраивать их заново
  const shown = chosen ? place : { ...normalizeBorder(last), color: '' };
  const bar = borderColorValue(place, { dark });
  const title = borderTitle(place);

  // Выбор в палитре: сразу в место и в память последнего выбора
  const pick = (next) => {
    const value = normalizeBorder(next);
    applyBorder(value);
    // Настройки без цвета (пока рамки нет) не стирают выбранный ранее цвет
    setLast({ ...value, color: value.color || normalizeBorder(last).color });
  };

  return (
    <ToolbarDropdown
      icon={
        <span className="toolbar-border__glyph">
          <Icon name="border" size={16} className="toolbar-border__frame" />
          <span
            className={`toolbar-border__bar${bar ? '' : ' toolbar-border__bar--default'}`}
            style={bar ? { background: bar } : undefined}
          />
        </span>
      }
      title={title}
      ariaLabel="Рамка"
      buttonClassName="toolbar-border"
      disabled={!enabled}
    >
      {({ close }) => (
        <BorderPalette
          border={shown}
          palette={palette}
          onPick={pick}
          onClear={() => applyBorder(BORDER_DEFAULT)}
          onClose={close}
        />
      )}
    </ToolbarDropdown>
  );
}
