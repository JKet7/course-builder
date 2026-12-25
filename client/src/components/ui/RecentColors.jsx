import { useRecentColorsStore } from '../../store/recentColorsStore.js';

/**
 * Блок «Последние» (ТЗ «Последние цвета и пипетка», п. 2, 4): до 10 цветов,
 * которые пользователь выбрал сам — пипеткой, вводом HEX или в градиенте.
 * Список один на всё приложение (store/recentColorsStore.js + localStorage),
 * поэтому выбранный в «Заливке» цвет виден и в «Цвете текста», и в темах.
 *
 * Пока список пуст, блока нет вовсе (п. 4 ТЗ): пустых квадратиков не бывает.
 * Кнопки «Очистить» нет — список обновляется сам (п. 4, 9 ТЗ).
 *
 * Клик по цвету из «Последних» — тоже выбор пользователя: цвет применяется и
 * поднимается на первое место (п. 4 ТЗ).
 */
export default function RecentColors({
  onPick,
  label = 'Последние',
  ariaLabel = 'Последние цвета',
  ariaPrefix = 'Цвет',
  activeColor = '',
  titleClassName = 'tool-colors__title',
  gridClassName = '',
  className = '',
}) {
  const colors = useRecentColorsStore((state) => state.colors);
  if (!colors.length) return null;

  const current = String(activeColor).toUpperCase();

  const pick = (color) => {
    useRecentColorsStore.getState().addColor(color);
    onPick?.(color);
  };

  return (
    <div className={['tool-recent', className].filter(Boolean).join(' ')}>
      <span className={['tool-recent__label', titleClassName].filter(Boolean).join(' ')}>{label}</span>
      <div
        className={['tool-colors__grid', 'tool-recent__grid', gridClassName].filter(Boolean).join(' ')}
        role="group"
        aria-label={ariaLabel}
      >
        {colors.map((color) => {
          const active = current === color;

          return (
            <button
              key={color}
              type="button"
              className={`tool-recent__swatch${active ? ' is-active' : ''}`}
              style={{ background: color }}
              title={color}
              aria-label={`${ariaPrefix} ${color}`}
              aria-pressed={active}
              onClick={() => pick(color)}
            />
          );
        })}
      </div>
    </div>
  );
}
