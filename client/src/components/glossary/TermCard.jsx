import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import ContentGrid from '../content/ContentGrid.jsx';
import RelatedTerms from './RelatedTerms.jsx';
import MemoTitle, { memoTitleDoc } from '../memo/MemoTitle.jsx';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import useAutoSave, { SAVE_STATUS_LABELS } from '../content/useAutoSave.js';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import { borderStyle } from '../../utils/border.js';
import { fillStyle } from '../../utils/fill.js';
import { mergeTargetBinds, useBoxBorderTarget } from '../editor/useBoxBorderTarget.js';
import { useTitleFillTarget } from '../editor/useTitleFillTarget.js';
import { docToText } from '../../utils/helpers.js';
import {
  CONTENT_BODY_VERSION,
  contentBodyContents,
  contentBodyForSave,
  createBodyContent,
  normalizeContentBody,
} from '../../utils/contentBody.js';

/**
 * Карточка термина: название и содержимое определения.
 *
 * Заголовок — такое же форматированное поле, как в карточке памятки: Tiptap
 * хранит разметку (жирный, курсив, ссылки, выравнивание) в titleDoc, а простой
 * текст дублируется в term — по нему строится список слева и поиск.
 *
 * Определение — не одно текстовое поле, а набор фрагментов (текст, картинка,
 * видео, таблица, важное, код, диалог, чек-лист): та же сетка, что у слайда
 * теории. Текст редактируется полным редактором, а общая панель инструментов
 * блока применяет команды к тому полю, где стоит курсор.
 *
 * Заливка заголовка термина (ТЗ «Заливка», подзадача 9) лежит в titleFill — как
 * у карточки памятки: клик по заголовку красит его фон, выделенные слова —
 * меткой fill.
 *
 * Рамка (ТЗ «Рамка», подзадача 9) — общей кнопкой «Рамка»: заголовок термина
 * в titleBorder, определение (тело карточки) в border. Обе рамки едут в каждом
 * patch вместе с заголовком и определением: автосохранение хранит только
 * последний patch.
 */
