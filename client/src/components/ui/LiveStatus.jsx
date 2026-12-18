/**
 * Скрытое сообщение для скринридера: «Перемещено на позицию N».
 * Видимых стрелок перестановки нет, поэтому о сдвиге сообщает aria-live —
 * его наполняет useListReorder после drop или шага с ручки.
 */
export default function LiveStatus({ text }) {
  return (
    <span className="visually-hidden" role="status" aria-live="polite">
      {text}
    </span>
  );
}
