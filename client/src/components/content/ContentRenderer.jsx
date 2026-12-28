import { Fragment, useEffect, useState } from 'react';
import AudioBubble from './AudioBubble.jsx';
import CodeSurface from './CodeSurface.jsx';
import DialogView from './DialogView.jsx';
import ImageShapes from './ImageShapes.jsx';
import NoteTip, { useNoteTip } from './NoteTip.jsx';
import RichText, { LinkNode } from './RichText.jsx';
import Icon from '../ui/Icon.jsx';
import {
  isChecklistItemChecked,
  readChecklistProgress,
  setChecklistItemChecked,
} from '../../utils/checklistProgress.js';
import { safeCodeText } from '../../utils/code.js';
import {
  BORDER_MARK_TYPE,
  borderProps,
  borderStyle,
  fragmentBorder,
  fragmentCardBorder,
} from '../../utils/border.js';
import {
  cardHasContent,
  cardHeaderStyle,
  cardIconName,
  cardTitle,
  readCardCollapsed,
  writeCardCollapsed,
} from '../../utils/card.js';
import { FILL_MARK_TYPE, fillStyle, fragmentFill, hasFill } from '../../utils/fill.js';
import {
  buildContentRows,
  contentRowSpans,
  getCodeLanguageLabel,
  getVideoEmbed,
  normalizeContentData,
} from '../../utils/helpers.js';
import { clampImageWidth, collectImageMarkers, collectImageShapes, cropImageStyle, imageFrameRatio } from '../../utils/image.js';
import { annotateListNumbering } from '../../utils/listNumbering.js';
import { collectPlainLinks } from '../../utils/links.js';
import {
  NOTE_MARK_TYPE,
  annotateNotes,
  collectNotes,
  collectPlainNotes,
  countContentNotes,
  plainNoteNumbers,
} from '../../utils/notes.js';
import { isCovered, cellFillAt, mergeAt } from '../../utils/table.js';
import { useFillDark } from '../../store/fillStore.js';
import { useBorderDark } from '../../store/borderStore.js';

/**
 * Просмотр Tiptap JSON без редактора (режим чтения).
 * Поддерживает абзацы, заголовки, списки, цитаты, код, ссылки и основные метки.
 * Номера многоуровневых списков вычисляются из структуры (annotateListNumbering).
 * Ссылки (Правка 6): внешние открываются в новой вкладке, внутренние вызывают
 * onLinkClick — переход по курсу; без обработчика (печать) остаются текстом.
 */
function renderTextNode(node, key, ctx) {
  if (!node.text) return null;

  let element = node.text;

  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') element = <strong>{element}</strong>;
    else if (mark.type === 'italic') element = <em>{element}</em>;
    else if (mark.type === 'underline') element = <u>{element}</u>;
    else if (mark.type === 'strike') element = <s>{element}</s>;
    else if (mark.type === 'code') element = <code>{element}</code>;
    else if (mark.type === 'link') {
      const attrs = mark.attrs ?? {};
      element = (
        <LinkNode
          link={{
            ...attrs,
            kind: attrs.linkKind ?? 'external',
            // У старых ссылок newTab не было — они открывались в новой вкладке
            newTab: attrs.newTab ?? attrs.target === '_blank',
          }}
          onLinkClick={ctx?.onLinkClick}
        >
          {element}
        </LinkNode>
      );
    } else if (mark.type === 'highlight') {
      element = <mark style={mark.attrs?.color ? { backgroundColor: mark.attrs.color } : undefined}>{element}</mark>;
    } else if (mark.type === FILL_MARK_TYPE) {
      // Заливка выделенного текста (ТЗ «Заливка»): фон, градиент, прозрачность
      // и цвет текста по яркости фона считает общая функция utils/fill.js —
      // в чтении и печати то же, что в редакторе
      const style = fillStyle(mark.attrs ?? {}, { dark: ctx?.dark });
      if (Object.keys(style).length > 0) {
        element = (
          <span className="text-fill" style={style}>
            {element}
          </span>
        );
      }
    } else if (mark.type === BORDER_MARK_TYPE) {
      // Рамка выделенного текста (ТЗ «Рамка»): толщину, скругление, тип линии
      // и затемнение в тёмной теме считает общая функция utils/border.js —
      // в чтении и печати то же, что в редакторе
      const style = borderStyle(mark.attrs ?? {}, { dark: ctx?.borderDark });
      if (Object.keys(style).length > 0) {
        element = (
          <span className="text-border" style={style}>
            {element}
          </span>
        );
      }
    } else if (mark.type === NOTE_MARK_TYPE) {
      // Примечание: слово подчёркнуто пунктиром, номер рисуется после последнего вхождения
      const { noteId, noteNumber, noteText, noteMarker } = mark.attrs ?? {};
      element = (
        <>
          <span
            className="inline-note"
            data-note-id={noteId}
            data-note-number={noteNumber}
            data-note-text={noteText}
          >
            {element}
          </span>
          {noteMarker && (
            <span
              className="inline-note__mark"
              data-note-id={noteId}
              data-note-number={noteNumber}
              data-note-text={noteText}
              role="button"
              tabIndex={0}
              aria-label={`Примечание ${noteNumber}`}
            >
              {noteNumber}
            </span>
          )}
        </>
      );
    } else if (mark.type === 'textStyle') {
      const { color, fontFamily, fontSize } = mark.attrs ?? {};
      element = <span style={{ color, fontFamily, fontSize }}>{element}</span>;
    }
  }

  return <Fragment key={key}>{element}</Fragment>;
}

