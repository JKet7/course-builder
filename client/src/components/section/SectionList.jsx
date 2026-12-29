import { useMemo, useState } from 'react';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import Menu from '../ui/Menu.jsx';
import BlockCard from '../block/BlockCard.jsx';
import useSectionDrag from './useSectionDrag.js';
import { groupBlocksBySection, ORPHAN_GROUP_ID } from '../../utils/sections.js';
import { BLOCK_TYPES, getBlockIcon, getBlockTypeLabel } from '../../utils/helpers.js';

/**
 * Левая панель страницы курса в виде разделов (ТЗ «Разделы», п. 3.1).
 *
 * Аккордеон: наведение на раздел раскрывает под ним его блоки, клик по строке
 * раздела закрепляет/снимает раскрытие (нужно на тач-устройствах, где hover
 * нет). По умолчанию все разделы свёрнуты, место раскрытия нигде не хранится.
 * В свёрнутой строке — только название: описание, обложка и счётчик блоков
 * остаются у раздела в редакторе (подзадача 8), в списке их нет.
 *
 * sections — разделы курса по порядку (GET /api/sections);
 * blocks — плоские блоки курса с sectionId (blockStore), из них собираются
 * списки внутри разделов; блок без раздела попадает в группу «Без раздела».
 * activeId — блок в превью справа; onSelect(block) — выбрать блок для превью
 * (наведение и фокус карточки), сам раздел при этом остаётся раскрытым.
 * Остальные действия (onEdit/onDownload/onDuplicate/onDelete/onResetChecklist)
 * прокидываются в карточку блока, как в BlockList.
 *
 * Поиск (п. 3.1 ТЗ) — по названиям разделов и по названиям блоков: найденный
 * раздел показывается целиком и раскрывается, у найденного блока виден только
 * он сам (в своём разделе), результат можно сразу открыть в превью.
 *
 * Перетаскивание (п. 2.3 ТЗ, подзадача 10) — только у редактора и только без
 * поиска: раздел тянется за строку (onReorderSections), блок — за карточку;
 * внутри своего раздела бросок меняет порядок (onReorderBlocks), на другой
 * раздел или его карточку — переносит блок (onMoveBlock). Подсветка цели —
 * классы is-dragging/is-drop-target, о сдвиге сообщает aria-live.
 *
 * Редактору (canEdit) в строке раздела доступно меню ⋮ — «Редактировать»,
 * «Дублировать», «Удалить» (onEditSection/onDuplicateSection/onDeleteSection);
 * в раскрытом разделе — кнопка «Добавить блок» с выбором типа, блок создаётся
 * в этом разделе: onAddBlock(section, type). У служебной группы «Без раздела»,
 * которой нет в базе (ORPHAN_GROUP_ID), меню и добавления нет.
 */
