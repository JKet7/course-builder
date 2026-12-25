import {
  FILL_DIRECTIONS,
  FILL_DIRECTION_ARROWS,
  FILL_DIRECTION_LABELS,
  FILL_LIMITS,
  FILL_SYSTEM_COLORS,
  normalizeFill,
} from '../../../utils/fill.js';
import { useRecentColorsStore } from '../../../store/recentColorsStore.js';
import ColorCustomRow from '../../ui/ColorCustomRow.jsx';
import RecentColors from '../../ui/RecentColors.jsx';

/**
 * Палитра «Заливка» (п. 3.1–3.4, 4.3 ТЗ): цвета темы, цвета системы, свой
 * цвет (пипетка + HEX), градиент (два цвета и четыре направления),
 * прозрачность 0–100 % и «Без заливки».
 *
 * Сверху — «Последние» (ТЗ «Последние цвета и пипетка», п. 2, 4): общий для
 * всех палитр список, пока он пуст — блока нет. Пипетка и поле HEX — общая
 * строка «Свой цвет» (ui/ColorCustomRow.jsx).
 *
 * Значение не хранится внутри: палитра показывает заливку места (`fill`) и
 * отдаёт каждое изменение наверх через `onPick` — тогда Ctrl+Z и кнопка
 * «Без заливки» сразу видны в самой палитре. Локально живёт только текст
 * HEX-поля, чтобы можно было набрать цвет посимвольно.
 *
 * Своей подсказки под ползунком нет: цвет текста на заливке подбирается
 * автоматически по яркости фона (п. 3.5 ТЗ).
 */
export default function FillPalette({ fill, palette, onPick, onClear, onClose }) {
  const value = normalizeFill(fill);

  const [min, max] = FILL_LIMITS.opacity;
  // Ползунок «Прозрачность»: 0 — плотная заливка, 100 — прозрачная (п. 3.4 ТЗ)
  const transparent = max - value.opacity;
  const gradient = Boolean(value.color2);
  // Нативному color-picker нужен конкретный цвет: пока своего нет — цвет темы
  const shown = value.color || palette[0] || '#FFFFFF';

  const patch = (changes) => onPick({ ...value, ...changes });

  // Ручной выбор цвета — квадрат пикера, HEX или пипетка. Цвета темы, цвета
  // системы и «Без заливки» в «Последние» не попадают (п. 3 ТЗ)
  const pickColor = (hex) => patch({ color: hex });

  // «Последние»: у градиента сохраняются оба стопа, даже если пользователь
  // тронул только один (п. 3, 8 ТЗ)
  const rememberColor = (hex) => {
    const store = useRecentColorsStore.getState();
    if (gradient) store.addColors([hex, value.color2 || '#FFFFFF']);
    else store.addColor(hex);
  };

  // Второй стоп градиента: сам блок не меняется (п. 9 ТЗ), но его цвет
  // запоминается вместе с первым
  const pickSecondColor = (hex) => {
    patch({ color2: hex });
    useRecentColorsStore.getState().addColors([value.color || shown, hex]);
  };

  const toggleGradient = (on) => {
    // Без основного цвета градиента не бывает (см. normalizeFill)
    if (on) patch({ color: shown, color2: value.color2 || '#FFFFFF' });
    else patch({ color2: '' });
  };

  return (
    <div className="tool-colors tool-fill">
      <span className="tool-colors__title">Заливка</span>

      <RecentColors
        titleClassName="tool-fill__label"
        ariaPrefix="Заливка"
        ariaLabel="Последние цвета заливки"
        activeColor={value.color}
        onPick={(color) => patch({ color })}
      />

      <span className="tool-fill__label">Цвета темы</span>
      <div className="tool-colors__grid tool-fill__theme" role="group" aria-label="Цвета темы">
        {palette.map((color) => {
          const active = value.color === color;

          return (
            <button
              key={color}
              type="button"
              className={`tool-colors__swatch${active ? ' is-active' : ''}`}
              style={{ background: color }}
              title={color}
              aria-label={`Заливка ${color}`}
              aria-pressed={active}
              onClick={() => patch({ color })}
            />
          );
        })}
      </div>

      <span className="tool-fill__label">Цвета системы</span>
      <div className="tool-colors__grid tool-fill__system" role="group" aria-label="Цвета системы">
        {FILL_SYSTEM_COLORS.map((item) => {
          const active = value.color === item.value;

          return (
            <button
              key={item.value}
              type="button"
              className={`tool-colors__swatch${active ? ' is-active' : ''}`}
              style={{ background: item.value }}
              title={item.name}
              aria-label={`Заливка: ${item.name}`}
              aria-pressed={active}
              onClick={() => patch({ color: item.value })}
            />
          );
        })}
      </div>

      <span className="tool-fill__label">Свой цвет</span>
      <ColorCustomRow
        color={value.color}
        shown={shown}
        onPick={pickColor}
        onRemember={rememberColor}
        rowClassName="tool-fill__row"
        colorClassName="tool-fill__color"
        hexClassName="tool-fill__hex"
        pipetteClassName="tool-fill__pipette"
        colorLabel="Свой цвет заливки"
        hexLabel="HEX-код заливки"
        pipetteLabel="Взять цвет заливки пипеткой"
      />

      <label className="tool-fill__check">
        <input
          type="checkbox"
          className="tool-fill__check-input"
          checked={gradient}
          onChange={(event) => toggleGradient(event.target.checked)}
        />
        <span>Градиент</span>
      </label>

      {gradient && (
        <div className="tool-fill__gradient">
          <div className="tool-fill__row">
            <input
              type="color"
              className="tool-fill__color"
              value={value.color2 || '#FFFFFF'}
              aria-label="Второй цвет градиента"
              onChange={(event) => pickSecondColor(event.target.value.toUpperCase())}
            />
            <span className="tool-fill__value">{value.color2}</span>
          </div>
          <div className="tool-fill__directions" role="group" aria-label="Направление градиента">
            {FILL_DIRECTIONS.map((direction) => {
              const active = value.direction === direction;

              return (
                <button
                  key={direction}
                  type="button"
                  className={`tool-fill__direction${active ? ' is-active' : ''}`}
                  title={FILL_DIRECTION_LABELS[direction]}
                  aria-label={FILL_DIRECTION_LABELS[direction]}
                  aria-pressed={active}
                  onClick={() => patch({ direction })}
                >
                  {FILL_DIRECTION_ARROWS[direction]}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <span className="tool-fill__label">Прозрачность</span>
      <div className="tool-fill__row">
        <input
          type="range"
          className="tool-fill__range"
          min={min}
          max={max}
          step={5}
          value={transparent}
          aria-label="Прозрачность заливки"
          onChange={(event) => patch({ opacity: max - Number(event.target.value) })}
        />
        <span className="tool-fill__value">{transparent}%</span>
      </div>

      <button
        type="button"
        className="tool-menu__item"
        onClick={() => {
          onClear();
          onClose?.();
        }}
      >
        Без заливки
      </button>
    </div>
  );
}
