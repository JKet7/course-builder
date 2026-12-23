import { DocContent } from '../content/ContentRenderer.jsx';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import { borderStyle } from '../../utils/border.js';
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
 * подзадача 9) — фон и контрастный цвет текста, как у фрагмента. Рамка
 * заголовка (ТЗ «Рамка», подзадача 9) — titleBorder: цвет, толщина,
 * скругление и тип линии из общей кнопки «Рамка».
 */
export default function MemoTitle({
  title,
  titleDoc,
  className = 'memo-card__title',
  fallback = 'Без названия',
  onLinkClick,
  fill = null,
  border = null,
}) {
  const dark = useFillDark();
  const borderDark = useBorderDark();
  const fillPart = fillStyle(fill, { dark });
  const borderPart = borderStyle(border, { dark: borderDark });
  const style = { ...fillPart, ...borderPart };
  const classes = [
    className,
    Object.keys(fillPart).length > 0 ? 'memo-title--fill' : '',
    Object.keys(borderPart).length > 0 ? 'memo-title--border' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const formatted = isDoc(titleDoc) && docToText(titleDoc) ? titleDoc : null;
  const plain = String(title ?? '').trim();
  const doc = formatted ?? (plain ? textToDoc(plain) : null);

  if (!doc) {
    return (
      <div className={classes} style={style}>
        {fallback}
      </div>
    );
  }

  return (
    <div className={classes} style={style}>
      <DocContent doc={doc} onLinkClick={onLinkClick} />
    </div>
  );
}