export default function SectionList({
  sections,
  blocks,
  activeId,
  canEdit = false,
  onSelect,
  onAddBlock,
  onEditSection,
  onDuplicateSection,
  onDeleteSection,
  onEdit,
  onDownload,
  onDuplicate,
  onDelete,
  onResetChecklist,
  onReorderSections,
  onReorderBlocks,
  onMoveBlock,
}) {
  const [query, setQuery] = useState('');
  const [hoveredId, setHoveredId] = useState(null);
  const [pinnedIds, setPinnedIds] = useState([]);

  const groups = useMemo(() => groupBlocksBySection(sections, blocks), [sections, blocks]);

  const trimmed = query.trim().toLowerCase();
  const searching = trimmed !== '';

  // Перетаскивание (п. 2.3 ТЗ): только у редактора и только когда список
  // показан целиком — при поиске часть разделов и блоков скрыта, и порядок
  // курса по видимым строкам не собрать.
  const dragEnabled =
    canEdit && !searching && Boolean(onReorderSections || onReorderBlocks || onMoveBlock);
  const dnd = useSectionDrag({
    groups,
    enabled: dragEnabled,
    onReorderSections,
    onReorderBlocks,
    onMoveBlock,
  });

  // Во время поиска идут и разделы, и блоки (п. 3.1 ТЗ). Раздел, чьё название
  // подошло под запрос, показывается целиком со всеми своими блоками; у
  // остальных разделов остаются только блоки с подходящим названием.
  const visible = useMemo(() => {
    if (!trimmed) return groups;

    const found = [];

    for (const group of groups) {
      if (String(group.title ?? '').toLowerCase().includes(trimmed)) {
        found.push(group);
        continue;
      }

      const matched = group.blocks.filter((block) =>
        String(block.title ?? '').toLowerCase().includes(trimmed),
      );

      if (matched.length > 0) found.push({ ...group, blocks: matched });
    }

    return found;
  }, [groups, trimmed]);

  const togglePinned = (id) =>
    setPinnedIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));

  return (
    <div className="course-blocks">
      <div className="course-search">
        <Icon name="search" size={16} className="course-search__icon" />

        <input
          type="search"
          className="course-search__input"
          value={query}
          placeholder="Поиск по разделам и блокам..."
          aria-label="Поиск по разделам и блокам"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <p className="course-blocks__empty">
          {groups.length === 0 ? 'В курсе пока нет разделов' : 'Ничего не найдено'}
        </p>
      ) : (
        <ul className="section-list">
          {visible.map((group) => {
            const pinned = pinnedIds.includes(group.id);
            const open = searching || pinned || hoveredId === group.id;
            const blocksId = `section-blocks-${group.id}`;
            const isLocal = group.id === ORPHAN_GROUP_ID;

            const sectionMenu =
              canEdit && !isLocal
                ? [
                    onEditSection && {
                      key: 'edit',
                      label: 'Редактировать',
                      icon: 'pencil',
                      onClick: () => onEditSection(group),
                    },
                    onDuplicateSection && {
                      key: 'duplicate',
                      label: 'Дублировать',
                      icon: 'copy',
                      onClick: () => onDuplicateSection(group),
                    },
                    onDeleteSection && {
                      key: 'delete',
                      label: 'Удалить',
                      icon: 'trash',
                      variant: 'danger',
                      onClick: () => onDeleteSection(group),
                    },
                  ].filter(Boolean)
                : [];

            return (
              <li
                key={group.id}
                className={[
                  'section-item',
                  open ? 'is-open' : '',
                  pinned ? 'is-pinned' : '',
                  dnd.drag?.kind === 'section' && dnd.drag.id === group.id ? 'is-dragging' : '',
                  dnd.over?.kind === 'section' && dnd.over.id === group.id ? 'is-drop-target' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-section-id={group.id}
                {...dnd.sectionProps(group.id)}
                onMouseEnter={() => setHoveredId(group.id)}
                onMouseLeave={() => setHoveredId((current) => (current === group.id ? null : current))}
              >
                <div className="section-item__row">
                  <button
                    type="button"
                    className="section-item__head"
                    aria-expanded={open}
                    aria-controls={blocksId}
                    title={pinned ? 'Свернуть раздел' : 'Раскрыть раздел'}
                    onClick={() => togglePinned(group.id)}
                  >
                    <span className="section-item__title">{group.title}</span>
                    <Icon name="chevronDown" size={16} className="section-item__chevron" />
                  </button>

                  {sectionMenu.length > 0 && (
                    <Menu label="Действия с разделом" icon="more" align="right" items={sectionMenu} />
                  )}
                </div>

                {open &&
                  (group.blocks.length === 0 ? (
                    <p className="section-item__empty">В разделе пока нет блоков</p>
                  ) : (
                    <ul className="section-item__blocks" id={blocksId}>
                      {group.blocks.map((block) => (
                        <li
                          key={block.id}
                          className="section-item__block"
                          data-block-id={block.id}
                          {...dnd.blockProps(block.id, group.id)}
                        >
                          <BlockCard
                            block={block}
                            active={block.id === activeId}
                            canEdit={canEdit}
                            dragging={dnd.drag?.kind === 'block' && dnd.drag.id === block.id}
                            dropTarget={
                              dnd.over?.kind === 'block' &&
                              dnd.over.id === block.id &&
                              dnd.drag?.id !== block.id
                            }
                            onSelect={onSelect}
                            onEdit={onEdit ? () => onEdit(block) : undefined}
                            onDownload={onDownload ? () => onDownload(block) : undefined}
                            onDuplicate={onDuplicate ? () => onDuplicate(block) : undefined}
                            onDelete={onDelete ? () => onDelete(block) : undefined}
                            onResetChecklist={onResetChecklist ? () => onResetChecklist(block) : undefined}
                          />
                        </li>
                      ))}
                    </ul>
                  ))}

                {open && canEdit && !isLocal && onAddBlock && (
                  <div className="section-item__add">
                    <Menu
                      label="Добавить блок в раздел"
                      icon="plus"
                      align="left"
                      triggerText="Добавить блок"
                      items={BLOCK_TYPES.map((type) => ({
                        key: type,
                        label: getBlockTypeLabel(type),
                        icon: getBlockIcon(type),
                        onClick: () => onAddBlock(group, type),
                      }))}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <LiveStatus text={dnd.notice} />
    </div>
  );
}