export default function TermCard({
  term,
  canEdit,
  onSave,
  onDelete,
  onLinkClick,
  related = [],
  sections = [],
  onSelectRelated,
  flushRef,
  highlighted = false,
  checklistBlockId = null,
}) {
  const [draft, setDraft] = useState(() => ({
    term: term.term ?? '',
    titleDoc: memoTitleDoc(term.term, term.titleDoc),
    titleFill: term.titleFill ?? null,
    titleBorder: term.titleBorder ?? null,
    border: term.border ?? null,
    body: normalizeContentBody(term.definition, term.id),
  }));
  const [error, setError] = useState(null);
  const dark = useFillDark();
  const borderDark = useBorderDark();

  // Заголовок и определение сохраняются одним patch: обработчик Tiptap может
  // вызваться с замыканием первого рендера, поэтому свежие данные держим в ref.
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const { status, queue, flushNow } = useAutoSave((patch) => onSave(term.id, patch));

  // Родитель (GlossaryBlock) перед дублированием термина ждёт автосохранение:
  // «Дублировать» стоит в списке слева, а черновик определения — здесь.
  useEffect(() => {
    if (flushRef) flushRef.current = flushNow;
  }, [flushRef, flushNow]);

  // В просмотре берём данные из стора: после автосохранения там уже новое тело
  const viewContents = useMemo(() => contentBodyContents(term.definition, term.id), [term.definition, term.id]);
  const contents = canEdit ? draft.body.contents : viewContents;

  /** Ставит новый черновик и в state, и в ref для следующих сохранений. */
  const commitDraft = useCallback((next) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  /**
   * Заливка заголовка термина (ТЗ «Заливка», подзадача 9): фон названия.
   * Patch уходит целиком — автосохранение хранит только последний, иначе
   * заливка терялась бы при вводе текста в заголовок.
   */
  const applyTitleFill = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.term.trim();

      commitDraft({ ...current, titleFill: next });

      if (!value) {
        setError('Термин не может быть пустым');
        return;
      }

      setError(null);
      queue({
        term: value,
        titleDoc: current.titleDoc,
        titleFill: next,
        titleBorder: current.titleBorder,
        border: current.border,
        definition: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  /**
   * Рамка заголовка термина (ТЗ «Рамка», подзадача 9): цвет, толщина,
   * скругление и тип линии. Patch уходит целиком — как у заливки заголовка.
   */
  const applyTitleBorder = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.term.trim();

      commitDraft({ ...current, titleBorder: next });

      if (!value) {
        setError('Термин не может быть пустым');
        return;
      }

      setError(null);
      queue({
        term: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: next,
        border: current.border,
        definition: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  /** Рамка определения термина (ТЗ «Рамка», подзадача 9) — border термина. */
  const applyDefinitionBorder = useCallback(
    (next) => {
      const current = draftRef.current;
      const value = current.term.trim();

      commitDraft({ ...current, border: next });

      if (!value) {
        setError('Термин не может быть пустым');
        return;
      }

      setError(null);
      queue({
        term: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: next,
        definition: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  // Клик или фокус в заголовке — место заливки и рамки «заголовок»
  // (п. 1.3, 2 ТЗ). Ref общий у обеих кнопок — клик мимо снимает обе цели.
  const titleRef = useRef(null);
  const titleFill = useTitleFillTarget({
    id: `term-title:${term.id}`,
    fill: draft.titleFill,
    apply: applyTitleFill,
    enabled: canEdit,
    rootRef: titleRef,
  });
  const titleBorder = useBoxBorderTarget({
    id: `term-title:${term.id}`,
    border: draft.titleBorder,
    apply: applyTitleBorder,
    enabled: canEdit,
    rootRef: titleRef,
  });

  // Определение термина — место рамки определения: клик по телу карточки
  // (фрагменты внутри перекрывают её своей целью)
  const bodyRef = useRef(null);
  const definitionBorder = useBoxBorderTarget({
    id: `term-definition:${term.id}`,
    kind: 'term-definition',
    border: draft.border,
    apply: applyDefinitionBorder,
    enabled: canEdit,
    rootRef: bodyRef,
  });

  /** Сохраняет определение карточки и ставит его в очередь автосохранения. */
  const applyBody = useCallback(
    (nextContents) => {
      const current = draftRef.current;
      const value = current.term.trim();
      const body = { version: CONTENT_BODY_VERSION, contents: nextContents };
      const next = { ...current, body };

      commitDraft(next);

      if (!value) {
        setError('Термин не может быть пустым');
        return;
      }

      setError(null);
      queue({
        term: value,
        titleDoc: current.titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: current.border,
        definition: contentBodyForSave(body),
      });
    },
    [commitDraft, queue],
  );

  /** Заголовок меняется как форматированный текст (Tiptap JSON). */
  const applyTitle = useCallback(
    (titleDoc) => {
      const current = draftRef.current;
      const title = docToText(titleDoc);
      const next = { ...current, term: title, titleDoc };

      commitDraft(next);

      if (!title) {
        setError('Термин не может быть пустым');
        return;
      }

      setError(null);
      queue({
        term: title,
        titleDoc,
        titleFill: current.titleFill,
        titleBorder: current.titleBorder,
        border: current.border,
        definition: contentBodyForSave(current.body),
      });
    },
    [commitDraft, queue],
  );

  const handleAddContent = (type, index) => {
    const fragment = createBodyContent(type);
    const next = [...draftRef.current.body.contents];
    next.splice(index ?? next.length, 0, fragment);
    applyBody(next);
  };

  const handleSaveContent = (contentId, data) => {
    applyBody(draftRef.current.body.contents.map((item) => (item.id === contentId ? { ...item, data } : item)));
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

  /** Плашка заливки и рамка заголовка в правке: фон, градиент, контрастный текст и рамка. */
  const titleFillStyle = fillStyle(draft.titleFill, { dark });
  const titleBorderStyle = borderStyle(draft.titleBorder, { dark: borderDark });
  const titleStyle = { ...titleFillStyle, ...titleBorderStyle };
  const titleBordered = Object.keys(titleBorderStyle).length > 0;
  /** Рамка определения термина (ТЗ «Рамка», подзадача 9): border термина. */
  const definitionEditStyle = borderStyle(draft.border, { dark: borderDark });
  const definitionViewStyle = borderStyle(term.border, { dark: borderDark });
  const definitionBordered = Object.keys(definitionEditStyle).length > 0;
  const viewDefinitionBordered = Object.keys(definitionViewStyle).length > 0;

  if (!canEdit) {
    const definitionGrid = (
      <ContentGrid
        contents={viewContents}
        canEdit={false}
        emptyViewHint="Определение пока не добавлено"
        checklistBlockId={checklistBlockId}
        onLinkClick={onLinkClick}
      />
    );

    return (
      <article
        className={`term-card term-card--view${highlighted ? ' is-link-target' : ''}`}
        data-term-id={term.id}
      >
        <MemoTitle
          title={term.term}
          titleDoc={term.titleDoc}
          className="term-card__title"
          fill={term.titleFill}
          border={term.titleBorder}
          onLinkClick={onLinkClick}
        />

        <hr className="term-card__divider" />

        {/* Рамка определения в чтении: обёртка появляется только с рамкой —
            без неё разметка прежняя (сетка лежит прямо в карточке) */}
        {viewDefinitionBordered ? (
          <div className="term-card__body term-card__body--border" style={definitionViewStyle}>
            {definitionGrid}
          </div>
        ) : (
          definitionGrid
        )}

        <RelatedTerms terms={related} sections={sections} onSelect={onSelectRelated} />
      </article>
    );
  }

  return (
    <article className={`term-card${highlighted ? ' is-link-target' : ''}`} data-term-id={term.id}>
      <header className="term-card__head">
        <div
          className={[
            'term-card__input',
            titleFillStyle.background ? 'term-card__input--fill' : '',
            titleBordered ? 'term-card__input--border' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          {...mergeTargetBinds(titleFill.bind, titleBorder.bind)}
          style={titleStyle}
        >
          <TiptapEditor
            value={draft.titleDoc}
            placeholder="Термин"
            className="term-card__title-editor"
            onChange={applyTitle}
            onFillFallback={titleFill.activate}
            onBorderFallback={titleBorder.activate}
          />
        </div>

        <span className={`content-editor__status content-editor__status--${status}`} role="status">
          {SAVE_STATUS_LABELS[status]}
        </span>

        <button type="button" className="icon-btn icon-btn--danger" aria-label="Удалить термин" onClick={onDelete}>
          <Icon name="trash" size={14} />
        </button>
      </header>

      {error && (
        <span className="content-field__error" role="alert">
          {error}
        </span>
      )}

      <hr className="term-card__divider" />

      <div
        ref={bodyRef}
        className={`term-card__body${definitionBordered ? ' term-card__body--border' : ''}`}
        style={definitionEditStyle}
        onPointerDownCapture={definitionBorder.activate}
        onFocusCapture={definitionBorder.activate}
      >
        <ContentGrid
          contents={contents}
          canEdit
          checklistBlockId={checklistBlockId}
          emptyTitle="Определение пока пустое"
          emptyHint="Добавьте текст, картинку, видео, аудио, таблицу, важное, код, диалог или чек-лист."
          onAddContent={handleAddContent}
          onSaveContent={handleSaveContent}
          onDeleteContent={handleDeleteContent}
          onWidthChange={handleWidthChange}
          onReorder={handleReorder}
          onLinkClick={onLinkClick}
        />
      </div>

      <RelatedTerms terms={related} sections={sections} onSelect={onSelectRelated} />
    </article>
  );
}
