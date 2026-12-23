import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Menu from '../ui/Menu.jsx';
import ContentGrid from '../content/ContentGrid.jsx';
import MemoTitle, { memoTitleDoc } from './MemoTitle.jsx';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import useAutoSave, { SAVE_STATUS_LABELS } from '../content/useAutoSave.js';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import { borderStyle } from '../../utils/border.js';
import { fillStyle } from '../../utils/fill.js';
import { mergeTargetBinds, useBoxBorderTarget } from '../editor/useBoxBorderTarget.js';
import { useTitleFillTarget } from '../editor/useTitleFillTarget.js';
import { docToText } from '../../utils/helpers.js';
import { collectNotes } from '../../utils/notes.js';
import {
  CONTENT_BODY_VERSION,
  contentBodyContents,
  contentBodyForSave,
  createBodyContent,
  normalizeContentBody,
} from '../../utils/contentBody.js';

/**
 * Карточка памятки: заголовок и содержимое из фрагментов.
 *
 * Карточки лежат в сетке слайда — так же, как раньше, только теперь слайдов
 * может быть несколько. Внутри карточки та же сетка контента, что у теории:
 * текст, картинка, видео, таблица, важное, код, диалог и чек-лист.
 *
 * Заголовок — такое же форматированное поле, как содержимое: Tiptap хранит
 * разметку в titleDoc, а простой текст дублируется в title для поиска.
 *
 * Заливка заголовка (ТЗ «Заливка», подзадача 9) лежит в titleFill: клик по
 * заголовку делает его местом кнопки «Заливка», выделенные слова в заголовке
 * красит метка fill, а без выделения поле возвращает цель заголовку
 * (onFillFallback) — как у фрагмента «Текст».
 *
 * Рамка (ТЗ «Рамка», подзадача 9) — тоже общей кнопкой «Рамка»: заголовок
 * карточки в titleBorder, сама карточка в border. Обе рамки едут в каждом
 * patch вместе с заголовком и телом: автосохранение хранит только последний.
 */
