import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';

/**
 * Правая панель блока «Глоссарий» — «Содержание»: глоссарии (разделы) блока.
 *
 * Каждый слайд — отдельный глоссарий со своим набором терминов, поэтому
 * раскладка повторяет «Содержание» теории и памятки: номер, название и
 * счётчик терминов, активный раздел выделен фоном.
 *
 * В режиме редактора разделы можно создавать («+ Новый глоссарий»),
 * переименовывать (карандаш или двойной клик), перетаскивать для порядка и
 * удалять (с подтверждением в родителе).
 */
export default function SectionsPanel({
  sections,
  activeSectionId,
  canEdit = false,
  onSelect,
  onAdd,
  onRename,
  onReorder,
  onDelete,
}) {
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const editingRef = useRef(null);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);

  const canDrag = canEdit && sections.length > 1;

  const startEdit = (section) => {
    editingRef.current = section.id;
    setEditingId(section.id);
    setDraft(section.title ?? '');
  };

  const stopEdit = () => {
    editingRef.current = null;
    setEditingId(null);
  };

  // В режиме читателя переименование не продолжается: поле закрывается
  useEffect(() => {
    if (!canEdit) {
      editingRef.current = null;
      setEditingId(null);
    }
  }, [canEdit]);

  // Сохранение по Enter/blur; пустое имя и Escape — просто закрываем поле
  const commitEdit = async () => {
    const id = editingRef.current;
    if (!id) return;

    const value = draft.trim();
    const section = sections.find((item) => item.id === id);

    if (!value || value === (section?.title ?? '')) {
      stopEdit();
      return;
    }

    const result = await onRename(id, value);
    // Ошибку уже показал родитель — оставляем поле открытым, чтобы поправить имя
    if (result && result.ok === false) return;

    stopEdit();
  };

  const handleDrop = (targetId) => {
    setOverId(null);

    if (!dragId || dragId === targetId) {
      setDragId(null);
      return;
    }

    const ids = sections.map((section) => section.id);
    const from = ids.indexOf(dragId);
    if (from < 0) {
      setDragId(null);
      return;
    }

    ids.splice(from, 1);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setDragId(null);
    onReorder(ids);
  };

  return (
    <aside className="glossary-panel glossary-panel--sections" aria-label="Содержание глоссария">
      <div className="glossary-panel__head">
        <h2 className="glossary-panel__title">Содержание</h2>
        {sections.length > 0 && <span className="glossary-panel__count">{sections.length}</span>}
      </div>

      {sections.length === 0 ? (
        <p className="glossary-panel__empty">Глоссариев пока нет</p>
      ) : (
        <ol className="slide-list glossary-sections">
          {sections.map((section, index) => {
            const active = section.id === activeSectionId;
            const editing = canEdit && editingId === section.id;
            const title = section.title || `Глоссарий ${index + 1}`;
            const classes = ['slide-list__item'];
            if (active) classes.push('is-active');
            if (dragId === section.id) classes.push('is-dragging');
            if (overId === section.id && dragId !== section.id) classes.push('is-drop-target');
            if (canDrag) classes.push('is-draggable');

            return (
              <li
                key={section.id}
                data-section-id={section.id}
                className={classes.join(' ')}
                draggable={canDrag && !editing ? true : undefined}
                onDragStart={canDrag && !editing ? () => setDragId(section.id) : undefined}
                onDragEnd={
                  canDrag
                    ? () => {
                        setDragId(null);
                        setOverId(null);
                      }
                    : undefined
                }
                onDragOver={
                  canDrag
                    ? (event) => {
                        event.preventDefault();
                        setOverId(section.id);
                      }
                    : undefined
                }
                onDrop={
                  canDrag
                    ? (event) => {
                        event.preventDefault();
                        handleDrop(section.id);
                      }
                    : undefined
                }
              >
                {editing ? (
                  <span className="slide-list__btn slide-list__btn--edit">
                    <span className="slide-list__index">{index + 1}</span>
                    <input
                      className="input input--sm slide-list__input"
                      value={draft}
                      autoFocus
                      aria-label="Название глоссария"
                      onChange={(event) => setDraft(event.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          stopEdit();
                        }
                      }}
                    />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="slide-list__btn"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(section.id)}
                    onDoubleClick={canEdit ? () => startEdit(section) : undefined}
                  >
                    <span className="slide-list__index">{index + 1}</span>
                    <span className="slide-list__title">{title}</span>
                    <span className="slide-list__count">{section.termsCount ?? 0}</span>
                  </button>
                )}

                {canEdit && !editing && (
                  <span className="slide-list__actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Переименовать глоссарий «${title}»`}
                      title="Переименовать"
                      onClick={() => startEdit(section)}
                    >
                      <Icon name="pencil" size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      aria-label={`Удалить глоссарий «${title}»`}
                      title="Удалить"
                      onClick={() => onDelete(section)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {canEdit && (
        <Button variant="secondary" size="sm" className="glossary-panel__add" onClick={onAdd}>
          <Icon name="plus" size={16} />
          Новый глоссарий
        </Button>
      )}
    </aside>
  );
}
