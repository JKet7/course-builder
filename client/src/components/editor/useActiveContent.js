import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * ТЗ «Содержание слайда»: активный фрагмент активного слайда теории.
 *
 * Активный пункт «Содержания слайда» — тот фрагмент, который сейчас на экране.
 * Следит за этим `IntersectionObserver` с отступом сверху: шапка и панель
 * инструментов закреплены и закрывают верх страницы, поэтому линия «начала
 * экрана» считается той же формулой, что `scroll-margin-top` в globals.css —
 * `calc(var(--app-header-h) + var(--toolbar-h) + 16px)`. Высоты пишут Header и
 * Toolbar (ResizeObserver), в чтении `--toolbar-h` равен нулю, поэтому отступ
 * сам становится меньше — хардкодить пиксели нельзя. В rootMargin (он понимает
 * только px и %) `calc()` не работает, поэтому переменные читаются здесь.
 * Высоты меняются по ходу работы (шапка переносится на вторую строку, тулбар
 * появляется и снимается при смене режима), поэтому отступ не запоминается на
 * всё время жизни: хук следит за `resize` и за стилем `:root`, куда Header и
 * Toolbar пишут переменные, и пересоздаёт наблюдатель с новой линией.
 *
 * `IntersectionObserver` — не единственный источник: клик по пункту списка
 * выставляет активный фрагмент сразу (`select`), а если обозревателя нет
 * (jsdom, старый браузер), хук просто ничего не наблюдает — список остаётся
 * рабочим, активный пункт меняется по клику.
 */

/** Зазор под шапкой и тулбаром — как в `scroll-margin-top`. */
const OFFSET_GAP = 16;

/** Высота шапки до первого измерения (фолбэк `--app-header-h`). */
const FALLBACK_HEADER = 64;

/** Отступ сверху в пикселях: `--app-header-h + --toolbar-h + 16px`. */
export function contentTopOffset() {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function' || !document?.documentElement) {
    return FALLBACK_HEADER + OFFSET_GAP;
  }

  const styles = getComputedStyle(document.documentElement);
  const read = (name, fallback) => {
    const value = parseFloat(styles.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };

  return read('--app-header-h', FALLBACK_HEADER) + read('--toolbar-h', 0) + OFFSET_GAP;
}

const contentNode = (id) => document.querySelector(`[data-content-id="${id}"]`);

/**
 * Активный фрагмент слайда.
 *
 * @param {Array} contents — фрагменты активного слайда (`contentStore`), порядок
 *   ответа сервера, он же порядок карточек в `SlideGrid`.
 * @param {object} options
 * @param {boolean} enabled — в режиме чтения и правки наблюдение одинаковое,
 *   выключается, когда слайда нет.
 * @returns {{ activeId: string|null, select: (id: string) => void, setActiveId: Function }}
 */
export function useActiveContent(contents, { enabled = true } = {}) {
  const ids = useMemo(
    () => (contents ?? []).map((content) => content?.id).filter(Boolean),
    [contents],
  );
  // Автосохранение пересобирает слайд и его contents — массив новый, а состав
  // тот же. Наблюдение переподключаем только когда состав или порядок реально
  // изменились, иначе IntersectionObserver пересоздавался бы на каждой правке.
  const idsKey = ids.join('|');
  const [activeId, setActiveId] = useState(() => ids[0] ?? null);
  // Линия «начала экрана» — состояние, а не константа: высоты шапки и тулбара
  // меняются на ходу, и наблюдатель должен получить новую линию.
  const [offset, setOffset] = useState(() => contentTopOffset());

  // Сменился слайд или состав фрагментов: активным становится первый фрагмент
  // нового слайда (ТЗ, п. 3.4). Если фрагмент остался на месте (автосохранение
  // пересобрало слайд), выбор не сбрасывается.
  useEffect(() => {
    setActiveId((current) => (current && ids.includes(current) ? current : ids[0] ?? null));
  }, [idsKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const update = () => {
      const next = contentTopOffset();
      setOffset((current) => (current === next ? current : next));
    };

    window.addEventListener('resize', update);

    // Header и Toolbar пишут --app-header-h и --toolbar-h в стиль :root:
    // смена режима снимает --toolbar-h, перенос шапки меняет --app-header-h.
    const Observer = window.MutationObserver ?? (typeof MutationObserver === 'function' ? MutationObserver : null);
    const root = document?.documentElement;
    const mutations = Observer && root ? new Observer(update) : null;
    mutations?.observe(root, { attributes: true, attributeFilter: ['style'] });

    // Высоты могли измениться между рендером и подпиской.
    update();

    return () => {
      window.removeEventListener('resize', update);
      mutations?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!enabled || ids.length === 0) return undefined;
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return undefined;

    const line = offset;

    // Фрагмент считается активным, если его верх уже дошёл до линии под
    // тулбаром; из нескольких дошедших активен последний (нижний), а если
    // до линии не дошёл никто (мы в самом начале слайда) — первый.
    const pick = () => {
      let next = ids[0];

      for (const id of ids) {
        const node = contentNode(id);
        const rect = node?.getBoundingClientRect?.();
        if (!rect) continue;

        if (rect.top - line <= 1) next = id;
        else break;
      }

      setActiveId((current) => (current === next ? current : next));
    };

    const observer = new IntersectionObserver(pick, {
      root: null,
      rootMargin: `-${Math.round(line)}px 0px -55% 0px`,
      threshold: [0, 0.25, 0.5, 0.75, 1],
    });

    ids.map(contentNode).filter(Boolean).forEach((node) => observer.observe(node));

    return () => observer.disconnect();
  }, [idsKey, enabled, offset]);

  /** Клик по пункту списка: пункт становится активным сразу, не дожидаясь прокрутки. */
  const select = useCallback((id) => {
    if (id) setActiveId(id);
  }, []);

  return { activeId, setActiveId, select };
}

export default useActiveContent;
