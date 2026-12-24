import { normalizeDialogData } from './dialog.js';
import { audioFileName } from './audio.js';
import { cardOutlineLabel } from './card.js';
import { docToText, getContentTypeLabel, normalizeContentData } from './helpers.js';

/**
 * ТЗ «Содержание слайда»: единая подпись фрагмента контента.
 *
 * Одну и ту же строку показывают навигация по слайду (`SlideOutline`),
 * поиск по документу (`DocumentSearch`) и справка — поэтому правило имени
 * живёт в одном месте, а не повторяется в каждом компоненте.
 *
 * У «Текста» и «Важного» подпись — начало документа (Tiptap-документ —
 * это не текст, а дерево), у остальных типов — своё поле: alt картинки,
 * подпись видео, заголовок чек-листа, имя файла кода, персонаж диалога.
 * Если поля пустые — название типа («Текст», «Картинка»…).
 */

/** Длина подписи в списке: длинный текст обрезается с многоточием. */
export const CONTENT_LABEL_LENGTH = 42;

/** Подпись по умолчанию, когда у фрагмента нет своего текста. */
const CONTENT_LABEL_FALLBACKS = {
  text: 'Текст',
  important: 'Важное',
  image: 'Картинка',
  video: 'Видео',
  table: 'Таблица',
  checklist: 'Чек-лист',
  code: 'Код',
  replica: 'Диалог',
  audio: 'Аудио',
  // Карточка без названия (ТЗ «Карточка», п. 4.3, 7) — так её показывают
  // «Содержание», поиск и справка
  card: 'Карточка без названия',
};

/** Белый пробел → один пробел, длинный текст → обрезка с «…». */
export function truncateContentLabel(value, max = CONTENT_LABEL_LENGTH) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';
  if (text.length <= max) return text;

  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Подпись фрагмента контента для навигации, поиска и справки. */
export function contentLabel(content) {
  const type = content?.type;
  const fallback = CONTENT_LABEL_FALLBACKS[type] ?? getContentTypeLabel(type);
  const data = normalizeContentData(type, content?.data);

  switch (type) {
    case 'text':
    case 'important':
      return truncateContentLabel(docToText(data)) || fallback;

    case 'image':
      return truncateContentLabel(data.alt) || fallback;

    case 'video':
      return truncateContentLabel(data.caption) || fallback;

    case 'table': {
      // Заголовок таблицы — первая ячейка верхней строки, если она есть:
      // «Таблица» без него ничего не говорит о фрагменте
      const head = data.headerRow ? docToText(data.cells?.[0]?.[0]) : '';
      return truncateContentLabel(head) || fallback;
    }

    case 'checklist':
      return truncateContentLabel(data.title) || fallback;

    case 'code':
      return truncateContentLabel(data.filename) || fallback;

    case 'replica': {
      // Диалог: имя первого персонажа (старый формат — одна реплика)
      const dialog = normalizeDialogData(data);
      return truncateContentLabel(dialog.lines?.[0]?.character) || fallback;
    }

    case 'audio':
      // Сначала подпись записи, затем имя файла из ссылки (адрес целиком
      // не годится: «/uploads/» и домен одинаковы у всех файлов)
      return (
        truncateContentLabel(data.title) || truncateContentLabel(audioFileName(data.url)) || fallback
      );

    case 'card':
      // Своё название пункта «Содержания» (ТЗ «Переименование в содержании»,
      // п. 5) главнее названия из шапки карточки; без обоих — «Карточка без
      // названия», чтобы пункт списка не оставался пустым
      return truncateContentLabel(cardOutlineLabel(data)) || fallback;

    default:
      return fallback;
  }
}
