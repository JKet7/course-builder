import {
  BORDER_LIMITS,
  BORDER_SIDES,
  BORDER_SIDE_LABELS,
  BORDER_SIDE_PRESETS,
  BORDER_STYLES,
  BORDER_STYLE_LABELS,
  BORDER_SYSTEM_COLORS,
  borderPresetId,
  normalizeBorder,
  toggleBorderSide,
} from '../../../utils/border.js';
import ColorCustomRow from '../../ui/ColorCustomRow.jsx';
import { BorderSidesIcon } from '../../ui/Icon.jsx';
import RecentColors from '../../ui/RecentColors.jsx';

/**
 * Палитра «Рамка» (п. 2.1–2.3 ТЗ): цвета темы, цвета системы, свой цвет
 * (пипетка + HEX), толщина 1–10 px, скругление 8–12 px, тип линии
 * (сплошная / пунктир / точка) и «Без рамки».
 *
 * Сверху — «Последние» (ТЗ «Последние цвета и пипетка», п. 2, 4): общий для
 * всех палитр список, пока он пуст — блока нет. Ручной выбор (квадрат пикера,
 * HEX, пипетка) пишется в «Последние» сам — строка «Свой цвет» общая
 * (ui/ColorCustomRow.jsx); выбор из «Цветов темы» и «Цветов системы» и «Без
 * рамки» в список не попадают (п. 3 ТЗ).
 *
 * Цвет фона здесь не настраивается — фон только в «Заливке» (п. 2.2 ТЗ).
 *
 * Стороны (ТЗ «Рамка по отдельным сторонам», п. 3.1, Word-стиль): блок
 * «Стороны» — четыре чипа-многоселекта, «Пресеты» — значки-схемы, как «Границы»
 * в Word: квадрат контейнера и полоса на каждой включённой стороне
 * (BorderSidesIcon), подпись — в подсказке и доступном имени кнопки. Блок
 * показывается там, где полосы по сторонам рисуются (showSides — тело
 * фрагмента и карточка): у выделенного текста, облачка реплики, заголовка и
 * термина рамка остаётся полной. Цвет один на все включённые стороны; толщина
 * и скругление — прежние.
 *
 * Значение не хранится внутри: палитра показывает рамку места (`border`) и
 * отдаёт каждое изменение наверх через `onPick` — тогда Ctrl+Z и «Без рамки»
 * сразу видны в самой палитре.
 */
