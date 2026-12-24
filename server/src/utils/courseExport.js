/**
 * Экспорт курса в ZIP-архив (Шаг 14) — операция, обратная импорту Шага 13.
 *
 * Архив получается ровно в том формате, который читает `readCourseArchive`:
 *
 *   course.zip
 *   ├── course.json
 *   └── files/<имя>
 *
 * Поэтому экспорт → импорт даёт эквивалентный курс, а `course.json` из архива
 * проходит тот же валидатор, что и пользовательский импорт (это проверяет
 * smoke-step14). Порядок сущностей задаётся массивами (orderBy в запросе),
 * `order` в манифест не попадает; у вопросов вместо `groupId` — `groupIndex`.
 *
 * Картинки и аудио берутся из server/uploads и попадают в архив под своим
 * именем; ссылки в манифесте (fileId и /uploads/...) — исходные, их заменяет импорт.
 * Если файл из БД отсутствует на диске, архив собрать нельзя: импорт такого
 * архива вернул бы 400, поэтому экспорт честно отвечает 409.
 *
 * Аудио (ТЗ «Аудио», этап 8) ведёт себя как картинка, но со своими лимитами:
 * файл до 200 МБ, отдельный счётчик `ARCHIVE_LIMITS.audio` (200) и `stats.audio`,
 * а архив с аудио может быть больше (250 МБ / 600 МБ распакованного).
 */
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  ARCHIVE_FORMAT,
  ARCHIVE_LIMITS,
  ARCHIVE_VERSION,
  AUDIO_MAX_ARCHIVE_SIZE,
  AUDIO_MAX_UNPACKED_SIZE,
  MAX_ARCHIVE_SIZE,
  MAX_UNPACKED_SIZE,
} from './courseArchive.js';
import { AUDIO_MIME_EXT, MAX_AUDIO_SIZE, MAX_IMAGE_SIZE, UPLOADS_DIR } from './uploads.js';
import { CURRENT_DATA_VERSION, normalizeContentData, wrapContentsInCard } from './content.js';

const MB = 1024 * 1024;

/** Ошибка экспорта: 409 — состояние данных мешает собрать корректный архив. */
const fail = (message) => ({ ok: false, status: 409, message });

/** Курс целиком, в порядке отображения (orderBy у всех коллекций). */
export const COURSE_EXPORT_SELECT = {
  id: true,
  title: true,
  description: true,
  blocks: {
    orderBy: { order: 'asc' },
    select: {
      id: true,
      type: true,
      title: true,
      description: true,
      coverImage: true,
      slides: {
        orderBy: { order: 'asc' },
        select: {
          title: true,
          titleFill: true,
          titleBorder: true,
          contents: {
            orderBy: { order: 'asc' },
            select: { type: true, data: true, dataVersion: true, width: true },
          },
        },
      },
      groups: { orderBy: { order: 'asc' }, select: { id: true, name: true } },
      sections: { orderBy: { order: 'asc' }, select: { id: true, title: true, result: true } },
      testSettings: {
        select: { shuffleQuestions: true, shuffleOptions: true, branching: true, result: true },
      },
      questions: {
        orderBy: { order: 'asc' },
        select: {
          id: true,
          type: true,
          data: true,
          explanation: true,
          groupId: true,
          sectionId: true,
          options: {
            orderBy: { order: 'asc' },
            select: { text: true, isCorrect: true, branchNextId: true, branchAction: true, finishComment: true },
          },
          pairs: { orderBy: { order: 'asc' }, select: { left: true, right: true } },
        },
      },
      memoSlides: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          title: true,
          titleFill: true,
          titleBorder: true,
          cells: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { title: true, titleDoc: true, titleFill: true, titleBorder: true, border: true, body: true },
          },
        },
      },
      terms: { select: { term: true, definition: true } },
      // Глоссарий с разделами: раздел → термины (со связями и форматированным заголовком).
      glossarySections: {
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          title: true,
          terms: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              term: true,
              titleDoc: true,
              titleFill: true,
              titleBorder: true,
              border: true,
              definition: true,
              related: true,
            },
          },
        },
      },
    },
  },
};

