import { Link } from 'react-router-dom';
import Icon from '../ui/Icon.jsx';
import Menu from '../ui/Menu.jsx';
import BlockBadge from './BlockBadge.jsx';
import {
  BLOCK_ACTION_HINTS,
  BLOCK_ACTION_LABELS,
  getBlockActionStatus,
  getBlockContentLabel,
  getBlockFrameColor,
  getBlockTypeLabel,
} from '../../utils/helpers.js';

/**
 * Карточка блока в левой панели страницы курса.
 * block: { id, type, title, description, contentCount, progress?, checklistProgress? }
 * Обложки у блока нет (ТЗ «Разделы», п. 2.2): в карточке название и краткое
 * описание — описание видно в обоих режимах, как и просит ТЗ (п. 3.1).
 * checklistProgress — в блоке есть сохранённые отметки чек-листа (Правка 10);
 * тогда показывается кнопка «Сначала», сбрасывающая прогресс.
 * canEdit — режим редактора (роль редактора и uiMode = edit): тогда видны
 * бейдж типа, счётчик содержимого и меню ⋮, а рамка нейтральная. В чтении
 * (роль читателя или uiMode = view) тип показывает цветная рамка, а внутри —
 * название, описание и кнопка перехода; бейджа, счётчика и ⋮ в DOM нет.
 * onSelect — показать блок в превью (наведение и фокус);
 * onEdit/onDownload/onDuplicate/onDelete — действия редактора, без них меню скрыто.
 * Ручки-грипа нет: строку целиком тянет родитель (BlockList), поэтому
 * dragging/dropTarget — только подсветка строки при перетаскивании.
 */
export default function BlockCard({
  block,
  canEdit = false,
  active = false,
  onSelect,
  onEdit,
  onDownload,
  onDuplicate,
  onDelete,
  onResetChecklist,
  dragging = false,
  dropTarget = false,
}) {
  const reading = !canEdit;
  const progressActive = Boolean(block.checklistProgress);
  const status = getBlockActionStatus(block);
  const action = BLOCK_ACTION_LABELS[status] ?? BLOCK_ACTION_LABELS.not_started;
  const hasMenu = canEdit && Boolean(onEdit || onDownload || onDuplicate || onDelete);
  const className = [
    'block-item',
    reading ? 'block-item--view' : '',
    reading ? getBlockFrameColor(block.type) : '',
    active ? 'is-active' : '',
    dragging ? 'is-dragging' : '',
    dropTarget ? 'is-drop-target' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      className={className}
      data-block-type={block.type}
      aria-label={reading ? `Блок: ${getBlockTypeLabel(block.type).toLowerCase()}` : undefined}
      onMouseEnter={() => onSelect?.(block)}
    >
      <Link
        to={`/block/${block.id}`}
        className="block-item__main"
        onFocus={() => onSelect?.(block)}
        onClick={() => onSelect?.(block)}
      >
        <h3 className="block-item__title">{block.title}</h3>

        {block.description ? <p className="block-item__description">{block.description}</p> : null}

        {!reading && (
          <span className="block-item__meta">
            <BlockBadge type={block.type} />
            <span className="block-item__count">{getBlockContentLabel(block.type, block.contentCount)}</span>
          </span>
        )}
      </Link>

      <div className="block-item__actions">
        {progressActive && onResetChecklist && (
          <button
            type="button"
            className="block-item__reset"
            title="Сбросить все отметки в чек-листах блока"
            onClick={onResetChecklist}
          >
            <Icon name="refresh" size={13} />
            Сначала
          </button>
        )}

        <Link className="block-item__action" to={`/block/${block.id}`} title={BLOCK_ACTION_HINTS[status]}>
          {action}
          <Icon name="chevronRight" size={14} />
        </Link>

        {hasMenu && (
          <Menu
            label="Действия с блоком"
            icon="more"
            align="right"
            items={[
              onEdit && { key: 'edit', label: 'Редактировать', icon: 'pencil', onClick: onEdit },
              onDownload && { key: 'download', label: 'Скачать', icon: 'download', onClick: onDownload },
              onDuplicate && { key: 'duplicate', label: 'Дублировать', icon: 'copy', onClick: onDuplicate },
              onDelete && { key: 'delete', label: 'Удалить', icon: 'trash', variant: 'danger', onClick: onDelete },
            ]}
          />
        )}
      </div>
    </article>
  );
}

