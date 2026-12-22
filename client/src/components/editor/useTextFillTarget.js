import { useEffect, useRef } from 'react';
import { useFillStore } from '../../store/fillStore.js';
import { applyTextFill, textFillAtSelection } from './extensions/textFill.js';

/**
 * Фокус ушёл на панель инструментов, в поле примечания или диалог — место
 * заливки остаётся тем же: иначе кнопка гасла бы в момент выбора цвета.
 */
function keepsTarget(active) {
  return Boolean(
    active?.closest?.('.toolbar') || active?.closest?.('.note-popover') || active?.closest?.('.modal-overlay'),
  );
}

/**
 * Rich-text поле как место заливки (п. 1.3 ТЗ): пока курсор в редакторе,
 * кнопка «Заливка» красит выделенный текст меткой fill (extensions/textFill.js).
 *
 * Цель ставится при фокусе и обновляется на изменение документа или выделения:
 * полоска кнопки и палитра видят заливку под курсором, а Ctrl+Z сразу
 * показывает отменённый цвет. token — сквозной номер поля, по нему стор
 * отличает места друг от друга.
 *
 * options.needsSelection — поле не забирает заливку себе без выделения текста:
 * так работают ячейка таблицы (п. 4.6 ТЗ) и текст фрагмента «Текст» /
 * «Важное» (п. 2 ТЗ) — курсор без выделенных слов красит место по умолчанию
 * (ячейку, фон фрагмента), а выделенные слова — меткой fill. Метка на
 * схлопнутом курсоре ничего не закрашивает, поэтому место возвращает
 * options.fallback(); без него поле просто отдаёт заливку (кнопка гаснет,
 * п. 1.4 ТЗ).
 */
export function useTextFillTarget(editor, token, options = {}) {
  // Опции держим в ref: эффект создаётся один раз на редактор
  const configRef = useRef({ needsSelection: false, fallback: null });
  configRef.current = { needsSelection: Boolean(options.needsSelection), fallback: options.fallback ?? null };

  useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;

    const sync = (force = false) => {
      if (editor.isDestroyed) return;

      const store = useFillStore.getState();

      // Без выделения текста заливка относится к месту по умолчанию (ячейке
      // таблицы, фону фрагмента): метка fill на схлопнутом курсоре ничего не
      // закрашивает. Курсор в поле (focus) тоже возвращает место по умолчанию:
      // иначе клик по тексту «Текста» оставлял бы кнопку без цели (п. 1.4 ТЗ)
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
        fill: textFillAtSelection(editor),
        apply: (next) => applyTextFill(editor, next),
      });
    };

    const handleFocus = () => sync(true);
    const handleChange = () => sync();

    const handleBlur = () => {
      window.setTimeout(() => {
        if (editor.isDestroyed) return;
        if (!editor.isFocused && !keepsTarget(document.activeElement)) {
          useFillStore.getState().clearTarget(token);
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
      useFillStore.getState().clearTarget(token);
    };
  }, [editor, token]);
}
