import { useEffect, useRef } from 'react';
import { useBorderStore } from '../../store/borderStore.js';
import { applyTextBorder, textBorderAtSelection } from './extensions/textBorder.js';

/**
 * Фокус ушёл на панель инструментов, в поле примечания или диалог — место
 * рамки остаётся тем же: иначе кнопка гасла бы в момент выбора цвета.
 */
function keepsTarget(active) {
  return Boolean(
    active?.closest?.('.toolbar') || active?.closest?.('.note-popover') || active?.closest?.('.modal-overlay'),
  );
}

/**
 * Rich-text поле как место рамки (ТЗ «Рамка», п. 4.1): пока курсор в редакторе,
 * кнопка «Рамка» обводит выделенный текст меткой border (extensions/textBorder.js).
 *
 * Цель ставится при фокусе и обновляется на изменение документа или выделения:
 * полоска кнопки и палитра видят рамку под курсором, а Ctrl+Z сразу показывает
 * отменённый цвет. token — сквозной номер поля, по нему стор отличает места
 * друг от друга.
 *
 * options.needsSelection — поле не забирает рамку себе без выделения текста:
 * так работают фрагменты «Текст» / «Важное» — курсор без выделенных слов
 * обводит место по умолчанию (карточку фрагмента), а выделенные слова — меткой
 * border. Метка на схлопнутом курсоре ничего не обводит, поэтому место
 * возвращает options.fallback(); без него поле просто отдаёт рамку (кнопка
 * гаснет, п. 1.5 ТЗ).
 */
export function useTextBorderTarget(editor, token, options = {}) {
  // Опции держим в ref: эффект создаётся один раз на редактор
  const configRef = useRef({ needsSelection: false, fallback: null });
  configRef.current = { needsSelection: Boolean(options.needsSelection), fallback: options.fallback ?? null };

  useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;

    const sync = (force = false) => {
      if (editor.isDestroyed) return;

      const store = useBorderStore.getState();

      // Без выделения текста рамка относится к месту по умолчанию (карточке
      // фрагмента): метка border на схлопнутом курсоре ничего не обводит.
      // Курсор в поле (focus) тоже возвращает место по умолчанию: иначе клик по
      // тексту «Текста» оставлял бы кнопку без цели (п. 1.5 ТЗ)
      if (configRef.current.needsSelection && editor.state.selection.empty) {
        const { fallback } = configRef.current;

        if (store.target?.id === token || (fallback && editor.isFocused)) {
          if (fallback) fallback();
          else store.clearTarget(token);
        }
        return;
      }

      // Цель обновляем, только пока поле в фокусе или уже выбрано: транзакции
      // чужого (неактивного) редактора её не перебивают
      if (!force && !editor.isFocused && store.target?.id !== token) return;

      store.setTarget({
        id: token,
        kind: 'text',
        border: textBorderAtSelection(editor),
        apply: (next) => applyTextBorder(editor, next),
      });
    };

    const handleFocus = () => sync(true);
    const handleChange = () => sync();

    const handleBlur = () => {
      window.setTimeout(() => {
        if (editor.isDestroyed) return;
        if (!editor.isFocused && !keepsTarget(document.activeElement)) {
          useBorderStore.getState().clearTarget(token);
        }
      }, 0);
    };

    editor.on('focus', handleFocus);
    editor.on('selectionUpdate', handleChange);
    editor.on('transaction', handleChange);
    editor.on('blur', handleBlur);

    return () => {
      editor.off('focus', handleFocus);
      editor.off('selectionUpdate', handleChange);
      editor.off('transaction', handleChange);
      editor.off('blur', handleBlur);
      useBorderStore.getState().clearTarget(token);
    };
  }, [editor, token]);
}
