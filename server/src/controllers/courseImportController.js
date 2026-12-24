/**
 * Импорт курса из ZIP-архива (Шаг 13).
 *
 * Порядок (алгоритм 2.14):
 * 1. multer принимает архив в память (на диск ничего не пишем);
 * 2. `readCourseArchive` проверяет и нормализует весь архив;
 * 3. картинки и аудио сохраняются на диск под новыми именами;
 * 4. курс, блоки и содержимое создаются одной транзакцией, ссылки на файлы
 *    (`fileId` и `/uploads/...`) заменяются на новые;
 * 5. при любой ошибке транзакция откатывается, а записанные файлы удаляются.
 *
 * Аудио (ТЗ «Аудио», этап 8): файлы пишутся своим расширением (`MIME_EXT`),
 * ссылки заменяются так же, как у картинок, в том числе в телах карточек.
 */
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import prisma from '../config/prisma.js';
import { AUDIO_MAX_ARCHIVE_SIZE, readCourseArchive } from '../utils/courseArchive.js';
import { countAudioFragments } from '../utils/courseExport.js';
import { CURRENT_DATA_VERSION } from '../utils/content.js';
import { getNextOrder } from '../utils/order.js';
import {
  MIME_EXT,
  UPLOADS_DIR,
  ensureUploadsDir,
  publicFileUrl,
  removeUploadedFile,
  uniqueUploadFilename,
} from '../utils/uploads.js';

// Архив принимается с запасом до лимита «с аудио»: точный лимит (50 МБ без
// аудио, 250 МБ с аудио) проверяет readCourseArchive по манифесту и называет
// его в сообщении об ошибке.
const MAX_ARCHIVE_MB = AUDIO_MAX_ARCHIVE_SIZE / (1024 * 1024);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AUDIO_MAX_ARCHIVE_SIZE, files: 1 },
});

const COURSE_SELECT = {
  id: true,
  title: true,
  description: true,
  order: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { blocks: true } },
};

const toCourse = (course) => {
  const { _count, ...rest } = course;
  return { ...rest, blocksCount: _count?.blocks ?? 0 };
};

/** Приём ZIP-архива (поле `file`) с понятными ошибками валидации. */
export function uploadCourseArchive(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();

    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ message: `Архив больше ${MAX_ARCHIVE_MB} МБ` });
    }

    if (error instanceof multer.MulterError) {
      return res.status(400).json({ message: `Ошибка загрузки: ${error.message}` });
    }

    return next(error);
  });
}

/** Ссылка на файл (картинка, аудио) → новые id и адрес (по старому fileId или старому url). */
function remapFileData(data, fileIds) {
  const byId = data?.fileId ? fileIds.get(data.fileId) : null;
  const byUrl = !byId && typeof data?.url === 'string' ? fileIds.get(data.url) : null;
  const target = byId ?? byUrl;

  return target ? { ...data, fileId: target.id, url: target.path } : data;
}

/**
 * Тело карточки (памятка, глоссарий): аудиофрагменты переезжают на новые
 * файлы архива, внешние ссылки и остальные фрагменты остаются как были.
 */
function remapBodyAudio(body, fileIds) {
  if (!Array.isArray(body?.contents)) return body;

  return {
    ...body,
    contents: body.contents.map((fragment) =>
      fragment?.type === 'audio' ? { ...fragment, data: remapFileData(fragment.data, fileIds) } : fragment,
    ),
  };
}

/**
 * Данные фрагмента слайда: картинка и аудио переезжают на новые файлы архива,
 * а содержимое карточки (включая вложенную, п. 3.3 ТЗ «Карточка») обходится
 * рекурсивно — файлы внутри карточек тоже получают новые ссылки.
 */
function remapSlideData(content, fileIds) {
  if (content?.type === 'image' || content?.type === 'audio') {
    return remapFileData(content.data, fileIds);
  }

  if (content?.type === 'card' && Array.isArray(content.data?.contents)) {
    return {
      ...content.data,
      contents: content.data.contents.map((child) => ({
        ...child,
        data: remapSlideData(child, fileIds),
      })),
    };
  }

  return content?.data;
}

/** Обложка блока: путь /uploads/... тоже переезжает на новый файл. */
function remapCover(coverImage, fileIds) {
  if (!coverImage) return null;

  const target = fileIds.get(coverImage);
  return target ? target.path : coverImage;
}

const optionsCreate = (options) =>
  options.map((option, index) => ({
    text: option.text,
    isCorrect: option.isCorrect,
    order: index,
    branchAction: option.branchAction === 'finish' ? 'finish' : 'next',
    branchNextId: null,
    finishComment: option.finishComment ?? null,
  }));

const pairsCreate = (pairs) =>
  pairs.map((pair, index) => ({ left: pair.left, right: pair.right, order: index }));

/**
 * Блок и всё его содержимое; порядок — по индексам массивов из архива.
 * Экспортируется для импорта и дублирования одного блока (blockTransferController).
 */
