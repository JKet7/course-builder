/**
 * Правая панель блока «Глоссарий» — «Содержание»: глоссарии (разделы) блока.
 *
 * Каждый слайд — отдельный глоссарий со своим набором терминов, поэтому
 * раскладка повторяет «Содержание» теории и памятки: номер, название и
 * счётчик терминов, активный раздел выделен фоном.
 */
export default function SectionsPanel({ sections, activeSectionId, onSelect }) {
  return (
    <aside className="glossary-panel glossary-panel--sections" aria-label="Содержание глоссария">
      <div className="glossary-panel__head">
        <h2 className="glossary-panel__title">Содержание</h2>
      </div>

      {sections.length === 0 ? (
        <p className="glossary-panel__empty">Глоссариев пока нет</p>
      ) : (
        <ol className="slide-list">
          {sections.map((section, index) => (
            <li
              key={section.id}
              className={section.id === activeSectionId ? 'slide-list__item is-active' : 'slide-list__item'}
            >
              <button type="button" className="slide-list__btn" onClick={() => onSelect(section.id)}>
                <span className="slide-list__index">{index + 1}</span>
                <span className="slide-list__title">{section.title || `Глоссарий ${index + 1}`}</span>
                <span className="slide-list__count">{section.termsCount ?? 0}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
