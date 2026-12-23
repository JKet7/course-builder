import { useEffect, useMemo, useRef, useState } from 'react';
import ContentEditor from './ContentEditor.jsx';
import ContentRenderer from './ContentRenderer.jsx';
import Icon from '../ui/Icon.jsx';
import ToolbarButton from '../editor/toolbar/ToolbarButton.jsx';
import { useFillStore, useFillTarget } from '../../store/fillStore.js';
import { useBorderDark, useBorderStore, useBorderTarget } from '../../store/borderStore.js';
import {
  BORDER_FRAGMENT_TYPES,
  applyFragmentBorder,
  applyFragmentCardBorder,
  borderStyle,
  fragmentBorder,
  fragmentCardBorder,
} from '../../utils/border.js';
import { FILL_BODY_TYPES, FILL_MEDIA_TYPES, applyFragmentFill, fragmentFill } from '../../utils/fill.js';
import {
  buildContentRows,
  contentRowSpans,
  CONTENT_TYPES,
  CONTENT_WIDTHS,
  getContentType,
} from '../../utils/helpers.js';
import { collectSlideNotes } from '../../utils/notes.js';

/** Меню добавления контента: пустое место и «плюсики». */
export function ContentTypeButtons({ onSelect }) {
  return (
    <div className="content-types">
      {CONTENT_TYPES.map((item) => (
        <button key={item.type} type="button" className="content-types__item" onClick={() => onSelect(item.type)}>
          <Icon name={item.icon} size={18} />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * «Плюсик» добавления фрагмента вместе с меню типов.
 *
 * Меню держим в состоянии React, а не в нативном `<details>`: после выбора
 * типа фрагмент появляется в сетке, но сам `<details>` оставался открытым
 * («залипал»). Здесь меню закрывается сразу после выбора, а ещё по клику мимо
 * и по Esc.
 */
function ContentAdder({ ariaLabel, className = '', onPick }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`content-plus${open ? ' content-plus--open' : ''}${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="content-plus__trigger"
        aria-label={ariaLabel}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="plus" size={16} />
      </button>

      {/* Панель всегда в разметке, но при закрытом меню скрыта: тип контента —
          не «условный» DOM, а просто невидимая панель, как у <details>. */}
      <div className="content-plus__panel" hidden={!open}>
        <ContentTypeButtons
          onSelect={(type) => {
            // Сначала прячем меню: новый фрагмент появится ниже, а меню
            // не должно оставаться открытым поверх сетки.
            setOpen(false);
            onPick(type);
          }}
        />
      </div>
    </div>
  );
}

/**
 * Сетка фрагментов контента: до 3 колонок в ряду (по width), «плюсики» для
 * добавления, перетаскивание и удаление.
 *
 * Одна и та же сетка у слайда теории, определения термина и текста карточки
 * памятки — поэтому компонент не знает, где он стоит: данные и обработчики
 * приходят сверху (SlideGrid, TermCard, MemoSlide).
 *
 * Ряд — сетка из 12 колонок (см. contentRowSpans): 33 % = 4 колонки, поэтому
 * три блока по 33 % стоят в одной строке, а «плюсик» живёт в отступе справа.
 *
 * «Плюсик» есть только у ряда, за которым идёт продолжение (вставка «после этого
 * ряда»), и один нижний — он вставляет фрагмент в конец, то есть в новый ряд.
 */
export default function ContentGrid({
  contents = [],
  canEdit = false,
  highlightContentId = null,
  checklistBlockId = null,
  noteOffset = 0,
  emptyTitle = 'Здесь пусто',
  emptyHint = 'Добавьте первый фрагмент — текст, картинку, видео, аудио, таблицу, важное, код, диалог или чек-лист.',
  emptyViewHint = null,
  onAddContent,
  onSaveContent,
  onDeleteContent,
  onWidthChange,
  onReorder,
  onActivateEditor,
  onLinkClick,
}) {
  const [draggingId, setDraggingId] = useState(null);

  // Строки + колонки сетки каждого блока (33 % → 4 колонки из 12)
  const rows = useMemo(
    () => buildContentRows(contents).map((row) => ({ ...row, spans: contentRowSpans(row.items) })),
    [contents],
  );

  // Примечания нумеруются сквозняком по карточке: фрагмент получает смещение.
  // noteOffset — примечания в заголовке карточки памятки перед её содержимым.
  const noteOffsets = useMemo(
    () => collectSlideNotes(contents, noteOffset).offsetById,
    [contents, noteOffset],
  );

  const handleDrop = (targetId) => {
    if (!draggingId || draggingId === targetId) return;

    const ids = contents.map((content) => content.id).filter((id) => id !== draggingId);
    const targetIndex = ids.indexOf(targetId);
    ids.splice(targetIndex === -1 ? ids.length : targetIndex, 0, draggingId);

    onReorder?.(ids);
    setDraggingId(null);
  };

  if (contents.length === 0) {
    // В просмотре пустая карточка ничего не занимает, если подсказка не задана
    if (!canEdit && !emptyViewHint) return null;

    return (
      <div className="slide-empty">
        {canEdit ? (
          <>
            <p className="slide-empty__title">{emptyTitle}</p>
            <p className="slide-empty__hint">{emptyHint}</p>
            <ContentTypeButtons onSelect={(type) => onAddContent?.(type, 0)} />
          </>
        ) : (
          <p className="slide-empty__hint">{emptyViewHint}</p>
        )}
      </div>
    );
  }

  let offset = 0;

  return (
    <div className="slide-grid">
      {rows.map((row, rowIndex) => {
        const rowItems = row.items;
        const insertIndex = offset + rowItems.length;
        offset = insertIndex;

        // «Плюсик» ряда вставляет фрагмент сразу после этого ряда. У последнего
        // ряда это то же самое, что нижний «плюсик» (добавление в конец), поэтому
        // своего «плюсика» он не получает: два одинаковых значка внизу путали —
        // особенно в карточках памятки и глоссария, где он стоит под содержимым.
        const withAdder = canEdit && rowIndex < rows.length - 1;

        return (
          <div
            className={['slide-row', canEdit ? 'slide-row--edit' : '', withAdder ? 'slide-row--add' : '']
              .filter(Boolean)
              .join(' ')}
            key={rowItems.map((item) => item.id).join('-')}
          >
            {rowItems.map((content, index) => (
              <ContentCard
                key={content.id}
                content={content}
                span={row.spans[index]}
                canEdit={canEdit}
                highlighted={highlightContentId === content.id}
                dragging={draggingId === content.id}
                onDragStart={() => setDraggingId(content.id)}
                onDragEnd={() => setDraggingId(null)}
                onDrop={() => handleDrop(content.id)}
                noteOffset={noteOffsets.get(content.id) ?? 0}
                onSaveContent={onSaveContent}
                onDeleteContent={onDeleteContent}
                onWidthChange={onWidthChange}
                onActivateEditor={onActivateEditor}
                onLinkClick={onLinkClick}
                checklistBlockId={checklistBlockId}
              />
            ))}

            {withAdder && (
              <ContentAdder
                ariaLabel="Добавить фрагмент в этот ряд"
                onPick={(type) => onAddContent?.(type, insertIndex)}
              />
            )}
          </div>
        );
      })}

      {canEdit && (
        <ContentAdder
          className="content-plus--row"
          ariaLabel="Добавить фрагмент в новый ряд"
          onPick={(type) => onAddContent?.(type, contents.length)}
        />
      )}
    </div>
  );
}

/** Карточка одного фрагмента контента. */
function ContentCard({
  content,
  span = 12,
  canEdit,
  highlighted = false,
  dragging,
  noteOffset = 0,
  onDragStart,
  onDragEnd,
  onDrop,
  onSaveContent,
  onDeleteContent,
  onWidthChange,
  onActivateEditor,
  onLinkClick,
  checklistBlockId = null,
}) {
  const meta = getContentType(content.type);
  // Ширину колонки видео и аудио задаёт автор в шапке карточки (span ряда), а
  // align выравнивает содержимое внутри этой колонки — карточка из ряда не уезжает.
  const mediaAlign =
    content.type === 'video' || content.type === 'audio' ? (content.data?.align ?? 'center') : null;

  const cardRef = useRef(null);
  // Заливка фрагмента (ТЗ «Заливка», п. 1.3, 2): клик по карточке — её шапке,
  // отступам или полям формы — делает фрагмент местом кнопки «Заливка».
  // В тексте Tiptap заливка спорит за место с меткой fill: выделенные слова
  // красит useTextFillTarget, а без выделения поле возвращает эту цель
  // (onFillFallback) — курсор в «Тексте» красит фон фрагмента.
  const fillId = `fragment:${content.id}`;
  // Фон тела («Текст», «Важное», «Чек-лист», «Код») и подложка под медиа
  // («Картинка», «Видео», «Аудио») — свои у фрагмента (п. 2 ТЗ). У диалога
  // заливка у каждой реплики, её подключает сам DialogEditor.
  const fillAllowed =
    canEdit && (FILL_BODY_TYPES.includes(content.type) || FILL_MEDIA_TYPES.includes(content.type));
  const fillTarget = useFillTarget({
    id: fillId,
    kind: 'fragment',
    fill: fragmentFill(content.data),
    apply: (next) => onSaveContent?.(content.id, applyFragmentFill(content.data, next)),
  });

  // Рамка фрагмента (ТЗ «Рамка», п. 3.1, 4.1): то же место, что у заливки —
  // клик по карточке делает её местом кнопки «Рамка». В Tiptap спорят метка
  // border и рамка тела фрагмента: без выделенных слов поле возвращает эту
  // цель (onBorderFallback), поэтому курсор в «Тексте» обводит тело фрагмента.
  const borderId = `fragment:${content.id}`;
  // Тело «Текста», «Важного», «Чек-листа», «Кода», таблицы и подложка медиа —
  // рамка в data.border (utils/border.js). У диалога рамка у каждой реплики
  // (lines[].border), её подключает сам DialogEditor — как заливку.
  const borderAllowed = canEdit && BORDER_FRAGMENT_TYPES.includes(content.type);
  const borderTarget = useBorderTarget({
    id: borderId,
    kind: 'fragment',
    border: fragmentBorder(content.data),
    apply: (next) => onSaveContent?.(content.id, applyFragmentBorder(content.data, next)),
  });

  // Рамка карточки фрагмента на слайде (ТЗ «Рамка», п. 3.1, подзадача 10):
  // карточка обводится целиком — шапка и тело. Своя у любого фрагмента
  // (data.cardBorder) и с рамкой тела (data.border) не связана: место рамки
  // карточки — шапка и отступы, клик по телу фрагмента ниже переключает
  // кнопку на рамку тела.
  const cardBorderId = `card:${content.id}`;
  const cardBorderAllowed = canEdit;
  const cardBorder = fragmentCardBorder(content.data);
  const cardBorderTarget = useBorderTarget({
    id: cardBorderId,
    kind: 'card',
    border: cardBorder,
    apply: (next) => onSaveContent?.(content.id, applyFragmentCardBorder(content.data, next)),
  });
  // Тёмная тема затемняет рамку карточки, как и остальные рамки (п. 5.4 ТЗ)
  const borderDark = useBorderDark();
  const cardBorderStyle = borderStyle(cardBorder, { dark: borderDark });
  const cardBordered = Object.keys(cardBorderStyle).length > 0;

  // Клик мимо фрагмента (и не по панели инструментов с её палитрой) снимает
  // цель: кнопка снова неактивна, пока не выбран другой фрагмент или поле
  // (п. 1.4 ТЗ)
  useEffect(() => {
    if (!fillAllowed && !borderAllowed && !cardBorderAllowed) return undefined;

    const handlePointerDown = (event) => {
      const node = event.target;
      if (cardRef.current?.contains(node)) return;
      if (node?.closest?.('.toolbar, .tool-dropdown, .note-popover, .modal-overlay')) return;

      if (fillAllowed) {
        const { target, clearTarget } = useFillStore.getState();
        if (target?.id === fillId) clearTarget(fillId);
      }

      if (borderAllowed || cardBorderAllowed) {
        const { target, clearTarget } = useBorderStore.getState();
        if (borderAllowed && target?.id === borderId) clearTarget(borderId);
        if (cardBorderAllowed && target?.id === cardBorderId) clearTarget(cardBorderId);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [fillAllowed, borderAllowed, cardBorderAllowed, fillId, borderId, cardBorderId]);

  /**
   * Клик или фокус по самой карточке — её шапке или отступам: заливка
   * фрагмента и рамка карточки. На тексте (.tiptap) не срабатывает — там свои
   * места: заливка и рамка выделенных слов.
   */
  const activateCard = (event) => {
    if (event.target?.closest?.('.tiptap')) return;
    if (fillAllowed) fillTarget.activate();
    if (cardBorderAllowed) cardBorderTarget.activate();
  };

  /**
   * Клик или фокус внутри тела фрагмента (не на тексте Tiptap) — рамка тела
   * фрагмента (data.border). Срабатывает после захвата карточки и перекрывает
   * её цель: кнопка «Рамка» снова обводит тело фрагмента.
   */
  const activateBody = (event) => {
    if (event.target?.closest?.('.tiptap')) return;
    if (borderAllowed) borderTarget.activate();
  };

  /** Без выделенных слов текст поля возвращает заливку фрагменту. */
  const restoreFragmentFill = fillAllowed ? fillTarget.activate : undefined;

  /** Без выделенных слов текст поля возвращает рамку фрагменту. */
  const restoreFragmentBorder = borderAllowed ? borderTarget.activate : undefined;

  // Ширина автора (33 / 50 / 66 / 100 %) — это число колонок сетки ряда (span).
  return (
    <article
      ref={cardRef}
      onPointerDownCapture={fillAllowed || cardBorderAllowed ? activateCard : undefined}
      onFocusCapture={fillAllowed || cardBorderAllowed ? activateCard : undefined}
      className={[
        'content-card',
        // Правка 9: в просмотре карточка только раскладывает контент —
        // без рамки, фона и шапки с типом (стили в content-card--view).
        canEdit ? '' : 'content-card--view',
        // Рамка карточки фрагмента (подзадача 10 ТЗ): своя рамка автора видна
        // и в правке, и в просмотре; класс — для отступов внутри рамки
        cardBordered ? 'content-card--bordered' : '',
        dragging ? 'is-dragging' : '',
        content.type === 'video' ? 'content-card--video' : '',
        content.type === 'audio' ? 'content-card--audio' : '',
        highlighted ? 'content-card--found' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-content-id={content.id}
      data-align={mediaAlign ?? undefined}
      style={{ gridColumn: `span ${span}`, ...cardBorderStyle }}
      draggable={canEdit}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(event) => {
        if (canEdit) event.preventDefault();
      }}
      onDrop={onDrop}
    >
      {/* В просмотре шапки нет: тип контента — служебная подпись (Правка 9) */}
      {canEdit && (
        <header className="content-card__head">
          <span className="content-card__type">
            <Icon name={meta.icon} size={14} />
            {meta.label}
          </span>

          <div className="content-card__actions">
            <label className="content-card__width">
              <span className="visually-hidden">Ширина колонки</span>
              <select
                className="tool-select tool-select--sm"
                value={content.width}
                onChange={(event) => onWidthChange?.(content.id, Number(event.target.value))}
              >
                {CONTENT_WIDTHS.map((width) => (
                  <option key={width} value={width}>
                    {width}%
                  </option>
                ))}
              </select>
            </label>

            <ToolbarButton
              icon="trash"
              label="Удалить фрагмент"
              className="tool-btn--danger"
              onClick={() => onDeleteContent?.(content.id)}
            />
          </div>
        </header>
      )}

      <div
        className="content-card__body"
        onPointerDownCapture={borderAllowed ? activateBody : undefined}
        onFocusCapture={borderAllowed ? activateBody : undefined}
      >
        {canEdit ? (
          <ContentEditor
            content={content}
            noteOffset={noteOffset}
            onSave={(data) => onSaveContent?.(content.id, data)}
            onActivate={onActivateEditor}
            onFillFallback={restoreFragmentFill}
            onBorderFallback={restoreFragmentBorder}
          />
        ) : (
          <ContentRenderer
            content={content}
            noteOffset={noteOffset}
            onLinkClick={onLinkClick}
            checklistBlockId={checklistBlockId}
          />
        )}
      </div>
    </article>
  );
}