/** Отступ списка по настройкам уровня (em). */
function listIndentStyle(node) {
  const indent = Number(node.attrs?.listIndent);
  return Number.isFinite(indent) ? { paddingLeft: `${indent}em` } : undefined;
}

/** Висячий отступ маркера пункта — тот же, что у списка. */
function listItemStyle(node) {
  const indent = Number(node.attrs?.listIndent);
  return Number.isFinite(indent) ? { '--list-indent': `${indent}em` } : undefined;
}

function renderNodes(nodes, ctx) {
  return (nodes ?? []).map((node, index) => renderNode(node, index, ctx));
}

function renderNode(node, key, ctx) {
  if (node.type === 'text') return renderTextNode(node, key, ctx);

  const children = renderNodes(node.content, ctx);

  switch (node.type) {
    case 'doc':
      return <Fragment key={key}>{children}</Fragment>;
    case 'paragraph':
      return (
        <p key={key} style={node.attrs?.textAlign ? { textAlign: node.attrs.textAlign } : undefined}>
          {children}
        </p>
      );
    case 'heading': {
      const level = Math.min(Math.max(node.attrs?.level ?? 1, 1), 3);
      const Tag = `h${level}`;
      return (
        <Tag key={key} style={node.attrs?.textAlign ? { textAlign: node.attrs.textAlign } : undefined}>
          {children}
        </Tag>
      );
    }
    case 'bulletList':
      return (
        <ul key={key} style={listIndentStyle(node)}>
          {children}
        </ul>
      );
    case 'orderedList':
      return (
        <ol key={key} style={listIndentStyle(node)}>
          {children}
        </ol>
      );
    case 'listItem':
      return (
        <li key={key} data-list-label={node.attrs?.listLabel} style={listItemStyle(node)}>
          {children}
        </li>
      );
    case 'blockquote':
      return <blockquote key={key}>{children}</blockquote>;
    case 'codeBlock':
      return (
        <pre key={key} className="content-code">
          <code>{node.content?.map((child) => child.text ?? '').join('')}</code>
        </pre>
      );
    case 'hardBreak':
      return <br key={key} />;
    case 'horizontalRule':
      return <hr key={key} />;
    default:
      return <Fragment key={key}>{children}</Fragment>;
  }
}

/**
 * Tiptap-документ как React-разметка, без обёртки: тем же кодом рисуются
 * фрагмент «Текст» и ячейки таблицы.
 * Номера пунктов списков и примечаний вычисляются из структуры документа.
 */
export function DocContent({ doc, noteOffset = 0, onLinkClick }) {
  // Тёмная тема затемняет заливку (п. 5.3 ТЗ) — признак нужен меткам fill
  const dark = useFillDark();
  // Тёмная тема затемняет и рамку выделенного текста (п. 5.4 ТЗ)
  const borderDark = useBorderDark();

  if (!doc || doc.type !== 'doc') return null;

  const annotated = annotateNotes(annotateListNumbering(doc), noteOffset);
  return <>{renderNodes(annotated.content, { onLinkClick, dark, borderDark })}</>;
}

/**
 * Tiptap-документ в режиме просмотра.
 * noteOffset — примечания предыдущих фрагментов слайда: номера сквозные по слайду.
 * onLinkClick — переход по внутренней ссылке (в печати не передаётся).
 */
