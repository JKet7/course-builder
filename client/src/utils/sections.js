/**
 * Разделы курса на клиенте (ТЗ «Разделы», п. 3).
 *
 * Сервер отдаёт разделы (GET /api/sections) и блоки курса (GET /api/blocks)
 * отдельными списками: у блока есть sectionId, а его порядок внутри раздела —
 * поле order. Дерево «раздел → его блоки» собирается здесь, чтобы список слева
 * и поиск работали с одной формой.
 */
export const ORPHAN_SECTION_TITLE = 'Без раздела';

/**
 * Служебная группа блоков без раздела: на сервере её создаёт adoptOrphanBlocks.
 * У этой группы нет id раздела в базе, поэтому меню раздела (правка,
 * дублирование, удаление) и «Добавить блок» для неё не показываются.
 */
export const ORPHAN_GROUP_ID = '__orphan__';

/**
 * Разделы с вложенными блоками: порядок разделов — как пришёл с сервера,
 * порядок блоков внутри раздела — как в общем списке курса (он отсортирован
 * по order, а order уникален внутри раздела).
 * Блок, чей раздел не найден (старые данные, sectionId = null), не теряется —
 * он попадает в служебную группу «Без раздела» в конце списка.
 */
export function groupBlocksBySection(sections, blocks) {
  const list = Array.isArray(sections) ? sections : [];
  const all = Array.isArray(blocks) ? blocks : [];

  const groups = list.map((section) => ({ ...section, blocks: [] }));
  const byId = new Map(groups.map((group) => [group.id, group]));
  const orphans = [];

  for (const block of all) {
    const group = block.sectionId ? byId.get(block.sectionId) : null;
    if (group) group.blocks.push(block);
    else orphans.push(block);
  }

  if (orphans.length > 0) {
    groups.push({
      id: ORPHAN_GROUP_ID,
      title: ORPHAN_SECTION_TITLE,
      description: '',
      coverImage: null,
      system: true,
      blocksCount: orphans.length,
      blocks: orphans,
    });
  }

  return groups;
}
