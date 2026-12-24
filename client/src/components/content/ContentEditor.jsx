import { useEffect, useRef } from 'react';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import AudioEditor from './editors/AudioEditor.jsx';
import CardEditor from './editors/CardEditor.jsx';
import ChecklistEditor from './editors/ChecklistEditor.jsx';
import CodeEditor from './editors/CodeEditor.jsx';
import DialogEditor from './editors/DialogEditor.jsx';
import ImageEditor from './editors/ImageEditor.jsx';
import TableEditor from './editors/TableEditor.jsx';
import VideoEditor from './editors/VideoEditor.jsx';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import {
  BORDER_FRAGMENT_TYPES,
  applyFragmentBorder,
  borderStyle,
  fragmentBorder,
  fragmentCardBorder,
} from '../../utils/border.js';
import { applyFragmentFill, fillStyle, fragmentFill } from '../../utils/fill.js';
import { importantBlockStyle, withImportantStyle } from '../../utils/important.js';
import useAutoSave, { SAVE_STATUS_LABELS } from './useAutoSave.js';

const TEXT_TYPES = new Set(['text', 'important']);

/**
 * Редактор фрагмента контента: у каждого типа своя форма,
 * все изменения уходят на сервер через автосохранение (700 мс).
 * noteOffset — примечания предыдущих фрагментов слайда (номера сквозные).
 *
 * «Важное» — Tiptap-документ с оформлением в data.important (толщина и
 * скругление рамки по умолчанию) и общей рамкой в data.border. Tiptap
 * возвращает только { type, content }, поэтому при каждом сохранении
 * оформление, заливка и рамка приклеиваются заново (withImportantStyle,
 * applyFragmentFill и applyFragmentBorder), а сам блок сразу рисуется с новым
 * цветом. Своей панели рамки у «Важного» больше нет (п. 3.5, 5.5 ТЗ): рамку
 * ставит общая кнопка «Рамка».
 *
 * Заливка (ТЗ «Заливка», п. 2): фон «Текста», «Важного», «Чек-листа» и «Кода»
 * и подложка под «Картинкой», «Видео» и «Аудио» живут в data.fill — их ставит
 * общая кнопка «Заливка» (ContentCard), а здесь заливка рисуется и не теряется
 * при сохранении текста и правке полей формы.
 *
 * Рамка (ТЗ «Рамка», п. 3.1, 5.1): тело «Текста», «Важного», «Чек-листа»,
 * «Кода», таблицы и подложка медиа живёт в data.border — её ставит общая
 * кнопка «Рамка» (ContentCard), а здесь рамка рисуется вокруг тела фрагмента
 * или плашки (в редакторе, чтении и печати одинаково — стиль считает
 * utils/border.js). У таблицы рамка идёт только вокруг всей таблицы (п. 4.2
 * ТЗ): плашку с рамкой рисует сам редактор таблицы — вокруг сетки, без кнопок
 * формы. У медиа рамка идёт по краю подложки (content-fill--media) вместе с
 * подписью — так же, как заливка.
 *
 * onFillFallback — цель заливки фрагмента из ContentCard: её возвращает
 * Tiptap-поле «Текста» и «Важного», когда курсор стоит в тексте без выделенных
 * слов (метка fill на схлопнутом курсоре ничего не красит).
 * onBorderFallback — то же для «Рамки»: без выделенных слов рамка обводит тело
 * фрагмента, а выделенные слова — меткой border.
 *
 * cardDepth — уровень карточки (ТЗ «Карточка», п. 4.1): у карточки слайда 1,
 * у подкарточки 2 — по нему CardEditor решает, можно ли вложить подкарточку.
 * cardSlots — сколько карточек ещё помещается на слайд (лимит 20, считая
 * вложенные): карточка передаёт его своей сетке, чтобы «Подкарточки» в меню
 * не было, когда лимит исчерпан. null — лимит не проверяем.
 * highlightContentId — найденный поиском фрагмент: карточка передаёт его своей
 * сетке, чтобы подсветка и прокрутка работали и для вложенных (п. 4.4 ТЗ).
 * gridPath — путь сетки, в которой стоит фрагмент («slide», «slide/c-card»):
 * карточка добавляет к нему свой id и по этому пути принимает фрагменты,
 * перетащенные из других карточек (contentDragStore).
 *
 * flushRef — ref, в который кладётся flushNow автосохранения (ТЗ «Дублирование
 * фрагментов и карточек», п. 1): «Дублировать» из меню «⋮» фрагмента сначала
 * отправляет несохранённые правки, иначе копия получила бы старые данные.
 */
