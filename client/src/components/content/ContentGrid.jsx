import { useEffect, useMemo, useRef, useState } from 'react';
import ContentEditor from './ContentEditor.jsx';
import ContentRenderer from './ContentRenderer.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';
import Menu from '../ui/Menu.jsx';
import ToolbarButton from '../editor/toolbar/ToolbarButton.jsx';
import { useFillStore, useFillTarget } from '../../store/fillStore.js';
import { useBorderDark, useBorderStore, useBorderTarget } from '../../store/borderStore.js';
import {
  BORDER_FRAGMENT_TYPES,
  applyFragmentBorder,
  applyFragmentCardBorder,
  borderProps,
  fragmentBorder,
  fragmentCardBorder,
} from '../../utils/border.js';
import { cardContentCount, cardDisplayTitle, countCards } from '../../utils/card.js';
import {
  dragOverGrid,
  dropContent,
  dropOnGrid,
  registerContentGrid,
  useContentDragStore,
} from '../../store/contentDragStore.js';
import { FILL_BODY_TYPES, FILL_MEDIA_TYPES, applyFragmentFill, fragmentFill } from '../../utils/fill.js';
import {
  buildContentRows,
  contentRowSpans,
  CARD_LIMITS,
  CARD_TYPE,
  CONTENT_TYPES,
  CONTENT_WIDTHS,
  SUBCARD_TYPE,
  getContentType,
} from '../../utils/helpers.js';
import { collectSlideNotes } from '../../utils/notes.js';

/**
 * Свой тип данных у перетаскиваемого фрагмента. Нужен для Firefox (без данных
 * он перетаскивание не начинает), а text/plain брать нельзя: Tiptap вставил бы
 * id фрагмента в текст при промахе мимо цели.
 */
const DRAG_MIME = 'application/x-course-fragment';

/**
 * Меню добавления контента: пустое место и «плюсики».
 *
 * types — какие типы предлагать. По умолчанию обычные фрагменты; «Карточка» и
 * «Подкарточка» (ТЗ «Карточка», п. 4.1) добавляются только там, где они
 * разрешены: на слайде «Теории» и в теле карточки. В глоссарии
 * карточка запрещена сервером (400), поэтому в общий список CONTENT_TYPES она
 * не входит (utils/helpers.js).
 */