export function TiptapContent({ doc, noteOffset = 0, onLinkClick }) {
  const { tip, openTip, closeTip } = useNoteTip();

  if (!doc || doc.type !== 'doc') return null;

  return (
    <div className="content-text" onMouseOver={openTip} onFocus={openTip} onClick={openTip}>
      <DocContent doc={doc} noteOffset={noteOffset} onLinkClick={onLinkClick} />
      {tip && <NoteTip tip={tip} onClose={closeTip} />}
    </div>
  );
}

/** Пустая подсказка, когда фрагмент ещё не заполнен. */
function EmptyHint({ children }) {
  return <p className="content-empty">{children}</p>;
}

/**
 * Плашка фрагмента: заливка (ТЗ «Заливка», п. 2) и рамка (ТЗ «Рамка»,
 * п. 5.3). Заливка — фон тела («Текст», «Чек-лист», «Код») или подложка под
 * медиа (картинка, видео, аудио); рамка — из data.border (utils/border.js) и
 * рисуется по краю той же плашки, поэтому в чтении и печати блок выглядит так
 * же, как в редакторе. У таблицы заливка своя у каждой ячейки (cellFills), а
 * data.border — одна на всю таблицу (п. 4.2 ТЗ), поэтому плашка таблицы несёт
 * только рамку. Фон, градиент, прозрачность, цвет текста и рамка — те же, что
 * в редакторе (utils/fill.js, utils/border.js). Без заливки и рамки обёртки
 * нет: разметка остаётся прежней.
 *
 * Рамка по сторонам (ТЗ «Рамка по отдельным сторонам», п. 3.3): полная рамка
 * остаётся инлайновым border, частичная приходит классами .border-partial--*
 * и переменными --border-* (borderProps) — полосы со скруглёнными концами
 * рисуют псевдоэлементы (styles/globals.css).
 */
function FragmentFill({ data, modifier = '', children }) {
  const dark = useFillDark();
  const borderDark = useBorderDark();
  const frame = borderProps(fragmentBorder(data), {
    dark: borderDark,
    baseClassName: `content-fill${modifier ? ` ${modifier}` : ''}`,
  });
  const style = { ...fillStyle(fragmentFill(data), { dark }), ...frame.style };
  if (Object.keys(style).length === 0) return children;

  return (
    <div className={frame.className} style={style}>
      {children}
    </div>
  );
}

/**
 * Полноэкранный просмотр картинки (пункт 2.1 правки): открывается двойным
 * кликом по изображению или кнопкой-лупой, закрывается крестиком, кликом по
 * фону и клавишей Esc. Прокрутка страницы на время просмотра блокируется.
 */
function ImageLightbox({ src, alt, onClose }) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр картинки в полном размере"
      onClick={onClose}
    >
      <button type="button" className="image-lightbox__close" aria-label="Закрыть" onClick={onClose}>
        ×
      </button>
      <img
        className="image-lightbox__img"
        src={src}
        alt={alt ?? ''}
        onClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}

/**
 * Картинка в просмотре и печати: обрезка, выравнивание в колонке, маркеры,
 * рамки выделения и просмотр в полном размере.
 *
 * Маркеры — примечания картинки (data.notes с field = 'marker'): номер общий со
 * слайдом, подсказка та же, что у примечаний текста (NoteTip). Клик по маркеру
 * (или наведение) показывает пояснение, двойной клик по картинке — увеличивает.
 * Цвет маркера (поле color) приходит в --marker-color: тот же кружок и номер,
 * что в редакторе, печатаются цветом маркера.
 * Рамки выделения (data.shapes) — цветные фигуры поверх картинки, общие с
 * редактором (components/content/ImageShapes.jsx).
 */
