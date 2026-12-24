/**
 * Формат архива курса (Шаг 13) и его разбор.
 *
 * Архив — обычный ZIP с манифестом course.json в корне (или в единственной
 * вложенной папке курса) и файлами в files/ — картинками и аудио:
 *
 *   course.zip
 *   ├── course.json
 *   └── files/<имя>
 *
 * Разбор ничего не пишет ни в БД, ни на диск: сначала архив целиком проверяется
 * и нормализуется, и только потом контроллер создаёт курс одной транзакцией
 * (алгоритм 2.14 — «сначала проверка, потом запись»). Ошибка в любом месте
 * архива возвращает 400 с путём до проблемного поля и не оставляет мусора.
 *
 * Порядок элементов в архиве задают массивы: order выставляется по индексу,
 * поэтому в course.json его нет.
 */
import path from 'node:path';
import AdmZip from 'adm-zip';
import { BLOCK_LIMITS, BLOCK_TYPES, textField } from './blocks.js';
import {
  CARD_LIMITS,
  CONTENT_TYPES,
  CONTENT_WIDTHS,
  CURRENT_DATA_VERSION,
  countSlideCards,
  normalizeContentData,
  wrapContentsInCard,
} from './content.js';
import { normalizeQuestion } from './questions.js';
import { normalizeContentBody } from './contentBody.js';
import { normalizeBorder } from './border.js';
import { normalizeFill } from './fill.js';
import { docToText, normalizeDoc } from './tiptap.js';
import {
  AUDIO_MIME_ALIASES,
  AUDIO_MIME_EXT,
  AUDIO_MIME_EXTENSIONS,
  IMAGE_MIME_EXT,
  MAX_AUDIO_SIZE,
  MAX_IMAGE_SIZE,
} from './uploads.js';

/** Метка формата в course.json. */
export const ARCHIVE_FORMAT = 'course-builder';

/** Версия формата, которую понимает сервер. */
export const ARCHIVE_VERSION = 1;

/** Ограничения размеров: ZIP и суммарный размер распакованных записей. */
export const MAX_ARCHIVE_SIZE = 50 * 1024 * 1024;
export const MAX_UNPACKED_SIZE = 150 * 1024 * 1024;

/**
 * С аудио архив больше (ТЗ «Аудио», этап 8): записи весят десятки мегабайт,
 * поэтому прежние 50/150 МБ не дали бы выгрузить курс с озвучкой. Лимит
 * выбирается по манифесту: есть аудиофайлы — 250/600 МБ, нет — 50/150 МБ.
 * Тексты ошибок называют актуальный лимит, поэтому числа берутся отсюда.
 */
export const AUDIO_MAX_ARCHIVE_SIZE = 250 * 1024 * 1024;
export const AUDIO_MAX_UNPACKED_SIZE = 600 * 1024 * 1024;

/**
 * Лимиты количества сущностей в одном архиве.
 * `files` — картинки, `audio` — аудио: отдельный счётчик (ТЗ «Аудио», п. 8.2),
 * чтобы записи не расходовали квоту «500 картинок».
 */
export const ARCHIVE_LIMITS = {
  blocks: 200,
  groups: 200,
  sections: 100,
  slides: 500,
  contents: 5000,
  questions: 2000,
  memoSlides: 500,
  memoCells: 2000,
  terms: 5000,
  glossarySections: 500,
  files: 500,
  audio: 200,
};

/** Длины текстовых полей — те же, что в правилах валидации API. */
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 4000;
const COVER_MAX = 500;
const QUESTION_SECTION_TITLE_MAX = 200;

const MB = 1024 * 1024;

const fail = (message, errors) => ({ ok: false, message, ...(errors ? { errors } : {}) });

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const optionalText = (value, max) => {
  if (value === undefined || value === null) return null;
  return textField(value, max) || null;
};

/**
 * Заливка заголовка из архива (ТЗ «Заливка», подзадача 9): формат тот же,
 * что у data.fill фрагмента. Старый архив поля не знает — заголовок остаётся
 * без заливки (null), а мусор в цветах и направлении заменяется значениями
 * по умолчанию, как и у фрагментов.
 */
const titleFillOf = (value) => (value === undefined || value === null ? null : normalizeFill(value));

/**
 * Рамка заголовка или карточки из архива (ТЗ «Рамка», подзадача 9): формат
 * тот же, что у data.border фрагмента. Старый архив поля не знает — рамка по
 * умолчанию (null), а мусор в цвете, толщине, скруглении и типе линии
 * заменяется значениями по умолчанию, как у фрагментов.
 */
const borderOf = (value) => (value === undefined || value === null ? null : normalizeBorder(value));

