import prisma from '../config/prisma.js';

/**
 * Термины блока, у которых из `related` нужно убрать удалённые id.
 * Возвращает список правок [{ id, related }] для update.
 *
 * Связанные термины хранят id терминов этого же блока: после удаления термина
 * или целого раздела ссылки на них из других терминов убираются, чтобы клиент
 * не рисовал битые «Связанные термины». Старые записи без массива
 * (related = null) и сами удаляемые термины не трогаем.
 */
export async function relatedUpdates(blockId, removedIds) {
  const removed = new Set((removedIds ?? []).filter(Boolean));
  if (removed.size === 0) return [];

  const terms = await prisma.glossaryTerm.findMany({
    where: { blockId },
    select: { id: true, related: true },
  });

  const updates = [];

  for (const term of terms) {
    if (removed.has(term.id) || !Array.isArray(term.related)) continue;

    const next = term.related.filter((id) => !removed.has(id));
    if (next.length !== term.related.length) updates.push({ id: term.id, related: next });
  }

  return updates;
}
