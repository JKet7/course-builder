/**
 * Блок «Связанные термины» внизу карточки термина.
 *
 * Список строится по `related` термина: это id других терминов блока, в том
 * числе из других разделов. Клик по термину открывает его (и переключает
 * раздел, если термин из соседнего глоссария); подсказка показывает, из
 * какого раздела термин. Без обработчика (печать) термины остаются текстом.
 * Пустой список — блок не показывается.
 */
export default function RelatedTerms({ terms = [], sections = [], onSelect }) {
  if (terms.length === 0) return null;

  return (
    <section className="term-card__related" aria-label="Связанные термины">
      <h4 className="term-card__related-title">Связанные термины</h4>

      <div className="term-card__related-list">
        {terms.map((term) => {
          const sectionTitle = sections.find((section) => section.id === term.sectionId)?.title;
          const hint = sectionTitle ? `Глоссарий: ${sectionTitle}` : undefined;

          if (!onSelect) {
            return (
              <span key={term.id} className="related-term" title={hint}>
                {term.term}
              </span>
            );
          }

          return (
            <button
              key={term.id}
              type="button"
              className="related-term related-term--link"
              title={hint}
              onClick={() => onSelect(term.id)}
            >
              {term.term}
            </button>
          );
        })}
      </div>
    </section>
  );
}
