import { useEffect, useState } from 'react';
import {
  BORDER_LIMITS,
  BORDER_STYLES,
  BORDER_STYLE_LABELS,
  BORDER_SYSTEM_COLORS,
  normalizeBorder,
} from '../../../utils/border.js';
import { normalizeHex } from '../../../utils/themes.js';

/**
 * Палитра «Рамка» (п. 2.1–2.3 ТЗ): цвета темы, цвета системы, свой цвет
 * (пипетка + HEX), толщина 1–2 px, скругление 8–12 px, тип линии
 * (сплошная / пунктир / точка) и «Без рамки».
 *
 * Цвет фона здесь не настраивается — фон только в «Заливке» (п. 2.2 ТЗ).
 *
 * Значение не хранится внутри: палитра показывает рамку места (`border`) и
 * отдаёт каждое изменение наверх через `onPick` — тогда Ctrl+Z и «Без рамки»
 * сразу видны в самой палитре. Локально живёт только текст HEX-поля, чтобы
 * можно было набрать цвет посимвольно.
 */
export default function BorderPalette({ border, palette, onPick, onClear, onClose }) {
  const value = normalizeBorder(border);
  const [hexText, setHexText] = useState(value.color);

  // Рамка изменилась снаружи (выбор цвета, «Без рамки», Ctrl+Z) — поле HEX
  // показывает актуальный цвет
  useEffect(() => {
    setHexText(value.color);
  }, [value.color]);

  const [widthMin, widthMax] = BORDER_LIMITS.width;
  const [radiusMin, radiusMax] = BORDER_LIMITS.radius;
  // Нативному color-picker нужен конкретный цвет: пока своего нет — цвет темы
  const shown = value.color || palette[0] || '#FFFFFF';
  const hexInvalid = hexText.trim() !== '' && !normalizeHex(hexText);

  const patch = (changes) => onPick({ ...value, ...changes });

  const changeHex = (text) => {
    setHexText(text);
    const hex = normalizeHex(text);
    if (hex) patch({ color: hex });
  };

  return (
    <div className="tool-colors tool-border">
      <span className="tool-colors__title">Рамка</span>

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
      <div className="tool-border__row">
        <input
          type="color"
          className="tool-border__color"
          value={shown}
          aria-label="Свой цвет рамки"
          onChange={(event) => patch({ color: event.target.value.toUpperCase() })}
        />
        <input
          type="text"
          className={`tool-input tool-border__hex${hexInvalid ? ' is-invalid' : ''}`}
          value={hexText}
          placeholder="#RRGGBB"
          maxLength={7}
          spellCheck={false}
          aria-label="HEX-код рамки"
          aria-invalid={hexInvalid}
          onChange={(event) => changeHex(event.target.value)}
          onBlur={() => setHexText(value.color)}
        />
      </div>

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
