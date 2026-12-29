import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import ChainNext from '../block/ChainNext.jsx';

/**
 * Кнопки «Назад / Вперёд» и счётчик слайдов.
 * index — с нуля, total — количество слайдов.
 *
 * В чтении (reading) кнопка листания называется «Далее», а на последнем слайде
 * вместо неактивной кнопки встаёт кнопка цепочки курса — с названием
 * следующего блока (ТЗ «Разделы», п. 4.2): chain = { next, courseId } из
 * useChainNext. В правке цепочки нет: там прежний «Вперёд» с блокировкой.
 */
export default function Navigation({ index = 0, total = 0, onPrev, onNext, reading = false, chain = null }) {
  const hasPrev = index > 0;
  const hasNext = index < total - 1;
  const chainNext = reading && !hasNext && Boolean(chain);

  return (
    <div className="slide-nav">
      <Button variant="ghost" size="sm" onClick={onPrev} disabled={!hasPrev}>
        <Icon name="chevronLeft" size={16} />
        Назад
      </Button>

      <span className="slide-nav__counter">
        {total > 0 ? `${index + 1} / ${total}` : '0 / 0'}
      </span>

      {chainNext ? (
        <ChainNext next={chain.next} courseId={chain.courseId} />
      ) : (
        <Button variant="ghost" size="sm" onClick={onNext} disabled={!hasNext}>
          {reading ? 'Далее' : 'Вперёд'}
          <Icon name="chevronRight" size={16} />
        </Button>
      )}
    </div>
  );
}
