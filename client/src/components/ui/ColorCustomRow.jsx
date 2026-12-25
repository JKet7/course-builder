import { useEffect, useRef, useState } from 'react';
import { normalizeHex } from '../../utils/themes.js';
import { useRecentColorsStore } from '../../store/recentColorsStore.js';
import ColorPipette from './ColorPipette.jsx';

/**
 * Строка «Свой цвет» (ТЗ «Последние цвета и пипетка», п. 2, 3, 6): квадрат
 * нативного пикера, поле HEX и кнопка-пипетка. Одна на все палитры
 * приложения — «Заливка», «Рамка», «Цвет текста», «Выделение», рамки и
 * маркеры картинки.
 *
 * Значение не хранится внутри: цвет приходит сверху (`color`), каждое
 * изменение уходит наверх через `onPick`. Локально живёт только текст
 * HEX-поля, чтобы цвет можно было набрать посимвольно.
 *
 * Ручной выбор — квадрат пикера, HEX и пипетка — сразу попадает в «Последние»
 * (п. 3 ТЗ); выбор из «Цветов темы» и «Цветов системы» и сбросы делает сама
 * палитра и сюда не попадает.
 */
export default function ColorCustomRow({
  color,
  shown,
  onPick,
  remember = true,
  onRemember,
  rowClassName = 'tool-colors__row',
  colorClassName = 'tool-colors__color',
  hexClassName = 'tool-colors__hex',
  pipetteClassName = '',
  colorLabel = 'Свой цвет',
  hexLabel = 'HEX-код цвета',
  pipetteLabel = 'Взять цвет пипеткой',
}) {
  const [hexText, setHexText] = useState(color);
  // Поле правили руками с прошлого ухода из него: только тогда уход из поля
  // что-то значит — простой Tab через поле не пишет цвет в «Последние»
  const edited = useRef(false);

  // Цвет изменился снаружи (палитра, пипетка, Ctrl+Z, сброс) — поле HEX
  // показывает актуальный цвет
  useEffect(() => {
    setHexText(color);
  }, [color]);

  // Ручной выбор попадает в «Последние» (п. 3 ТЗ). Палитра может решить сама,
  // что запомнить, — например, «Заливка» в градиенте пишет оба стопа (п. 8 ТЗ)
  const keep = (hex) => {
    if (!remember) return;
    if (onRemember) onRemember(hex);
    else useRecentColorsStore.getState().addColor(hex);
  };

  // Ручной выбор: квадрат пикера или пипетка — цвет уже готовый
  const pickColor = (hex) => {
    onPick?.(hex);
    keep(hex);
  };

  const changeHex = (text) => {
    edited.current = true;
    setHexText(text);
    const hex = normalizeHex(text);
    if (!hex) return;
    onPick?.(hex);
    // В «Последние» — только целиком набранный цвет: иначе '#123' из '#123456'
    // оставил бы в списке '#112233' (п. 3, 8 ТЗ)
    if (text.trim().length >= 7) keep(hex);
  };

  // Уход из поля: недописанный HEX не остаётся в поле, короткая запись (#abc)
  // запоминается здесь — она тоже ручной выбор (п. 3, 8 ТЗ)
  const commitHex = () => {
    const hex = normalizeHex(hexText);
    setHexText(color);
    if (!edited.current) return;
    edited.current = false;
    if (hex && hex !== color) onPick?.(hex);
    if (hex) keep(hex);
  };

  const hexInvalid = hexText.trim() !== '' && !normalizeHex(hexText);
  const pickerValue = normalizeHex(shown) ?? normalizeHex(color) ?? '#FFFFFF';

  return (
    <div className={rowClassName}>
      <input
        type="color"
        className={colorClassName}
        value={pickerValue}
        aria-label={colorLabel}
        onChange={(event) => pickColor(event.target.value.toUpperCase())}
      />
      <input
        type="text"
        className={`tool-input ${hexClassName}${hexInvalid ? ' is-invalid' : ''}`}
        value={hexText}
        placeholder="#RRGGBB"
        maxLength={7}
        spellCheck={false}
        aria-label={hexLabel}
        aria-invalid={hexInvalid}
        onChange={(event) => changeHex(event.target.value)}
        onBlur={commitHex}
      />
      <ColorPipette className={pipetteClassName} label={pipetteLabel} onPick={pickColor} />
    </div>
  );
}
