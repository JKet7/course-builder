import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import useListReorder from '../ui/useListReorder.js';
import MemoCard from './MemoCard.jsx';
import useAutoSave, { SAVE_STATUS_LABELS } from '../content/useAutoSave.js';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import { borderStyle } from '../../utils/border.js';
import { fillStyle } from '../../utils/fill.js';
import { mergeTargetBinds, useBoxBorderTarget } from '../editor/useBoxBorderTarget.js';
import { useTitleFillTarget } from '../editor/useTitleFillTarget.js';

/**
 * Слайд памятки: заголовок и сетка карточек.
 *
 * Внутри слайда карточки идут сеткой, как раньше; на экране виден только
 * активный слайд, остальные открываются из содержания. Заголовок слайда
 * сохраняется автосохранением, карточки — каждая сама.
 *
 * Заливка заголовка слайда (ТЗ «Заливка», подзадача 9) едет в том же patch,
 * что и текст: фон заголовка — у слайда, у карточек — свой (MemoCard).
 *
 * Рамка заголовка (ТЗ «Рамка», подзадача 9) лежит в titleBorder слайда и едет
 * тем же patch — иначе автосохранение, хранящее только последний patch,
 * теряло бы рамку при вводе текста.
 */
export default function MemoSlide({
  slide,
  index,
  canEdit,
  onSaveSlide,
  onAddCard,
  onSaveCell,
  onDeleteCell,
  onDuplicateCell,
  onReorderCells,
  flushRef,
  onLinkClick,
  highlighted = false,
  highlightContentId = null,
  linkedCellId = null,
  checklistBlockId = null,
}) {
  const [draft, setDraft] = useState(slide.title ?? '');
  const [titleFillValue, setTitleFillValue] = useState(slide.titleFill ?? null);
  const [titleBorderValue, setTitleBorderValue] = useState(slide.titleBorder ?? null);
  const [error, setError] = useState(null);
  const dark = useFillDark();
  const borderDark = useBorderDark();

  const { status, queue, flushNow } = useAutoSave((patch) => onSaveSlide(slide.id, patch));

  // Свежие заливка и рамка заголовка для обработчика ввода: он может вызваться
  // с замыканием первого рендера, а patch уходит целиком (как в MemoCard)
  const titleFillRef = useRef(titleFillValue);
  titleFillRef.current = titleFillValue;
  const titleBorderRef = useRef(titleBorderValue);
  titleBorderRef.current = titleBorderValue;

  // Родитель (MemoBlock) перед дублированием слайда дожидается автосохранения
  // заголовка: «Дублировать» стоит в содержании, а черновик заголовка — здесь.
  useEffect(() => {
    if (flushRef) flushRef.current = flushNow;
  }, [flushRef, flushNow]);

  // Порядок карточек слайда: drag&drop (мышь и тач) и шаг с ручки
  const cellIds = useMemo(() => slide.cells.map((cell) => cell.id), [slide.cells]);
  const cellReorder = useListReorder(cellIds, onReorderCells ? (ids) => onReorderCells(ids) : undefined);

  const applyTitle = (value) => {
    setDraft(value);
    const title = value.trim();

    if (!title) {
      setError('Заголовок не может быть пустым');
      return;
    }

    setError(null);
    queue({ title, titleFill: titleFillRef.current, titleBorder: titleBorderRef.current });
  };

  /** Заливка заголовка слайда (ТЗ «Заливка», подзадача 9): фон заголовка. */
  const applyTitleFill = (next) => {
    setTitleFillValue(next);
    titleFillRef.current = next;

    const title = draft.trim();

    if (!title) {
      setError('Заголовок не может быть пустым');
      return;
    }

    setError(null);
    queue({ title, titleFill: next, titleBorder: titleBorderRef.current });
  };

  /** Рамка заголовка слайда (ТЗ «Рамка», подзадача 9): цвет, толщина, скругление и линия. */
  const applyTitleBorder = (next) => {
    setTitleBorderValue(next);
    titleBorderRef.current = next;

    const title = draft.trim();

    if (!title) {
      setError('Заголовок не может быть пустым');
      return;
    }

    setError(null);
    queue({ title, titleFill: titleFillRef.current, titleBorder: next });
  };

  // Клик или фокус в названии слайда — место заливки и рамки «заголовок»
  // (п. 1.3, 2 ТЗ): ref общий, чтобы клик мимо снимал обе цели
  const titleRef = useRef(null);
  const titleFill = useTitleFillTarget({
    id: `memo-slide-title:${slide.id}`,
    fill: titleFillValue,
    apply: applyTitleFill,
    enabled: canEdit,
    rootRef: titleRef,
  });
  const titleBorder = useBoxBorderTarget({
    id: `memo-slide-title:${slide.id}`,
    border: titleBorderValue,
    apply: applyTitleBorder,
    enabled: canEdit,
    rootRef: titleRef,
  });
  const titleStyle = {
    ...fillStyle(titleFillValue, { dark }),
    ...borderStyle(titleBorderValue, { dark: borderDark }),
  };
  const viewTitleStyle = {
    ...fillStyle(slide.titleFill, { dark }),
    ...borderStyle(slide.titleBorder, { dark: borderDark }),
  };

  return (
    <article
      className={`memo-slide${highlighted ? ' is-link-target' : ''}`}
      data-memo-slide-id={slide.id}
    >
      <header className="slide-head memo-slide__head">
        <span className="slide-head__index">Слайд {index + 1}</span>

        {canEdit ? (
          <>
            <input
              className="input slide-head__title"
              value={draft}
              placeholder="Название слайда"
              aria-label="Название слайда"
              style={titleStyle}
              {...mergeTargetBinds(titleFill.bind, titleBorder.bind)}
              onChange={(event) => applyTitle(event.target.value)}
            />
            <span className={`content-editor__status content-editor__status--${status}`} role="status">
              {SAVE_STATUS_LABELS[status]}
            </span>
          </>
        ) : (
          <h2 className="slide-head__title" style={viewTitleStyle}>
            {slide.title || `Слайд ${index + 1}`}
          </h2>
        )}
      </header>

      <hr className="memo-slide__divider" />

      {error && (
        <span className="content-field__error" role="alert">
          {error}
        </span>
      )}

      {slide.cells.length > 0 ? (
        <>
          <div className="memo-grid">
            {slide.cells.map((cell) => {
              const canDrag = canEdit && slide.cells.length > 1;

              return (
                <MemoCard
                  key={cell.id}
                  cell={cell}
                  canEdit={canEdit}
                  onSave={onSaveCell}
                  onDelete={onDeleteCell}
                  onDuplicate={onDuplicateCell ? () => onDuplicateCell(cell) : undefined}
                  dragProps={
                    canDrag
                      ? {
                          ...cellReorder.rowProps(cell.id),
                          className: [
                            cellReorder.dragId === cell.id ? 'is-dragging' : '',
                            cellReorder.overId === cell.id && cellReorder.dragId !== cell.id
                              ? 'is-drop-target'
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' '),
                        }
                      : null
                  }
                  handleProps={cellReorder.handleProps(cell.id)}
                  onLinkClick={onLinkClick}
                  highlighted={linkedCellId === cell.id || highlightContentId === cell.id}
                  highlightContentId={highlightContentId}
                  checklistBlockId={checklistBlockId}
                />
              );
            })}
          </div>
          <LiveStatus text={cellReorder.notice} />
        </>
      ) : (
        <div className="memo-slide__empty">
          <p className="memo-slide__empty-title">На слайде пока нет карточек</p>
          <p className="memo-slide__empty-hint">Добавьте карточку — она появится в сетке этого слайда.</p>
        </div>
      )}

      {canEdit && (
        <div className="memo-slide__actions">
          <Button variant="ghost" size="sm" onClick={onAddCard} title="Добавить карточку">
            <Icon name="plus" size={16} />
            Добавить карточку
          </Button>
        </div>
      )}
    </article>
  );
}
