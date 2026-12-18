import { useMemo, useRef, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import Menu from '../ui/Menu.jsx';
import { getTermLetter } from '../../utils/helpers.js';

/**
 * Левая панель блока «Глоссарий»: поиск, сортировка и список терминов
 * активного раздела.
 *
 * Чекбокс «В алфавитном порядке» включён по умолчанию: список отсортирован,
 * а алфавитный указатель скрыт. При снятой галочке редактор перетаскивает
 * термины (drag-and-drop: ручки-грипа нет, строка тянется целиком) —
 * сохраняется его порядок, а над списком появляется указатель по буквам.
 * В конце строки — «⋮»: «Дублировать» и «Удалить».
 */
export default function TermList({
  terms,
  activeTermId,
  query,
  alphabetical,
  canEdit,
  open = false,
  onSelect,
  onQueryChange,
  onAlphabeticalChange,
  onReorder,
  onDuplicate,
  onDelete,
}) {
  const listRef = useRef(null);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);

  // Первый термин каждой буквы — якорь для указателя
  const letterAnchors = useMemo(() => {
    const map = new Map();

    for (const term of terms) {
      const letter = getTermLetter(term.term);
      if (!map.has(letter)) map.set(letter, term.id);
    }

    return map;
  }, [terms]);

  // Указатель букв при включённой сортировке не нужен — список и так по алфавиту
  const letters = alphabetical ? [] : [...letterAnchors.keys()];
  // Перетаскивание — только в ручном режиме редактора и без фильтра поиска:
  // порядок сохраняется для всего раздела, а не для видимой части списка
  const canDrag = canEdit && !alphabetical && !query.trim();

  const jumpToLetter = (letter) => {
    const anchorId = letterAnchors.get(letter);
    const target = [...(listRef.current?.querySelectorAll('li[data-term-id]') ?? [])].find(
      (item) => item.dataset.termId === anchorId,
    );

    target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleDrop = (targetId) => {
    setOverId(null);

    if (!dragId || dragId === targetId) {
      setDragId(null);
      return;
    }

    const ids = terms.map((term) => term.id);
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
    <aside
      id="glossary-terms"
      className={open ? 'glossary-panel glossary-panel--terms is-open' : 'glossary-panel glossary-panel--terms'}
      aria-label="Список терминов"
    >
      <div className="glossary-panel__head">
        <h2 className="glossary-panel__title">Термины</h2>
        <span className="glossary-panel__count">{terms.length}</span>
      </div>

      <label className="glossary-search">
        <Icon name="search" size={16} />
        <input
          className="input input--sm"
          value={query}
          placeholder="Поиск по терминам…"
          aria-label="Поиск по терминам"
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </label>

      <label className="glossary-check">
        <input
          type="checkbox"
          checked={alphabetical}
          onChange={(event) => onAlphabeticalChange(event.target.checked)}
        />
        <span>В алфавитном порядке</span>
      </label>

      {letters.length > 1 && (
        <nav className="glossary-letters" aria-label="Перейти к букве">
          {letters.map((letter) => (
            <button
              key={letter}
              type="button"
              className="glossary-letter"
              aria-label={`Перейти к букве ${letter}`}
              onClick={() => jumpToLetter(letter)}
            >
              {letter}
            </button>
          ))}
        </nav>
      )}

      {terms.length === 0 ? (
        <p className="glossary-panel__empty">
          {query.trim() ? `По запросу «${query.trim()}» ничего не найдено` : 'В разделе пока нет терминов'}
        </p>
      ) : (
        <ul className="glossary-terms" ref={listRef}>
          {terms.map((term) => {
            const active = term.id === activeTermId;
            const classes = ['glossary-term'];
            if (active) classes.push('is-active');
            if (dragId === term.id) classes.push('is-dragging');
            if (overId === term.id && dragId !== term.id) classes.push('is-drop-target');

            return (
              <li
                key={term.id}
                data-term-id={term.id}
                className={canDrag ? 'glossary-terms__item is-draggable' : 'glossary-terms__item'}
                draggable={canDrag || undefined}
                onDragStart={canDrag ? () => setDragId(term.id) : undefined}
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
                        setOverId(term.id);
                      }
                    : undefined
                }
                onDrop={
                  canDrag
                    ? (event) => {
                        event.preventDefault();
                        handleDrop(term.id);
                      }
                    : undefined
                }
              >
                <button
                  type="button"
                  className={classes.join(' ')}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onSelect(term.id)}
                >
                  <span className="glossary-term__title">{term.term}</span>
                </button>

                {canEdit && (
                  <Menu
                    label={`Действия с термином «${term.term}»`}
                    items={[
                      onDuplicate && {
                        key: 'duplicate',
                        label: 'Дублировать',
                        icon: 'copy',
                        onClick: () => onDuplicate(term),
                      },
                      onDelete && {
                        key: 'delete',
                        label: 'Удалить',
                        icon: 'trash',
                        variant: 'danger',
                        onClick: () => onDelete(term),
                      },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
