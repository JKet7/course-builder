/**
 * Блок «Связанные термины» внизу карточки термина.
 *
 * Список строится по `related` термина: это id других терминов блока, в том
 * числе из других разделов. Пустой список — блок не показывается.
 */
export default function RelatedTerms({ terms = [] }) {
  if (terms.length === 0) return null;

  return (
    <section className="term-card__related" aria-label="Связанные термины">
      <h4 className="term-card__related-title">Связанные термины</h4>

      <div className="term-card__related-list">
        {terms.map((term) => (
          <span key={term.id} className="related-term">
            {term.term}
          </span>
        ))}
      </div>
    </section>
  );
}