function ImageView({ data, notes, numberById, links, onLinkClick }) {
  const { tip, openTip, closeTip } = useNoteTip();
  // Натуральные пропорции: высота / ширина. Нужны для обрезки и свободных пропорций.
  const [natural, setNatural] = useState(null);
  const [zoomed, setZoomed] = useState(false);

  if (!data.url) {
    return <EmptyHint>Картинка не добавлена</EmptyHint>;
  }

  const markers = collectImageMarkers(data);
  const shapes = collectImageShapes(data);
  const ratio = imageFrameRatio(data, natural);
  const cropStyle = ratio ? cropImageStyle(data.crop) : null;

  return (
    <figure className={`content-image content-image--${data.align}`}>
      <div className="content-image__media" style={{ width: `${clampImageWidth(data.width)}%` }}>
        <div
          className="content-image__frame"
          style={ratio ? { aspectRatio: String(ratio) } : undefined}
          onMouseOver={openTip}
          onFocus={openTip}
          onClick={openTip}
          onDoubleClick={() => setZoomed(true)}
        >
          <img
            className="content-image__img"
            src={data.url}
            alt={data.alt ?? ''}
            loading="lazy"
            style={cropStyle ?? undefined}
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0) setNatural(img.naturalHeight / img.naturalWidth);
            }}
          />

          <ImageShapes shapes={shapes} />

          {markers.map((marker) => (
            <button
              key={marker.id}
              type="button"
              className="content-image__marker"
              style={{ left: `${marker.x}%`, top: `${marker.y}%`, '--marker-color': marker.color }}
              data-note-id={marker.id}
              data-note-number={numberById.get(marker.id)}
              data-note-text={marker.text}
              aria-label={`Маркер ${numberById.get(marker.id) ?? ''}: ${marker.text}`}
            >
              <span className="content-image__marker-number">{numberById.get(marker.id)}</span>
            </button>
          ))}

          <button
            type="button"
            className="content-image__zoom"
            aria-label="Открыть в полном размере"
            onClick={() => setZoomed(true)}
          >
            <Icon name="search" size={15} />
          </button>
        </div>
      </div>

      {data.caption && (
        <figcaption>
          <RichText
            value={data.caption}
            notes={notes}
            links={links}
            field="caption"
            refId=""
            numberById={numberById}
            onLinkClick={onLinkClick}
          />
        </figcaption>
      )}

      {zoomed && <ImageLightbox src={data.url} alt={data.alt} onClose={() => setZoomed(false)} />}
      {tip && <NoteTip tip={tip} onClose={closeTip} />}
    </figure>
  );
}

