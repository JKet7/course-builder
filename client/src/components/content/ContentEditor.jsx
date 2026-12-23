import { useRef } from 'react';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import AudioEditor from './editors/AudioEditor.jsx';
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
 * «Кода» и таблицы живёт в data.border — её ставит общая кнопка «Рамка»
 * (ContentCard), а здесь рамка рисуется вокруг тела фрагмента или плашки
 * (в редакторе, чтении и печати одинаково — стиль считает utils/border.js).
 * У таблицы рамка идёт только вокруг всей таблицы (п. 4.2 ТЗ): плашку с
 * рамкой рисует сам редактор таблицы — вокруг сетки, без кнопок формы.
 *
 * onFillFallback — цель заливки фрагмента из ContentCard: её возвращает
 * Tiptap-поле «Текста» и «Важного», когда курсор стоит в тексте без выделенных
 * слов (метка fill на схлопнутом курсоре ничего не красит).
 * onBorderFallback — то же для «Рамки»: без выделенных слов рамка обводит тело
 * фрагмента, а выделенные слова — меткой border.
 */
export default function ContentEditor({
  content,
  onSave,
  onActivate,
  noteOffset = 0,
  onFillFallback,
  onBorderFallback,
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
  // пока обводит только тело «Текста» и «Важного» (BORDER_FRAGMENT_TYPES);
  // остальным типам data.border не заводим — их подключают следующие
  // подзадачи ТЗ.
  const borderAllowed = BORDER_FRAGMENT_TYPES.includes(content.type);
  const borderAllowedRef = useRef(borderAllowed);
  borderAllowedRef.current = borderAllowed;
  const border = borderAllowed ? fragmentBorder(content.data) : null;
  const borderRef = useRef(border);
  borderRef.current = border;

  // Заливка, рамка и оформление «Важного» приклеиваются в момент отправки, а не
  // постановки в очередь: автосохранение держит только последний patch
  // (700 мс), и цвет, выбранный в палитре сразу после правки текста, иначе
  // перекрылся бы старым значением из очереди.
  const { status, queue } = useAutoSave((data) => {
    const styled = content.type === 'important' ? withImportantStyle(data, content.data) : data;
    const filled = applyFragmentFill(styled, fillRef.current);
    const bordered = borderAllowedRef.current
      ? applyFragmentBorder(filled, borderRef.current)
      : filled;
    return onSave(bordered);
  });

  // Сохранение текста: Tiptap отдаёт только документ — рамка и заливка
  // возвращаются в данные в момент отправки (см. useAutoSave выше)
  const saveText = (doc) => queue(doc);

  // Формы (медиа, чек-лист, код) держат данные локально и при сохранении
  // отдают их целиком: заливка и рамка приклеиваются в момент отправки
  const saveForm = (next) => queue(next);

  /**
   * Плашка вокруг тела фрагмента: заливка (фон, градиент и цвет текста —
   * utils/fill.js) и рамка (utils/border.js). Без заливки и рамки обёртки нет:
   * разметка остаётся прежней.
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
      default:
        return <p className="content-hint">Неизвестный тип контента: {content.type}</p>;
    }
  };

  return (
    <div className={isText ? 'content-editor' : 'content-editor content-editor--form'}>
      {renderForm()}
      <span className={`content-editor__status content-editor__status--${status}`} role="status">
        {SAVE_STATUS_LABELS[status]}
      </span>
    </div>
  );
}


