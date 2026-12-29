import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import ChainNext from '../block/ChainNext.jsx';

/**
 * Навигация по терминам раздела: «← Пред.» / «След. →» и счётчик.
 *
 * index — с нуля, total — количество терминов в списке левой панели.
 * На последнем термине в чтении вместо неактивного «След.» встаёт кнопка
 * цепочки курса — со следующим блоком (ТЗ «Разделы», п. 4.2); chain —
 * { next, courseId } из useChainNext, в правке его нет.
 */
export default function TermNavigation({ index = 0, total = 0, onPrev, onNext, chain = null }) {
  const chainNext = index >= total - 1 && Boolean(chain);

  return (
    <div className="slide-nav glossary-nav" aria-label="Навигация по терминам">
      <Button variant="ghost" size="sm" onClick={onPrev} disabled={index <= 0}>
        <Icon name="chevronLeft" size={16} />
        Пред.
      </Button>

      <span className="slide-nav__counter">
        {total > 0 ? `${index + 1} / ${total}` : '0 / 0'}
      </span>

      {chainNext ? (
        <ChainNext next={chain.next} courseId={chain.courseId} />
      ) : (
        <Button variant="ghost" size="sm" onClick={onNext} disabled={index >= total - 1}>
          След.
          <Icon name="chevronRight" size={16} />
        </Button>
      )}
    </div>
  );
}
