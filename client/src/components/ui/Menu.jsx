import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

/**
 * Меню действий строки — кнопка «⋮» (три точки, иконка `more`).
 *
 * Доступность: aria-haspopup="menu", aria-expanded, пункты — role="menuitem";
 * закрывается по клику вне меню и по Esc (фокус возвращается на «⋮»),
 * стрелки вверх/вниз, Home и End ходят по пунктам. Список всегда в разметке
 * и скрыт атрибутом hidden — как раньше у <details>.
 *
 * items: [{ key, label, icon, variant?: 'danger', onClick }]
 * icon — иконка кнопки-триггера, align — к какой стороне прижать список.
 * triggerText — подпись рядом с иконкой (кнопка-меню «Добавить блок» в разделе,
 * тогда у триггера класс menu__trigger--text: он не круглый, а в ширину текста).
 */
export default function Menu({
  label = 'Действия',
  items = [],
  icon = 'more',
  align = 'right',
  triggerClassName = '',
  triggerText = null,
}) {
  const visible = items.filter(Boolean);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const focusOnOpen = useRef(null);

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const itemNodes = () => [...(listRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];

  const focusItem = (index) => {
    const nodes = itemNodes();
    if (nodes.length === 0) return;

    nodes[(index + nodes.length) % nodes.length]?.focus();
  };

  // Открытие с клавиатуры: список появляется после рендера — фокус ставим следом.
  useEffect(() => {
    if (!open || focusOnOpen.current === null) return;

    focusItem(focusOnOpen.current);
    focusOnOpen.current = null;
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };

    const handleKey = (event) => {
      if (event.key !== 'Escape') return;

      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);

    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (visible.length === 0) return null;

  const handleTriggerKeyDown = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

    event.preventDefault();
    focusOnOpen.current = event.key === 'ArrowUp' ? -1 : 0;
    if (open) focusItem(focusOnOpen.current);
    else setOpen(true);
  };

  const handleListKeyDown = (event) => {
    const nodes = itemNodes();
    const current = nodes.indexOf(document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusItem(current < 0 ? 0 : current + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusItem(current <= 0 ? -1 : current - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(-1);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  /** Пункт закрывает меню и возвращает фокус на «⋮» — как требует меню действий. */
  const select = (item) => (event) => {
    close(true);
    item.onClick?.(event);
  };

  return (
    <div className={['menu', open ? 'menu--open' : ''].filter(Boolean).join(' ')} ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className={['menu__trigger', triggerText ? 'menu__trigger--text' : '', triggerClassName]
          .filter(Boolean)
          .join(' ')}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
      >
        <Icon name={icon} size={16} />
        {triggerText && <span className="menu__trigger-text">{triggerText}</span>}
      </button>

      <div
        ref={listRef}
        className={['menu__list', align === 'left' ? 'menu__list--left' : ''].filter(Boolean).join(' ')}
        role="menu"
        aria-label={label}
        hidden={!open}
        onKeyDown={handleListKeyDown}
      >
        {visible.map((item) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            className={['menu__item', item.variant === 'danger' ? 'menu__item--danger' : '']
              .filter(Boolean)
              .join(' ')}
            onClick={select(item)}
          >
            {item.icon && <Icon name={item.icon} size={16} />}
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
