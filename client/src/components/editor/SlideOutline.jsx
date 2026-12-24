import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import Menu from '../ui/Menu.jsx';
import { CARD_EMPTY_TITLE, cardOutlineLabel } from '../../utils/card.js';
import { contentLabel } from '../../utils/contentLabel.js';
import { CARD_OUTLINE_TITLE_LIMIT, getContentTypeLabel } from '../../utils/helpers.js';

/**
 * ТЗ «Содержание слайда»: навигация внутри активного слайда теории.
 *
 * Список фрагментов активного слайда в порядке `contents` (он же порядок
 * рядов после `buildContentRows`) — как «Содержание» карточки в памятке, но
 * не по слайдам, а по фрагментам слайда. Клик по пункту отдаёт id наверх
 * (`onSelect`): прокрутку и подсветку карточки делает `TheoryBlock`, потому
 * что карточки живут в `SlideGrid` и прокручивать нужно саму страницу.
 *
 * Карточка-контейнер (ТЗ «Карточка», п. 4.3): её фрагменты — вложенный список
 * второго и третьего уровня (слайд → карточка → подкарточка), с отступом и
 * своей стрелкой. Подпись карточки — `contentLabel` (он знает карточку и
 * пишет «Карточка без названия»), у остальных типов — как раньше. Карточка, в
 * которой лежит активный фрагмент, раскрывается сама.
 *
 * Подпись пункта — общий `contentLabel` (он же у поиска по документу), цвет
 * точки — тип фрагмента (`data-content-type` в CSS). Активный пункт приходит
 * сверху (`activeId`): его ведёт `useActiveContent` по прокрутке и по клику.
 *
 * «Переименовать» (ТЗ «Переименование в содержании», п. 2, 4, 6–8): только в
 * правке (`canRename`, его даёт `TheoryBlock` как `canEdit`) и только у
 * карточки и подкарточки — у них есть своё название пункта (data.outlineTitle).
 * В строке пункта появляется «⋮» с пунктом «Переименовать», а на месте подписи —
 * поле ввода: Enter и уход фокуса сохраняют, Esc отменяет. Пустое имя допустимо —
 * подпись вернётся к названию из шапки карточки, а без него — к «Карточка без
 * названия» (contentLabel). Меняет подпись родитель (`onRename`), потому что
 * подкарточка живёт внутри внешней карточки, и сохранить её можно только
 * целиком — вместе с внешней карточкой (см. `cardOutlineRename` в utils/card.js).
 *
 * На узких экранах (≤900px) список свёрнут: его открывает кнопка «Показать
 * содержание слайда» с `aria-expanded` — как «Список терминов» в глоссарии.
 * На десктопе кнопки нет (`.outline-toggle` скрыта в globals.css).
 */

/**
 * Пункты «Содержания»: у карточки есть дети — её фрагменты (п. 4.3 ТЗ).
 * outline — подпись без обрезки (её получает поле «Переименовать»): у карточки
 * это своё название пункта или название из шапки — то же, что видно в списке.
 */
function buildItems(contents) {
  return (contents ?? []).map((content) => ({
    id: content.id,
    type: content.type,
    label: contentLabel(content),
    outline: content.type === 'card' ? cardOutlineLabel(content.data) : '',
    children: content.type === 'card' ? buildItems(content.data?.contents) : [],
  }));
}

/** Пункт дерева по id (нужен «Переименовать»: свежая подпись на момент сохранения). */
function findItem(items, id) {
  for (const item of items) {
    if (item.id === id) return item;
    const found = findItem(item.children, id);
    if (found) return found;
  }

  return null;
}

/** Сколько пунктов в дереве, включая вложенные в карточки. */
function countItems(items) {
  return items.reduce((total, item) => total + 1 + countItems(item.children), 0);
}

/** id карточек, внутри которых лежит активный пункт (их надо раскрыть). */
function ancestorIds(items, activeId, trail = [], found = new Set()) {
  for (const item of items) {
    if (item.id === activeId) {
      trail.forEach((id) => found.add(id));
      return found;
    }

    if (item.children.length > 0) ancestorIds(item.children, activeId, [...trail, item.id], found);
  }

  return found;
}

/**
 * Пункты списка: кнопка-пункт и стрелка карточки с её вложенным списком.
 *
 * rename — состояние «Переименовать» из `SlideOutline`: { editingId, draft,
 * onDraftChange, onStart, onCommit, onStop }. Меню «⋮» рисуется только у
 * карточки и подкарточки (у остальных фрагментов своего названия нет) и только
 * когда строка не в правке: пока открыто поле ввода, лишние кнопки не нужны.
 */
