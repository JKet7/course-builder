import { getNextOrder } from './order.js';

/**
 * Разделы курса (ТЗ «Разделы»): курс → разделы → блоки.
 * У каждого курса есть служебный раздел «Без раздела» (system = true):
 * он создаётся при первом блоке вне раздела и удаляется только пустым.
 */
export const ORPHAN_SECTION_TITLE = 'Без раздела';

export const SECTION_SELECT = {
  id: true,
  courseId: true,
  title: true,
  description: true,
  coverImage: true,
  order: true,
  system: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { blocks: true } },
};

/** Разделы курса по порядку; при равных order — по времени создания. */
export const SECTION_ORDER = [{ order: 'asc' }, { createdAt: 'asc' }];

/** _count.blocks → blocksCount для клиента (счётчик блоков в разделе). */
export const toSection = ({ _count, ...rest }) => ({ ...rest, blocksCount: _count?.blocks ?? 0 });

/**
 * Служебный раздел «Без раздела» курса: возвращает существующий
 * или создаёт его в конце списка разделов. Нужен всем местам, где блок
 * может появиться без раздела (создание без sectionId, импорт, копия курса).
 */
export async function ensureOrphanSection(client, courseId) {
  const existing = await client.section.findFirst({
    where: { courseId, system: true },
    orderBy: SECTION_ORDER,
    select: { id: true, order: true },
  });

  if (existing) return existing;

  const order = await getNextOrder(client.section, { courseId });

  return client.section.create({
    data: { courseId, title: ORPHAN_SECTION_TITLE, order, system: true },
    select: { id: true, order: true },
  });
}

/**
 * Сироты курса (block.sectionId = null) переезжают в служебный «Без раздела».
 * Страховка для старых данных и импорта: у каждого блока должен быть раздел.
 * Возвращает true, если что-то перенесли (лишних разделов не создаёт).
 */
export async function adoptOrphanBlocks(client, courseId) {
  const orphans = await client.block.count({ where: { courseId, sectionId: null } });
  if (orphans === 0) return false;

  const orphan = await ensureOrphanSection(client, courseId);
  await client.block.updateMany({
    where: { courseId, sectionId: null },
    data: { sectionId: orphan.id },
  });

  return true;
}

/**
 * Раздел, в который попадёт блок: указанный раздел этого курса или служебный
 * «Без раздела» (если sectionId пуст). Возвращает { sectionId } либо
 * { message } — раздел не найден в этом курсе.
 */
export async function resolveSectionId(client, courseId, sectionId) {
  const raw = typeof sectionId === 'string' ? sectionId.trim() : '';

  if (!raw) return { sectionId: (await ensureOrphanSection(client, courseId)).id };

  const section = await client.section.findUnique({
    where: { id: raw },
    select: { id: true, courseId: true },
  });

  if (!section || section.courseId !== courseId) {
    return { message: 'Раздел не найден в этом курсе' };
  }

  return { sectionId: section.id };
}