export default function MemoCard({
  cell,
  canEdit,
  onSave,
  onDelete,
  onDuplicate,
  dragProps,
  handleProps,
  onLinkClick,
  highlighted = false,
  highlightContentId = null,
  checklistBlockId = null,
}) {
  const [draft, setDraft] = useState(() => ({
    title: cell.title ?? '',
    titleDoc: memoTitleDoc(cell.title, cell.titleDoc),
    titleFill: cell.titleFill ?? null,
    titleBorder: cell.titleBorder ?? null,
    border: cell.border ?? null,
    body: normalizeContentBody(cell.body, cell.id),
  }));
  const [error, setError] = useState(null);
  const dark = useFillDark();
  const borderDark = useBorderDark();

  // Заголовок и тело сохраняются одним patch: обработчик Tiptap может
  // вызваться с замыканием первого рендера, поэтому свежие данные держим в ref.
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const { status, queue, flushNow } = useAutoSave((patch) => onSave(cell.id, patch));

  // В просмотре берём данные из стора: после автосохранения там уже новое тело
  const viewContents = useMemo(() => contentBodyContents(cell.body, cell.id), [cell.body, cell.id]);
  const contents = canEdit ? draft.body.contents : viewContents;

  // Примечания заголовка идут первыми: тело продолжает их нумерацию.
  const titleNoteCount = useMemo(
    () => collectNotes(canEdit ? draft.titleDoc : cell.titleDoc).length,
    [canEdit, draft.titleDoc, cell.titleDoc],
  );

  /** Ставит новый черновик и в state, и в ref для следующих сохранений. */
  const commitDraft = useCallback((next) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  /**
   * Заливка заголовка карточки (ТЗ «Заливка», подзадача 9): фон заголовка.
   * Patch уходит целиком, как у текста заголовка: автосохранение хранит только
   * последний patch, иначе заливка терялась бы при вводе текста в заголовок.
   */
  const applyTitleFill = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.title.trim();

      commitDraft({ ...current, titleFill: next });

      if (!value) {
        setError('Заголовок не может быть пустым');
        return;
      }

      setError(null);
      queue({
        title: value,
        titleDoc: current.titleDoc,
        titleFill: next,
        titleBorder: current.titleBorder,
        border: current.border,
        body: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  /**
   * Рамка заголовка карточки (ТЗ «Рамка», подзадача 9): цвет, толщина,
   * скругление и тип линии. Patch уходит целиком — как у заливки заголовка.
   */
  const applyTitleBorder = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.title.trim();

      commitDraft({ ...current, titleBorder: next });

      if (!value) {
        setError('Заголовок не может быть пустым');
        return;
      }

      setError(null);
      queue({
        title: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: next,
        border: current.border,
        body: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  /** Рамка самой карточки памятки (ТЗ «Рамка», подзадача 9) — border карточки. */
  const applyCardBorder = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.title.trim();

      commitDraft({ ...current, border: next });

      if (!value) {
        setError('Заголовок не может быть пустым');
        return;
      }

      setError(null);
      queue({
        title: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: next,
        body: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  // Клик или фокус в заголовке — место заливки и рамки «заголовок»
  // (п. 1.3, 2 ТЗ). В просмотре панели инструментов нет: цель нужна только
  // при правке. Ref общий у обеих кнопок — клик мимо снимает обе цели.
  const titleRef = useRef(null);
  const titleFill = useTitleFillTarget({
    id: `memo-card-title:${cell.id}`,
    fill: draft.titleFill,
    apply: applyTitleFill,
    enabled: canEdit,
    rootRef: titleRef,
  });
  const titleBorder = useBoxBorderTarget({
    id: `memo-card-title:${cell.id}`,
    border: draft.titleBorder,
    apply: applyTitleBorder,
    enabled: canEdit,
    rootRef: titleRef,
  });

  // Карточка целиком — место рамки карточки: клик по отступам, шапке или
  // разделителю (фрагменты и заголовок перекрывают её своей целью)
  const cardRef = useRef(null);
  const cardBorder = useBoxBorderTarget({
    id: `memo-card:${cell.id}`,
    kind: 'memo-card',
    border: draft.border,
    apply: applyCardBorder,
    enabled: canEdit,
    rootRef: cardRef,
  });

  /** Сохраняет тело карточки и ставит его в очередь автосохранения. */
  const applyBody = useCallback(
    (nextContents) => {
      const current = draftRef.current;
      const value = current.title.trim();
      const body = { version: CONTENT_BODY_VERSION, contents: nextContents };
      const next = { ...current, body };

      commitDraft(next);

      if (!value) {
        setError('Заголовок не может быть пустым');
        return;
      }

      setError(null);
      queue({
        title: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: current.border,
        body: contentBodyForSave(body),
      });
    },
    [commitDraft, queue],
  );

  /** Заголовок меняется как обычный форматированный текст (Tiptap JSON). */
  const applyTitle = useCallback(
    (titleDoc) => {
      const current = draftRef.current;
      const title = docToText(titleDoc);
      const next = { ...current, title, titleDoc };

      commitDraft(next);

      if (!title) {
        setError('Заголовок не может быть пустым');
        return;
      }

      setError(null);
      queue({
        title,
        titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: current.border,
        body: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  const handleAddContent = (type, at) => {
    const fragment = createBodyContent(type);
    const next = [...draftRef.current.body.contents];
    next.splice(at ?? next.length, 0, fragment);
    applyBody(next);
  };

  const handleSaveContent = (contentId, data) => {
    applyBody(
      draftRef.current.body.contents.map((item) => (item.id === contentId ? { ...item, data } : item)),
    );
  };

  const handleWidthChange = (contentId, width) => {
    applyBody(draftRef.current.body.contents.map((item) => (item.id === contentId ? { ...item, width } : item)));
  };

  const handleDeleteContent = (contentId) => {
    applyBody(draftRef.current.body.contents.filter((item) => item.id !== contentId));
  };

  const handleReorder = (orderedIds) => {
    const byId = new Map(draftRef.current.body.contents.map((item) => [item.id, item]));
    applyBody(orderedIds.map((id) => byId.get(id)).filter(Boolean));
  };

  /**
   * «Дублировать» из меню «⋮»: сначала дожидаемся автосохранения (700 мс),
   * иначе копия получила бы старый текст. Ошибка сохранения — не дублируем.
   */
  const handleDuplicate = async () => {
    const saved = await flushNow();

    if (saved && saved.ok === false) {
      setError('Не удалось сохранить карточку — копия не создана');
      return;
    }

    setError(null);
    onDuplicate?.();
  };

  /** Плашка заливки и рамка заголовка в правке: фон, градиент, контрастный текст и рамка. */
  const titleFillStyle = fillStyle(draft.titleFill, { dark });
  const titleBorderStyle = borderStyle(draft.titleBorder, { dark: borderDark });
  const titleStyle = { ...titleFillStyle, ...titleBorderStyle };
  const titleBordered = Object.keys(titleBorderStyle).length > 0;
  /** Рамка карточки (ТЗ «Рамка», подзадача 9): border карточки. */
  const cardEditStyle = borderStyle(draft.border, { dark: borderDark });
  const cardViewStyle = borderStyle(cell.border, { dark: borderDark });

  if (!canEdit) {
    return (
      <article
        className={`memo-card memo-card--view${highlighted ? ' is-link-target' : ''}`}
        data-memo-id={cell.id}
        style={cardViewStyle}
      >
        <MemoTitle
          title={cell.title}
          titleDoc={cell.titleDoc}
          fill={cell.titleFill}
          border={cell.titleBorder}
          onLinkClick={onLinkClick}
        />
        <hr className="memo-card__divider" />
        <ContentGrid
          contents={viewContents}
          canEdit={false}
          highlightContentId={highlightContentId}
          checklistBlockId={checklistBlockId}
          noteOffset={titleNoteCount}
          onLinkClick={onLinkClick}
        />
      </article>
    );
  }

  return (
    <article
      ref={cardRef}
      className={['memo-card', highlighted ? 'is-link-target' : '', dragProps?.className ?? ''].filter(Boolean).join(' ')}
      data-memo-id={cell.id}
      data-reorder-id={dragProps ? cell.id : undefined}
      style={cardEditStyle}
      onPointerDownCapture={cardBorder.activate}
      onFocusCapture={cardBorder.activate}
      draggable={dragProps ? true : undefined}
      onDragStart={dragProps?.onDragStart}
      onDragEnd={dragProps?.onDragEnd}
      onDragOver={dragProps?.onDragOver}
      onDrop={dragProps?.onDrop}
      {...(dragProps ? handleProps : {})}
    >
      <header className="memo-card__head">
        <div
          className={[
            'memo-card__input',
            titleFillStyle.background ? 'memo-card__input--fill' : '',
            titleBordered ? 'memo-card__input--border' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          {...mergeTargetBinds(titleFill.bind, titleBorder.bind)}
          style={titleStyle}
        >
          <TiptapEditor
            value={draft.titleDoc}
            placeholder="Название карточки"
            className="memo-card__title-editor"
            onChange={applyTitle}
            onFillFallback={titleFill.activate}
            onBorderFallback={titleBorder.activate}
          />
        </div>

        <span className={`content-editor__status content-editor__status--${status}`} role="status">
          {SAVE_STATUS_LABELS[status]}
        </span>

        <span className="memo-card__actions">
          <Menu
            label={`Действия с карточкой «${cell.title || 'Без названия'}»`}
            items={[
              onDuplicate && {
                key: 'duplicate',
                label: 'Дублировать',
                icon: 'copy',
                onClick: handleDuplicate,
              },
              {
                key: 'delete',
                label: 'Удалить',
                icon: 'trash',
                variant: 'danger',
                onClick: () => onDelete(cell),
              },
            ]}
          />
        </span>
      </header>

      <hr className="memo-card__divider" />

      {error && (
        <span className="content-field__error" role="alert">
          {error}
        </span>
      )}

      <div className="memo-card__body">
        <ContentGrid
          contents={contents}
          canEdit
          highlightContentId={highlightContentId}
          checklistBlockId={checklistBlockId}
          noteOffset={titleNoteCount}
          emptyTitle="Карточка пока пуста"
          emptyHint="Добавьте текст, картинку, видео, аудио, таблицу, важное, код, диалог или чек-лист."
          onAddContent={handleAddContent}
          onSaveContent={handleSaveContent}
          onDeleteContent={handleDeleteContent}
          onWidthChange={handleWidthChange}
          onReorder={handleReorder}
          onLinkClick={onLinkClick}
        />
      </div>
    </article>
  );
}
