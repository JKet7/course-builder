import { useCallback, useEffect, useRef, useState } from 'react';

/** Подписи статуса автосохранения. */
export const SAVE_STATUS_LABELS = {
  idle: '',
  pending: 'Есть несохранённые изменения…',
  saving: 'Сохраняем…',
  saved: 'Сохранено',
  error: 'Не удалось сохранить',
};

/**
 * Автосохранение с задержкой (по умолчанию 700 мс).
 * `queue(data)` запоминает последние данные; `flushNow()` отправляет их сразу.
 * При размонтировании несохранённые данные тоже уходят на сервер.
 *
 * Таймер мог сработать раньше flushNow (например, «Дублировать» нажали, когда
 * сохранение уже идёт) — тогда flushNow сначала дожидается этого запроса, и
 * только потом отвечает: иначе копию попросили бы по старым данным
 * (ТЗ «Дублирование фрагментов и карточек», п. 1).
 */
export default function useAutoSave(onSave, { delay = 700 } = {}) {
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);
  const pending = useRef(null);
  // Запрос, который уже ушёл на сервер, но ещё не ответил
  const inFlight = useRef(null);
  const saveRef = useRef(onSave);

  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  const flush = useCallback(async () => {
    if (inFlight.current) await inFlight.current;

    if (!pending.current) return null;

    const data = pending.current;
    pending.current = null;
    setStatus('saving');

    const request = saveRef.current?.(data) ?? null;
    inFlight.current = Promise.resolve(request)
      .catch(() => {})
      .then(() => {
        inFlight.current = null;
      });

    const result = await request;
    setStatus(result && result.ok === false ? 'error' : 'saved');
    return result ?? null;
  }, []);

  const queue = useCallback(
    (data) => {
      pending.current = data;
      setStatus('pending');

      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        flush();
      }, delay);
    },
    [delay, flush],
  );

  const flushNow = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    return flush();
  }, [flush]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      // Последнее изменение не теряем: отправляем при уходе с карточки/слайда
      if (pending.current) saveRef.current?.(pending.current);
      pending.current = null;
    },
    [],
  );

  return { status, queue, flushNow };
}
