import { useRef } from 'react';
import { normalizeHex } from '../../utils/themes.js';
import { useRecentColorsStore } from '../../store/recentColorsStore.js';
import ColorPipette from '../ui/ColorPipette.jsx';
import RecentColors from '../ui/RecentColors.jsx';

/**
 * Поле цвета темы: нативный color-picker + HEX-поле, кнопка-пипетка и блок
 * «Последние» (ТЗ «Последние цвета и пипетка», п. 5 — места 8 и 9: 6 ролей
 * цвета и 10 цветов палитры «Цвета темы»). Пипетка и «Последние» — общие
 * компоненты приложения (`ui/ColorPipette`, `ui/RecentColors`), список
 * «Последних» — тот же, что в «Заливке», «Рамке» и тулбаре.
 *
 * Значение хранится строкой как есть, формат проверяется при сохранении формы.
 * В «Последние» попадает только ручной выбор — пикер, HEX или пипетка (п. 3 ТЗ).
 *
 * Блок «Последние» показывается только у того поля, которое правят сейчас
 * (`active`): в форме темы 16 цветовых полей, и 16 одинаковых списков на одном
 * экране были бы нечитаемы. Пипетка есть у каждого поля.
 */
export default function ColorField({
  name,
  label,
  hint,
  value,
  error,
  compact = false,
  active = false,
  onChange,
  onActivate,
}) {
  const pickerValue = normalizeHex(value) ?? '#FFFFFF';
  // Поле HEX правили руками: только тогда уход из поля что-то значит —
  // простой Tab через поле не пишет цвет в «Последние»
  const edited = useRef(false);

  // Ручной выбор попадает в «Последние» (п. 3 ТЗ); выбор из палитр темы и
  // системы сюда не приходит — это делает сам тулбар
  const keep = (hex) => {
    if (!normalizeHex(hex)) return;
    useRecentColorsStore.getState().addColor(hex);
  };

  // Пикер и пипетка: цвет уже готовый — применяем и запоминаем
  const pick = (hex) => {
    onChange(hex);
    keep(hex);
  };

  const changeHex = (text) => {
    edited.current = true;
    onChange(text);
    // В «Последние» — только целиком набранный цвет: иначе '#123' из '#123456'
    // оставил бы в списке '#112233' (п. 3, 8 ТЗ)
    if (text.trim().length >= 7) keep(text);
  };

  // Уход из поля: короткая запись (#abc) запоминается здесь — она тоже ручной
  // выбор (п. 3, 8 ТЗ)
  const commitHex = () => {
    const hex = normalizeHex(value);
    if (!edited.current) return;
    edited.current = false;
    if (hex) keep(hex);
  };

  if (compact) {
    return (
      <div className="color-field__swatch-item" onFocus={onActivate} onMouseDown={onActivate}>
        <span
          className={['color-field__swatch', error ? 'color-field__swatch--invalid' : ''].filter(Boolean).join(' ')}
          style={{ background: pickerValue }}
          title={`${label}: ${value}`}
        >
          <input
            type="color"
            className="color-field__input"
            value={pickerValue}
            aria-label={`${label}: выбрать цвет`}
            onChange={(event) => pick(event.target.value.toUpperCase())}
          />
        </span>
        <ColorPipette
          className="color-field__pipette"
          label={`Взять цвет пипеткой: ${label}`}
          onPick={pick}
        />
      </div>
    );
  }

  return (
    <div
      className={['color-field', error ? 'color-field--invalid' : ''].filter(Boolean).join(' ')}
      onFocus={onActivate}
      onMouseDown={onActivate}
    >
      <span className="color-field__picker" style={{ background: pickerValue }}>
        <input
          type="color"
          className="color-field__input"
          value={pickerValue}
          aria-label={`${label}: выбрать цвет`}
          onChange={(event) => pick(event.target.value.toUpperCase())}
        />
      </span>

      <div className="color-field__body">
        <label className="color-field__label" htmlFor={`theme-color-${name}`}>
          {label}
        </label>
        <div className="color-field__row">
          <input
            id={`theme-color-${name}`}
            name={`theme-${name}`}
            className={error ? 'input input--sm input--invalid' : 'input input--sm'}
            value={value}
            spellCheck={false}
            maxLength={7}
            placeholder="#AABBCC"
            aria-invalid={error ? 'true' : undefined}
            onChange={(event) => changeHex(event.target.value)}
            onBlur={commitHex}
          />
          <ColorPipette label={`Взять цвет пипеткой: ${label}`} onPick={pick} />
        </div>
        {hint && !error && <span className="field__hint">{hint}</span>}
        {error && <span className="field__error">{error}</span>}
        {active && (
          <RecentColors
            className="color-field__recent"
            ariaLabel={`Последние цвета для поля «${label}»`}
            // Клик по «Последним» — тоже выбор пользователя: цвет применяется,
            // а на первое место его поднимает сам RecentColors (п. 4 ТЗ)
            activeColor={normalizeHex(value) ?? ''}
            onPick={onChange}
          />
        )}
      </div>
    </div>
  );
}
