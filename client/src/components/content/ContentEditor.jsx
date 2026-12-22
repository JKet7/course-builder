import { useEffect, useRef, useState } from 'react';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import AudioEditor from './editors/AudioEditor.jsx';
import ChecklistEditor from './editors/ChecklistEditor.jsx';
import CodeEditor from './editors/CodeEditor.jsx';
import DialogEditor from './editors/DialogEditor.jsx';
import ImageEditor from './editors/ImageEditor.jsx';
import ImportantStyleFields from './editors/ImportantStyleFields.jsx';
import TableEditor from './editors/TableEditor.jsx';
import VideoEditor from './editors/VideoEditor.jsx';
import { useFillDark } from '../../store/fillStore.js';
import { applyFragmentFill, fillStyle, fragmentFill } from '../../utils/fill.js';
import { importantBlockStyle, normalizeImportantStyle, withImportantStyle } from '../../utils/important.js';
import useAutoSave, { SAVE_STATUS_LABELS } from './useAutoSave.js';

const TEXT_TYPES = new Set(['text', 'important']);

/**
 * Редактор фрагмента контента: у каждого типа своя форма,
 * все изменения уходят на сервер через автосохранение (700 мс).
 * noteOffset — примечания предыдущих фрагментов слайда (номера сквозные).
 *
 * «Важное» — Tiptap-документ с рамкой в data.important (цвет рамки, толщина,
 * скругление). Tiptap возвращает только { type, content }, поэтому при каждом
 * сохранении рамка и заливка приклеиваются заново (withImportantStyle и
 * applyFragmentFill), а сам блок сразу рисуется с новым цветом.
 *
 * Заливка (ТЗ «Заливка», п. 2): фон «Текста», «Важного», «Чек-листа» и «Кода»
 * и подложка под «Картинкой», «Видео» и «Аудио» живут в data.fill — их ставит
 * общая кнопка «Заливка» (ContentCard), а здесь заливка рисуется и не теряется
 * при сохранении текста и правке полей формы.
 *
 * onFillFallback — цель заливки фрагмента из ContentCard: её возвращает
 * Tiptap-поле «Текста» и «Важного», когда курсор стоит в тексте без выделенных
 * слов (метка fill на схлопнутом курсоре ничего не красит).
 */
export default function ContentEditor({ content, onSave, onActivate, noteOffset = 0, onFillFallback }) {
  const isText = TEXT_TYPES.has(content.type);
  const dark = useFillDark();

  // Заливка фрагмента: свежее значение из props — текст документа Tiptap её не
  // знает, поэтому при каждом сохранении приклеиваем заливку заново.
  const fill = fragmentFill(content.data);
  const fillRef = useRef(fill);
  fillRef.current = fill;

  // Оформление и последний текст «Важного» держим в ref: цвет применяется
  // сразу, а сохраняется вместе с документом — при вводе текста оформление
  // не должно откатываться к ещё не сохранённому значению из props.
  const [importantStyle, setImportantStyle] = useState(() => normalizeImportantStyle(content.data?.important));
  const styleRef = useRef(importantStyle);
  const importantEditor = useRef(null);

  // Заливка (и рамка «Важного») приклеивается в момент отправки, а не
  // постановки в очередь: автосохранение держит только последний patch
  // (700 мс), и цвет, выбранный в палитре сразу после правки текста, иначе
  // перекрылся бы старым значением из очереди.
  const { status, queue } = useAutoSave((data) => {
    const styled = content.type === 'important' ? withImportantStyle(data, { important: styleRef.current }) : data;
    return onSave(applyFragmentFill(styled, fillRef.current));
  });

  // (объявления выше, до useAutoSave: рамка нужна в момент отправки)

  // Заливка «Важного» переехала из старого фона (data.important.background):
  // после её смены рамка и скругление остаются, а старый фон уходит
  useEffect(() => {
    if (!content.data?.important) return;
    const next = normalizeImportantStyle(content.data.important);
    styleRef.current = next;
    setImportantStyle(next);
  }, [content.data?.important]);

  /** Самый свежий документ «Важного»: несохранённый текст берём из Tiptap. */
  const importantDoc = () => {
    const editor = importantEditor.current;
    return editor && !editor.isDestroyed ? editor.getJSON() : content.data;
  };

  // Сохранение текста: Tiptap отдаёт только документ — рамка и заливка
  // возвращаются в данные в момент отправки (см. useAutoSave выше)
  const saveImportant = (doc) => queue(doc);

  const applyImportantStyle = (next) => {
    styleRef.current = next;
    setImportantStyle(next);
    queue(importantDoc());
  };

  const saveText = (doc) => queue(doc);

  // Формы (медиа, чек-лист, код) держат данные локально и при сохранении
  // отдают их целиком: заливка приклеивается в момент отправки
  const saveForm = (next) => queue(next);

  /** Плашка заливки вокруг тела фрагмента: фон, градиент и цвет текста. */
  const fillBody = (node, modifier = '') => {
    const style = fillStyle(fill, { dark });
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
          />,
        );
      case 'important':
        return (
          <div
            className="content-important content-important--edit"
            style={importantBlockStyle({ important: importantStyle, fill }, { dark })}
          >
            <ImportantStyleFields value={importantStyle} onChange={applyImportantStyle} fill={fill} />
            <TiptapEditor
              value={content.data}
              noteOffset={noteOffset}
              placeholder="Важное замечание…"
              onChange={saveImportant}
              onFillFallback={onFillFallback}
              onFocus={(editor) => {
                importantEditor.current = editor;
                onActivate?.(editor);
              }}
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
        return <TableEditor content={content} noteOffset={noteOffset} onChange={queue} onActivate={onActivate} />;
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