export default function ContentEditor({
  content,
  onSave,
  onActivate,
  noteOffset = 0,
  cardDepth = 1,
  cardSlots = null,
  gridPath = 'slide',
  highlightContentId = null,
  onFillFallback,
  onBorderFallback,
  flushRef = null,
}) {
  const isText = TEXT_TYPES.has(content.type);
  const dark = useFillDark();
  const borderDark = useBorderDark();

  // Заливка фрагмента: свежее значение из props — текст документа Tiptap её не
  // знает, поэтому при каждом сохранении приклеиваем заливку заново.
  const fill = fragmentFill(content.data);
  const fillRef = useRef(fill);
  fillRef.current = fill;

  // Рамка фрагмента — так же: Tiptap о data.border не знает. Общая «Рамка»
  // обводит тело фрагмента или подложку медиа только у типов из
  // BORDER_FRAGMENT_TYPES; остальным data.border не заводим — их подключают
  // следующие подзадачи ТЗ.
  const borderAllowed = BORDER_FRAGMENT_TYPES.includes(content.type);
  const borderAllowedRef = useRef(borderAllowed);
  borderAllowedRef.current = borderAllowed;
  const border = borderAllowed ? fragmentBorder(content.data) : null;
  const borderRef = useRef(border);
  borderRef.current = border;

  // Рамка карточки фрагмента (ТЗ «Рамка», подзадача 10) лежит в data.cardBorder,
  // а Tiptap и формы её не знают: как и заливку с рамкой, приклеиваем её заново
  // при каждом сохранении — иначе правка текста или полей формы её бы стёрла
  const cardBorder = fragmentCardBorder(content.data);
  const cardBorderRef = useRef(cardBorder);
  cardBorderRef.current = cardBorder;

  // Заливка, рамка и оформление «Важного» приклеиваются в момент отправки, а не
  // постановки в очередь: автосохранение держит только последний patch
  // (700 мс), и цвет, выбранный в палитре сразу после правки текста, иначе
  // перекрылся бы старым значением из очереди.
  const { status, queue, flushNow } = useAutoSave((data) => {
    const styled = content.type === 'important' ? withImportantStyle(data, content.data) : data;
    const filled = applyFragmentFill(styled, fillRef.current);
    const bordered = borderAllowedRef.current
      ? applyFragmentBorder(filled, borderRef.current)
      : filled;
    return onSave({ ...bordered, cardBorder: cardBorderRef.current });
  });

  // Родитель (ContentCard) забирает flushNow себе: «Дублировать» из меню «⋮»
  // фрагмента сначала дописывает несохранённые правки на сервер (п. 1 ТЗ).
  useEffect(() => {
    if (!flushRef) return undefined;

    flushRef.current = flushNow;
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, flushNow]);

  // Сохранение текста: Tiptap отдаёт только документ — рамка и заливка
  // возвращаются в данные в момент отправки (см. useAutoSave выше)
  const saveText = (doc) => queue(doc);

  // Формы (медиа, чек-лист, код) держат данные локально и при сохранении
  // отдают их целиком: заливка и рамка приклеиваются в момент отправки
  const saveForm = (next) => queue(next);

  /**
   * Плашка вокруг тела фрагмента (у медиа — подложка вместе с подписью):
   * заливка (фон, градиент и цвет текста — utils/fill.js) и рамка
   * (utils/border.js). Без заливки и рамки обёртки нет: разметка остаётся
   * прежней.
   */
  const fillBody = (node, modifier = '') => {
    const style = { ...fillStyle(fill, { dark }), ...borderStyle(border, { dark: borderDark }) };
    if (Object.keys(style).length === 0) return node;

    return (
      <div className={`content-fill${modifier ? ` ${modifier}` : ''}`} style={style}>
        {node}
      </div>
    );
  };

  const renderForm = () => {
    switch (content.type) {
      case 'text':
        return fillBody(
          <TiptapEditor
            value={content.data}
            noteOffset={noteOffset}
            placeholder="Начните печатать текст…"
            onChange={saveText}
            onFocus={(editor) => onActivate?.(editor)}
            onFillFallback={onFillFallback}
            onBorderFallback={onBorderFallback}
          />,
        );
      case 'important':
        return (
          <div
            className="content-important content-important--edit"
            style={importantBlockStyle({ ...content.data, fill, border }, { dark })}
          >
            <TiptapEditor
              value={content.data}
              noteOffset={noteOffset}
              placeholder="Важное замечание…"
              onChange={saveText}
              onFillFallback={onFillFallback}
              onBorderFallback={onBorderFallback}
              onFocus={(editor) => onActivate?.(editor)}
            />
          </div>
        );
      case 'image':
        // Подложка под картинкой (п. 2 ТЗ): плашка вокруг редактора
        return fillBody(
          <ImageEditor content={content} noteOffset={noteOffset} onChange={saveForm} />,
          'content-fill--media',
        );
      case 'video':
        return fillBody(
          <VideoEditor content={content} noteOffset={noteOffset} onChange={saveForm} />,
          'content-fill--media',
        );
      case 'audio':
        return fillBody(<AudioEditor content={content} onChange={saveForm} />, 'content-fill--media');
      case 'table':
        // Рамка таблицы (п. 3.1, 4.2 ТЗ) — только вокруг всей таблицы: рамку
        // рисует плашка вокруг сетки внутри редактора, а без выделенных слов
        // в ячейке поле возвращает рамку таблице (onBorderFallback)
        return (
          <TableEditor
            content={content}
            noteOffset={noteOffset}
            onChange={queue}
            onActivate={onActivate}
            frameStyle={borderStyle(border, { dark: borderDark })}
            onBorderFallback={onBorderFallback}
          />
        );
      case 'checklist':
        return fillBody(<ChecklistEditor content={content} noteOffset={noteOffset} onChange={saveForm} />);
      case 'code':
        return fillBody(
          <CodeEditor content={content} noteOffset={noteOffset} onChange={saveForm} />,
          'content-fill--code',
        );
      case 'replica':
        return <DialogEditor content={content} noteOffset={noteOffset} onChange={queue} />;
      case 'card':
        // Карточка-контейнер (ТЗ «Карточка», п. 4.1): шапка с названием и тело
        // со своей рядовой сеткой; заливку, рамку и рамку карточки фрагмента
        // приклеивает общий useAutoSave выше — как остальным фрагментам
        return (
          <CardEditor
            content={content}
            cardDepth={cardDepth}
            cardSlots={cardSlots}
            gridPath={gridPath}
            noteOffset={noteOffset}
            highlightContentId={highlightContentId}
            onSave={saveForm}
            onActivate={onActivate}
          />
        );
      default:
        return <p className="content-hint">Неизвестный тип контента: {content.type}</p>;
    }
  };

  return (
    <div
      className={[
        'content-editor',
        isText ? '' : 'content-editor--form',
        // Карточка — контейнер: свою рамку и отступы рисует сам блок, обёртке
        // фрагмента они не нужны (шапка карточки фрагмента идёт отдельно)
        content.type === 'card' ? 'content-editor--card' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {renderForm()}
      <span className={`content-editor__status content-editor__status--${status}`} role="status">
        {SAVE_STATUS_LABELS[status]}
      </span>
    </div>
  );
}