export async function createBlockRecord(tx, courseId, block, order, fileIds) {
  const created = await tx.block.create({
    data: {
      courseId,
      type: block.type,
      title: block.title,
      description: block.description,
      coverImage: remapCover(block.coverImage, fileIds),
      order,
    },
    select: { id: true },
  });

  if (block.type === 'theory') {
    for (const [slideIndex, slide] of block.slides.entries()) {
      const createdSlide = await tx.theorySlide.create({
        data: {
          blockId: created.id,
          title: slide.title,
          titleFill: slide.titleFill ?? null,
          titleBorder: slide.titleBorder ?? null,
          order: slideIndex,
        },
        select: { id: true },
      });

      if (slide.contents.length === 0) continue;

      await tx.theoryContent.createMany({
        data: slide.contents.map((content, index) => ({
          slideId: createdSlide.id,
          type: content.type,
          data: remapSlideData(content, fileIds),
          dataVersion: CURRENT_DATA_VERSION,
          width: content.width,
          order: index,
        })),
      });
    }
  }

  if (block.type === 'test') {
    const groupIds = [];

    for (const [groupIndex, group] of block.groups.entries()) {
      const createdGroup = await tx.testGroup.create({
        data: { blockId: created.id, name: group.name, order: groupIndex },
        select: { id: true },
      });
      groupIds.push(createdGroup.id);
    }

    const branching = Boolean(block.settings?.branching);
    const sectionIds = [];

    // В ветвлении разделы не используются: из архива они игнорируются.
    if (!branching) {
      for (const [sectionIndex, section] of block.sections.entries()) {
        const createdSection = await tx.testSection.create({
          data: {
            blockId: created.id,
            title: section.title,
            result: section.result ?? null,
            order: sectionIndex,
          },
          select: { id: true },
        });
        sectionIds.push(createdSection.id);
      }
    }

    if (block.settings) {
      await tx.testSettings.create({
        data: {
          blockId: created.id,
          // В ветвлении порядок задаёт схема — перемешивание выключено.
          shuffleQuestions: !branching && Boolean(block.settings.shuffleQuestions),
          shuffleOptions: !branching && Boolean(block.settings.shuffleOptions),
          branching,
          // В ветвлении общего итога теста нет — итог задаётся у варианта.
          result: branching ? null : (block.settings.result ?? null),
        },
      });
    }

    const questionIds = [];
    const pendingTransitions = [];

    for (const [questionIndex, question] of block.questions.entries()) {
      const data =
        question.type === 'card'
          ? {
              ...question.data,
              ...(question.data.frontImage
                ? { frontImage: remapCover(question.data.frontImage, fileIds) }
                : {}),
              ...(question.data.backImage
                ? { backImage: remapCover(question.data.backImage, fileIds) }
                : {}),
            }
          : question.data;

      const createdQuestion = await tx.testQuestion.create({
        data: {
          blockId: created.id,
          groupId: question.groupIndex === null ? null : groupIds[question.groupIndex],
          sectionId: branching || question.sectionIndex === null ? null : (sectionIds[question.sectionIndex] ?? null),
          order: questionIndex,
          type: question.type,
          data,
          explanation: question.explanation,
          options:
            question.options.length > 0 ? { create: optionsCreate(question.options) } : undefined,
          pairs: question.pairs.length > 0 ? { create: pairsCreate(question.pairs) } : undefined,
        },
        select: {
          id: true,
          options: { select: { id: true }, orderBy: { order: 'asc' } },
        },
      });

      questionIds.push(createdQuestion.id);
      pendingTransitions.push({ source: question.options, created: createdQuestion.options });
    }

    // Переходы вариантов ссылаются на id вопросов — они известны только после
    // создания всех вопросов блока, поэтому второй проход.
    for (const { source, created: createdOptions } of pendingTransitions) {
      for (const [optionIndex, option] of source.entries()) {
        if (option.branchAction !== 'next' || option.branchNextIndex === null || option.branchNextIndex === undefined) {
          continue;
        }

        const targetId = questionIds[option.branchNextIndex];
        const createdOption = createdOptions[optionIndex];
        if (!targetId || !createdOption) continue;

        await tx.testOption.update({
          where: { id: createdOption.id },
          data: { branchNextId: targetId },
        });
      }
    }
  }

  if (block.type === 'memo' && block.memoSlides.length > 0) {
    for (const [slideIndex, slide] of block.memoSlides.entries()) {
      await tx.memoSlide.create({
        data: {
          blockId: created.id,
          title: slide.title,
          titleFill: slide.titleFill ?? null,
          titleBorder: slide.titleBorder ?? null,
          order: slideIndex,
          cells: {
            create: slide.cells.map((cell, cellIndex) => ({
              blockId: created.id,
              title: cell.title,
              titleDoc: cell.titleDoc ?? null,
              titleFill: cell.titleFill ?? null,
              titleBorder: cell.titleBorder ?? null,
              border: cell.border ?? null,
              body: remapBodyAudio(cell.body, fileIds),
              order: cellIndex,
            })),
          },
        },
      });
    }
  }

  if (block.type === 'glossary' && block.glossarySections.length > 0) {
    // Разделы идут в порядке файла; в старом архиве (только плоский список
    // терминов) валидатор уже собрал из него один раздел «Раздел 1».
    const createdTerms = [];

    for (const [sectionIndex, section] of block.glossarySections.entries()) {
      const createdSection = await tx.glossarySection.create({
        data: {
          blockId: created.id,
          title: section.title || `Раздел ${sectionIndex + 1}`,
          order: sectionIndex,
        },
        select: { id: true },
      });

      await tx.glossaryTerm.createMany({
        data: section.terms.map((term, termIndex) => ({
          blockId: created.id,
          sectionId: createdSection.id,
          term: term.term,
          titleDoc: term.titleDoc ?? null,
          titleFill: term.titleFill ?? null,
          titleBorder: term.titleBorder ?? null,
          border: term.border ?? null,
          definition: remapBodyAudio(term.definition, fileIds),
          order: termIndex,
        })),
      });

      // Номера терминов блока идут в порядке файла: раздел за разделом.
      const rows = await tx.glossaryTerm.findMany({
        where: { sectionId: createdSection.id },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });

      createdTerms.push(...rows.map((row) => row.id));
    }

    // Связи терминов хранятся id терминов: в архиве — их номера в блоке (как
    // переходы вопросов теста), поэтому второй проход после создания терминов.
    const flat = block.glossarySections.flatMap((section) => section.terms);

    for (const [termIndex, term] of flat.entries()) {
      const related = [...new Set(term.relatedIndexes ?? [])]
        .map((index) => createdTerms[index])
        .filter((id) => id && id !== createdTerms[termIndex]);

      if (related.length === 0) continue;

      await tx.glossaryTerm.update({
        where: { id: createdTerms[termIndex] },
        data: { related },
      });
    }
  }

  return created;
}

