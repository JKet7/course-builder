import RichText from './RichText.jsx';
import { useBorderDark } from '../../store/borderStore.js';
import { useFillDark } from '../../store/fillStore.js';
import {
  dialogAvatarStyle,
  dialogLineBorder,
  dialogLineFill,
  getDialogInitial,
  getDialogLineLayout,
  getDialogTail,
  normalizeDialogData,
} from '../../utils/dialog.js';
import { borderColorValue, hasBorder } from '../../utils/border.js';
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
 * персонажа берутся из данных реплики, оформление сцены (размер аватара,
 * хвостик, выравнивание текста) — из настроек сцены. Разметка общая с
 * редактором: предпросмотр в карточке выглядит как в просмотре.
 *
 * Фон облачка — заливка реплики (ТЗ «Заливка», п. 2): фон, градиент,
 * прозрачность и контрастный цвет текста считает utils/fill.js и кладёт в
 * переменную --dialog-bubble-bg — её же использует хвостик облачка, поэтому
 * заливка одинакова в редакторе, чтении и печати.
 *
 * Рамка облачка — рамка реплики (ТЗ «Рамка», п. 3.2): цвет, толщина,
 * скругление и тип линии лежат в line.border и приходят инлайном в переменные
 * --dialog-bubble-border / --dialog-border-width / --dialog-radius /
 * --dialog-border-style — их читают и облачко, и хвостик, поэтому рамка тоже
 * одинакова везде. Пока рамку реплики не выбирали (line.border === null),
 * работают переменные .content-dialog: рамка темы или старая рамка сцены
 * (data.borderColor, borderWidth, radius) — как было до общей «Рамки» (п. 6.1 ТЗ).
 * «Без рамки» у реплики — пустая рамка: толщина 0 гасит и облачко, и хвостик.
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
  // Тёмная тема затемняет заливку (п. 5.3 ТЗ) и рамку (п. 5.4 ТЗ)
  const dark = useFillDark();
  const borderDark = useBorderDark();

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
        const border = dialogLineBorder(dialog, line);
        // Рамка реплики: своя (line.border) или старая рамка сцены — инлайном в
        // переменные облачка и хвостика. Пока выбора не было (line.border ===
        // null) и старой рамки сцены нет, переменных нет — работает рамка темы.
        // Пустая рамка у реплики — явное «Без рамки»: толщина 0 гасит обводку.
        const bubbleBorder =
          line.border === null
            ? undefined
            : hasBorder(border)
              ? {
                  '--dialog-bubble-border': borderColorValue(border, { dark: borderDark }),
                  '--dialog-border-width': `${border.width}px`,
                  '--dialog-radius': `${border.radius}px`,
                  '--dialog-border-style': border.style,
                }
              : { '--dialog-border-width': '0px' };
        // Залитое облачко: фон в переменной (её же красит хвостик) и цвет текста
        const bubbleFillVars = Object.keys(bubbleFill).length
          ? { '--dialog-bubble-bg': bubbleFill.background, color: bubbleFill.color }
          : undefined;
        const bubbleStyle = bubbleBorder || bubbleFillVars ? { ...bubbleBorder, ...bubbleFillVars } : undefined;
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
