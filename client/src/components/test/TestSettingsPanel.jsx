import { useMemo, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import Menu from '../ui/Menu.jsx';
import useListReorder from '../ui/useListReorder.js';

/** Тумблеры теста: перемешивание и ветвление. */
const TOGGLES = [
  {
    key: 'shuffleQuestions',
    label: 'Перемешивать вопросы',
    hint: 'Порядок вопросов у каждого читателя будет случайным',
  },
  {
    key: 'shuffleOptions',
    label: 'Перемешивать варианты',
    hint: 'Варианты ответа тоже показываются в случайном порядке',
  },
  {
    key: 'branching',
    label: 'Режим ветвления',
    hint: 'У каждого варианта ответа задаётся следующий вопрос. Доступны только вопросы с вариантами ответа',
  },
];

/** В ветвлении порядок задаёт схема — перемешивание недоступно. */
const SHUFFLE_LOCK_HINT = 'В ветвлении порядок задаёт схема';

/**
 * Панель базовых настроек режима редактора: тумблеры теста, группы
 * (в линейном режиме) и импорт/экспорт CSV. Общего итога теста здесь нет:
 * в ветвлении итог задаётся у варианта, который ведёт в «Завершить».
 */
export default function TestSettingsPanel({
  settings = {},
  groups = [],
  counts = {},
  onSettings,
  onAddGroup,
  onRenameGroup,
  onDeleteGroup,
  onReorderGroups,
  onExport,
  onImport,
  canExport = false,
}) {
  const [open, setOpen] = useState(true);
  const [newGroup, setNewGroup] = useState('');
  const [editingGroupId, setEditingGroupId] = useState(null);
  const [groupDraft, setGroupDraft] = useState('');

  const branching = Boolean(settings.branching);

  // Порядок групп: drag&drop — ручки-грипа нет, строка тянется целиком,
  // в конце строки — «⋮»: «Переименовать» и «Удалить».
  const groupIds = useMemo(() => groups.map((group) => group.id), [groups]);
  const reorder = useListReorder(groupIds, onReorderGroups);
  const canDrag = groups.length > 1;

  const handleAddGroup = (event) => {
    event.preventDefault();
    const name = newGroup.trim();
    if (!name) return;

    onAddGroup(name);
    setNewGroup('');
  };

  const startGroupEdit = (group) => {
    setEditingGroupId(group.id);
    setGroupDraft(group.name);
  };

  const commitGroupEdit = () => {
    const name = groupDraft.trim();
    if (editingGroupId && name) onRenameGroup(editingGroupId, name);
    setEditingGroupId(null);
  };

  return (
    <section className="test-settings" aria-label="Настройки теста">
      <header className="test-settings__head">
        <button
          type="button"
          className="test-settings__toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name="settings" size={16} />
          <span className="test-settings__title">Настройки теста</span>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
        </button>

        <div className="content-actions test-settings__csv">
          <Button variant="secondary" size="sm" onClick={onExport} disabled={!canExport}>
            <Icon name="download" size={16} />
            Экспорт CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={onImport}>
            <Icon name="upload" size={16} />
            Импорт CSV
          </Button>
        </div>
      </header>

      {open && (
        <div className="test-settings__body">
          <div className="test-settings__block">
            <div className="test-settings__block-head">
              <h3 className="test-settings__subtitle">Параметры прохождения</h3>
            </div>

            <div className="switch-list">
              {TOGGLES.map((item) => {
                // Перемешивание ломает схему ветвления — тумблеры заблокированы.
                const shuffleLocked = branching && item.key !== 'branching';

                return (
                  <label className={shuffleLocked ? 'switch is-disabled' : 'switch'} key={item.key}>
                    <input
                      type="checkbox"
                      className="switch__input"
                      checked={shuffleLocked ? false : Boolean(settings[item.key])}
                      disabled={shuffleLocked}
                      onChange={(event) => onSettings({ [item.key]: event.target.checked })}
                    />
                    <span className="switch__track" aria-hidden="true" />
                    <span className="switch__text">
                      <span className="switch__label">{item.label}</span>
                      <span className="switch__hint">{shuffleLocked ? SHUFFLE_LOCK_HINT : item.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {!branching && (
            <div className="test-settings__block">
              <div className="test-settings__block-head">
                <h3 className="test-settings__subtitle">Группы</h3>
                <span className="test-settings__count">{groups.length}</span>
              </div>

              <ul className="test-groups">
                {groups.map((group) => (
                  <li
                    className={[
                      'test-group',
                      reorder.dragId === group.id ? 'is-dragging' : '',
                      reorder.overId === group.id && reorder.dragId !== group.id ? 'is-drop-target' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    key={group.id}
                    data-reorder-id={group.id}
                    {...(canDrag && editingGroupId !== group.id ? reorder.rowProps(group.id) : {})}
                    {...(canDrag && editingGroupId !== group.id ? reorder.handleProps(group.id) : {})}
                  >
                    {editingGroupId === group.id ? (
                      <input
                        className="input input--sm test-group__edit"
                        value={groupDraft}
                        autoFocus
                        aria-label="Название группы"
                        onChange={(event) => setGroupDraft(event.target.value)}
                        onBlur={commitGroupEdit}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            commitGroupEdit();
                          }
                          if (event.key === 'Escape') setEditingGroupId(null);
                        }}
                      />
                    ) : (
                      <>
                        <Icon name="layers" size={14} />
                        <span className="test-group__name">{group.name}</span>
                        <span className="test-group__count">{counts[group.id] ?? 0}</span>
                      </>
                    )}

                    {editingGroupId !== group.id && (
                      <span className="test-group__actions">
                        <Menu
                          label={`Действия с группой «${group.name}»`}
                          items={[
                            {
                              key: 'rename',
                              label: 'Переименовать',
                              icon: 'pencil',
                              onClick: () => startGroupEdit(group),
                            },
                            {
                              key: 'delete',
                              label: 'Удалить',
                              icon: 'trash',
                              variant: 'danger',
                              onClick: () => onDeleteGroup(group),
                            },
                          ]}
                        />
                      </span>
                    )}
                  </li>
                ))}

                {groups.length === 0 && <li className="test-group test-group--empty">Групп пока нет</li>}
              </ul>
              <LiveStatus text={reorder.notice} />

              <form className="test-groups__add" onSubmit={handleAddGroup}>
                <input
                  className="input input--sm"
                  value={newGroup}
                  placeholder="Новая группа"
                  aria-label="Название новой группы"
                  onChange={(event) => setNewGroup(event.target.value)}
                />
                <Button type="submit" variant="ghost" size="sm" aria-label="Добавить группу">
                  <Icon name="plus" size={16} />
                </Button>
              </form>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
