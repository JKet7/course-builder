import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';

/**
 * Кнопка цепочки курса (ТЗ «Разделы», п. 4.2): на последнем экране блока
 * вместо «Далее» — переход к следующему блоку цепочки, подписанный его
 * названием. Если следующий блок — «Тест», сначала спрашиваем подтверждение
 * «Дальше — тест „…“. Начать?»; для теории и глоссария переходим сразу.
 * Последний блок курса ведёт «К курсу».
 *
 * next — блок из useChainNext (null — блок последний), courseId — курс блока.
 */
export default function ChainNext({ next, courseId, size = 'sm' }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const sizeClass = size === 'sm' ? ' btn--sm' : '';

  if (!next) {
    if (!courseId) return null;

    return (
      <Link className={`btn btn--ghost${sizeClass}`} to={`/course/${courseId}`}>
        <Icon name="arrowLeft" size={16} />
        К курсу
      </Link>
    );
  }

  const title = next.title || 'Блок без названия';
  const hint = `Далее: ${title}`;

  // Тест — единственный блок с предупреждением: его прохождение начинается
  // сразу при открытии, поэтому спрашиваем «Начать?» до перехода.
  if (next.type === 'test') {
    return (
      <>
        <Button size={size} title={hint} onClick={() => setAsking(true)}>
          {title}
          <Icon name="arrowRight" size={16} />
        </Button>

        {asking && (
          <ConfirmModal
            title="Переход к тесту"
            message={`Дальше — тест «${title}». Начать?`}
            confirmLabel="Начать"
            cancelLabel="Остаться"
            variant="primary"
            onConfirm={() => {
              setAsking(false);
              navigate(`/block/${next.id}`);
            }}
            onCancel={() => setAsking(false)}
          />
        )}
      </>
    );
  }

  return (
    <Link className={`btn btn--primary${sizeClass}`} to={`/block/${next.id}`} title={hint}>
      {title}
      <Icon name="arrowRight" size={16} />
    </Link>
  );
}