export default function BorderPalette({
  border,
  palette,
  onPick,
  onClear,
  onClose,
  showSides = true,
}) {
  const value = normalizeBorder(border);

  const [widthMin, widthMax] = BORDER_LIMITS.width;
  const [radiusMin, radiusMax] = BORDER_LIMITS.radius;
  // Нативному color-picker нужен конкретный цвет: пока своего нет — цвет темы
  const shown = value.color || palette[0] || '#FFFFFF';

  const patch = (changes) => {
    const next = { ...value, ...changes };

    // Рамки нет (стороны сняты) — выбор цвета включает все стороны: иначе
    // пустой список сторон так и оставил бы рамку без цвета (п. 3.1 ТЗ,
    // «по умолчанию при первом включении рамки — все четыре стороны»)
    if ('color' in changes && !('sides' in changes) && value.sides.length === 0) {
      next.sides = [...BORDER_SIDES];
    }

    onPick(next);
  };

  // Чип или пресет сторон: пока цвета нет, рамка включается первым цветом
  // темы; пустой список сторон — рамки нет (нормализация сбросит и цвет)
  const pickSides = (sides) => onPick({ ...value, sides, color: value.color || shown });

  return (
    <div className="tool-colors tool-border">
      <span className="tool-colors__title">Рамка</span>

      {showSides && (
        <>
          <span className="tool-border__label">Стороны</span>
          <div className="tool-border__sides" role="group" aria-label="Стороны рамки">
            {BORDER_SIDES.map((side) => {
              const active = value.sides.includes(side);

              return (
                <button
                  key={side}
                  type="button"
                  className={`tool-border__side${active ? ' is-active' : ''}`}
                  title={BORDER_SIDE_LABELS[side]}
                  aria-label={`Сторона рамки: ${BORDER_SIDE_LABELS[side]}`}
                  aria-pressed={active}
                  onClick={() => pickSides(toggleBorderSide(value, side))}
                >
                  {BORDER_SIDE_LABELS[side]}
                </button>
              );
            })}
          </div>

          <span className="tool-border__label">Пресеты</span>
          <div className="tool-border__presets" role="group" aria-label="Пресеты сторон рамки">
            {BORDER_SIDE_PRESETS.map((preset) => {
              // Подсвечен только пресет выбранной рамки: пока рамки нет,
              // стороны в палитре не отмечены (как в Word «Границы»)
              const active = value.color !== '' && borderPresetId(value) === preset.id;

              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`tool-border__preset${active ? ' is-active' : ''}`}
                  title={preset.label}
                  aria-label={`Пресет рамки: ${preset.label}`}
                  aria-pressed={active}
                  onClick={() => pickSides(preset.sides)}
                >
                  <BorderSidesIcon sides={preset.sides} size={18} />
                </button>
              );
            })}
          </div>
        </>
      )}

      <RecentColors
        titleClassName="tool-border__label"
        ariaPrefix="Цвет рамки"
        ariaLabel="Последние цвета рамки"
        activeColor={value.color}
        onPick={(color) => patch({ color })}
      />

      <span className="tool-border__label">Цвета темы</span>
      <div className="tool-colors__grid tool-border__theme" role="group" aria-label="Цвета темы">
        {palette.map((color) => {
          const active = value.color === color;

          return (
            <button
              key={color}
              type="button"
              className={`tool-colors__swatch${active ? ' is-active' : ''}`}
              style={{ background: color }}
              title={color}
              aria-label={`Цвет рамки ${color}`}
              aria-pressed={active}
              onClick={() => patch({ color })}
            />
          );
        })}
      </div>

      <span className="tool-border__label">Цвета системы</span>
      <div className="tool-colors__grid tool-border__system" role="group" aria-label="Цвета системы">
        {BORDER_SYSTEM_COLORS.map((item) => {
          const active = value.color === item.value;

          return (
            <button
              key={item.value}
              type="button"
              className={`tool-colors__swatch${active ? ' is-active' : ''}`}
              style={{ background: item.value }}
              title={item.name}
              aria-label={`Цвет рамки: ${item.name}`}
              aria-pressed={active}
              onClick={() => patch({ color: item.value })}
            />
          );
        })}
      </div>

      <span className="tool-border__label">Свой цвет</span>
      <ColorCustomRow
        color={value.color}
        shown={shown}
        onPick={(hex) => patch({ color: hex })}
        rowClassName="tool-border__row"
        colorClassName="tool-border__color"
        hexClassName="tool-border__hex"
        pipetteClassName="tool-border__pipette"
        colorLabel="Свой цвет рамки"
        hexLabel="HEX-код рамки"
        pipetteLabel="Взять цвет рамки пипеткой"
      />

      <span className="tool-border__label">Толщина</span>
      <div className="tool-border__row">
        <input
          type="range"
          className="tool-border__range"
          min={widthMin}
          max={widthMax}
          step={1}
          value={value.width}
          aria-label="Толщина рамки"
          onChange={(event) => patch({ width: Number(event.target.value) })}
        />
        <span className="tool-border__value">{value.width} px</span>
      </div>

      <span className="tool-border__label">Скругление</span>
      <div className="tool-border__row">
        <input
          type="range"
          className="tool-border__range"
          min={radiusMin}
          max={radiusMax}
          step={1}
          value={value.radius}
          aria-label="Скругление рамки"
          onChange={(event) => patch({ radius: Number(event.target.value) })}
        />
        <span className="tool-border__value">{value.radius} px</span>
      </div>

      <span className="tool-border__label">Тип линии</span>
      <div className="tool-border__styles" role="group" aria-label="Тип линии рамки">
        {BORDER_STYLES.map((style) => {
          const active = value.style === style;

          return (
            <button
              key={style}
              type="button"
              className={`tool-border__style${active ? ' is-active' : ''}`}
              title={BORDER_STYLE_LABELS[style]}
              aria-label={`Тип линии: ${BORDER_STYLE_LABELS[style]}`}
              aria-pressed={active}
              onClick={() => patch({ style })}
            >
              <span className="tool-border__sample" style={{ borderTopStyle: style }} />
              <span>{BORDER_STYLE_LABELS[style]}</span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        className="tool-menu__item"
        onClick={() => {
          onClear();
          onClose?.();
        }}
      >
        Без рамки
      </button>
    </div>
  );
}
