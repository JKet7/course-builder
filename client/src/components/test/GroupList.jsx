import { useMemo, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import Menu from '../ui/Menu.jsx';
import useListReorder from '../ui/useListReorder.js';

/**
 * Список групп теста с фильтрами «Все вопросы» и «Без группы».
 * groups: [{ id, name }], counts: { [groupId]: number }.
 *
 * Порядок групп меняется перетаскиванием: ручки-грипа нет, строка тянется
 * целиком за название и свободное место (мышью и долгим нажатием на тач-
 * экране), в конце строки — «⋮»: «Переименовать» и «Удалить». Видимых стрелок
 * перестановки нет.
 */
export default function GroupList({
  groups,
  counts,
  totalCount,
  unassignedCount,
  activeId,
  canEdit = false,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onReorder,
}) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [draftName, setDraftName] = useState('');

  const groupIds = useMemo(() => groups.map((group) => group.id), [groups]);
  const reorder = useListReorder(groupIds, onReorder);
  const canDrag = canEdit && groups.length > 1;

  const startEdit = (group) => {
    setEditingId(group.id);
    setDraftName(group.name);
  };

  const commitEdit = () => {
    const name = draftName.trim();
    if (editingId && name) onRename?.(editingId, name);
    setEditingId(null);
  };

  const handleAdd = (event) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    onAdd?.(name);
    setNewName('');
  };

  return (
    <div className="group-list">
      <ul className="group-list__items">
        <li className={activeId === 'all' ? 'group-item is-active' : 'group-item'}>
          <button type="button" className="group-item__btn" onClick={() => onSelect('all')}>
            <Icon name="clipboard" size={14} />
            <span className="group-item__name">Все вопросы</span>
            <span className="group-item__count">{totalCount}</span>
          </button>
        </li>

        {groups.map((group) => (
          <li
            key={group.id}
            data-reorder-id={group.id}
            className={[
              'group-item',
              activeId === group.id ? 'is-active' : '',
              reorder.dragId === group.id ? 'is-dragging' : '',
              reorder.overId === group.id && reorder.dragId !== group.id ? 'is-drop-target' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            {...(canDrag && editingId !== group.id ? reorder.rowProps(group.id) : {})}
            {...(canDrag && editingId !== group.id ? reorder.handleProps(group.id) : {})}
          >
            {editingId === group.id ? (
              <input
                className="input input--sm group-item__edit"
                value={draftName}
                autoFocus
                aria-label="Название группы"
                onChange={(event) => setDraftName(event.target.value)}
                onBlur={commitEdit}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitEdit();
                  }
                  if (event.key === 'Escape') setEditingId(null);
                }}
              />
            ) : (
              <button type="button" className="group-item__btn" onClick={() => onSelect(group.id)}>
                <Icon name="layers" size={14} />
                <span className="group-item__name">{group.name}</span>
                <span className="group-item__count">{counts[group.id] ?? 0}</span>
              </button>
            )}

            {canEdit && editingId !== group.id && (
              <span className="group-item__actions">
                <Menu
                  label={`Действия с группой «${group.name}»`}
                  items={[
                    {
                      key: 'rename',
                      label: 'Переименовать',
                      icon: 'pencil',
                      onClick: () => startEdit(group),
                    },
                    {
                      key: 'delete',
                      label: 'Удалить',
                      icon: 'trash',
                      variant: 'danger',
                      onClick: () => onDelete?.(group),
                    },
                  ]}
                />
              </span>
            )}
          </li>
        ))}

        <li className={activeId === 'none' ? 'group-item is-active' : 'group-item'}>
          <button type="button" className="group-item__btn" onClick={() => onSelect('none')}>
            <Icon name="minus" size={14} />
            <span className="group-item__name">Без группы</span>
            <span className="group-item__count">{unassignedCount}</span>
          </button>
        </li>
      </ul>

      <LiveStatus text={reorder.notice} />

      {canEdit && (
        <form className="group-list__add" onSubmit={handleAdd}>
          <input
            className="input input--sm"
            value={newName}
            placeholder="Новая группа"
            aria-label="Название новой группы"
            onChange={(event) => setNewName(event.target.value)}
          />
          <Button type="submit" variant="ghost" size="sm" aria-label="Добавить группу">
            <Icon name="plus" size={16} />
          </Button>
        </form>
      )}
    </div>
  );
}
