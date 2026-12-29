/**
 * Разделы курса (ТЗ «Разделы»): список, создание, правка, удаление,
 * дублирование со всеми блоками и перестановка порядка.
 *
 * Служебный раздел «Без раздела» (system = true) удалить нельзя, пока в нём
 * есть блоки. Обычный раздел удаляется вместе с блоками (onDelete: Cascade).
 */
import prisma from '../config/prisma.js';
import { COURSE_EXPORT_SELECT, buildBlockManifest } from '../utils/courseExport.js';
import { getNextOrder, reorderItems, validateOrder } from '../utils/order.js';
import { ORPHAN_SECTION_TITLE, SECTION_ORDER, SECTION_SELECT, toSection } from '../utils/sections.js';
import { createBlockRecord } from './courseImportController.js';

const notFound = (res, message = 'Раздел не найден') => res.status(404).json({ message });

const courseNotFound = (res) => res.status(404).json({ message: 'Курс не найден' });

/** Пустая строка и null — «поля нет»: так очищаются описание и обложка. */
const optionalText = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/**
 * Экспорт не копирует картинки: заглушка сообщает buildBlockManifest,
 * что файл уже лежит на сервере и ссылку нужно оставить как есть.
 */
const keepFiles = (data) => (data ? { file: null, data } : null);

const loadSections = (courseId) =>
  prisma.section.findMany({ where: { courseId }, orderBy: SECTION_ORDER, select: SECTION_SELECT });

/** GET /api/sections?courseId= — разделы курса по порядку */
export async function listSections(req, res) {
  const courseId = String(req.query.courseId ?? '').trim();
  if (!courseId) return res.status(400).json({ message: 'Не указан курс (courseId)' });

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return courseNotFound(res);

  return res.json({ sections: (await loadSections(course.id)).map(toSection) });
}

/** POST /api/sections  body: { courseId, title, description?, coverImage? } */
export async function createSection(req, res) {
  const course = await prisma.course.findUnique({
    where: { id: req.body.courseId },
    select: { id: true },
  });
  if (!course) return courseNotFound(res);

  const order = await getNextOrder(prisma.section, { courseId: course.id });

  const section = await prisma.section.create({
    data: {
      courseId: course.id,
      title: req.body.title,
      description: optionalText(req.body.description),
      coverImage: optionalText(req.body.coverImage),
      order,
    },
    select: SECTION_SELECT,
  });

  res.locals.audit = { entityId: section.id };
  return res.status(201).json({ section: toSection(section) });
}

/** PUT /api/sections/:id  body: { title?, description?, coverImage? } */
export async function updateSection(req, res) {
  const data = {};

  if (req.body.title !== undefined && req.body.title !== null) {
    const title = req.body.title.trim();
    if (!title) {
      return res
        .status(400)
        .json({ message: 'Ошибка валидации', errors: { title: 'Название: обязательное поле' } });
    }
    data.title = title;
  }

  if (req.body.description !== undefined) data.description = optionalText(req.body.description);
  if (req.body.coverImage !== undefined) data.coverImage = optionalText(req.body.coverImage);

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ message: 'Нечего сохранять: не переданы поля раздела' });
  }

  try {
    const section = await prisma.section.update({
      where: { id: req.params.id },
      data,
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
 * DELETE /api/sections/:id
 * Служебный раздел «Без раздела» с блоками не удаляется; обычный раздел
 * удаляется каскадом (блоки и всё их содержимое).
 */
export async function deleteSection(req, res) {
  const section = await prisma.section.findUnique({
    where: { id: req.params.id },
    select: { id: true, system: true, _count: { select: { blocks: true } } },
  });

  if (!section) return notFound(res);

  const blocksCount = section._count?.blocks ?? 0;

  if (section.system && blocksCount > 0) {
    return res.status(400).json({
      message: `Служебный раздел «${ORPHAN_SECTION_TITLE}» нельзя удалить, пока в нём есть блоки (${blocksCount})`,
      blocksCount,
    });
  }

  try {
    await prisma.section.delete({ where: { id: section.id } });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }

  res.locals.audit = { entityId: section.id };
  return res.json({ ok: true, id: section.id, blocksCount });
}

/**
 * POST /api/sections/:id/duplicate — копия раздела со всеми блоками.
 * Копия встаёт сразу после оригинала, а её блоки получают тот же порядок,
 * что и блоки оригинала; картинки не копируются (ссылки на /uploads общие).
 */
export async function duplicateSection(req, res) {
  const section = await prisma.section.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      courseId: true,
      title: true,
      description: true,
      coverImage: true,
      blocks: {
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: COURSE_EXPORT_SELECT.blocks.select,
      },
    },
  });

  if (!section) return notFound(res);

  const manifests = section.blocks.map((block) => buildBlockManifest(block, keepFiles));

  const created = await prisma.$transaction(
    async (tx) => {
      const sections = await tx.section.findMany({
        where: { courseId: section.courseId },
        orderBy: SECTION_ORDER,
        select: { id: true },
      });
      const index = sections.findIndex((item) => item.id === section.id);

      const copy = await tx.section.create({
        data: {
          courseId: section.courseId,
          title: `${section.title} (копия)`.slice(0, 200),
          description: section.description,
          coverImage: section.coverImage,
          order: sections.length,
        },
        select: { id: true },
      });

      // Копия встаёт сразу после оригинала: остальные разделы сдвигаются.
      const orderedIds = sections.map((item) => item.id);
      orderedIds.splice(index + 1, 0, copy.id);

      for (const [position, id] of orderedIds.entries()) {
        await tx.section.update({ where: { id }, data: { order: position } });
      }

      for (const [position, manifest] of manifests.entries()) {
        await createBlockRecord(tx, section.courseId, manifest, position, new Map(), copy.id);
      }

      return tx.section.findUnique({ where: { id: copy.id }, select: SECTION_SELECT });
    },
    { maxWait: 5000, timeout: 30000 },
  );

  res.locals.audit = { entityId: created.id };
  return res.status(201).json({ section: toSection(created) });
}

/** PUT /api/sections/reorder  body: { courseId, orderedIds } */
export async function reorderSections(req, res) {
  const { courseId, orderedIds } = req.body;

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return courseNotFound(res);

  const sections = await prisma.section.findMany({ where: { courseId: course.id }, select: { id: true } });
  const knownIds = new Set(sections.map((section) => section.id));
  const unknownIds = orderedIds.filter((id) => !knownIds.has(id));

  if (unknownIds.length > 0) {
    return res.status(400).json({ message: 'Разделы не принадлежат этому курсу', unknownIds });
  }

  const orderError = validateOrder(orderedIds, knownIds, 'разделов');
  if (orderError) return res.status(400).json(orderError);

  await reorderItems(prisma.section, orderedIds);

  res.locals.audit = { entityId: null };
  return res.json({ sections: (await loadSections(course.id)).map(toSection) });
}