/** Счётчики для ответа клиенту и подсказки в интерфейсе. */
function collectStats(blocks, files) {
  const stats = {
    blocks: 0,
    slides: 0,
    contents: 0,
    groups: 0,
    sections: 0,
    questions: 0,
    memoSlides: 0,
    memoCells: 0,
    terms: 0,
  };

  for (const block of blocks) {
    stats.blocks += 1;
    stats.slides += block.slides.length;
    stats.contents += block.slides.reduce((sum, slide) => sum + slide.contents.length, 0);
    stats.groups += block.groups.length;
    stats.sections += block.sections.length;
    stats.questions += block.questions.length;
    stats.memoSlides += block.memoSlides.length;
    stats.memoCells += block.memoSlides.reduce((sum, slide) => sum + slide.cells.length, 0);
    stats.terms += block.terms.length;
  }

  // files — все файлы архива (картинки и аудио), audio — только аудиофрагменты
  // (отдельный счётчик, ТЗ «Аудио», п. 8.2).
  return { ...stats, files: files.length, audio: countAudioFragments(blocks) };
}


/** POST /api/courses/import — multipart, поле `file` (ZIP) */
export async function importCourse(req, res) {
  const parsed = readCourseArchive(req.file?.buffer);
  if (!parsed.ok) {
    return res.status(400).json({ message: parsed.message, errors: parsed.errors });
  }

  const { course: courseData, blocks, files } = parsed.archive;
  const written = [];

  try {
    ensureUploadsDir();

    // Файлы пишем до транзакции: имена и адреса нужны для замены ссылок.
    // Расширение — по MIME (у аудио своё: .mp3, .ogg, .flac…).
    const stored = files.map((file) => {
      const filename = uniqueUploadFilename(MIME_EXT[file.mimeType]);
      fs.writeFileSync(path.join(UPLOADS_DIR, filename), file.buffer);
      written.push(filename);

      return { ...file, filename, publicPath: publicFileUrl(filename) };
    });

    const order = await getNextOrder(prisma.course);
    const stats = collectStats(blocks, stored);

    const course = await prisma.$transaction(
      async (tx) => {
        const fileIds = new Map();

        for (const file of stored) {
          const record = await tx.file.create({
            data: {
              path: file.publicPath,
              mimeType: file.mimeType,
              size: file.size,
              uploadedBy: req.user?.id ?? null,
            },
            select: { id: true, path: true },
          });

          for (const key of file.keys) fileIds.set(key, record);
        }

        const created = await tx.course.create({
          data: { title: courseData.title, description: courseData.description, order },
          select: { id: true },
        });

        for (const [index, block] of blocks.entries()) {
          await createBlockRecord(tx, created.id, block, index, fileIds);
        }

        return tx.course.findUnique({ where: { id: created.id }, select: COURSE_SELECT });
      },
      { maxWait: 5000, timeout: 30000 },
    );

    res.locals.audit = { entityId: course.id };
    return res.status(201).json({ course: toCourse(course), stats });
  } catch (error) {
    // Транзакция откатилась — убираем уже записанные файлы, чтобы не копить мусор.
    for (const filename of written) removeUploadedFile(filename);
    throw error;
  }
}

