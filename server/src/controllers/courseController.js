import prisma from '../config/prisma.js';
import { ARCHIVE_LIMITS } from '../utils/courseArchive.js';
import { COURSE_EXPORT_SELECT, buildBlockManifest } from '../utils/courseExport.js';
import { BLOCK_ORDER, getNextOrder, reorderItems, validateOrder } from '../utils/order.js';
import { COURSE_LINK_SELECT, toLinkMap } from '../utils/linkMap.js';
import { SECTION_ORDER, adoptOrphanBlocks, ensureOrphanSection } from '../utils/sections.js';
import { createBlockRecord } from './courseImportController.js';

const COURSE_LIST_SELECT = {
  id: true,
  title: true,
  description: true,
  order: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { blocks: true } },
};

const BLOCK_PREVIEW_SELECT = {
  id: true,
  type: true,
  title: true,
  description: true,
  coverImage: true,
  order: true,
  updatedAt: true,
};

const SECTION_CARD_SELECT = {
  id: true,
  title: true,
  description: true,
  coverImage: true,
  order: true,
  system: true,
  createdAt: true,
  updatedAt: true,
};

const toCourse = (course) => {
  const { _count, ...rest } = course;
  return { ...rest, blocksCount: _count?.blocks ?? 0 };
};

const notFound = (res, message = 'Курс не найден') => res.status(404).json({ message });

/** GET /api/courses?search= */
export async function listCourses(req, res) {
  const search = String(req.query.search ?? '').trim();

  const courses = await prisma.course.findMany({
    where: search
      ? { OR: [{ title: { contains: search } }, { description: { contains: search } }] }
      : undefined,
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: COURSE_LIST_SELECT,
  });

  return res.json({ courses: courses.map(toCourse) });
}

/**
 * GET /api/courses/:id — курс для страницы курса (ТЗ «Разделы», п. 3).
 * Отдаёт разделы по порядку с их блоками (блоки упорядочены внутри раздела),
 * у разделов есть blocksCount. Плоский blocks остаётся для старого клиента.
 */
export async function getCourse(req, res) {
  // Блок без раздела (старые данные) переезжает в «Без раздела», чтобы
  // дерево разделов не потеряло ни одного блока.
  await adoptOrphanBlocks(prisma, req.params.id);

  const course = await prisma.course.findUnique({
    where: { id: req.params.id },
    select: {
      ...COURSE_LIST_SELECT,
      sections: {
        orderBy: SECTION_ORDER,
        select: { ...SECTION_CARD_SELECT, blocks: { orderBy: BLOCK_ORDER, select: BLOCK_PREVIEW_SELECT } },
      },
      blocks: { orderBy: BLOCK_ORDER, select: BLOCK_PREVIEW_SELECT },
    },
  });

  if (!course) return notFound(res);

  const { sections, _count, ...rest } = course;

  return res.json({
    course: {
      ...rest,
      blocksCount: _count?.blocks ?? 0,
      sections: sections.map(({ blocks, ...section }) => ({ ...section, blocksCount: blocks.length, blocks })),
    },
  });
}

/**
 * GET /api/courses/:id/links — карта курса для внутренних ссылок (Правка 6).
 * Дерево «раздел → блок → слайды / вопросы / термины» (ТЗ «Разделы», п. 6.1).
 * Только подписи и id. Доступна любому авторизованному пользователю,
 * ответ не кешируется.
 */
export async function getCourseLinks(req, res) {
  await adoptOrphanBlocks(prisma, req.params.id);

  const course = await prisma.course.findUnique({
    where: { id: req.params.id },
    select: COURSE_LINK_SELECT,
  });

  if (!course) return notFound(res);

  res.setHeader('Cache-Control', 'no-store');
  return res.json({ course: toLinkMap(course) });
}

/** POST /api/courses */
export async function createCourse(req, res) {
  const { title, description } = req.body;
  const order = await getNextOrder(prisma.course);

  const course = await prisma.course.create({
    data: { title, description: description ?? null, order },
    select: COURSE_LIST_SELECT,
  });

  res.locals.audit = { entityId: course.id };
  return res.status(201).json({ course: toCourse(course) });
}

/** PUT /api/courses/:id */
export async function updateCourse(req, res) {
  const data = {};

  if (typeof req.body.title === 'string') data.title = req.body.title;

  if (req.body.description !== undefined) {
    const value = typeof req.body.description === 'string' ? req.body.description.trim() : req.body.description;
    data.description = value === '' || value === null ? null : value;
  }

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ message: 'Нет полей для обновления' });
  }

  try {
    const course = await prisma.course.update({
      where: { id: req.params.id },
      data,
      select: COURSE_LIST_SELECT,
    });

    res.locals.audit = { entityId: course.id };
    return res.json({ course: toCourse(course) });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }
}

/** DELETE /api/courses/:id */
export async function deleteCourse(req, res) {
  try {
    await prisma.course.delete({ where: { id: req.params.id } });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }

  res.locals.audit = { entityId: req.params.id };
  return res.json({ ok: true, id: req.params.id });
}

/** Заглушка для buildBlockManifest: файлы уже на сервере, ссылки не меняются. */
const keepFiles = (data) => (data ? { file: null, data } : null);

/** Подписи лимитов импорта архива для ошибки дублирования. */
const LIMIT_LABELS = {
  blocks: 'Блоки',
  groups: 'Группы',
  sections: 'Разделы',
  slides: 'Слайды',
  contents: 'Фрагменты',
  questions: 'Вопросы',
  terms: 'Термины',
  glossarySections: 'Разделы глоссария',
};

