import { useMemo, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import { contentLabel } from '../../utils/contentLabel.js';
import { getContentTypeLabel } from '../../utils/helpers.js';

/**
 * ТЗ «Содержание слайда»: навигация внутри активного слайда теории.
 *
 * Список фрагментов активного слайда в порядке `contents` (он же порядок
 * рядов после `buildContentRows`) — как «Содержание» карточки в памятке, но
 * не по слайдам, а по фрагментам слайда. Клик по пункту отдаёт id наверх
 * (`onSelect`): прокрутку и подсветку карточки делает `TheoryBlock`, потому
 * что карточки живут в `SlideGrid` и прокручивать нужно саму страницу.
 *
 * Подпись пункта — общий `contentLabel` (он же у поиска по документу), цвет
 * точки — тип фрагмента (`data-content-type` в CSS). Активный пункт приходит
 * сверху (`activeId`): его ведёт `useActiveContent` по прокрутке и по клику.
 *
 * На узких экранах (≤900px) список свёрнут: его открывает кнопка «Показать
 * содержание слайда» с `aria-expanded` — как «Список терминов» в глоссарии.
 * На десктопе кнопки нет (`.outline-toggle` скрыта в globals.css).
 */
export default function SlideOutline({ contents = [], activeId = null, onSelect }) {
  const [open, setOpen] = useState(false);

  const items = useMemo(
    () =>
      (contents ?? []).map((content) => ({
        id: content.id,
        type: content.type,
        label: contentLabel(content),
      })),
    [contents],
  );

  return (
    <section className="slide-outline" aria-labelledby="slide-outline-title">
      <div className="slide-outline__head">
        <h2 className="slide-outline__title" id="slide-outline-title">
          Содержание слайда
        </h2>
        <span className="slide-outline__count">{items.length}</span>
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
            {items.map((item) => {
              const active = item.id === activeId;

              return (
                <li key={item.id} className="slide-outline__item">
                  <button
                    type="button"
                    className={active ? 'slide-outline__btn is-active' : 'slide-outline__btn'}
                    aria-current={active ? 'true' : undefined}
                    data-content-type={item.type}
                    title={getContentTypeLabel(item.type)}
                    onClick={() => onSelect?.(item.id)}
                  >
                    <span className="slide-outline__dot" aria-hidden="true" />
                    <span className="slide-outline__label">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