/** Увеличивает счётчик сущностей и проверяет лимит. Возвращает текст ошибки или null. */
function bump(counters, name, limit, label) {
  counters[name] += 1;
  return counters[name] > limit ? `${label}: больше ${limit} элементов в одном архиве` : null;
}

/** Путь внутри архива: без ведущих слэшей, обратных слэшей и «..». */
function normalizeEntryName(name) {
  const normalized = String(name ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');

  if (!normalized) return null;
  if (normalized.split('/').includes('..')) return null;
  return normalized;
}

/** course.json в корне архива или в единственной папке верхнего уровня. */
function findManifest(entries) {
  const direct = entries.find((entry) => entry.entryName === 'course.json');
  if (direct) return direct;

  const nested = entries.filter((entry) => entry.entryName.endsWith('/course.json'));
  if (nested.length !== 1) return null;

  return nested[0].entryName.split('/').length === 2 ? nested[0] : null;
}


/**
 * Файлы архива: записи манифеста `files` сопоставляются с файлами ZIP.
 * Ключи (старый id и старый url) нужны контроллеру, чтобы заменить ссылки
 * в контенте на новые.
 *
 * Картинки и аудио считаются отдельно (ТЗ «Аудио», п. 8.2): у картинок своя
 * квота `ARCHIVE_LIMITS.files`, у записей — `ARCHIVE_LIMITS.audio` и свой
 * потолок размера (200 МБ против 5 МБ), чтобы долгая запись не занимала
 * место картинок. Расширение записи сверяется с MIME (`.mp3` ↔ `audio/mpeg`).
 */
function readArchiveFiles(entries, manifestFiles, baseDir) {
  const byName = new Map(entries.map((entry) => [entry.entryName, entry]));
  const list = Array.isArray(manifestFiles) ? manifestFiles : [];

  const files = [];
  const keys = new Set();
  const counts = { image: 0, audio: 0 };

  for (const [index, item] of list.entries()) {
    const label = `files[${index}]`;

    if (!isPlainObject(item)) return fail(`${label}: ожидается объект`);

    const name = normalizeEntryName(item.name);
    if (!name) return fail(`${label}.name: некорректный путь в архиве`);

    const entry = byName.get(baseDir ? `${baseDir}/${name}` : name) ?? byName.get(name);
    if (!entry) return fail(`${label}: в архиве нет файла ${name}`);

    // Синоним Safari `audio/mp3` приводим к каноническому виду, как при загрузке.
    const rawMime = typeof item.mimeType === 'string' ? item.mimeType : '';
    const mimeType = AUDIO_MIME_ALIASES[rawMime] ?? rawMime;
    const kind = AUDIO_MIME_EXT[mimeType] ? 'audio' : IMAGE_MIME_EXT[mimeType] ? 'image' : '';

    if (!kind) {
      return fail(
        `${label}.mimeType: поддерживаются только PNG, JPEG, WebP, GIF и аудио (MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WEBM)`,
      );
    }

    counts[kind] += 1;

    if (kind === 'audio') {
      if (counts.audio > ARCHIVE_LIMITS.audio) {
        return fail(`Файлы: больше ${ARCHIVE_LIMITS.audio} аудиофайлов в одном архиве`);
      }

      // MIME присылает автор архива, поэтому расширение записи должно ему подходить.
      const allowedExt = AUDIO_MIME_EXTENSIONS[mimeType] ?? [];
      if (!allowedExt.includes(path.extname(name).toLowerCase())) {
        return fail(`${label}.name: расширение файла ${name} не подходит к типу ${mimeType}`);
      }
    } else if (counts.image > ARCHIVE_LIMITS.files) {
      return fail(`Файлы: больше ${ARCHIVE_LIMITS.files} картинок в одном архиве`);
    }

    const buffer = entry.getData();
    if (buffer.length === 0) return fail(`${label}: файл ${name} пустой`);

    const maxSize = kind === 'audio' ? MAX_AUDIO_SIZE : MAX_IMAGE_SIZE;
    if (buffer.length > maxSize) {
      return fail(`${label}: файл ${name} больше ${maxSize / MB} МБ`);
    }

    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const url = typeof item.path === 'string' && item.path.trim() ? item.path.trim() : '';
    const fileKeys = [id, url].filter(Boolean);

    if (fileKeys.length === 0) return fail(`${label}: нужен id или path исходного файла`);

    for (const key of fileKeys) {
      if (keys.has(key)) return fail(`${label}: повторяющаяся ссылка на файл (${key})`);
      keys.add(key);
    }

    files.push({ keys: fileKeys, name, mimeType, buffer, size: buffer.length, kind });
  }

  return { ok: true, files };
}
/**
 * Проверка ссылок фрагмента с файлом (картинка, аудио): fileId и /uploads/...
 * должны быть в архиве, иначе после импорта получилась бы битая картинка или
 * молчащий плеер. Внешние ссылки (http(s)://…) файла не требуют.
 */
function checkFileRefs(data, knownFiles) {
  if (data.fileId && !knownFiles.has(data.fileId)) {
    return `файл ${data.fileId} отсутствует в архиве`;
  }

  const url = typeof data.url === 'string' ? data.url.trim() : '';
  if (url.startsWith('/uploads/') && !knownFiles.has(url)) {
    return `файл ${url} отсутствует в архиве`;
  }

  return null;
}

/** Один фрагмент контента слайда: тип, нормализованные data и ширина. */
function normalizeContentItem(item, label, knownFiles, counters) {
  if (!isPlainObject(item)) return fail(`${label}: ожидается объект`);

  const type = typeof item.type === 'string' ? item.type : '';
  if (!CONTENT_TYPES.includes(type)) {
    return fail(`${label}.type: допустимые значения — ${CONTENT_TYPES.join(', ')}`);
  }

  const limitError = bump(counters, 'contents', ARCHIVE_LIMITS.contents, 'Контент');
  if (limitError) return fail(limitError);

  const version = item.dataVersion === undefined ? CURRENT_DATA_VERSION : Number(item.dataVersion);
  if (!Number.isInteger(version) || version < 1) {
    return fail(`${label}.dataVersion: ожидается целое число`);
  }
  if (version > CURRENT_DATA_VERSION) {
    return fail(`${label}.dataVersion: данные новее, чем понимает сервер (${CURRENT_DATA_VERSION})`);
  }

  const normalized = normalizeContentData(type, item.data);
  if (!normalized.ok) return fail(`${label}.data: ${normalized.message}`);

  if (type === 'image' || type === 'audio') {
    const refError = checkFileRefs(normalized.data, knownFiles);
    if (refError) return fail(`${label}.data: ${refError}`);
  }

  // Аудио — отдельный счётчик (ТЗ «Аудио», п. 8.2): у записей своя квота,
  // чтобы количество аудио в курсе считалось и проверялось отдельно.
  if (type === 'audio') {
    const limitError = bump(counters, 'audio', ARCHIVE_LIMITS.audio, 'Аудио');
    if (limitError) return fail(limitError);
  }

  // Карточка: вложенные фрагменты проверяются теми же правилами, что и
  // фрагменты слайда (ссылки на файлы архива и счётчики).
  if (type === 'card') {
    const nested = checkCardContents(normalized.data, label, knownFiles, counters);
    if (!nested.ok) return nested;
  }

  const width = CONTENT_WIDTHS.includes(Number(item.width)) ? Number(item.width) : 100;

  return { ok: true, content: { type, data: normalized.data, width } };
}

/**
 * Вложенные фрагменты карточки (п. 3.1 ТЗ «Карточка»): у них те же проверки,
 * что у фрагментов слайда — картинка и аудио должны быть в архиве (или уже на
 * сервере при импорте файла блока), а сами они расходуют счётчики «Контент» и
 * «Аудио». Лишний уровень вложенности уже отсечён normalizeCard, поэтому обход
 * рекурсивный «на всякий случай», но глубина не больше двух.
 */
function checkCardContents(data, label, knownFiles, counters) {
  const list = Array.isArray(data?.contents) ? data.contents : [];

  for (const [index, child] of list.entries()) {
    const childLabel = `${label}.contents[${index}]`;

    if (child?.type === 'image' || child?.type === 'audio') {
      const refError = checkFileRefs(child.data, knownFiles);
      if (refError) return fail(`${childLabel}.data: ${refError}`);
    }

    const limitError = bump(counters, 'contents', ARCHIVE_LIMITS.contents, 'Контент');
    if (limitError) return fail(limitError);

    if (child?.type === 'audio') {
      const audioError = bump(counters, 'audio', ARCHIVE_LIMITS.audio, 'Аудио');
      if (audioError) return fail(audioError);
    }

    if (child?.type === 'card') {
      const nested = checkCardContents(child.data, childLabel, knownFiles, counters);
      if (!nested.ok) return nested;
    }
  }

  return { ok: true };
}

/** Слайд теории: необязательный заголовок и список фрагментов. */
function normalizeSlide(slide, label, knownFiles, counters) {
  if (!isPlainObject(slide)) return fail(`${label}: ожидается объект`);

  const limitError = bump(counters, 'slides', ARCHIVE_LIMITS.slides, 'Слайды');
  if (limitError) return fail(limitError);

  const list = Array.isArray(slide.contents) ? slide.contents : [];
  const contents = [];

  for (const [index, item] of list.entries()) {
    const result = normalizeContentItem(item, `${label}.contents[${index}]`, knownFiles, counters);
    if (!result.ok) return result;
    contents.push(result.content);
  }

  // Старый слайд без карточек (п. 6 ТЗ «Карточка»): все фрагменты
  // оборачиваются в одну карточку без названия, порядок и ширины сохраняются.
  const wrapped = wrapContentsInCard(contents);

  // Карточек на слайд — не больше 20, считая вложенные подкарточки (п. 2, 7 ТЗ):
  // тот же лимит, что при сохранении фрагмента (contentController).
  if (countSlideCards(wrapped) > CARD_LIMITS.perSlide) {
    return fail(`${label}.contents: не более ${CARD_LIMITS.perSlide} карточек на слайде (считая вложенные)`);
  }

  return {
    ok: true,
    slide: {
      title: optionalText(slide.title, TITLE_MAX),
      titleFill: titleFillOf(slide.titleFill),
      titleBorder: borderOf(slide.titleBorder),
      contents: wrapped,
    },
  };
}

/** Группы теста: только названия, порядок — по индексу. */
function normalizeGroups(rawGroups, label, counters) {
  const list = Array.isArray(rawGroups) ? rawGroups : [];
  const groups = [];

  for (const [index, group] of list.entries()) {
    const limitError = bump(counters, 'groups', ARCHIVE_LIMITS.groups, 'Группы');
    if (limitError) return fail(limitError);

    const name = textField(group?.name, BLOCK_LIMITS.groupName);
    if (!name) return fail(`${label}.groups[${index}].name: обязательное поле`);

    groups.push({ name });
  }

  return { ok: true, groups };
}

/**
 * Разделы теста (точки ветвления): название и необязательный итоговый
 * комментарий. Порядок — по индексу массива, как у групп.
 */
function normalizeSections(rawSections, label, counters) {
  const list = Array.isArray(rawSections) ? rawSections : [];
  const sections = [];

  for (const [index, section] of list.entries()) {
    const limitError = bump(counters, 'sections', ARCHIVE_LIMITS.sections, 'Разделы');
    if (limitError) return fail(limitError);

    if (!isPlainObject(section)) return fail(`${label}.sections[${index}]: ожидается объект`);

    const title = textField(section.title, QUESTION_SECTION_TITLE_MAX);
    if (!title) return fail(`${label}.sections[${index}].title: обязательное поле`);

    let result = null;
    if (section.result !== undefined && section.result !== null) {
      const parsed = normalizeDoc(section.result);
      if (!parsed.ok) return fail(`${label}.sections[${index}].result: ${parsed.message}`);
      result = parsed.doc;
    }

    sections.push({ title, result });
  }

  return { ok: true, sections };
}

/**
 * Настройки теста: три тумблера и итоговый комментарий всего теста (он есть
 * только у линейного теста — в ветвлении итог задаётся у варианта ответа).
 */
function normalizeSettings(rawSettings, label) {
  if (rawSettings === undefined || rawSettings === null) return { ok: true, settings: null };
  if (!isPlainObject(rawSettings)) return fail(`${label}.settings: ожидается объект`);

  const branching = Boolean(rawSettings.branching);
  // В ветвлении общего итога теста нет: итог задаётся у варианта «Завершить»,
  // поэтому settings.result из архива игнорируется (ВЕТВЛЕНИЕ, п. 1).
  let result = null;
  if (!branching && rawSettings.result !== undefined && rawSettings.result !== null) {
    const parsed = normalizeDoc(rawSettings.result);
    if (!parsed.ok) return fail(`${label}.settings.result: ${parsed.message}`);
    result = parsed.doc;
  }

  return {
    ok: true,
    settings: {
      shuffleQuestions: Boolean(rawSettings.shuffleQuestions),
      shuffleOptions: Boolean(rawSettings.shuffleOptions),
      branching,
      result,
    },
  };
}

/** Картинка стороны карточки — ссылка /uploads/... должна быть в архиве. */
function checkSideImageRef(value, knownFiles) {
  const url = typeof value === 'string' ? value.trim() : '';
  if (url.startsWith('/uploads/') && !knownFiles.has(url)) {
    return `файл ${url} отсутствует в архиве`;
  }
  return null;
}

function normalizeQuestionItem(
  item,
  label,
  groupCount,
  sectionCount,
  questionCount,
  questionIndex,
  knownFiles,
  counters,
  branching = false,
) {
  if (!isPlainObject(item)) return fail(`${label}: ожидается объект`);

  const limitError = bump(counters, 'questions', ARCHIVE_LIMITS.questions, 'Вопросы');
  if (limitError) return fail(limitError);

  // Ветвящийся тест: верных вариантов нет, их наличие не проверяется.
  const normalized = normalizeQuestion(
    item.type,
    {
      data: item.data,
      options: item.options,
      pairs: item.pairs,
      explanation: item.explanation,
    },
    { branching },
  );

  if (!normalized.ok) return fail(`${label}: ${normalized.message}`);

  if (normalized.type === 'card') {
    for (const key of ['frontImage', 'backImage']) {
      const refError = checkSideImageRef(normalized.data[key], knownFiles);
      if (refError) return fail(`${label}.data.${key}: ${refError}`);
    }
  }

  let groupIndex = null;

  if (item.groupIndex !== undefined && item.groupIndex !== null) {
    const index = Number(item.groupIndex);

    if (!Number.isInteger(index) || index < 0 || index >= groupCount) {
      return fail(`${label}.groupIndex: в блоке нет группы с таким индексом`);
    }

    groupIndex = index;
  }

  let sectionIndex = null;

  if (item.sectionIndex !== undefined && item.sectionIndex !== null) {
    const index = Number(item.sectionIndex);

    if (!Number.isInteger(index) || index < 0 || index >= sectionCount) {
      return fail(`${label}.sectionIndex: в блоке нет раздела с таким индексом`);
    }

    sectionIndex = index;
  }

  const options = [];

  for (const [index, option] of normalized.options.entries()) {
    // Итог варианта (Tiptap JSON) проверен в normalizeQuestion — переносим как есть.
    const finishComment = option.finishComment ? { finishComment: option.finishComment } : {};

    if (option.branchAction === 'finish') {
      options.push({ text: option.text, isCorrect: option.isCorrect, branchAction: 'finish', ...finishComment });
      continue;
    }

    let targetIndex = null;

    if (option.branchNextIndex !== undefined) {
      const next = Number(option.branchNextIndex);

      if (!Number.isInteger(next) || next < 0 || next >= questionCount) {
        return fail(`${label}.options[${index}].branchNextIndex: в блоке нет вопроса с таким индексом`);
      }

      if (next === questionIndex) {
        return fail(`${label}.options[${index}].branchNextIndex: вариант не может вести на этот же вопрос`);
      }

      targetIndex = next;
    }

    options.push({
      text: option.text,
      isCorrect: option.isCorrect,
      branchAction: 'next',
      branchNextIndex: targetIndex,
      ...finishComment,
    });
  }

  return {
    ok: true,
    question: {
      type: normalized.type,
      data: normalized.data,
      explanation: normalized.explanation,
      options,
      pairs: normalized.pairs,
      groupIndex,
      sectionIndex,
    },
  };
}

/**
 * Аудио в теле карточки (памятка, глоссарий): тот же отдельный счётчик, что
 * у фрагмента слайда, и та же проверка ссылки — файл из /uploads/… должен
 * лежать в архиве, внешняя ссылка файла не требует.
 */
function checkBodyAudio(body, knownFiles, label, counters) {
  for (const [index, fragment] of (body?.contents ?? []).entries()) {
    if (fragment?.type !== 'audio') continue;

    const limitError = bump(counters, 'audio', ARCHIVE_LIMITS.audio, 'Аудио');
    if (limitError) return limitError;

    const refError = checkFileRefs(fragment.data ?? {}, knownFiles);
    if (refError) return `${label}.contents[${index}].data: ${refError}`;
  }

  return null;
}

/**
 * Карточки слайда памятки: заголовок (простой текст и, если есть, Tiptap-разметка)
 * и тело из фрагментов. `titleDoc` необязателен — старые архивы знают только title.
 */
function normalizeMemoCards(rawCells, label, counters, knownFiles) {
  const list = Array.isArray(rawCells) ? rawCells : [];
  const cells = [];

  for (const [index, cell] of list.entries()) {
    const limitError = bump(counters, 'memoCells', ARCHIVE_LIMITS.memoCells, 'Карточки памятки');
    if (limitError) return fail(limitError);

    const body = normalizeContentBody(cell?.body);
    if (!body.ok) return fail(`${label}[${index}].body: ${body.message}`);

    const audioError = checkBodyAudio(body.body, knownFiles, `${label}[${index}].body`, counters);
    if (audioError) return fail(audioError);

    let title = textField(cell?.title, BLOCK_LIMITS.memoTitle) || 'Новая карточка';
    let titleDoc = null;

    if (cell?.titleDoc !== undefined && cell?.titleDoc !== null) {
      const parsed = normalizeDoc(cell.titleDoc);
      if (!parsed.ok) return fail(`${label}[${index}].titleDoc: ${parsed.message}`);

      const plain = docToText(parsed.doc).slice(0, BLOCK_LIMITS.memoTitle);
      if (!plain) return fail(`${label}[${index}].titleDoc: заголовок пуст`);

      title = plain;
      titleDoc = parsed.doc;
    }

    cells.push({
      title,
      titleDoc,
      titleFill: titleFillOf(cell?.titleFill),
      titleBorder: borderOf(cell?.titleBorder),
      border: borderOf(cell?.border),
      body: body.body,
    });
  }

  return { ok: true, cells };
}

/**
 * Слайды памятки: заголовок слайда и его карточки.
 * Старый архив без memoSlides (только плоский memoCells) читается как один
 * слайд «Слайд 1» — формат обратно совместим.
 */
function normalizeMemoSlides(rawSlides, rawCells, label, counters, knownFiles) {
  const list = Array.isArray(rawSlides)
    ? rawSlides
    : Array.isArray(rawCells)
      ? [{ title: 'Слайд 1', cells: rawCells }]
      : [];

  const slides = [];

  for (const [index, slide] of list.entries()) {
    const limitError = bump(counters, 'memoSlides', ARCHIVE_LIMITS.memoSlides, 'Слайды памятки');
    if (limitError) return fail(limitError);

    if (!isPlainObject(slide)) return fail(`${label}.memoSlides[${index}]: ожидается объект`);

    const cards = normalizeMemoCards(slide.cells, `${label}.memoSlides[${index}].cells`, counters, knownFiles);
    if (!cards.ok) return cards;

    slides.push({
      title: textField(slide.title, BLOCK_LIMITS.memoTitle) || 'Новый слайд',
      titleFill: titleFillOf(slide.titleFill),
      titleBorder: borderOf(slide.titleBorder),
      cells: cards.cells,
    });
  }

  return { ok: true, memoSlides: slides };
}

/**
 * Термины внутри раздела глоссария: заголовок (простой текст и, если есть,
 * Tiptap-разметка), тело из фрагментов и связи номерами терминов блока.
 */
function normalizeGlossaryTerms(rawTerms, label, counters, knownFiles) {
  const list = Array.isArray(rawTerms) ? rawTerms : [];
  const terms = [];

  for (const [index, item] of list.entries()) {
    const limitError = bump(counters, 'terms', ARCHIVE_LIMITS.terms, 'Термины');
    if (limitError) return fail(limitError);

    if (!isPlainObject(item)) return fail(`${label}[${index}]: ожидается объект`);

    let term = textField(item.term, BLOCK_LIMITS.term);
    let titleDoc = null;

    if (item.titleDoc !== undefined && item.titleDoc !== null) {
      const parsed = normalizeDoc(item.titleDoc);
      if (!parsed.ok) return fail(`${label}[${index}].titleDoc: ${parsed.message}`);

      const plain = docToText(parsed.doc).slice(0, BLOCK_LIMITS.term);
      if (!plain) return fail(`${label}[${index}].titleDoc: заголовок пуст`);

      term = plain;
      titleDoc = parsed.doc;
    }

    if (!term) return fail(`${label}[${index}].term: термин не может быть пустым`);

    const definition = normalizeContentBody(item.definition);
    if (!definition.ok) return fail(`${label}[${index}].definition: ${definition.message}`);

    const audioError = checkBodyAudio(definition.body, knownFiles, `${label}[${index}].definition`, counters);
    if (audioError) return fail(audioError);

    const rawRelated = Array.isArray(item.relatedIndexes) ? item.relatedIndexes : [];

    terms.push({
      term,
      titleDoc,
      titleFill: titleFillOf(item.titleFill),
      titleBorder: borderOf(item.titleBorder),
      border: borderOf(item.border),
      definition: definition.body,
      relatedIndexes: rawRelated.filter((value) => Number.isInteger(value) && value >= 0),
    });
  }

  return { ok: true, terms };
}

/**
 * Разделы глоссария. Старый архив знает только плоский список терминов —
 * он читается как один раздел «Раздел 1» (формат обратно совместим).
 */
function normalizeGlossarySections(rawSections, rawTerms, label, counters, knownFiles) {
  const hasSections = Array.isArray(rawSections) && rawSections.length > 0;
  const list = hasSections
    ? rawSections
    : Array.isArray(rawTerms) && rawTerms.length > 0
      ? [{ title: 'Раздел 1', terms: rawTerms }]
      : [];

  if (list.length > BLOCK_LIMITS.glossarySections) {
    return fail(
      `${label}.glossarySections: в блоке не может быть больше ${BLOCK_LIMITS.glossarySections} разделов`,
    );
  }

  const sections = [];

  for (const [index, section] of list.entries()) {
    const limitError = bump(counters, 'glossarySections', ARCHIVE_LIMITS.glossarySections, 'Разделы глоссария');
    if (limitError) return fail(limitError);

    if (!isPlainObject(section)) return fail(`${label}.glossarySections[${index}]: ожидается объект`);

    const title = textField(section.title, BLOCK_LIMITS.glossarySectionTitle) || `Раздел ${index + 1}`;
    const termsLabel = hasSections ? `${label}.glossarySections[${index}].terms` : `${label}.terms`;

    const terms = normalizeGlossaryTerms(section.terms, termsLabel, counters, knownFiles);
    if (!terms.ok) return terms;

    sections.push({ title, terms: terms.terms });
  }

  return { ok: true, glossarySections: sections };
}


/** Блок любого типа: общие поля + содержимое, допустимое только для этого типа. */
function normalizeBlock(block, label, knownFiles, counters) {
  if (!isPlainObject(block)) return fail(`${label}: ожидается объект`);

  const type = typeof block.type === 'string' ? block.type : '';
  if (!BLOCK_TYPES.includes(type)) {
    return fail(`${label}.type: допустимые значения — ${BLOCK_TYPES.join(', ')}`);
  }

  const limitError = bump(counters, 'blocks', ARCHIVE_LIMITS.blocks, 'Блоки');
  if (limitError) return fail(limitError);

  const title = textField(block.title, TITLE_MAX);
  if (!title) return fail(`${label}.title: обязательное поле`);

  const result = {
    type,
    title,
    description: optionalText(block.description, DESCRIPTION_MAX),
    coverImage: optionalText(block.coverImage, COVER_MAX),
    slides: [],
    groups: [],
    sections: [],
    settings: null,
    questions: [],
    memoSlides: [],
    memoCells: [],
    terms: [],
    glossarySections: [],
  };

  const allowed = {
    theory: ['slides'],
    test: ['groups', 'sections', 'questions'],
    memo: ['memoSlides', 'memoCells'],
    glossary: ['terms', 'glossarySections'],
  }[type];

  const unexpected = [
    'slides',
    'groups',
    'sections',
    'questions',
    'memoSlides',
    'memoCells',
    'terms',
    'glossarySections',
  ].filter((key) => !allowed.includes(key) && Array.isArray(block[key]) && block[key].length > 0);

  if (unexpected.length > 0) {
    return fail(`${label}.${unexpected[0]}: блок типа «${type}» не может содержать такое содержимое`);
  }

  if (type === 'theory') {
    const list = Array.isArray(block.slides) ? block.slides : [];

    for (const [index, slide] of list.entries()) {
      const normalized = normalizeSlide(slide, `${label}.slides[${index}]`, knownFiles, counters);
      if (!normalized.ok) return normalized;
      result.slides.push(normalized.slide);
    }
  }

  if (type === 'test') {
    const groups = normalizeGroups(block.groups, label, counters);
    if (!groups.ok) return groups;
    result.groups = groups.groups;

    const sections = normalizeSections(block.sections, label, counters);
    if (!sections.ok) return sections;
    result.sections = sections.sections;

    const settings = normalizeSettings(block.settings, label);
    if (!settings.ok) return settings;
    result.settings = settings.settings;

    const list = Array.isArray(block.questions) ? block.questions : [];
    const branching = Boolean(result.settings?.branching);

    for (const [index, question] of list.entries()) {
      const normalized = normalizeQuestionItem(
        question,
        `${label}.questions[${index}]`,
        result.groups.length,
        result.sections.length,
        list.length,
        index,
        knownFiles,
        counters,
        branching,
      );
      if (!normalized.ok) return normalized;
      result.questions.push(normalized.question);
    }
  }

  if (type === 'memo') {
    const memo = normalizeMemoSlides(block.memoSlides, block.memoCells, label, counters, knownFiles);
    if (!memo.ok) return memo;
    result.memoSlides = memo.memoSlides;
    result.memoCells = memo.memoSlides.flatMap((slide) => slide.cells);
  }

  if (type === 'glossary') {
    const glossary = normalizeGlossarySections(
      block.glossarySections,
      block.terms,
      label,
      counters,
      knownFiles,
    );
    if (!glossary.ok) return glossary;

    const flat = glossary.glossarySections.flatMap((section) => section.terms);
    // Связи хранятся номерами терминов блока: несуществующие номера отбрасываются.
    for (const term of flat) {
      term.relatedIndexes = [...new Set(term.relatedIndexes)].filter((index) => index < flat.length);
    }

    result.glossarySections = glossary.glossarySections;
    // Плоский список нужен счётчикам и импорту старых архивов.
    result.terms = flat;
  }

  return { ok: true, block: result };
}

/**
 * Блок из отдельного JSON-файла (не из архива курса): правила те же, что у
 * блока архива, но картинки не упакованы в files/ — они уже лежат в uploads.
 * knownFiles — набор fileId и путей `/uploads/...`, которые есть на сервере.
 */
export function readBlockManifest(rawBlock, knownFiles = new Set()) {
  const counters = {
    blocks: 0,
    groups: 0,
    sections: 0,
    slides: 0,
    contents: 0,
    questions: 0,
    memoSlides: 0,
    memoCells: 0,
    terms: 0,
    glossarySections: 0,
    audio: 0,
  };

  const normalized = normalizeBlock(rawBlock, 'block', knownFiles, counters);
  if (!normalized.ok) return normalized;

  return { ok: true, block: normalized.block };
}

/**
 * Разбор ZIP-архива курса.
 * Возвращает { ok: true, archive: { course, blocks, files } } либо
 * { ok: false, message, errors? } — без записи в БД и на диск.
 */
export function readCourseArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return fail('Архив не передан');

  // Абсолютный потолок — лимит архива с аудио: больше не разбираем вовсе.
  if (buffer.length > AUDIO_MAX_ARCHIVE_SIZE) {
    return fail(`Архив больше ${AUDIO_MAX_ARCHIVE_SIZE / MB} МБ`);
  }

  // ZIP всегда начинается с сигнатуры «PK».
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return fail('Ожидается ZIP-архив (.zip)');

  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    return fail('Не удалось прочитать ZIP-архив');
  }

  const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
  if (entries.length === 0) return fail('Архив пуст');

  const manifestEntry = findManifest(entries);
  if (!manifestEntry) {
    return fail('В архиве нет course.json — он должен лежать в корне или в единственной папке курса');
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fail('course.json — некорректный JSON');
  }

  if (!isPlainObject(manifest)) return fail('course.json: ожидается объект');

  if (manifest.format !== undefined && manifest.format !== ARCHIVE_FORMAT) {
    return fail(`course.json: неизвестный формат архива — ${String(manifest.format)}`);
  }

  const version = manifest.version === undefined ? ARCHIVE_VERSION : Number(manifest.version);

  if (!Number.isInteger(version) || version < 1) {
    return fail('course.json: version — целое число от 1');
  }

  if (version > ARCHIVE_VERSION) {
    return fail(`course.json: версия архива ${version} новее поддерживаемой (${ARCHIVE_VERSION})`);
  }

  // Лимиты размеров зависят от аудио (ТЗ «Аудио», этап 8): записи весят
  // десятки мегабайт, поэтому с аудио архив до 250 МБ и 600 МБ распакованного.
  // Наличие аудио видно по манифесту (`files[].mimeType`), так что размеры
  // проверяются после его чтения, а текст ошибки называет актуальный лимит.
  const hasAudio = (Array.isArray(manifest.files) ? manifest.files : []).some((item) =>
    Boolean(AUDIO_MIME_EXT[item?.mimeType]),
  );
  const archiveLimit = hasAudio ? AUDIO_MAX_ARCHIVE_SIZE : MAX_ARCHIVE_SIZE;
  const unpackedLimit = hasAudio ? AUDIO_MAX_UNPACKED_SIZE : MAX_UNPACKED_SIZE;

  if (buffer.length > archiveLimit) return fail(`Архив больше ${archiveLimit / MB} МБ`);

  const unpackedSize = entries.reduce((sum, entry) => sum + (entry.header?.size ?? 0), 0);
  if (unpackedSize > unpackedLimit) {
    return fail(`Распакованный архив больше ${unpackedLimit / MB} МБ`);
  }

  const baseDir = path.posix.dirname(manifestEntry.entryName);
  const rootDir = baseDir === '.' ? '' : baseDir;

  const filesResult = readArchiveFiles(entries, manifest.files, rootDir);
  if (!filesResult.ok) return filesResult;

  const knownFiles = new Set(filesResult.files.flatMap((file) => file.keys));

  if (!isPlainObject(manifest.course)) return fail('course.json: нет объекта course');

  const title = textField(manifest.course.title, TITLE_MAX);
  if (!title) return fail('course.title: обязательное поле');

  const counters = {
    blocks: 0,
    groups: 0,
    sections: 0,
    slides: 0,
    contents: 0,
    questions: 0,
    memoSlides: 0,
    memoCells: 0,
    terms: 0,
    glossarySections: 0,
    audio: 0,
  };
  const blocks = [];
  const list = Array.isArray(manifest.blocks) ? manifest.blocks : [];

  for (const [index, block] of list.entries()) {
    const normalized = normalizeBlock(block, `blocks[${index}]`, knownFiles, counters);
    if (!normalized.ok) return normalized;
    blocks.push(normalized.block);
  }

  return {
    ok: true,
    archive: {
      course: { title, description: optionalText(manifest.course.description, DESCRIPTION_MAX) },
      blocks,
      files: filesResult.files,
    },
  };
}

