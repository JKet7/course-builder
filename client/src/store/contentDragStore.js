import { create } from 'zustand';

/**
 * Перетаскивание фрагментов между карточками (ТЗ «Карточка»).
 *
 * Внутри своей сетки порядок меняет сам ContentGrid (draggingId), а между
 * сетками фрагмент переносится: тянут из тела одной карточки, бросают в тело
 * другой. Сетка, которая умеет принимать чужие фрагменты, рассказывает о себе
 * здесь под своим путём gridId — это цепочка карточек от слайда:
 * «slide/c-card», «slide/c-card/cf-sub». По пути видно, что карточку не бросают
 * в неё саму: получился бы цикл.
 *
 * drag — что тянут сейчас: { gridId, item } (сетка-источник и фрагмент);
 * over — куда фрагмент упадёт, если его отпустить: id фрагмента (встанет перед
 * ним) или gridId сетки (в конец). По нему цель подсвечивается.
 */
export const useContentDragStore = create((set, get) => ({
  drag: null,
  over: null,

  /** Фрагмент взяли: запоминаем сетку-источник и сам фрагмент. */
  start: (gridId, item) => set({ drag: { gridId, item }, over: null }),

  /** Цель под указателем; лишний раз не перерисовываем. */
  setOver: (over) => {
    if (get().over !== over) set({ over });
  },

  /** Перетаскивание закончилось: гаснут и сам фрагмент, и подсветка цели. */
  end: () => {
    if (get().drag || get().over) set({ drag: null, over: null });
  },
}));

/**
 * Сетки, готовые принять чужой фрагмент: gridId → { accepts, receive, take }.
 * accepts(drag) — можно ли принять этот фрагмент; receive(item, index) —
 * вставить его (index === null — в конец); take(id) — изъять из источника.
 */
const grids = new Map();

/** Зарегистрировать сетку; возвращает функцию отмены (для useEffect). */
export function registerContentGrid(gridId, handlers) {
  grids.set(gridId, handlers);

  return () => {
    if (grids.get(gridId) === handlers) grids.delete(gridId);
  };
}

/** Примет ли сетка gridId фрагмент, который тянут из другой сетки. */
export function gridAccepts(gridId, drag) {
  if (!gridId || !drag?.gridId) return false;
  // Своя сетка — это обычный порядок внутри неё, чужие фрагменты она не берёт
  if (drag.gridId === gridId) return false;

  return Boolean(grids.get(gridId)?.accepts?.(drag));
}

/**
 * Перенести фрагмент из одной сетки в другую. Сначала вставка в новую, потом
 * изъятие из старой: если сохранение не пройдёт, фрагмент останется хотя бы в
 * одной карточке, а не пропадёт из обеих.
 */
export function dropContent(drag, gridId, index = null) {
  if (!gridAccepts(gridId, drag)) return false;

  const target = grids.get(gridId);
  const source = grids.get(drag.gridId);
  if (!target || !source) return false;

  target.receive?.(drag.item, index);
  source.take?.(drag.item.id);
  return true;
}

/** dragover свободного места сетки: бросок разрешаем, только если она примет. */
export function dragOverGrid(event, gridId) {
  const { drag, setOver } = useContentDragStore.getState();
  if (!gridAccepts(gridId, drag)) return false;

  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  setOver(gridId);
  return true;
}

/** drop на свободное место сетки: фрагмент встанет в конец. */
export function dropOnGrid(event, gridId) {
  const { drag, end } = useContentDragStore.getState();
  if (!gridAccepts(gridId, drag)) return false;

  event.preventDefault();
  end();
  return dropContent(drag, gridId, null);
}