export function ContentTypeButtons({ onSelect, types = CONTENT_TYPES }) {
  return (
    <div className="content-types">
      {types.map((item) => (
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
function ContentAdder({ ariaLabel, className = '', types = CONTENT_TYPES, onPick }) {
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
          types={types}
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
 * Одна и та же сетка у слайда теории и определения термина — поэтому
 * компонент не знает, где он стоит: данные и обработчики приходят сверху
 * (SlideGrid, TermCard).
 *
 * Ряд — сетка из 12 колонок (см. contentRowSpans): 33 % = 4 колонки, поэтому
 * три блока по 33 % стоят в одной строке, а «плюсик» живёт в отступе справа.
 *
 * «Плюсик» есть только у ряда, за которым идёт продолжение (вставка «после этого
 * ряда»), и один нижний — он вставляет фрагмент в конец, то есть в новый ряд.
 *
 * Карточка-контейнер (ТЗ «Карточка», п. 4.1): та же сетка работает в теле
 * карточки. cardDepth — уровень карточек, которые можно добавить в эту сетку
 * (1 — слайд, 2 — тело карточки); allowCard разрешает «Карточку» на слайде
 * (только «Теория»: в глоссарии она запрещена). В теле подкарточки
 * (cardDepth 3) карточек нет — третий уровень запрещён (п. 2 ТЗ).
 * cardSlots — сколько карточек ещё можно добавить на слайд (лимит 20, считая
 * вложенные): когда мест не осталось, «Карточки» и «Подкарточки» в меню нет.
 * null — лимит не проверяем (сетка не на слайде, например в глоссарии).
 *
 * Перетаскивание между карточками: сетка тела карточки получает gridId — путь
 * карточки от слайда («slide/c-card»). Фрагмент, взятый в одной такой сетке,
 * можно бросить в другую (contentDragStore): вставка идёт через
 * onReceiveContent, а из прежней карточки фрагмент забирает onRemoveContent
 * (по умолчанию — то же удаление, onDeleteContent). canReceiveContent(item) —
 * можно ли ещё принять фрагмент (лимит 50 вложений, п. 2 ТЗ). Без gridId сетка
 * принимает только свои фрагменты — как слайд и глоссарий.
 *
 * onDuplicateContent — «Дублировать» из меню «⋮» фрагмента (ТЗ «Дублирование
 * фрагментов и карточек», п. 1): без него пункта меню нет. Копию делает тот,
 * кто передал обработчик: слайд «Теории» — через сервер (contentStore), сетка
 * карточки — в черновике карточки (CardEditor).
 */
export default function ContentGrid({
  contents = [],
  canEdit = false,
  gridId = null,
  highlightContentId = null,
  checklistBlockId = null,
  noteOffset = 0,
  cardDepth = 1,
  allowCard = false,
  cardSlots = null,
  emptyTitle = 'Здесь пусто',
  emptyHint = 'Добавьте первый фрагмент — текст, картинку, видео, аудио, таблицу, код, диалог или чек-лист.',
  emptyViewHint = null,
  onAddContent,
  onSaveContent,
  onDeleteContent,
  onRemoveContent,
  onReceiveContent,
  canReceiveContent,
  onWidthChange,
  onReorder,
  onDuplicateContent,
  onActivateEditor,
  onLinkClick,
}) {
  const [draggingId, setDraggingId] = useState(null);
  // Цель перетаскивания из другой карточки (для подсветки): id фрагмента или
  // путь сетки — см. contentDragStore
  const crossOver = useContentDragStore((state) => state.over);
  // Удаление карточки с содержимым подтверждаем: вместе с ней пропадут её
  // фрагменты (п. 4.1 ТЗ). Подтверждение живёт здесь, чтобы модалка не
  // оказалась внутри перетаскиваемого ряда.
  const [pendingCardDelete, setPendingCardDelete] = useState(null);

  // Пункт «Карточка»/«Подкарточка» в меню добавления (п. 4.1 ТЗ): на пустом
  // слайде карточка предлагается первой, в «плюсике» — в конце списка.
  // Лимит слайда (20 карточек, считая вложенные) исчерпан — пункта нет.
  const cardSlotsLeft = cardSlots === null || cardSlots > 0;
  const cardItem = cardDepth > CARD_LIMITS.levels || !cardSlotsLeft
    ? null
    : cardDepth === 1
      ? (allowCard ? CARD_TYPE : null)
      : SUBCARD_TYPE;
  const addTypes = useMemo(
    () => (cardItem ? [...CONTENT_TYPES, cardItem] : CONTENT_TYPES),
    [cardItem],
  );
  const emptyTypes = cardItem === CARD_TYPE ? [CARD_TYPE, ...CONTENT_TYPES] : addTypes;


  // Строки + колонки сетки каждого блока (33 % → 4 колонки из 12)
  const rows = useMemo(
    () => buildContentRows(contents).map((row) => ({ ...row, spans: contentRowSpans(row.items) })),
    [contents],
  );

  // Примечания нумеруются сквозняком по карточке: фрагмент получает смещение.
  // noteOffset — примечания в заголовке (например, термина) перед содержимым.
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

  /**
   * Примет ли эта сетка фрагмент, взятый в другой карточке: глубина вложенности
   * (п. 2 ТЗ), запрет цикла (карточку не бросают в неё саму) и запас места.
   */
  const acceptsCrossDrag = (drag) => {
    if (!gridId || !drag?.gridId) return false;

    const { item } = drag;
    // Карточку нельзя бросить в её собственную карточку: получился бы цикл
    const ownPath = `${drag.gridId}/${item.id}`;
    if (item.type === 'card' && (gridId === ownPath || gridId.startsWith(`${ownPath}/`))) return false;
    // Третий уровень запрещён (п. 2 ТЗ): подкарточка с вложениями не влезает ни
    // в подкарточку, ни в тело обычной карточки
    if (item.type === 'card') {
      if (cardDepth > CARD_LIMITS.levels) return false;
      if (cardDepth > 1 && countCards(item.data?.contents) > 0) return false;
    }

    return canReceiveContent ? Boolean(canReceiveContent(item)) : true;
  };

  // О себе сетка рассказывает общему хранилищу перетаскивания: как принять
  // чужой фрагмент, как вставить его и как изъять из этой карточки. Через ref —
  // чтобы регистрация не переписывалась на каждом рендере
  const transferRef = useRef({});
  transferRef.current = {
    accepts: acceptsCrossDrag,
    receive: (item, index) => onReceiveContent?.(item, index),
    // Изъятие из этой сетки — то же удаление фрагмента: у карточки это
    // черновик cardEditor, у слайда onDeleteContent
    take: (id) => (onRemoveContent ?? onDeleteContent)?.(id),
  };

  useEffect(() => {
    if (!gridId) return undefined;

    const entry = {
      accepts: (drag) => transferRef.current.accepts(drag),
      receive: (item, index) => transferRef.current.receive(item, index),
      take: (id) => transferRef.current.take(id),
    };

    return registerContentGrid(gridId, entry);
  }, [gridId]);

  /** Фрагмент взяли: строка гаснет, а сетки карточек узнают о перетаскивании. */
  const handleDragStart = (event, content) => {
    setDraggingId(content.id);

    // Firefox без данных перетаскивание не начинает; свой тип MIME не даёт
    // Tiptap вставить id фрагмента текстом при промахе мимо цели
    event?.dataTransfer?.setData?.(DRAG_MIME, content.id);
    if (event?.dataTransfer) event.dataTransfer.effectAllowed = 'move';

    // dragstart всплывает: без остановки внешняя сетка приняла бы вложенный
    // фрагмент за свой (у карточки — за карточку) и затёрла бы источник в
    // contentDragStore
    event?.stopPropagation?.();

    if (gridId) useContentDragStore.getState().start(gridId, content);
    else useContentDragStore.getState().end();
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    useContentDragStore.getState().end();
  };

  /**
   * dragover фрагмента: из своей сетки — обычный порядок, из чужой — бросок
   * разрешаем, только если эта сетка фрагмент примет (иначе курсор «нельзя»).
   */
  const handleDragOver = (event, content) => {
    if (!canEdit) return;

    const { drag, setOver } = useContentDragStore.getState();
    if (drag && drag.gridId !== gridId) {
      if (!acceptsCrossDrag(drag)) return;

      event.preventDefault();
      event.stopPropagation?.();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      setOver(content.id);
      return;
    }

    event.preventDefault();
    event.stopPropagation?.();
  };

  /** drop на фрагмент: из своей сетки — порядок, из чужой — перенос в эту. */
  const handleDropOn = (event, content) => {
    event?.stopPropagation?.();

    const { drag, end } = useContentDragStore.getState();
    if (drag && drag.gridId !== gridId) {
      end();
      // Фрагмент из другой карточки встаёт перед тем, на который его бросили
      const index = contents.findIndex((item) => item.id === content.id);
      dropContent(drag, gridId, index === -1 ? null : index);
      return;
    }

    handleDrop(content.id);
  };

  /** Свободное место сетки (отступы, «плюсики», пустая карточка) — в конец. */
  const handleGridDragOver = (event) => {
    if (!canEdit) return;
    if (dragOverGrid(event, gridId)) event.stopPropagation?.();
  };

  const handleGridDrop = (event) => {
    if (!canEdit) return;
    if (dropOnGrid(event, gridId)) event.stopPropagation?.();
  };

  // Сетка под указателем при перетаскивании из другой карточки: фрагмент
  // встанет в конец её тела
  const dropZoneActive = Boolean(gridId) && crossOver === gridId;

  if (contents.length === 0) {
    // В просмотре пустая карточка ничего не занимает, если подсказка не задана
    if (!canEdit && !emptyViewHint) return null;

    return (
      <div
        className={`slide-empty${dropZoneActive ? ' is-drop-target' : ''}`}
        onDragOver={handleGridDragOver}
        onDrop={handleGridDrop}
      >
        {canEdit ? (
          <>
            <p className="slide-empty__title">{emptyTitle}</p>
            <p className="slide-empty__hint">{emptyHint}</p>
            <ContentTypeButtons types={emptyTypes} onSelect={(type) => onAddContent?.(type, 0)} />
          </>
        ) : (
          <p className="slide-empty__hint">{emptyViewHint}</p>
        )}
      </div>
    );
  }

  let offset = 0;

  /** Удаление фрагмента: карточку с содержимым сначала подтверждаем. */
  const requestDelete = (content) => {
    if (content.type === 'card' && cardContentCount(content.data) > 0) {
      setPendingCardDelete(content);
      return;
    }

    onDeleteContent?.(content.id);
  };

  return (
    <>
      <div
        className={`slide-grid${dropZoneActive ? ' is-drop-target' : ''}`}
        onDragOver={handleGridDragOver}
        onDrop={handleGridDrop}
      >
      {rows.map((row, rowIndex) => {
        const rowItems = row.items;
        const insertIndex = offset + rowItems.length;
        offset = insertIndex;

        // «Плюсик» ряда вставляет фрагмент сразу после этого ряда. У последнего
        // ряда это то же самое, что нижний «плюсик» (добавление в конец), поэтому
        // своего «плюсика» он не получает: два одинаковых значка внизу путали —
        // особенно в карточках глоссария, где он стоит под содержимым.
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
                cardDepth={cardDepth}
                cardSlots={cardSlots}
                // Путь карточки для её собственной сетки: у слайда начало
                // «slide», у вложенной — путь внешней карточки
                gridPath={gridId ?? 'slide'}
                highlighted={highlightContentId === content.id}
                highlightContentId={highlightContentId}
                dragging={draggingId === content.id}
                dropTarget={crossOver === content.id}
                onDragStart={(event) => handleDragStart(event, content)}
                onDragEnd={handleDragEnd}
                onDragOver={(event) => handleDragOver(event, content)}
                onDrop={(event) => handleDropOn(event, content)}
                noteOffset={noteOffsets.get(content.id) ?? 0}
                onSaveContent={onSaveContent}
                onRequestDelete={requestDelete}
                onDuplicateContent={onDuplicateContent}
                onWidthChange={onWidthChange}
                onActivateEditor={onActivateEditor}
                onLinkClick={onLinkClick}
                checklistBlockId={checklistBlockId}
              />
            ))}

            {withAdder && (
              <ContentAdder
                ariaLabel="Добавить фрагмент в этот ряд"
                types={addTypes}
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
          types={addTypes}
          onPick={(type) => onAddContent?.(type, contents.length)}
        />
      )}
      </div>

      {pendingCardDelete && (
        <ConfirmModal
          title="Удалить карточку?"
          message={
            <>
              <p className="modal__text">
                Карточка «{cardDisplayTitle(pendingCardDelete.data)}» будет удалена вместе со своими
                фрагментами ({cardContentCount(pendingCardDelete.data)}).
              </p>
              <p className="modal__text modal__text--muted">Действие нельзя отменить.</p>
            </>
          }
          onCancel={() => setPendingCardDelete(null)}
          onConfirm={() => {
            const id = pendingCardDelete.id;
            setPendingCardDelete(null);
            onDeleteContent?.(id);
          }}
        />
      )}
    </>
  );
}

/** Карточка одного фрагмента контента. */
function ContentCard({
  content,
  span = 12,
  canEdit,
  cardDepth = 1,
  cardSlots = null,
  gridPath = 'slide',
  highlighted = false,
  dragging,
  dropTarget = false,
  noteOffset = 0,
  highlightContentId = null,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onSaveContent,
  onRequestDelete,
  onDuplicateContent,
  onWidthChange,
  onActivateEditor,
  onLinkClick,
  checklistBlockId = null,
}) {
  const meta = getContentType(content.type);
  // Вложенная карточка всегда во всю ширину внешней (п. 2 ТЗ): ширину ей не
  // выбирают, поэтому и списка ширины в шапке у неё нет
  const widthLocked = content.type === 'card' && cardDepth > 1;
  // Ширину колонки видео и аудио задаёт автор в шапке карточки (span ряда), а
  // align выравнивает содержимое внутри этой колонки — карточка из ряда не уезжает.
  const mediaAlign =
    content.type === 'video' || content.type === 'audio' ? (content.data?.align ?? 'center') : null;

  const cardRef = useRef(null);
  // Несохранённые правки фрагмента: «Дублировать» сначала дописывает их на
  // сервер (flushNow из ContentEditor), а потом просит копию — иначе копия
  // повторила бы старые данные (ТЗ «Дублирование фрагментов», п. 1–2)
  const editorFlushRef = useRef(null);
  // Заливка фрагмента (ТЗ «Заливка», п. 1.3, 2): клик по карточке — её шапке,
  // отступам или полям формы — делает фрагмент местом кнопки «Заливка».
  // В тексте Tiptap заливка спорит за место с меткой fill: выделенные слова
  // красит useTextFillTarget, а без выделения поле возвращает эту цель
  // (onFillFallback) — курсор в «Тексте» красит фон фрагмента.
  const fillId = `fragment:${content.id}`;
  // Фон тела («Текст», «Чек-лист», «Код») и подложка под медиа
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
  // Тело «Текста», «Чек-листа», «Кода», таблицы и подложка медиа —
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
  // Рамка карточки фрагмента (data.cardBorder): полная — инлайновым border,
  // частичная (ТЗ «Рамка по отдельным сторонам», п. 3.3) — классами
  // .border-partial--* и переменными --border-* (полосы рисуют псевдоэлементы)
  const cardFrame = borderProps(cardBorder, { dark: borderDark });
  const cardBordered = Object.keys(cardFrame.style).length > 0;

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

  /**
   * «Дублировать» из меню «⋮» фрагмента (ТЗ «Дублирование фрагментов и
   * карточек», п. 1–2): копия встаёт сразу после оригинала. Сначала
   * отправляем несохранённые правки — если сохранить не удалось, копию не
   * делаем (статус «Не удалось сохранить» уже показан у фрагмента).
   */
  const handleDuplicate = async () => {
    const pending = await editorFlushRef.current?.();
    if (pending && pending.ok === false) return;

    onDuplicateContent?.(content);
  };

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
        // Фрагмент под указателем при перетаскивании из другой карточки: он
        // встанет перед этим фрагментом
        dropTarget ? 'is-drop-target' : '',
        content.type === 'video' ? 'content-card--video' : '',
        content.type === 'audio' ? 'content-card--audio' : '',
        // Карточка-контейнер (ТЗ «Карточка», п. 4.1): оболочка фрагмента
        // остаётся только шапкой — тип, ширина, удаление, — а рамку и заливку
        // рисует сам блок карточки (.card-block) из общих «Заливки» и «Рамки»
        content.type === 'card' ? 'content-card--card' : '',
        highlighted ? 'content-card--found' : '',
        // Классы частичной рамки (полная рамка их не добавляет)
        cardFrame.className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-content-id={content.id}
      data-align={mediaAlign ?? undefined}
      style={{ gridColumn: `span ${span}`, ...cardFrame.style }}
      draggable={canEdit}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={
        onDragOver ??
        ((event) => {
          if (canEdit) event.preventDefault();
        })
      }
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
            {!widthLocked && (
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
            )}

            {/* Удаление идёт через сетку: карточку с фрагментами она сначала
                подтверждает (п. 4.1 ТЗ), остальное удаляет сразу */}
            <ToolbarButton
              icon="trash"
              label="Удалить фрагмент"
              className="tool-btn--danger"
              onClick={() => onRequestDelete?.(content)}
            />

            {/* Меню «⋮» фрагмента (п. 1 ТЗ): «Дублировать» есть у всех типов
                контента. Пункт появляется, только когда дублирование
                подключено сверху (слайд «Теории», сетка карточки) */}
            {onDuplicateContent && (
              <Menu
                label={`Действия с фрагментом «${meta.label}»`}
                items={[
                  {
                    key: 'duplicate',
                    label: 'Дублировать',
                    icon: 'copy',
                    onClick: handleDuplicate,
                  },
                ]}
              />
            )}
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
            cardDepth={cardDepth}
            cardSlots={cardSlots}
            gridPath={gridPath}
            highlightContentId={highlightContentId}
            onSave={(data) => onSaveContent?.(content.id, data)}
            onActivate={onActivateEditor}
            onFillFallback={restoreFragmentFill}
            onBorderFallback={restoreFragmentBorder}
            flushRef={editorFlushRef}
          />
        ) : (
          <ContentRenderer
            content={content}
            noteOffset={noteOffset}
            cardDepth={cardDepth}
            highlightContentId={highlightContentId}
            onLinkClick={onLinkClick}
            checklistBlockId={checklistBlockId}
          />
        )}
      </div>
    </article>
  );
}
