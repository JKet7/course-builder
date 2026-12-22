import RichText from './RichText.jsx';
import { useFillDark } from '../../store/fillStore.js';
import {
  dialogAvatarStyle,
  dialogLineFill,
  getDialogInitial,
  getDialogLineLayout,
  getDialogTail,
  normalizeDialogData,
} from '../../utils/dialog.js';
import { fillStyle, hasFill } from '../../utils/fill.js';

/**
 * Аватар персонажа: загруженная картинка или первая буква имени.
 * Область картинки и масштаб выбирает автор (avatarFocus / avatarZoom) — кружок
 * показывает именно ту часть, которая попала в кадр.
 */
function DialogAvatar({ line }) {
  return (
    <span className="content-dialog__avatar">
      {line.avatar ? (
        <img
          className="content-dialog__avatar-img"
          src={line.avatar}
          alt={line.character ? `Персонаж: ${line.character}` : 'Персонаж'}
          style={dialogAvatarStyle(line)}
        />
      ) : (
        <span className="content-dialog__avatar-letter" aria-hidden="true">
          {getDialogInitial(line.character)}
        </span>
      )}
    </span>
  );
}

/**
 * Диалог: несколько реплик персонажей в одном фрагменте слайда.
 *
 * Каждая реплика — аватар и облако с текстом; сторона на слайде и место
 * персонажа берутся из данных реплики, оформление (размер аватара, цвета,
 * толщина рамки, радиус, хвостик, выравнивание текста) — из настроек сцены.
 * Разметка общая с редактором: предпросмотр в карточке выглядит как в просмотре.
 *
 * Фон облачка — заливка реплики (ТЗ «Заливка», п. 2): фон, градиент,
 * прозрачность и контрастный цвет текста считает utils/fill.js и кладёт в
 * переменную --dialog-bubble-bg — её же использует хвостик облачка, поэтому
 * заливка одинакова в редакторе, чтении и печати.
 */
export default function DialogView({
  data,
  notes = [],
  links = [],
  numberById,
  onLinkClick,
  className = '',
}) {
  const dialog = normalizeDialogData(data);
  // Тёмная тема затемняет заливку (п. 5.3 ТЗ)
  const dark = useFillDark();

  return (
    <div
      className={['content-dialog', className].filter(Boolean).join(' ')}
      style={{
        '--dialog-avatar-size': `${dialog.avatarSize}px`,
        '--dialog-border-width': `${dialog.borderWidth}px`,
        '--dialog-radius': `${dialog.radius}px`,
        '--dialog-bubble-border': dialog.borderColor || 'var(--color-primary)',
        '--dialog-text-align': dialog.textAlign,
      }}
    >
      {dialog.lines.map((line) => {
        const layout = getDialogLineLayout(line);
        const fill = dialogLineFill(dialog, line);
        const bubbleFill = fillStyle(fill, { dark });
        // Залитое облачко: фон в переменной (её же красит хвостик) и цвет текста
        const bubbleStyle = Object.keys(bubbleFill).length
          ? { '--dialog-bubble-bg': bubbleFill.background, color: bubbleFill.color }
          : undefined;
        const bubbleClass = `content-dialog__bubble${hasFill(fill) ? ' content-dialog__bubble--fill' : ''}`;

        return (
          <div key={line.id} className={`content-dialog__item content-dialog__item--${layout.side}`}>
            <div className="content-dialog__line" data-position={layout.position}>
              <DialogAvatar line={line} />

              <div className="content-dialog__speech">
                <p className={bubbleClass} data-tail={getDialogTail(dialog, line)} style={bubbleStyle}>
                  {line.text ? (
                    <RichText
                      value={line.text}
                      notes={notes}
                      links={links}
                      field="text"
                      refId={line.id}
                      numberById={numberById}
                      onLinkClick={onLinkClick}
                    />
                  ) : (
                    <span className="content-dialog__placeholder">Текст реплики появится здесь.</span>
                  )}
                </p>

                {line.character && <span className="content-dialog__name">{line.character}</span>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
