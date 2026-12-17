import prisma from '../config/prisma.js';
import { BLOCK_LIMITS, loadBlockOfType, textField } from '../utils/blocks.js';
import { relatedUpdates } from '../utils/glossary.js';
import { getNextOrder, reorderItems, validateOrder } from '../utils/order.js';

const SECTION_SELECT = {
  id: true,
  blockId: true,
  title: true,
  order: true,
  _count: { select: { terms: true } },
};

const notFound = (res) => res.status(404).json({ message: 'Раздел глоссария не найден' });

const validationError = (res, message) =>
  res.status(400).json({ message: 'Ошибка валидации', errors: { section: message } });

/** _count.terms → termsCount для клиента (счётчик в «Содержании»). */
const toSection = ({ _count, ...rest }) => ({ ...rest, termsCount: _count?.terms ?? 0 });

/** Разделы блока по порядку — с числом терминов внутри. */
const loadSections = (blockId) =>
  prisma.glossarySection.findMany({
    where: { blockId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: SECTION_SELECT,
  });

/**
 * Следующее имя «Раздел N»: номер на единицу больше наибольшего из занятых,
 * поэтому после удаления середины списка новый раздел не получает чужое имя.
 */
function nextSectionTitle(sections) {
  let max = 0;

  for (const section of sections) {
    const match = /^Раздел (\d+)$/.exec(section.title.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }

  return `Раздел ${max + 1}`;
}

/** GET /api/glossary-sections?blockId= — разделы (глоссарии) блока */
export async function listSections(req, res) {
  const blockId = String(req.query.blockId ?? '').trim();
  const block = await loadBlockOfType(res, blockId, 'glossary');
  if (!block) return undefined;

  return res.json({ sections: (await loadSections(block.id)).map(toSection) });
}

/** POST /api/glossary-sections  body: { blockId, title? } */
export async function createSection(req, res) {
  const block = await loadBlockOfType(res, req.body.blockId, 'glossary');
  if (!block) return undefined;

  const sections = await prisma.glossarySection.findMany({
    where: { blockId: block.id },
    select: { title: true },
  });

  if (sections.length >= BLOCK_LIMITS.glossarySections) {
    return validationError(
      res,
      `В блоке не может быть больше ${BLOCK_LIMITS.glossarySections} разделов`,
    );
  }

  const title =
    textField(req.body.title, BLOCK_LIMITS.glossarySectionTitle) || nextSectionTitle(sections);
  const order = await getNextOrder(prisma.glossarySection, { blockId: block.id });

  const section = await prisma.glossarySection.create({
    data: { blockId: block.id, title, order },
    select: SECTION_SELECT,
  });

  res.locals.audit = { entityId: section.id };
  return res.status(201).json({ section: toSection(section) });
}

/** PUT /api/glossary-sections/:id  body: { title } */
export async function updateSection(req, res) {
  const title = textField(req.body.title, BLOCK_LIMITS.glossarySectionTitle);

  if (!title) return validationError(res, 'Название раздела не может быть пустым');

  try {
    const section = await prisma.glossarySection.update({
      where: { id: req.params.id },
      data: { title },
      select: SECTION_SELECT,
    });

    res.locals.audit = { entityId: section.id };
    return res.json({ section: toSection(section) });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }
}

/**
 * DELETE /api/glossary-sections/:id
 * Термины раздела удаляются каскадом; у терминов других разделов блока
 * ссылки на удалённые термины убираются из related.
 */
export async function deleteSection(req, res) {
  const section = await prisma.glossarySection.findUnique({
    where: { id: req.params.id },
    select: { id: true, blockId: true },
  });

  if (!section) return notFound(res);

  const removed = await prisma.glossaryTerm.findMany({
    where: { sectionId: section.id },
    select: { id: true },
  });
  const updates = await relatedUpdates(section.blockId, removed.map((term) => term.id));

  try {
    await prisma.$transaction([
      ...updates.map((item) =>
        prisma.glossaryTerm.update({ where: { id: item.id }, data: { related: item.related } }),
      ),
      prisma.glossarySection.delete({ where: { id: section.id } }),
    ]);
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }

  res.locals.audit = { entityId: section.id };
  return res.json({ ok: true, id: section.id });
}

/** PUT /api/glossary-sections/reorder  body: { blockId, orderedIds } */
export async function reorderSections(req, res) {
  const block = await loadBlockOfType(res, req.body.blockId, 'glossary');
  if (!block) return undefined;

  const sections = await prisma.glossarySection.findMany({
    where: { blockId: block.id },
    select: { id: true },
  });
  const knownIds = new Set(sections.map((section) => section.id));
  const unknownIds = req.body.orderedIds.filter((id) => !knownIds.has(id));

  if (unknownIds.length > 0) {
    return res.status(400).json({ message: 'Разделы не принадлежат этому блоку', unknownIds });
  }

  const orderError = validateOrder(req.body.orderedIds, knownIds, 'разделов');
  if (orderError) return res.status(400).json(orderError);

  await reorderItems(prisma.glossarySection, req.body.orderedIds);

  res.locals.audit = { entityId: null };
  return res.json({ sections: (await loadSections(block.id)).map(toSection) });
}
