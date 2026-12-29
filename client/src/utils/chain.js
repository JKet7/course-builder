import { groupBlocksBySection } from './sections.js';

/**
 * Цепочка прохождения курса (ТЗ «Разделы», п. 4.1).
 *
 * Цепочка — это порядок элементов курса: разделы по порядку, внутри раздела —
 * блоки по порядку. Отдельной настройки связи нет: порядок задаётся
 * перетаскиванием в редакторе. Служебная группа «Без раздела» идёт последней —
 * тем же порядком блоки показаны в аккордеоне курса.
 */
export function courseChain(sections, blocks) {
  return groupBlocksBySection(sections, blocks).flatMap((group) => group.blocks);
}

/**
 * Следующий блок цепочки (п. 4.2) или null: блок последний в курсе либо его
 * нет в цепочке (например, списки курса ещё не загружены).
 */
export function nextInChain(chain, blockId) {
  const list = Array.isArray(chain) ? chain : [];
  const index = list.findIndex((block) => block.id === blockId);
  return index >= 0 ? list[index + 1] ?? null : null;
}
