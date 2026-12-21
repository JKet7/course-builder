import { useMemo, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import useListReorder from '../ui/useListReorder.js';
import BlockCard from './BlockCard.jsx';

/**
 * Левая панель страницы курса: поиск по названию и список блоков.
 * canEdit — режим редактора (роль редактора и uiMode = edit): карточки
 * показывают бейдж типа, счётчик и меню ⋮; в чтении — цветную рамку и описание.
 * onAdd — карточка «Добавить блок» в конце списка (только редактору);
 * остальные действия прокидываются в карточку и рисуют меню ⋮.
 * onReorder(orderedIds) — порядок блоков после drag&drop: ручки-грипа нет,
 * карточка блока тянется целиком (мышью и долгим нажатием на тач-экране).
 * Порядок меняется только без поиска, иначе виден не весь список и порядок
 * курса сдвинулся бы непредсказуемо.
 */
export default function BlockList({
  blocks,
  activeId,
  canEdit = false,
  onSelect,
  onAdd,
  onEdit,
  onDownload,
  onDuplicate,
  onDelete,
  onResetChecklist,
  onReorder,
}) {
  const [query, setQuery] = useState('');

  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? blocks.filter((block) => String(block.title ?? '').toLowerCase().includes(trimmed))
    : blocks;

  const blockIds = useMemo(() => blocks.map((block) => block.id), [blocks]);
  const reorder = useListReorder(blockIds, onReorder);
  // Перетаскивание — только в редакторе, без фильтра поиска и когда блоков больше одного
  const canDrag = Boolean(onReorder) && !trimmed && blocks.length > 1;

  return (
    <div className="course-blocks">
      <div className="course-search">
        <Icon name="search" size={16} className="course-search__icon" />

        <input
          type="search"
          className="course-search__input"
          value={query}
          placeholder="Поиск блока..."
          aria-label="Поиск блока"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <p className="course-blocks__empty">
          {blocks.length === 0 ? 'В курсе пока нет блоков' : 'Блоки не найдены'}
        </p>
      ) : (
        <ul className="course-blocks__list">
          {filtered.map((block) => (
            <li
              key={block.id}
              data-reorder-id={block.id}
              {...(canDrag ? reorder.rowProps(block.id) : {})}
              {...(canDrag ? reorder.handleProps(block.id) : {})}
            >
              <BlockCard
                block={block}
                active={block.id === activeId}
                canEdit={canEdit}
                onSelect={onSelect}
                onEdit={onEdit ? () => onEdit(block) : undefined}
                onDownload={onDownload ? () => onDownload(block) : undefined}
                onDuplicate={onDuplicate ? () => onDuplicate(block) : undefined}
                onDelete={onDelete ? () => onDelete(block) : undefined}
                onResetChecklist={onResetChecklist ? () => onResetChecklist(block) : undefined}
                dragging={reorder.dragId === block.id}
                dropTarget={reorder.overId === block.id && reorder.dragId !== block.id}
              />
            </li>
          ))}
        </ul>
      )}
      <LiveStatus text={reorder.notice} />

      {onAdd && (
        <button type="button" className="course-blocks__add" onClick={onAdd}>
          <Icon name="plus" size={18} />
          Добавить блок
        </button>
      )}
    </div>
  );
}

