import prisma from '../config/prisma.js';
import { ARCHIVE_LIMITS } from '../utils/courseArchive.js';
import { COURSE_EXPORT_SELECT, buildBlockManifest } from '../utils/courseExport.js';
import { getNextOrder, reorderItems, validateOrder } from '../utils/order.js';
import { COURSE_LINK_SELECT, toLinkMap } from '../utils/linkMap.js';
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

/** GET /api/courses/:id */
export async function getCourse(req, res) {
  const course = await prisma.course.findUnique({
    where: { id: req.params.id },
    select: {
      ...COURSE_LIST_SELECT,
      blocks: { orderBy: { order: 'asc' }, select: BLOCK_PREVIEW_SELECT },
    },
  });

  if (!course) return notFound(res);

  return res.json({ course: toCourse(course) });
}

/**
 * GET /api/courses/:id/links — карта курса для внутренних ссылок (Правка 6).
 * Только подписи и id: блоки, слайды, вопросы, ячейки памятки и термины.
 * Доступна любому авторизованному пользователю, ответ не кешируется.
 */
export async function getCourseLinks(req, res) {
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
  memoSlides: 'Слайды памятки',
  memoCells: 'Карточки памятки',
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
    memoSlides: 0,
    memoCells: 0,
    terms: 0,
    glossarySections: 0,
  };

  for (const block of blocks) {
    counts.groups += block.groups?.length ?? 0;
    counts.sections += block.sections?.length ?? 0;
    counts.slides += block.slides?.length ?? 0;
    counts.contents += (block.slides ?? []).reduce((sum, slide) => sum + slide.contents.length, 0);
    counts.questions += block.questions?.length ?? 0;
    counts.memoSlides += block.memoSlides?.length ?? 0;
    counts.memoCells += (block.memoSlides ?? []).reduce((sum, slide) => sum + slide.cells.length, 0);
    counts.glossarySections += block.glossarySections?.length ?? 0;
    counts.terms += (block.glossarySections ?? []).reduce((sum, section) => sum + section.terms.length, 0);
  }

  return counts;
}

/**
 * POST /api/courses/:id/duplicate — копия курса в конце списка.
 * Блоки копируются со всем содержимым (слайды, вопросы, карточки, термины и
 * связи) через тот же манифест, что у экспорта; файлы не дублируются —
 * ссылки ведут на те же записи File. Превышение лимитов импорта — 400 без
 * частичной записи: всё создаётся одной транзакцией.
 */
export async function duplicateCourse(req, res) {
  const course = await prisma.course.findUnique({
    where: { id: req.params.id },
    select: COURSE_EXPORT_SELECT,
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

  const created = await prisma.$transaction(
    async (tx) => {
      const copy = await tx.course.create({
        data: { title, description: course.description, order },
        select: { id: true },
      });

      for (const [index, manifest] of blocks.entries()) {
        await createBlockRecord(tx, copy.id, manifest, index, new Map());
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