/** Сколько сущностей попадёт в копию курса (те же счётчики, что у архива). */
function countBlocks(blocks) {
  const counts = {
    blocks: blocks.length,
    groups: 0,
    sections: 0,
    slides: 0,
    contents: 0,
    questions: 0,
    terms: 0,
    glossarySections: 0,
  };

  for (const block of blocks) {
    counts.groups += block.groups?.length ?? 0;
    counts.sections += block.sections?.length ?? 0;
    counts.slides += block.slides?.length ?? 0;
    counts.contents += (block.slides ?? []).reduce((sum, slide) => sum + slide.contents.length, 0);
    counts.questions += block.questions?.length ?? 0;
    counts.glossarySections += block.glossarySections?.length ?? 0;
    counts.terms += (block.glossarySections ?? []).reduce((sum, section) => sum + section.terms.length, 0);
  }

  return counts;
}

/**
 * POST /api/courses/:id/duplicate — копия курса в конце списка.
 * Разделы курса копируются вместе с блоками: блок остаётся в своём разделе
 * (разделы копируются в том же порядке, пустой «Без раздела» не переносится).
 * Блоки копируются со всем содержимым (слайды, вопросы, карточки, термины и
 * связи) через тот же манифест, что у экспорта; файлы не дублируются —
 * ссылки ведут на те же записи File. Превышение лимитов импорта — 400 без
 * частичной записи: всё создаётся одной транзакцией.
 */
export async function duplicateCourse(req, res) {
  const course = await prisma.course.findUnique({
    where: { id: req.params.id },
    select: {
      ...COURSE_EXPORT_SELECT,
      sections: {
        orderBy: SECTION_ORDER,
        select: { id: true, title: true, description: true, coverImage: true, order: true, system: true },
      },
      blocks: {
        orderBy: { order: 'asc' },
        select: { ...COURSE_EXPORT_SELECT.blocks.select, sectionId: true },
      },
    },
  });

  if (!course) return notFound(res);

  const blocks = course.blocks.map((block) => {
    const manifest = buildBlockManifest(block, keepFiles);

    // Старый блок глоссария без разделов: плоский список становится «Раздел 1»,
    // иначе createBlockRecord не перенёс бы термины.
    if (block.type === 'glossary' && !manifest.glossarySections && (manifest.terms?.length ?? 0) > 0) {
      manifest.glossarySections = [{ title: 'Раздел 1', terms: manifest.terms }];
    }

    return manifest;
  });

  const counts = countBlocks(blocks);

  for (const [key, limit] of Object.entries(ARCHIVE_LIMITS)) {
    const label = LIMIT_LABELS[key];
    if (!label || counts[key] === undefined) continue;

    if (counts[key] > limit) {
      return res.status(400).json({ message: `${label}: в копии больше ${limit} — дублирование отменено` });
    }
  }

  const order = await getNextOrder(prisma.course);
  const title = `${course.title} (копия)`.slice(0, 200);
  const blockSectionIds = course.blocks.map((block) => block.sectionId);

  const created = await prisma.$transaction(
    async (tx) => {
      const copy = await tx.course.create({
        data: { title, description: course.description, order },
        select: { id: true },
      });

      // Разделы копируются в том же порядке, блоки остаются в своих разделах.
      // Пустой служебный «Без раздела» в копию не переносится.
      const usedSectionIds = new Set(blockSectionIds.filter(Boolean));
      const sectionIdMap = new Map();

      for (const section of course.sections) {
        if (section.system && !usedSectionIds.has(section.id)) continue;

        const createdSection = await tx.section.create({
          data: {
            courseId: copy.id,
            title: section.title,
            description: section.description,
            coverImage: section.coverImage,
            order: section.order,
            system: section.system,
          },
          select: { id: true },
        });

        sectionIdMap.set(section.id, createdSection.id);
      }

      // Блок без раздела (сирота) в копии попадает в «Без раздела».
      let orphanId = null;
      const targetSection = async (oldSectionId) => {
        if (oldSectionId && sectionIdMap.has(oldSectionId)) return sectionIdMap.get(oldSectionId);
        if (!orphanId) orphanId = (await ensureOrphanSection(tx, copy.id)).id;
        return orphanId;
      };

      const nextOrder = new Map();

      for (const [index, manifest] of blocks.entries()) {
        const sectionId = await targetSection(blockSectionIds[index]);
        const blockOrder = nextOrder.get(sectionId) ?? 0;
        nextOrder.set(sectionId, blockOrder + 1);

        await createBlockRecord(tx, copy.id, manifest, blockOrder, new Map(), sectionId);
      }

      return tx.course.findUnique({ where: { id: copy.id }, select: COURSE_LIST_SELECT });
    },
    { maxWait: 5000, timeout: 30000 },
  );

  res.locals.audit = { entityId: created.id };
  return res.status(201).json({ course: toCourse(created) });
}

/** PUT /api/courses/reorder  body: { orderedIds: string[] } */
export async function reorderCourses(req, res) {
  const { orderedIds } = req.body;

  const existing = await prisma.course.findMany({ select: { id: true } });
  const existingIds = new Set(existing.map((course) => course.id));
  const unknownIds = orderedIds.filter((id) => !existingIds.has(id));

  if (unknownIds.length > 0) {
    return res.status(400).json({ message: 'Неизвестные id курсов', unknownIds });
  }

  const orderError = validateOrder(orderedIds, existingIds, 'курсов');
  if (orderError) return res.status(400).json(orderError);

  await reorderItems(prisma.course, orderedIds);

  const courses = await prisma.course.findMany({
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: COURSE_LIST_SELECT,
  });

  res.locals.audit = { entityId: null };
  return res.json({ courses: courses.map(toCourse) });
}