const isUploadPath = (value) => typeof value === 'string' && value.startsWith('/uploads/');

/**
 * Обход фрагментов слайда с заходом во вложенные карточки (data.contents, ТЗ
 * «Карточка»): картинки и аудио внутри карточки тоже едут в архив и считаются
 * в лимитах, поэтому обход один для экспорта, импорта и импорта блока.
 */
export function forEachContent(contents, visit) {
  for (const item of Array.isArray(contents) ? contents : []) {
    if (!item || typeof item !== 'object') continue;

    visit(item);

    if (item.type === 'card') forEachContent(item.data?.contents, visit);
  }
}

/**
 * Ссылки на файлы в курсе: id файлов и пути /uploads/... (контент, обложки,
 * аудио в телах карточек памятки и глоссария). Контроллер по ним достаёт
 * записи File из БД.
 */
export function collectFileRefs(course) {
  const ids = new Set();
  const paths = new Set();

  const addImage = (data) => {
    if (typeof data?.fileId === 'string' && data.fileId) ids.add(data.fileId);

    const url = typeof data?.url === 'string' ? data.url.trim() : '';
    if (isUploadPath(url)) paths.add(url);
  };

  /** Аудиофрагменты тела карточки (памятка, глоссарий). */
  const addBodyFiles = (body) => {
    for (const fragment of body?.contents ?? []) {
      if (fragment?.type === 'audio') addImage(fragment.data);
    }
  };

  for (const block of course.blocks ?? []) {
    if (isUploadPath(block.coverImage)) paths.add(block.coverImage);

    for (const slide of block.slides ?? []) {
      // Карточка (п. 3.3 ТЗ «Карточка»): файлы вложенных фрагментов тоже в архив
      forEachContent(slide.contents, (content) => {
        if (content.type === 'image' || content.type === 'audio') addImage(content.data);
      });
    }

    // Аудио в телах карточек: запись тоже едет в архив (ТЗ «Аудио», п. 8.1).
    for (const slide of block.memoSlides ?? []) {
      for (const cell of slide.cells ?? []) addBodyFiles(cell?.body);
    }

    for (const section of block.glossarySections ?? []) {
      for (const term of section.terms ?? []) addBodyFiles(term?.definition);
    }

    for (const term of block.terms ?? []) addBodyFiles(term?.definition);

    // Карточки теста: изображения сторон хранятся ссылками /uploads/...
    for (const question of block.questions ?? []) {
      if (question.type !== 'card') continue;
      for (const key of ['frontImage', 'backImage']) {
        const url = typeof question.data?.[key] === 'string' ? question.data[key].trim() : '';
        if (isUploadPath(url)) paths.add(url);
      }
    }
  }

  return { ids, paths };
}

/**
 * Сколько в курсе аудиофрагментов: слайды теории, карточки памятки, термины
 * глоссария. Один и тот же счётчик нужен экспорту (лимит и `stats.audio`) и
 * импорту (ответ клиенту), поэтому функция живёт здесь.
 */
export function countAudioFragments(blocks = []) {
  const fromBody = (body) => (body?.contents ?? []).filter((fragment) => fragment?.type === 'audio').length;

  let count = 0;

  for (const block of blocks) {
    for (const slide of block.slides ?? []) {
      // Аудио внутри карточки считается наравне с аудио слайда
      forEachContent(slide.contents, (content) => {
        if (content?.type === 'audio') count += 1;
      });
    }

    for (const slide of block.memoSlides ?? []) {
      for (const cell of slide.cells ?? []) count += fromBody(cell?.body);
    }

    // У глоссария термины лежат в разделах; плоский список — старые данные.
    const terms = (block.glossarySections ?? []).flatMap((section) => section.terms ?? []);
    for (const term of terms.length > 0 ? terms : block.terms ?? []) count += fromBody(term?.definition);
  }

  return count;
}

