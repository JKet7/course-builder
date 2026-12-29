import { Link } from 'react-router-dom';
import Icon from '../ui/Icon.jsx';
import BlockBadge from './BlockBadge.jsx';
import {
  BLOCK_ACTION_HINTS,
  BLOCK_ACTION_LABELS,
  getBlockActionStatus,
  getBlockContentLabel,
  getBlockIcon,
  getBlockTypeColor,
  getBlockTypeLabel,
  pluralize,
} from '../../utils/helpers.js';

// Глоссарий состоит из глоссариев (разделов): в превью показываем оба счётчика
const GLOSSARY_SECTION_FORMS = ['глоссарий', 'глоссария', 'глоссариев'];

/**
 * Превью выбранного блока (правая область страницы курса):
 * обложка на всю площадь, затемнение снизу и текст поверх него.
 * block: { id, type, title, description, contentCount, counts }
 * coverImage — обложка раздела блока (ТЗ «Разделы», п. 2.2): своя обложка
 * у блока убрана и переехала на раздел, поэтому превью показывает обложку
 * своего раздела, а без неё — заглушку с иконкой типа блока.
 *
 * canEdit — режим редактора (роль редактора и uiMode = edit): тогда видны
 * бейдж типа и счётчик содержимого. В чтении (роль читателя или uiMode = view)
 * тип показывает цветная рамка превью, а вместо бейджа и счётчика — кнопка
 * перехода «Начать › / Продолжить › / Сначала ›» по сохранённой позиции;
 * бейджа и счётчика в DOM чтения нет.
 */
export default function BlockPreview({ block, canEdit = false, coverImage = '' }) {
  if (!block) {
    return (
      <div className="block-preview block-preview--empty">
        <Icon name="layers" size={40} />
        <p>Выберите блок слева, чтобы увидеть превью.</p>
      </div>
    );
  }

  const reading = !canEdit;
  const status = getBlockActionStatus(block);
  const action = BLOCK_ACTION_LABELS[status] ?? BLOCK_ACTION_LABELS.not_started;

  // В API блок приходит со счётчиками (counts); старые данные — только contentCount
  const sectionsCount = Number(block.counts?.glossarySections) || 0;
  const countLabel =
    block.type === 'glossary' && sectionsCount > 0
      ? `${sectionsCount} ${pluralize(sectionsCount, GLOSSARY_SECTION_FORMS)} · ` +
        getBlockContentLabel('glossary', block.contentCount)
      : getBlockContentLabel(block.type, block.contentCount);

  const className = [
    'block-preview',
    reading ? 'block-preview--view' : '',
    reading ? `block-preview--${getBlockTypeColor(block.type)}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      className={className}
      data-block-type={block.type}
      aria-label={reading ? `Блок: ${getBlockTypeLabel(block.type).toLowerCase()}` : undefined}
    >
      <div className="block-preview__media">
        {coverImage ? (
          <img className="block-preview__image" src={coverImage} alt="" />
        ) : (
          <span className="block-preview__stub">
            <Icon name={getBlockIcon(block.type)} size={56} />
          </span>
        )}
      </div>

      <div className="block-preview__overlay">
        {!reading && <BlockBadge type={block.type} className="block-preview__badge" />}

        <h2 className="block-preview__title">{block.title}</h2>

        {block.description && <p className="block-preview__description">{block.description}</p>}

        {reading ? (
          <Link
            className="block-preview__action"
            to={`/block/${block.id}`}
            title={BLOCK_ACTION_HINTS[status]}
          >
            {action}
            <Icon name="chevronRight" size={14} />
          </Link>
        ) : (
          <span className="block-preview__count">{countLabel}</span>
        )}
      </div>
    </article>
  );
}