function OutlineItems({ items, level, activeId, openCards, onToggleCard, onSelect, rename }) {
  return items.map((item) => {
    const active = item.id === activeId;
    const hasChildren = item.children.length > 0;
    const open = hasChildren && openCards.has(item.id);
    const canRename = Boolean(rename?.editing) && item.type === 'card';
    const editing = canRename && rename.editingId === item.id;

    return (
      <li
        key={item.id}
        className={`slide-outline__item${hasChildren ? ' slide-outline__item--card' : ''}${open ? ' is-open' : ''}`}
      >
        <div className="slide-outline__row">
          {editing ? (
            <span
              className="slide-outline__btn slide-outline__btn--edit"
              data-content-type={item.type}
              data-outline-level={level}
            >
              <span className="slide-outline__dot" aria-hidden="true" />
              <input
                className="input input--sm slide-list__input"
                value={rename.draft}
                autoFocus
                maxLength={CARD_OUTLINE_TITLE_LIMIT}
                placeholder={CARD_EMPTY_TITLE}
                aria-label={`Название пункта «${item.label}»`}
                onChange={(event) => rename.onDraftChange(event.target.value)}
                onBlur={rename.onCommit}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    rename.onStop();
                  }
                }}
              />
            </span>
          ) : (
            <button
              type="button"
              className={active ? 'slide-outline__btn is-active' : 'slide-outline__btn'}
              aria-current={active ? 'true' : undefined}
              data-content-type={item.type}
              data-outline-level={level}
              title={getContentTypeLabel(item.type)}
              onClick={() => onSelect?.(item.id)}
            >
              <span className="slide-outline__dot" aria-hidden="true" />
              <span className="slide-outline__label">{item.label}</span>
            </button>
          )}

          {hasChildren && !editing && (
            <button
              type="button"
              className="slide-outline__chevron"
              aria-expanded={open}
              aria-label={`${open ? 'Скрыть' : 'Показать'} фрагменты карточки «${item.label}»`}
              title={open ? 'Скрыть фрагменты карточки' : 'Показать фрагменты карточки'}
              onClick={() => onToggleCard?.(item.id)}
            >
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
            </button>
          )}

          {canRename && !editing && (
            <span className="slide-outline__actions">
              <Menu
                label={`Действия с пунктом «${item.label}»`}
                items={[
                  {
                    key: 'rename',
                    label: 'Переименовать',
                    icon: 'pencil',
                    onClick: () => rename.onStart(item),
                  },
                ]}
              />
            </span>
          )}
        </div>

        {hasChildren && open && (
          <ol className="slide-outline__list slide-outline__list--nested" aria-label={`Фрагменты карточки «${item.label}»`}>
            <OutlineItems
              items={item.children}
              level={level + 1}
              activeId={activeId}
              openCards={openCards}
              onToggleCard={onToggleCard}
              onSelect={onSelect}
              rename={rename}
            />
          </ol>
        )}
      </li>
    );
  });
}

export default function SlideOutline({
  contents = [],
  activeId = null,
  canRename = false,
  onSelect,
  onRename,
}) {
  const [open, setOpen] = useState(false);
  // Раскрытые карточки: по умолчанию вложенные пункты видны у карточки с
  // активным фрагментом — её раскрывает эффект ниже (п. 4.3 ТЗ)
  const [openCards, setOpenCards] = useState(() => new Set());
  // «Переименовать» (п. 2, 4, 6 ТЗ): поле ввода на месте подписи пункта
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const editingRef = useRef(null);

  const items = useMemo(() => buildItems(contents), [contents]);
  const total = useMemo(() => countItems(items), [items]);

  // В режиме читателя переименование не продолжается: поле закрывается
  useEffect(() => {
    if (canRename) return;
    editingRef.current = null;
    setEditingId(null);
  }, [canRename]);

  /** «Переименовать» из меню «⋮» пункта: в поле — та подпись, что видно в списке. */
  const startEdit = (item) => {
    editingRef.current = item.id;
    setEditingId(item.id);
    setDraft(item.outline ?? '');
  };

  const stopEdit = () => {
    editingRef.current = null;
    setEditingId(null);
  };

  // Сохранение по Enter и уходу фокуса; Esc просто закрывает поле (п. 6 ТЗ).
  // Пробелы схлопываются и обрезаются, как на сервере (normalizeCardOutlineTitle).
  const commitEdit = async () => {
    const id = editingRef.current;
    if (!id) return;

    const value = draft.replace(/\s+/g, ' ').trim();
    const item = findItem(items, id);

    if (value === (item?.outline ?? '')) {
      stopEdit();
      return;
    }

    const result = await onRename?.(id, value);
    // Ошибку уже показал родитель — поле остаётся открытым, чтобы поправить имя
    if (result && result.ok === false) return;

    stopEdit();
  };

  useEffect(() => {
    if (!activeId) return;

    const ancestors = ancestorIds(items, activeId);
    if (ancestors.size === 0) return;

    setOpenCards((current) => {
      const missing = [...ancestors].filter((id) => !current.has(id));
      if (missing.length === 0) return current;

      const next = new Set(current);
      missing.forEach((id) => next.add(id));
      return next;
    });
  }, [items, activeId]);

  const toggleCard = (id) => {
    setOpenCards((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Состояние «Переименовать» для всего дерева пунктов (см. OutlineItems)
  const rename = {
    editing: canRename,
    editingId,
    draft,
    onDraftChange: setDraft,
    onStart: startEdit,
    onCommit: commitEdit,
    onStop: stopEdit,
  };

  return (
    <section className="slide-outline" aria-labelledby="slide-outline-title">
      <div className="slide-outline__head">
        <h2 className="slide-outline__title" id="slide-outline-title">
          Содержание слайда
        </h2>
        <span className="slide-outline__count">{total}</span>
      </div>

      {items.length === 0 ? (
        <p className="slide-outline__empty">На слайде пока нет фрагментов</p>
      ) : (
        <>
          <Button
            variant="secondary"
            size="sm"
            className="outline-toggle"
            aria-expanded={open}
            aria-controls="slide-outline-list"
            onClick={() => setOpen((value) => !value)}
          >
            <Icon name="list" size={16} />
            Показать содержание слайда
          </Button>

          <ol
            id="slide-outline-list"
            className={open ? 'slide-outline__list is-open' : 'slide-outline__list'}
            aria-label="Фрагменты слайда"
          >
            <OutlineItems
              items={items}
              level={1}
              activeId={activeId}
              openCards={openCards}
              onToggleCard={toggleCard}
              onSelect={onSelect}
              rename={rename}
            />
          </ol>
        </>
      )}
    </section>
  );
}
