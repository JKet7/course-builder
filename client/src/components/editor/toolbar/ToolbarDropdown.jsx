import { useEffect, useRef, useState } from 'react';
import Icon from '../../ui/Icon.jsx';

/**
 * Кнопка панели инструментов с выпадающей панелью.
 * Дети — функция ({ close }) => JSX либо готовые элементы.
 * Панель закрывается по клику вне неё и по Escape.
 *
 * icon — имя иконки из Icon.jsx или готовый элемент (например, буква A
 * с цветной полоской у кнопки «Цвет текста»). ariaLabel задаёт доступное имя,
 * когда значок свой и подписи `label` нет.
 *
 * Клавиатура: Enter/Space на кнопке открывают панель, Esc закрывает и
 * возвращает фокус на кнопку, стрелки (←/→/↑/↓), Home/End и Tab переводят
 * фокус по пунктам панели (Tab не уводит из открытой панели).
 */

/** Пункты панели, между которыми ходят стрелки: кнопки, поля и ссылки. */
const PANEL_ITEMS =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

export default function ToolbarDropdown({
  icon,
  label = '',
  title,
  ariaLabel,
  active = false,
  disabled = false,
  align = 'left',
  className = '',
  buttonClassName = '',
  children,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointer = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
        // Фокус не должен пропадать: после Esc он снова на кнопке панели
        if (rootRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  // Стрелками ходим по пунктам открытой панели: из кнопки — в первый пункт,
  // дальше по кругу. Клик по стрелке не должен уводить фокус из панели.
  const handleKeyDown = (event) => {
    if (!open) return;
    const panel = rootRef.current?.querySelector('.tool-dropdown__panel');
    if (!panel) return;
    const items = [...panel.querySelectorAll(PANEL_ITEMS)];
    if (!items.length) return;

    const current = items.indexOf(document.activeElement);
    const last = items.length - 1;
    let next = -1;

    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = current < 0 ? last : (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    // Tab тоже ходит по кругу внутри панели: иначе фокус уехал бы на соседние
    // кнопки панели инструментов, а палитра осталась бы открытой
    else if (event.key === 'Tab') next = event.shiftKey ? (current <= 0 ? last : current - 1) : (current < 0 ? 0 : (current + 1) % items.length);

    if (next < 0) return;
    event.preventDefault();
    items[next].focus();
  };

  return (
    <div
      className={['tool-dropdown', `tool-dropdown--${align}`, className].filter(Boolean).join(' ')}
      ref={rootRef}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        className={['tool-btn', 'tool-btn--dropdown', active || open ? 'is-active' : '', buttonClassName]
          .filter(Boolean)
          .join(' ')}
        title={title ?? label}
        aria-label={ariaLabel ?? (label || title || undefined)}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
      >
        {typeof icon === 'string' && icon ? <Icon name={icon} size={16} /> : icon}
        {label && <span className="tool-btn__label">{label}</span>}
        <Icon name="chevronDown" size={14} />
      </button>

      {open && (
        <div className="tool-dropdown__panel" role="menu">
          {typeof children === 'function' ? children({ close: () => setOpen(false) }) : children}
        </div>
      )}
    </div>
  );
}
