import { useState } from 'react';
import { pickScreenColor } from '../../utils/eyeDropper.js';
import Icon from './Icon.jsx';

/**
 * Кнопка-пипетка (ТЗ «Последние цвета и пипетка», п. 2, 6): системная пипетка
 * браузера рядом с полем HEX. Одна на все палитры приложения.
 *
 * Если браузер пипетку не поддерживает, кнопка не скрывается: при клике под
 * строкой появляется понятное сообщение (п. 6 ТЗ), а ручной ввод HEX рядом
 * остаётся запасным вариантом. Отмена пипетки (Esc) проходит молча.
 */
export default function ColorPipette({
  onPick,
  label = 'Взять цвет пипеткой',
  className = '',
  disabled = false,
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const takeColor = async () => {
    if (busy) return;
    setBusy(true);
    const result = await pickScreenColor();
    setBusy(false);
    // Отмена (Esc) — сообщения нет; нет поддержки или сбой — показываем текст
    setMessage(result.ok ? '' : result.message || '');
    if (result.ok) onPick?.(result.color);
  };

  return (
    <>
      <button
        type="button"
        className={['tool-pipette', className].filter(Boolean).join(' ')}
        title={label}
        aria-label={label}
        disabled={disabled || busy}
        onClick={takeColor}
      >
        <Icon name="eyedropper" size={16} />
      </button>
      {message && (
        <p className="tool-pipette__message" role="status">{message}</p>
      )}
    </>
  );
}