/**
 * Тело карточки (памятка, глоссарий): аудиофрагменты получают ссылки на файлы
 * архива, остальные фрагменты едут как есть.
 */
function resolveBodyAudio(body, resolveFile) {
  if (!Array.isArray(body?.contents)) return body;

  return {
    ...body,
    contents: body.contents.map((fragment) => {
      if (fragment?.type !== 'audio') return fragment;
      const resolved = resolveFile(fragment.data);
      return resolved ? { ...fragment, data: resolved.data } : fragment;
    }),
  };
}

/** Имя файла внутри архива: только безопасные символы, без коллизий. */
function archiveFileName(originalName, taken) {
  const base = String(originalName ?? '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^[._]+/, '')
    .slice(-80);
  const safe = base || 'image';
  const ext = path.extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;

  let name = safe;
  let index = 1;
  while (taken.has(name)) {
    name = `${stem}-${index}${ext}`;
    index += 1;
  }

  taken.add(name);
  return name;
}

/** Читаемое имя для скачивания: без запрещённых в файловой системе символов. */
export function downloadFileName(title) {
  const clean = String(title ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  return `${clean || 'course'}.zip`;
}

/** ASCII-имя для заголовка Content-Disposition (кириллица уходит в filename*). */
function asciiFileName(title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

  return `${slug || 'course'}.zip`;
}

/**
 * Данные фрагмента в манифесте: картинка и аудио кладут файл в архив, карточка
 * сериализуется вместе с вложенными фрагментами (в них тоже бывают файлы).
 */
function serializeContentData(content, resolveFile) {
  if (content?.type === 'image' || content?.type === 'audio') {
    const resolved = resolveFile(content.data);
    return resolved ? resolved.data : content.data;
  }

  if (content?.type !== 'card' || !Array.isArray(content.data?.contents)) return content.data;

  return {
    ...content.data,
    contents: content.data.contents.map((child) => ({
      ...child,
      data: serializeContentData(child, resolveFile),
    })),
  };
}

/** Фрагмент слайда в манифесте: тип, ширина (кроме 100 %), data и dataVersion. */
function serializeContent(content, resolveFile) {
  return {
    type: content.type,
    ...(content.width && content.width !== 100 ? { width: content.width } : {}),
    ...(content.dataVersion ? { dataVersion: content.dataVersion } : {}),
    data: serializeContentData(content, resolveFile),
  };
}

/**
 * Карточка по умолчанию вокруг фрагментов старого слайда в манифесте. Такая
 * карточка не лежит в БД, поэтому её data прогоняется через те же правила, что
 * и при импорте (normalizeContentData): вложенные фрагменты получают значения по
 * умолчанию, как у карточки из БД. Экспорт → импорт → экспорт тогда совпадают.
 */
function wrappedCard(card) {
  const normalized = normalizeContentData('card', card.data);

  return {
    type: 'card',
    dataVersion: CURRENT_DATA_VERSION,
    data: normalized.ok ? normalized.data : card.data,
  };
}

/**
 * Манифест одного блока: общие поля + содержимое, допустимое для его типа.
 * resolveFile(data, url?) — как картинку или аудио положить в архив; функция
 * экспорта одного блока (blockTransferController) передаёт заглушку «файл уже
 * на сервере».
 */
export function buildBlockManifest(block, resolveFile) {
  const result = { type: block.type, title: block.title };

  if (block.description) result.description = block.description;

  if (block.coverImage) {
    const cover = isUploadPath(block.coverImage) ? resolveFile(null, block.coverImage) : null;
    result.coverImage = cover?.file ? cover.file.path : block.coverImage;
  }

  if (block.type === 'theory') {
    result.slides = block.slides.map((slide) => {
      const serialized = slide.contents.map((content) => serializeContent(content, resolveFile));
      // Карточки едут как фрагменты с data.contents; старый слайд без карточек
      // оборачивается в одну карточку без названия (п. 3.3 и 6 ТЗ «Карточка»),
      // поэтому экспорт, дублирование блока и импорт дают одинаковый манифест.
      const wrapped = wrapContentsInCard(serialized);

      return {
        ...(slide.title ? { title: slide.title } : {}),
        ...(slide.titleFill ? { titleFill: slide.titleFill } : {}),
        ...(slide.titleBorder ? { titleBorder: slide.titleBorder } : {}),
        // Обёртка собирается здесь, а не берётся из БД, поэтому её поля — как
        // у карточки из БД: ширина 100 % не пишется, dataVersion текущая, а
        // вложенные фрагменты нормализованы. Иначе экспорт → импорт → экспорт
        // давал бы разные манифесты.
        contents: wrapped !== serialized && wrapped.length > 0 ? [wrappedCard(wrapped[0])] : wrapped,
      };
    });
  }

  if (block.type === 'test') {
    const settings = block.testSettings;
    const branching = Boolean(settings?.branching);
    const groupIndexes = new Map(block.groups.map((group, index) => [group.id, index]));
    // В ветвлении разделов нет — порядок задаёт схема переходов.
    const sections = branching ? [] : (block.sections ?? []);
    const sectionIndexes = new Map(sections.map((section, index) => [section.id, index]));
    // Переходы вариантов хранятся как индекс вопроса в блоке (как группы).
    const questionIndexes = new Map(block.questions.map((question, index) => [question.id, index]));

    result.groups = block.groups.map((group) => ({ name: group.name }));

    if (sections.length > 0) {
      result.sections = sections.map((section) => ({
        title: section.title,
        ...(section.result ? { result: section.result } : {}),
      }));
    }

    if (settings) {
      const serialized = {
        shuffleQuestions: Boolean(settings.shuffleQuestions),
        shuffleOptions: Boolean(settings.shuffleOptions),
        branching: Boolean(settings.branching),
        // В ветвлении общего итога теста нет — в архив он не едет.
        ...(settings.result && !branching ? { result: settings.result } : {}),
      };

      if (serialized.shuffleQuestions || serialized.shuffleOptions || serialized.branching || serialized.result) {
        result.settings = serialized;
      }
    }

    result.questions = block.questions.map((question) => {
      const data = { ...question.data };

      // Изображения сторон карточки лежат в архиве рядом с остальными файлами.
      if (question.type === 'card') {
        for (const key of ['frontImage', 'backImage']) {
          if (!isUploadPath(data[key])) continue;
          const resolved = resolveFile(null, data[key]);
          data[key] = resolved?.file ? resolved.file.path : data[key];
        }
      }

      const item = { type: question.type, data };

      if (question.explanation) item.explanation = question.explanation;
      if (question.options.length > 0) {
        item.options = question.options.map(({ text, isCorrect, branchAction, branchNextId, finishComment }) => {
          const option = { text, isCorrect };

          // Итог варианта (ветвление) храним в архиве всегда: при смене перехода
          // в импортированном курсе текст не потеряется.
          if (finishComment) option.finishComment = finishComment;

          if (branchAction === 'finish') {
            option.branchAction = 'finish';
            return option;
          }

          const index = branchNextId ? questionIndexes.get(branchNextId) : undefined;
          if (index !== undefined) {
            option.branchAction = 'next';
            option.branchNextIndex = index;
          }

          return option;
        });
      }
      if (question.pairs.length > 0) {
        item.pairs = question.pairs.map(({ left, right }) => ({ left, right }));
      }

      const groupIndex = question.groupId ? groupIndexes.get(question.groupId) : undefined;
      if (groupIndex !== undefined) item.groupIndex = groupIndex;

      const sectionIndex = question.sectionId ? sectionIndexes.get(question.sectionId) : undefined;
      if (sectionIndex !== undefined) item.sectionIndex = sectionIndex;

      return item;
    });
  }

  if (block.type === 'memo') {
    result.memoSlides = block.memoSlides.map((slide) => ({
      title: slide.title,
      ...(slide.titleFill ? { titleFill: slide.titleFill } : {}),
      ...(slide.titleBorder ? { titleBorder: slide.titleBorder } : {}),
      cells: slide.cells.map((cell) => ({
        title: cell.title,
        ...(cell.titleDoc ? { titleDoc: cell.titleDoc } : {}),
        ...(cell.titleFill ? { titleFill: cell.titleFill } : {}),
        ...(cell.titleBorder ? { titleBorder: cell.titleBorder } : {}),
        ...(cell.border ? { border: cell.border } : {}),
        body: resolveBodyAudio(cell.body, resolveFile),
      })),
    }));
  }

  if (block.type === 'glossary') {
    const sections = block.glossarySections ?? [];
    const flat = sections.flatMap((section) => section.terms);
    // Связи терминов в архиве — номера терминов блока (как переходы вопросов теста).
    const termIndexes = new Map(flat.map((term, index) => [term.id, index]));

    if (sections.length > 0) {
      result.glossarySections = sections.map((section) => ({
        title: section.title,
        terms: section.terms.map((term) => {
          const item = { term: term.term, definition: resolveBodyAudio(term.definition, resolveFile) };

          if (term.titleDoc) item.titleDoc = term.titleDoc;
          if (term.titleFill) item.titleFill = term.titleFill;
          if (term.titleBorder) item.titleBorder = term.titleBorder;
          if (term.border) item.border = term.border;

          const related = (term.related ?? [])
            .map((id) => termIndexes.get(id))
            .filter((index) => index !== undefined);

          if (related.length > 0) item.relatedIndexes = [...new Set(related)];

          return item;
        }),
      }));
    }

    // Плоский список терминов остаётся в архиве: его читают старые версии
    // и импорт блока, а порядок совпадает с порядком разделов.
    result.terms = (flat.length > 0 ? flat : block.terms ?? []).map((term) => ({
      term: term.term,
      definition: resolveBodyAudio(term.definition, resolveFile),
    }));
  }

  return result;
}

/**
 * Собирает ZIP-архив курса.
 * course — результат запроса с COURSE_EXPORT_SELECT, files — записи File,
 * найденные по ссылкам из collectFileRefs.
 * Возвращает { ok, buffer, manifest, filename, downloadName, stats } |
 * { ok: false, status, message } — без записи в БД.
 */
export function buildCourseArchive(course, files = []) {
  const filesById = new Map(files.map((file) => [file.id, file]));
  const filesByPath = new Map(files.map((file) => [file.path, file]));
  const taken = new Set();
  const used = new Map();

  /** Кладёт файл в архив (один раз). */
  function addFile(file) {
    if (used.has(file.id)) return;

    const diskName = path.basename(file.path);
    let buffer;

    try {
      buffer = fs.readFileSync(path.join(UPLOADS_DIR, diskName));
    } catch {
      throw Object.assign(new Error('file-missing'), {
        detail: `Файл ${file.path} отсутствует в папке загрузок — экспорт невозможен`,
      });
    }

    if (buffer.length === 0) {
      throw Object.assign(new Error('file-missing'), {
        detail: `Файл ${file.path} пустой — экспорт невозможен`,
      });
    }

    // Потолок размера свой у аудио (200 МБ) и у картинок (5 МБ).
    const maxSize = AUDIO_MIME_EXT[file.mimeType] ? MAX_AUDIO_SIZE : MAX_IMAGE_SIZE;

    if (buffer.length > maxSize) {
      throw Object.assign(new Error('file-missing'), {
        detail: `Файл ${file.path} больше ${maxSize / MB} МБ — экспорт невозможен`,
      });
    }

    used.set(file.id, { file, buffer, name: archiveFileName(diskName, taken) });
  }

  /** Файл контента (картинка, аудио): fileId → запись File, иначе /uploads/... → запись File. */
  function resolveFile(data, url = data?.url) {
    const fileId = typeof data?.fileId === 'string' ? data.fileId : '';
    const rawUrl = typeof url === 'string' ? url.trim() : '';

    // Пустая или внешняя ссылка — файл не из uploads, копируем как есть.
    if (!fileId && !isUploadPath(rawUrl)) return data ? { file: null, data } : null;

    const byId = fileId ? filesById.get(fileId) : null;
    const byPath = !byId && isUploadPath(rawUrl) ? filesByPath.get(rawUrl) : null;
    const file = byId ?? byPath;

    if (!file) {
      throw Object.assign(new Error('file-missing'), {
        detail: `Ссылка на файл ${rawUrl || fileId} не найдена в базе — экспорт невозможен`,
      });
    }

    addFile(file);
    return { file, data: { ...data, fileId: file.id, url: file.path } };
  }

  const blocks = [];

  for (const block of course.blocks ?? []) {
    try {
      blocks.push(buildBlockManifest(block, resolveFile));
    } catch (error) {
      if (error.message === 'file-missing') return fail(error.detail);
      throw error;
    }
  }

  if (blocks.length > ARCHIVE_LIMITS.blocks) {
    return fail(`В курсе больше ${ARCHIVE_LIMITS.blocks} блоков — такой архив не импортируется`);
  }

  // Аудио считается отдельно от картинок (ТЗ «Аудио», п. 8.2): записи не
  // расходуют квоту «500 картинок», но у них своя — 200.
  const audioFiles = [...used.values()].filter(({ file }) => AUDIO_MIME_EXT[file.mimeType]).length;
  const imageFiles = used.size - audioFiles;
  const audioFragments = countAudioFragments(blocks);

  if (imageFiles > ARCHIVE_LIMITS.files) {
    return fail(`В курсе больше ${ARCHIVE_LIMITS.files} картинок — такой архив не импортируется`);
  }

  if (audioFiles > ARCHIVE_LIMITS.audio || audioFragments > ARCHIVE_LIMITS.audio) {
    return fail(`В курсе больше ${ARCHIVE_LIMITS.audio} аудио — такой архив не импортируется`);
  }

  const manifestFiles = [];
  const zip = new AdmZip();
  let unpacked = 0;

  for (const { file, buffer, name } of used.values()) {
    const entryName = `files/${name}`;
    zip.addFile(entryName, buffer);
    unpacked += buffer.length;
    manifestFiles.push({ id: file.id, path: file.path, name: entryName, mimeType: file.mimeType });
  }

  // Размеры архива: с аудиофайлами лимиты выше (как в readCourseArchive).
  const withAudio = audioFiles > 0;
  const archiveLimit = withAudio ? AUDIO_MAX_ARCHIVE_SIZE : MAX_ARCHIVE_SIZE;
  const unpackedLimit = withAudio ? AUDIO_MAX_UNPACKED_SIZE : MAX_UNPACKED_SIZE;

  const manifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    course: {
      title: course.title,
      ...(course.description ? { description: course.description } : {}),
    },
    stats: { audio: audioFragments },
    files: manifestFiles,
    blocks,
  };

  zip.addFile('course.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));

  const buffer = zip.toBuffer();

  if (unpacked > unpackedLimit) {
    return fail(`Содержимое курса больше ${unpackedLimit / MB} МБ — такой архив не импортируется`);
  }

  if (buffer.length > archiveLimit) {
    return fail(`Архив получился больше ${archiveLimit / MB} МБ — такой архив не импортируется`);
  }

  return {
    ok: true,
    buffer,
    manifest,
    filename: asciiFileName(course.title),
    downloadName: downloadFileName(course.title),
    stats: { blocks: blocks.length, files: manifestFiles.length, audio: audioFragments, size: buffer.length },
  };
}