function VideoView({ data, notes, numberById, links, onLinkClick }) {
  const embed = getVideoEmbed(data.url);

  if (!embed) {
    return <EmptyHint>{data.url ? 'Ссылка на видео не распознана' : 'Видео не добавлено'}</EmptyHint>;
  }

  return (
    <div className="content-video">
      {embed.provider === 'file' ? (
        <video className="video-player" src={embed.embedUrl} controls preload="metadata" />
      ) : (
        <div className="video-embed">
          <iframe
            src={embed.embedUrl}
            title="Видео"
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}
      {data.caption && (
        <p className="content-video__caption">
          <RichText
            value={data.caption}
            notes={notes}
            links={links}
            field="caption"
            refId=""
            numberById={numberById}
            onLinkClick={onLinkClick}
          />
        </p>
      )}
    </div>
  );
}

/**
 * Аудио в просмотре (теория, глоссарий): плеер-«голосовое сообщение»
 * (components/content/AudioBubble.jsx). Ширину колонки задаёт шапка карточки,
 * выравнивание внутри колонки — data-align на карточке (content-card--audio),
 * как у видео. Пустой url — подсказка, а не плеер с битой ссылкой.
 */
function AudioView({ data }) {
  if (!data.url) {
    return <EmptyHint>Аудио не добавлено</EmptyHint>;
  }

  return (
    <div className="content-audio">
      <AudioBubble data={data} />
    </div>
  );
}

/**
 * Таблица в просмотре. Ячейки — Tiptap-документы, поэтому внутри работают
 * жирный, курсив, цвет, размер, списки, ссылки и примечания (как в «Тексте»).
 * Объединённые ячейки (data.merges) рисуются одним <td>/<th> с rowSpan/colSpan.
 * Номера примечаний сквозные по слайду: noteOffset — примечания предыдущих
 * фрагментов, дальше считаем примечания ячеек построчно.
 *
 * Заливка ячеек (ТЗ «Заливка», п. 2): data.cellFills[row][col] — фон и цвет
 * текста считает utils/fill.js (в тёмной теме заливка затемняется), поэтому
 * чтение, печать и редактор выглядят одинаково. У объединённой ячейки заливка
 * одна на весь диапазон (у верхней левой).
 *
 * Рамка таблицы (ТЗ «Рамка», п. 3.1, 4.2): в data.border — одна на всю
 * таблицу, поэтому вокруг всей таблицы рисуется плашка FragmentFill, а ячейки
 * и диапазоны ячеек рамкой не обводятся. У таблицы data.fill пустая (заливка
 * ячеек — в cellFills), так что плашка несёт только рамку.
 *
 * Пустая таблица (ТЗ «Удалить строку», п. 3.4): строк нет (rows: 0) — вместо
 * тела выводится подсказка «Таблица пуста», как у медиа без источника; рамка
 * фрагмента при этом остаётся на месте.
 *
 * Заголовков строк (1…N) и столбцов (A, B, C…) и перетаскивания за них здесь
 * нет (ТЗ «Перетаскивание», п. 4.1): это ручки редактора (TableEditor). Чтение
 * и печать рисуют ту же таблицу по новому порядку cells/merges — строка 0
 * остаётся заголовком, если headerRow, но ручек и подсветки перестановки в
 * разметке нет вовсе.
 */
function TableView({ data, noteOffset = 0, onLinkClick }) {
  const { tip, openTip, closeTip } = useNoteTip();
  // Тёмная тема затемняет заливку ячеек (п. 5.3 ТЗ) — как у фрагментов
  const dark = useFillDark();
  const cells = data.cells ?? [];
  const merges = data.merges ?? [];
  const offsets = new Map();
  let running = noteOffset;

  cells.forEach((row, rowIndex) => {
    row.forEach((doc, columnIndex) => {
      if (isCovered(merges, rowIndex, columnIndex)) return;
      offsets.set(`${rowIndex}-${columnIndex}`, running);
      running += collectNotes(doc).length;
    });
  });

  return (
    <FragmentFill data={data}>
      <div className="content-table-wrap">
        {/* Пустая таблица (ТЗ «Удалить строку», п. 3.4): последнюю строку удалить
            можно, поэтому без строк остаётся пустое состояние — как у медиа без
            источника («Аудио не добавлено») */}
        {cells.length === 0 && <p className="content-empty">Таблица пуста</p>}
        {cells.length > 0 && (
        <table className="content-table">
        <tbody>
          {cells.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((doc, columnIndex) => {
                if (isCovered(merges, rowIndex, columnIndex)) return null;

                const merge = mergeAt(merges, rowIndex, columnIndex);
                const content = (
                  <div className="content-table__cell" onMouseOver={openTip} onFocus={openTip} onClick={openTip}>
                    <DocContent
                      doc={doc}
                      noteOffset={offsets.get(`${rowIndex}-${columnIndex}`) ?? noteOffset}
                      onLinkClick={onLinkClick}
                    />
                  </div>
                );
                const span = {
                  rowSpan: merge && merge.rowSpan > 1 ? merge.rowSpan : undefined,
                  colSpan: merge && merge.colSpan > 1 ? merge.colSpan : undefined,
                };
                const fill = fillStyle(cellFillAt(data, rowIndex, columnIndex), { dark });
                const filled = Object.keys(fill).length > 0;
                const cellProps = {
                  ...span,
                  className: filled ? 'content-table__cell--fill' : undefined,
                  style: filled ? fill : undefined,
                };

                return rowIndex === 0 && data.headerRow ? (
                  <th key={columnIndex} {...cellProps}>
                    {content}
                  </th>
                ) : (
                  <td key={columnIndex} {...cellProps}>
                    {content}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        </table>
        )}

        {tip && <NoteTip tip={tip} onClose={closeTip} />}
      </div>
    </FragmentFill>
  );
}

/**
 * Чек-лист в просмотре. В режиме читателя (checklistBlockId задан) пункты
 * интерактивны: отметка сразу пишется в localStorage и переживает перезагрузку.
 * В печати и других вызовах без blockId остаётся авторское состояние checked.
 */
function ChecklistView({ data, notes, numberById, links, onLinkClick, checklistBlockId = null, contentId = '' }) {
  const columns = Number(data.columns) === 2 ? 'content-checklist--two' : '';
  const interactive = Boolean(checklistBlockId && contentId);
  const [progress, setProgress] = useState(() =>
    interactive ? readChecklistProgress(checklistBlockId) : {},
  );

  // При переходе на другой блок тот же компонент может остаться смонтированным
  useEffect(() => {
    setProgress(interactive ? readChecklistProgress(checklistBlockId) : {});
  }, [interactive, checklistBlockId]);

  const itemId = (item, index) => item.id ?? index;
  const isChecked = (item, index) =>
    interactive ? isChecklistItemChecked(progress, contentId, itemId(item, index)) : Boolean(item.checked);

  const toggle = (item, index) => {
    if (!interactive) return;
    setProgress(
      setChecklistItemChecked(checklistBlockId, contentId, itemId(item, index), !isChecked(item, index)),
    );
  };

  return (
    <FragmentFill data={data}>
      <div className={`content-checklist ${columns}${interactive ? ' content-checklist--interactive' : ''}`.trim()}>
      {data.title && (
        <p className="content-checklist__title">
          <RichText
            value={data.title}
            notes={notes}
            links={links}
            field="title"
            refId=""
            numberById={numberById}
            onLinkClick={onLinkClick}
          />
        </p>
      )}
      <ul className="content-checklist__list">
        {(data.items ?? []).map((item, index) => {
          const checked = isChecked(item, index);
          const box = (
            <span className="content-checklist__box" aria-hidden="true">
              {checked ? '✓' : ''}
            </span>
          );

          return (
            <li key={item.id ?? index} className={checked ? 'is-checked' : undefined}>
              {interactive ? (
                <label className="content-checklist__check">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`Отметить пункт ${index + 1}`}
                    onChange={() => toggle(item, index)}
                  />
                  {box}
                </label>
              ) : (
                box
              )}
              <span className="content-checklist__text">
                {item.text ? (
                  <RichText
                    value={item.text}
                    notes={notes}
                    links={links}
                    field="item"
                    refId={String(item.id ?? '')}
                    numberById={numberById}
                    onLinkClick={onLinkClick}
                  />
                ) : (
                  'Пустой пункт'
                )}
              </span>
            </li>
          );
        })}
      </ul>
      </div>
    </FragmentFill>
  );
}

function CodeView({ data, notes, numberById, links, onLinkClick }) {
  const [copied, setCopied] = useState(false);
  const code = safeCodeText(data.code);

  const copyCode = async () => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <FragmentFill data={data} modifier="content-fill--code">
      <div className="content-code-wrap">
        <div className="content-code__head">
          <span className="content-code__meta">
            <span className="content-code__language">{getCodeLanguageLabel(data.language)}</span>
            {data.filename && <span className="content-code__filename">{data.filename}</span>}
          </span>
          <button type="button" className="icon-btn" aria-label="Скопировать код" onClick={copyCode}>
            {copied ? '✓' : '⧉'}
          </button>
        </div>
        <CodeSurface code={code} className="code-surface--view">
          <pre className="content-code">
            <code>
              {code ? (
                <RichText
                  value={code}
                  notes={notes}
                  links={links}
                  field="code"
                  refId=""
                  numberById={numberById}
                  onLinkClick={onLinkClick}
                />
              ) : (
                '// код пока не добавлен'
              )}
            </code>
          </pre>
        </CodeSurface>
      </div>
    </FragmentFill>
  );
}

function ReplicaView({ data, notes, numberById, links, onLinkClick }) {
  return <DialogView data={data} notes={notes} links={links} numberById={numberById} onLinkClick={onLinkClick} />;
}

/** Типы, которые PlainContent рисует своим видом (остальные — текстом). */
const PLAIN_CONTENT_TYPES = new Set([
  'image',
  'video',
  'audio',
  'table',
  'checklist',
  'code',
  'replica',
]);

/** Содержимое без обёртки — для типов, у которых нет собственной рамки. */
function PlainContent({
  type,
  data,
  notes,
  numberById,
  links,
  onLinkClick,
  noteOffset,
  checklistBlockId,
  contentId,
}) {
  const shared = { notes, numberById, links, onLinkClick, noteOffset };

  switch (type) {
    // Медиа: подложка под фрагментом — заливка (п. 2 ТЗ), см. utils/fill.js.
    // Плашка общая с редактором (content-fill--media): фон и цвет текста
    // считает fillStyle, поэтому чтение и печать выглядят одинаково.
    case 'image':
      return (
        <FragmentFill data={data} modifier="content-fill--media">
          <ImageView data={data} {...shared} />
        </FragmentFill>
      );
    case 'video':
      return (
        <FragmentFill data={data} modifier="content-fill--media">
          <VideoView data={data} {...shared} />
        </FragmentFill>
      );
    case 'audio':
      return (
        <FragmentFill data={data} modifier="content-fill--media">
          <AudioView data={data} {...shared} />
        </FragmentFill>
      );
    case 'table':
      return <TableView data={data} {...shared} />;
    case 'checklist':
      return (
        <ChecklistView
          data={data}
          {...shared}
          checklistBlockId={checklistBlockId}
          contentId={contentId}
        />
      );
    case 'code':
      return <CodeView data={data} {...shared} />;
    case 'replica':
      return <ReplicaView data={data} {...shared} />;
    default:
      return <EmptyHint>Неизвестный тип контента: {type}</EmptyHint>;
  }
}

/**
 * Карточка-контейнер в просмотре и печати (ТЗ «Карточка», п. 4.2–4.4).
 *
 * Шапка — стрелка сворачивания, иконка и название (Tiptap-документ), тело —
 * своя рядовая сетка с вложенными фрагментами. Оформление то же, что у
 * редактора (CardEditor): заливка data.fill красит карточку целиком, рамка
 * data.border обводит её, внутренний отступ — data.padding. Рамка карточки
 * фрагмента (data.cardBorder) остаётся на сетке: у карточки слайда её рисует
 * .content-card в чтении и ячейка печати, у подкарточки — ячейка тела внешней
 * карточки (.card-block__cell), как в редакторе.
 *
 * Свёрнутость в чтении — состояние вида (localStorage, utils/card.js), а не
 * правка автора: data.collapsed — состояние редактора. В печати карточка
 * всегда развёрнута, а стрелки нет (сервер её в печать не отдаёт). Если искать
 * фрагмент внутри свёрнутой карточки (поиск, «Содержание слайда»), она
 * раскрывается сама — cardHasContent, — иначе прокручивать было бы не к чему.
 *
 * Примечания сквозные по слайду: сначала название карточки, затем вложенные
 * фрагменты по порядку, поэтому каждый получает смещение noteOffset плюс
 * примечания названия и предыдущих вложений.
 *
 * renderContent — как рисовать вложенный фрагмент в печати (PrintCoursePage:
 * видео — ссылка, аудио — строка, пустая картинка — пометка). Без него
 * вложенные фрагменты рисует тот же ContentRenderer (чтение).
 */
function CardView({
  contentId = '',
  data,
  noteOffset = 0,
  cardDepth = 1,
  highlightContentId = null,
  onLinkClick,
  checklistBlockId = null,
  printMode = false,
  renderContent = null,
}) {
  const fillDark = useFillDark();
  const borderDark = useBorderDark();

  // Стрелка сворачивания есть только у автора (data.header.showToggle) и
  // только в чтении: свернуть карточку без стрелки было бы нечем
  const showToggle = data.header.showToggle === true && !printMode;
  const [toggled, setToggled] = useState(() => showToggle && readCardCollapsed(contentId));

  // Карточка в списке сменилась (переключили слайд) — читаем её состояние заново
  useEffect(() => {
    setToggled(showToggle && readCardCollapsed(contentId));
  }, [contentId, showToggle]);

  const forcedOpen = cardHasContent(data, highlightContentId);
  const collapsed = showToggle && toggled && !forcedOpen;

  const toggle = () => {
    const next = !toggled;
    setToggled(next);
    writeCardCollapsed(contentId, next);
  };

  const iconName = cardIconName(data.header.icon);
  const hasTitle = cardTitle(data).length > 0;
  // Пустую шапку не рисуем: у карточек из старых курсов названия и иконки нет,
  // а в печати нет и стрелки — полоса-разделитель осталась бы без содержимого
  const showHead = hasTitle || Boolean(iconName) || showToggle;

  const rows = buildContentRows(data.contents).map((row) => ({
    ...row,
    spans: contentRowSpans(row.items),
  }));

  // Смещение примечаний вложенного фрагмента: название карточки, потом
  // предыдущие вложения (нумерация сквозная по слайду, поэтому считаем сами)
  const offsets = new Map();
  let running = noteOffset + collectNotes(data.titleDoc).length;
  for (const item of data.contents) {
    offsets.set(item.id, running);
    running += countContentNotes(item);
  }

  // Рамка карточки-контейнера (data.border): полная — инлайновым border,
  // частичная — классами .border-partial--* и переменными --border-* (п. 3.3
  // ТЗ), полосы рисуют псевдоэлементы — заливка не обрезается
  const frame = borderProps(fragmentBorder(data), { dark: borderDark });
  const style = {
    ...fillStyle(fragmentFill(data), { dark: fillDark }),
    ...frame.style,
  };

  // Шапка (подзадача 1 ТЗ): по умолчанию залита цветом темы, текст — по
  // контрасту; свою заливку (цвет, градиент, прозрачность) ставит общая
  // «Заливка» (header.fill). Если залита вся карточка (data.fill), шапка
  // остаётся прозрачной
  const headStyle = cardHeaderStyle(data.header, {
    cardFilled: hasFill(fragmentFill(data)),
    border: fragmentBorder(data),
    collapsed,
    dark: fillDark,
  });

  return (
    <div
      className={['card-block', collapsed ? 'card-block--collapsed' : '', frame.className]
        .filter(Boolean)
        .join(' ')}
      data-card-depth={cardDepth}
      style={style}
    >
      {showHead && (
        <header className="card-block__head" style={headStyle}>
          {showToggle && (
            <button
              type="button"
              className="card-block__toggle"
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Развернуть карточку' : 'Свернуть карточку'}
              title={collapsed ? 'Развернуть карточку' : 'Свернуть карточку'}
              onClick={toggle}
            >
              <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={16} />
            </button>
          )}

          {iconName && (
            <span className="card-block__icon" aria-hidden="true">
              <Icon name={iconName} size={18} />
            </span>
          )}

          {hasTitle && (
            <div className="card-block__title">
              <TiptapContent doc={data.titleDoc} noteOffset={noteOffset} onLinkClick={onLinkClick} />
            </div>
          )}
        </header>
      )}

      {!collapsed && rows.length > 0 && (
        <div className="card-block__body" style={{ padding: `${data.padding}px` }}>
          <div className="card-block__grid">
            {rows.map((row) => (
              <div className="card-block__row" key={row.items.map((item) => item.id).join('-')}>
                {row.items.map((item, index) => {
                  const offset = offsets.get(item.id) ?? noteOffset;
                  const found = highlightContentId === item.id;
                  // Своя рамка вложенного фрагмента (data.cardBorder): полная —
                  // инлайновым border, частичная — классами .border-partial--*
                  const cellFrame = borderProps(fragmentCardBorder(item.data), { dark: borderDark });

                  return (
                    <div
                      key={item.id}
                      className={[
                        'card-block__cell',
                        Object.keys(cellFrame.style).length > 0 ? 'card-block__cell--bordered' : '',
                        found ? 'card-block__cell--found' : '',
                        cellFrame.className,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-content-id={item.id}
                      style={{ gridColumn: `span ${row.spans[index]}`, ...cellFrame.style }}
                    >
                      {renderContent ? (
                        renderContent(item, offset)
                      ) : (
                        <ContentRenderer
                          content={item}
                          noteOffset={offset}
                          cardDepth={cardDepth + 1}
                          highlightContentId={highlightContentId}
                          onLinkClick={onLinkClick}
                          checklistBlockId={checklistBlockId}
                          printMode={printMode}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Просмотр фрагмента контента без редактирования.
 * content: { type, data }
 * noteOffset — примечания предыдущих фрагментов слайда (номера сквозные).
 * onLinkClick — переход по внутренней ссылке; в печати не передаётся.
 * checklistBlockId — блок для сохранения отметок чек-листа (Правка 10).
 * Без него (печать) чек-лист показывает авторское состояние checked.
 *
 * cardDepth — уровень карточки (ТЗ «Карточка», п. 4.1): 1 у карточки слайда,
 * 2 у подкарточки; highlightContentId — найденный поиском фрагмент: карточка
 * передаёт его вложенным, чтобы подсветка и раскрытие работали и внутри неё.
 * printMode и renderContent включают печатный вид вложенных фрагментов.
 */
export default function ContentRenderer({
  content,
  noteOffset = 0,
  onLinkClick,
  checklistBlockId = null,
  cardDepth = 1,
  highlightContentId = null,
  printMode = false,
  renderContent = null,
}) {
  const data = normalizeContentData(content?.type, content?.data);

  if (content?.type === 'card') {
    // Карточка-контейнер (ТЗ «Карточка», п. 4.2): шапка и тело со своей сеткой
    return (
      <CardView
        contentId={content?.id ? String(content.id) : ''}
        data={data}
        noteOffset={noteOffset}
        cardDepth={cardDepth}
        highlightContentId={highlightContentId}
        onLinkClick={onLinkClick}
        checklistBlockId={checklistBlockId}
        printMode={printMode}
        renderContent={renderContent}
      />
    );
  }

  // Фрагмент с Tiptap-документом: «Текст», а также неизвестный тип с документом
  // (так выглядели старые данные до миграции) — рисуем обычным текстом.
  const unknownDoc = !PLAIN_CONTENT_TYPES.has(content?.type) && data?.type === 'doc';

  if (content?.type === 'text' || unknownDoc) {
    // Фон «Текста» — общая «Заливка» (п. 2 ТЗ): плашка вокруг документа
    return (
      <FragmentFill data={data}>
        <TiptapContent doc={data} noteOffset={noteOffset} onLinkClick={onLinkClick} />
      </FragmentFill>
    );
  }

  const notes = collectPlainNotes(data);
  const links = collectPlainLinks(data);
  const numberById = plainNoteNumbers(data, noteOffset);

  return (
    <PlainContent
      type={content?.type}
      data={data}
      notes={notes}
      links={links}
      numberById={numberById}
      noteOffset={noteOffset}
      onLinkClick={onLinkClick}
      checklistBlockId={checklistBlockId}
      contentId={content?.id ? String(content.id) : ''}
    />
  );
}

/* Конец файла */

