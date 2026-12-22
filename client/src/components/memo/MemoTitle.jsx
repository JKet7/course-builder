import { DocContent } from '../content/ContentRenderer.jsx';
import { useFillDark } from '../../store/fillStore.js';
import { fillStyle } from '../../utils/fill.js';
import { docToText, textToDoc } from '../../utils/helpers.js';

/** Похоже ли значение на Tiptap-документ. */
const isDoc = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.type === 'doc';

/**
 * Документ заголовка карточки памятки.
 * Новые карточки хранят titleDoc, старые — только простой title: его
 * показываем через тот же Tiptap-рендер, чтобы оформление было единым.
 */
export function memoTitleDoc(title, titleDoc) {
  if (isDoc(titleDoc) && docToText(titleDoc)) return titleDoc;
  return textToDoc(title ?? '');
}

/**
 * Заголовок карточки в просмотре и печати.
 * Форматирование (жирный, курсив, ссылки, выравнивание) сохраняется;
 * пустой заголовок заменяется подсказкой. Заливка заголовка (ТЗ «Заливка»,
 * подзадача 9) — фон и контрастный цвет текста, как у фрагмента.
 */
export default function MemoTitle({
  title,
  titleDoc,
  className = 'memo-card__title',
  fallback = 'Без названия',
  onLinkClick,
  fill = null,
}) {
  const dark = useFillDark();
  const style = fillStyle(fill, { dark });
  const styled = Object.keys(style).length > 0;
  const formatted = isDoc(titleDoc) && docToText(titleDoc) ? titleDoc : null;
  const plain = String(title ?? '').trim();
  const doc = formatted ?? (plain ? textToDoc(plain) : null);

  if (!doc) {
    return (
      <div className={className} style={style}>
        {fallback}
      </div>
    );
  }

  return (
    <div className={styled ? `${className} memo-title--fill` : className} style={style}>
      <DocContent doc={doc} onLinkClick={onLinkClick} />
    </div>
  );
}