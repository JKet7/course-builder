/**
 * Смоук Шага 14: экспорт курса в ZIP и round-trip с импортом Шага 13.
 * Запуск (из папки server): node scripts/smoke-step14.mjs
 *
 * Проверяется: права на GET /api/courses/:id/export, содержимое архива
 * (course.json + files/), валидность манифеста для импорта, совпадение байтов
 * картинки, полный цикл экспорт → импорт → экспорт, отказ 409 при потере файла
 * на диске и отсутствие записи в аудите (GET не аудируется).
 *
 * Аудио (ТЗ «Аудио», этап 8): аудиофайл попадает в files/ и в манифест со своим
 * mimeType, аудиофрагменты в контенте и в теле карточки переезжают на новые
 * файлы при импорте, внешние ссылки остаются как есть, счётчик stats.audio
 * считается отдельно от картинок.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { readCourseArchive } from '../src/utils/courseArchive.js';
import { normalizeContentData } from '../src/utils/content.js';
import { normalizeContentBody } from '../src/utils/contentBody.js';
import { downloadFileName } from '../src/utils/courseExport.js';
import { signToken } from '../src/utils/jwt.js';
import { UPLOADS_DIR } from '../src/utils/uploads.js';

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function req(pathname, { method = 'GET', body, token, form } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(base + pathname, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  return { status: res.status, body: json };
}

/** GET архива: бинарный ответ + заголовки. */
async function download(pathname, token) {
  const res = await fetch(base + pathname, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  return {
    status: res.status,
    headers: res.headers,
    buffer: Buffer.from(await res.arrayBuffer()),
  };
}

/** POST /api/courses/import с архивом в поле `file`. */
function sendArchive(buffer, { token, filename = 'course.zip' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/zip' }), filename);
  return req('/api/courses/import', { method: 'POST', form, token });
}

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const startedAt = new Date();
const TEST_PREFIX = 'Шаг 14:';

// 1×1 PNG — сверяем байты картинки в архиве и после импорта.
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// MP3-«запись»: сигнатура ID3 и 1024 байта «тела» — сверяем байты аудио в
// архиве и на диске после импорта (ТЗ «Аудио», п. 8.6).
const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1021, 7)]);

const textDoc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Имя из Content-Disposition: filename* (UTF-8) или обычный filename. */
function headerFilename(header) {
  const value = String(header ?? '');

  const encoded = value.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      return null;
    }
  }

  const plain = value.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1].trim() : null;
}

/** Ключи объектов в стабильном порядке — сравнение не зависит от порядка полей. */
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  }

  return value;
}

/** Манифест из архива без «плавающих» полей — для сравнения round-trip. */
/** Первое расхождение двух JSON-значений: путь и сами значения. */
function firstDifference(a, b, at = '') {
  if (a === b) return null;
  if (a === undefined || b === undefined) return { at: at || '<root>', first: a, second: b };

  const bothObjects = typeof a === 'object' && typeof b === 'object' && a !== null && b !== null;
  if (!bothObjects) return { at: at || '<root>', first: a, second: b };

  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const found = firstDifference(a[key], b[key], at ? `${at}.${key}` : key);
    if (found) return found;
  }

  return null;
}

/**
 * Тело карточки в едином виде: серверный normalizer принимает и старый
 * Tiptap-документ, и новый набор фрагментов, поэтому сравнение манифестов не
 * зависит от того, в какой форме запись лежит в БД (экспорт копирует данные
 * как есть, импорт нормализует их).
 */
function cardBodyView(value) {
  const normalized = normalizeContentBody(value);
  return normalized.ok ? normalized.body : value;
}

/**
 * Тело карточки: аудиофрагменты со своим файлом получают новые id и адрес при
 * импорте — при сравнении манифестов обезличиваем их, как у картинок.
 * Внешние ссылки (без fileId) остаются как есть.
 */
function maskBodyAudio(body) {
  if (!Array.isArray(body?.contents)) return body;

  return {
    ...body,
    contents: body.contents.map((fragment) =>
      fragment?.type === 'audio' && fragment.data?.fileId
        ? { ...fragment, data: { ...fragment.data, fileId: '<file>', url: '<url>' } }
        : fragment,
    ),
  };
}

/**
 * Фрагменты слайда для проверок: слайд без карточек при экспорте и импорте
 * оборачивается в одну карточку без названия (ТЗ «Карточка», п. 3.3 и 6),
 * поэтому содержимое слайда ищем внутри неё.
 */
function slideFragments(slide) {
  const list = slide?.contents ?? [];
  const card = list.find((item) => item?.type === 'card');

  return card ? (card.data?.contents ?? []) : list;
}

/**
 * Фрагмент слайда для сравнения round-trip: импорт прогоняет данные фрагмента
 * через normalizeContentData (появляются значения по умолчанию, например
 * aspect: null), экспорт — копирует данные как есть. Сравниваем после
 * нормализации; картинка и аудио со своим файлом получают при импорте новые
 * id и адрес, поэтому обезличиваются. Содержимое карточки обходится
 * рекурсивно (п. 3.3 ТЗ «Карточка»).
 */
function maskContentFragment(content) {
  const data = normalizeContentData(content.type, content.data);
  const next = data.ok ? { ...content, data: data.data } : { ...content };

  if (next.type === 'card' && Array.isArray(next.data?.contents)) {
    return {
      ...next,
      data: { ...next.data, contents: next.data.contents.map(maskContentFragment) },
    };
  }

  if ((next.type === 'image' || next.type === 'audio') && next.data?.fileId) {
    return { ...next, data: { ...next.data, fileId: '<file>', url: '<url>' } };
  }

  return next;
}

function normalizeManifest(manifest) {
  const clone = JSON.parse(JSON.stringify(manifest));

  delete clone.exportedAt;
  clone.files = clone.files.map((file) => ({ mimeType: file.mimeType }));

  for (const block of clone.blocks) {
    if (block.coverImage) block.coverImage = '<cover>';

    for (const slide of block.memoSlides ?? []) {
      for (const cell of slide.cells ?? []) cell.body = maskBodyAudio(cardBodyView(cell.body));
    }
    for (const term of block.terms ?? []) term.definition = maskBodyAudio(cardBodyView(term.definition));
    for (const section of block.glossarySections ?? []) {
      for (const term of section.terms ?? []) term.definition = maskBodyAudio(cardBodyView(term.definition));
    }

    for (const slide of block.slides ?? []) {
      slide.contents = slide.contents.map(maskContentFragment);
    }
  }

  return stable(clone);
}

// ===== чистая песочница =====
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.user.deleteMany({ where: { login: { startsWith: 'step14-' } } });

const reader = await prisma.user.create({
  data: { login: 'step14-reader', passwordHash: 'not-used', role: 'reader' },
});
const readerToken = signToken(reader);

const admin = await req('/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'admin123' } });
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

// ===== курс со всеми типами блоков и картинкой =====
const uploadName = `step14-${Date.now().toString(36)}.png`;
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, uploadName), PIXEL_PNG);

const imageFile = await prisma.file.create({
  data: { path: `/uploads/${uploadName}`, mimeType: 'image/png', size: PIXEL_PNG.length },
});

const audioUploadName = `step14-audio-${Date.now().toString(36)}.mp3`;
fs.writeFileSync(path.join(UPLOADS_DIR, audioUploadName), AUDIO_BYTES);

const audioFile = await prisma.file.create({
  data: { path: `/uploads/${audioUploadName}`, mimeType: 'audio/mpeg', size: AUDIO_BYTES.length },
});

const course = await prisma.course.create({
  data: { title: `${TEST_PREFIX} экспорт`, description: 'Проверка экспорта в ZIP', order: 1000 },
});

const theory = await prisma.block.create({
  data: {
    courseId: course.id,
    type: 'theory',
    title: 'Теория',
    description: 'Слайды с текстом и картинкой',
    coverImage: imageFile.path,
    order: 0,
  },
});

const slideOne = await prisma.theorySlide.create({
  data: { blockId: theory.id, title: 'Слайд 1', order: 0 },
});

await prisma.theoryContent.createMany({
  data: [
    { slideId: slideOne.id, type: 'text', data: textDoc('Первый слайд'), width: 66, order: 0 },
    {
      slideId: slideOne.id,
      type: 'image',
      data: {
        fileId: imageFile.id,
        url: imageFile.path,
        alt: 'Пиксель',
        caption: 'Точка',
        width: 100,
        align: 'center',
      },
      width: 33,
      order: 1,
    },
  ],
});

const slideTwo = await prisma.theorySlide.create({
  data: { blockId: theory.id, title: 'Слайд 2', order: 1 },
});

await prisma.theoryContent.createMany({
  data: [
    {
      slideId: slideTwo.id,
      type: 'checklist',
      data: { title: 'Чек-лист', columns: 1, items: [{ id: '1', text: 'Пункт', checked: true }] },
      order: 0,
    },
    {
      // Аудио из папки загрузок: файл должен попасть в архив и переехать при импорте.
      slideId: slideTwo.id,
      type: 'audio',
      data: {
        fileId: audioFile.id,
        url: audioFile.path,
        title: 'Звонок с клиентом',
        duration: 12.5,
        mimeType: 'audio/mpeg',
        size: AUDIO_BYTES.length,
        align: 'left',
      },
      width: 66,
      order: 1,
    },
    {
      // Внешняя ссылка: файла нет, данные едут как есть.
      slideId: slideTwo.id,
      type: 'audio',
      data: {
        fileId: null,
        url: 'https://example.com/records/call.mp3',
        title: 'Внешняя запись',
        duration: 3600,
        mimeType: 'audio/mpeg',
        size: 0,
        align: 'center',
      },
      width: 100,
      order: 2,
    },
  ],
});

// Слайд 3 — карточка-контейнер со своей подкарточкой (ТЗ «Карточка»): слайд,
// где карточка уже есть, не оборачивается, карточка едет в архив как есть.
const slideThree = await prisma.theorySlide.create({
  data: { blockId: theory.id, title: 'Слайд 3', order: 2 },
});

await prisma.theoryContent.create({
  data: {
    slideId: slideThree.id,
    type: 'card',
    width: 66,
    order: 0,
    data: {
      titleDoc: textDoc('Суть за 30 секунд'),
      title: 'Суть за 30 секунд',
      collapsed: false,
      header: { icon: 'book', showToggle: true },
      padding: 24,
      contents: [
        { id: 'c-text', type: 'text', width: 50, data: textDoc('Текст в карточке') },
        {
          id: 'c-sub',
          type: 'card',
          width: 100,
          data: {
            titleDoc: textDoc('Подкарточка'),
            title: 'Подкарточка',
            collapsed: false,
            header: { icon: 'none', showToggle: true },
            padding: 16,
            contents: [
              {
                id: 'c-check',
                type: 'checklist',
                width: 100,
                data: { title: 'Список', columns: 1, items: [{ id: '1', text: 'Пункт', checked: true }] },
              },
            ],
          },
        },
      ],
      fill: { color: '#FFF3BF', color2: '', direction: 'down', opacity: 100 },
      border: { color: '#4B3F9E', width: 2, radius: 10, style: 'solid' },
      cardBorder: { color: '', width: 1, radius: 10, style: 'solid' },
    },
  },
});

const testBlock = await prisma.block.create({
  data: { courseId: course.id, type: 'test', title: 'Тест', description: 'Вопросы всех типов', order: 1 },
});

const group = await prisma.testGroup.create({
  data: { blockId: testBlock.id, name: 'Группа A', order: 0 },
});

const singleQuestion = await prisma.testQuestion.create({
  data: {
    blockId: testBlock.id,
    groupId: group.id,
    type: 'single',
    data: { text: 'Сколько будет 2 + 2?' },
    explanation: textDoc('Потому что'),
    order: 0,
  },
});

await prisma.testOption.createMany({
  data: [
    { questionId: singleQuestion.id, text: '4', isCorrect: true, order: 0 },
    { questionId: singleQuestion.id, text: '5', isCorrect: false, order: 1 },
  ],
});

const matchQuestion = await prisma.testQuestion.create({
  data: { blockId: testBlock.id, type: 'match', data: { text: 'Сопоставьте' }, order: 1 },
});

await prisma.testPair.createMany({
  data: [
    { questionId: matchQuestion.id, left: 'a', right: '1', order: 0 },
    { questionId: matchQuestion.id, left: 'b', right: '2', order: 1 },
  ],
});

await prisma.testQuestion.create({
  data: { blockId: testBlock.id, type: 'card', data: { front: 'Вопрос', back: 'Ответ' }, order: 2 },
});

const memoBlock = await prisma.block.create({
  data: { courseId: course.id, type: 'memo', title: 'Памятка', order: 2 },
});

const memoSlide = await prisma.memoSlide.create({
  data: { blockId: memoBlock.id, title: 'Слайд 1', order: 0 },
});

const memoTitleDoc = textDoc('Форматированная карточка');

await prisma.memoCell.create({
  data: {
    blockId: memoBlock.id,
    slideId: memoSlide.id,
    title: 'Форматированная карточка',
    titleDoc: memoTitleDoc,
    body: textDoc('Не забыть'),
    order: 0,
  },
});

const glossaryBlock = await prisma.block.create({
  data: { courseId: course.id, type: 'glossary', title: 'Глоссарий', order: 3 },
});

const glossarySection = await prisma.glossarySection.create({
  data: { blockId: glossaryBlock.id, title: 'Раздел 1', order: 0 },
});

await prisma.glossaryTerm.createMany({
  data: [
    {
      blockId: glossaryBlock.id,
      sectionId: glossarySection.id,
      term: 'Курс',
      definition: textDoc('Набор блоков'),
      order: 0,
    },
    {
      blockId: glossaryBlock.id,
      sectionId: glossarySection.id,
      term: 'Блок',
      // Тело из фрагментов с аудио: проверяем переезд аудио в теле карточки
      // (ТЗ «Аудио», п. 8.3).
      definition: {
        version: 2,
        contents: [
          { id: 'text-1', type: 'text', width: 100, data: textDoc('Часть курса') },
          {
            id: 'audio-1',
            type: 'audio',
            width: 100,
            data: {
              fileId: audioFile.id,
              url: audioFile.path,
              title: 'Озвучка термина',
              duration: 5.4,
              mimeType: 'audio/mpeg',
              size: AUDIO_BYTES.length,
              align: 'center',
            },
          },
        ],
      },
      order: 1,
    },
  ],
});

// ===== права на экспорт =====
const noToken = await download(`/api/courses/${course.id}/export`);
check('экспорт без токена -> 401', noToken.status === 401, noToken.status);

const readerExport = await download(`/api/courses/${course.id}/export`, readerToken);
check('экспорт reader-ом -> 403', readerExport.status === 403, readerExport.status);

const unknownExport = await download('/api/courses/no-such-course/export', token);
check('экспорт неизвестного курса -> 404', unknownExport.status === 404, unknownExport.status);

// ===== успешный экспорт =====
const auditBefore = await prisma.auditLog.count();
const exported = await download(`/api/courses/${course.id}/export`, token);
const disposition = exported.headers.get('content-disposition');
const expectedName = downloadFileName(course.title);

check('экспорт -> 200', exported.status === 200, exported.status);
check(
  'Content-Type: application/zip',
  /application\/zip/.test(exported.headers.get('content-type') ?? ''),
  exported.headers.get('content-type'),
);
check(
  'Content-Length совпадает с телом',
  Number(exported.headers.get('content-length')) === exported.buffer.length,
  exported.headers.get('content-length'),
);
check('тело начинается с PK', exported.buffer[0] === 0x50 && exported.buffer[1] === 0x4b);
check('Content-Disposition: attachment', /^attachment;/.test(disposition ?? ''), disposition);
check(
  'Content-Disposition: ASCII-имя без кириллицы',
  /filename="[a-z0-9-]*\.zip"/.test(disposition ?? ''),
  disposition,
);
check(
  'Content-Disposition: имя с названием курса (UTF-8)',
  headerFilename(disposition) === expectedName,
  { actual: headerFilename(disposition), expected: expectedName },
);
check('аудит: GET-экспорт не пишет AuditLog', (await prisma.auditLog.count()) === auditBefore);

const zip = new AdmZip(exported.buffer);
const entryNames = zip.getEntries().map((entry) => entry.entryName).sort();
const manifest = JSON.parse(zip.readAsText('course.json'));

check('в архиве есть course.json', entryNames.includes('course.json'));
check(
  'в архиве есть files/ с картинкой и аудио',
  entryNames.filter((name) => name.startsWith('files/')).length === 2,
  entryNames,
);
check('манифест: format и version', manifest.format === 'course-builder' && manifest.version === 1);
check(
  'манифест: название и описание курса',
  manifest.course.title === course.title && manifest.course.description === course.description,
);
check(
  'манифест: 4 блока в исходном порядке',
  manifest.blocks.map((block) => block.type).join(',') === 'theory,test,memo,glossary',
  manifest.blocks.map((block) => block.type),
);

const theoryJson = manifest.blocks[0];
const [textContent, imageContent] = slideFragments(theoryJson.slides[0]);

check('теория: три слайда', theoryJson.slides.length === 3, theoryJson.slides.length);
check(
  'теория: старый слайд обёрнут в одну карточку без названия',
  theoryJson.slides[0].contents.length === 1 &&
    theoryJson.slides[0].contents[0].type === 'card' &&
    theoryJson.slides[0].contents[0].data.title === '' &&
    theoryJson.slides[0].contents[0].data.header.icon === 'none' &&
    theoryJson.slides[0].contents[0].width === undefined,
  theoryJson.slides[0].contents[0],
);
check('теория: обложка указывает на картинку', theoryJson.coverImage === imageFile.path);
check(
  'теория: картинка ссылается на исходный файл',
  imageContent.type === 'image' &&
    imageContent.data.fileId === imageFile.id &&
    imageContent.data.url === imageFile.path,
  imageContent.data,
);
check(
  'теория: ширины колонок сохранены',
  textContent.width === 66 && imageContent.width === 33,
  [textContent.width, imageContent.width],
);
check(
  'теория: чек-лист на втором слайде',
  slideFragments(theoryJson.slides[1])[0].type === 'checklist' &&
    slideFragments(theoryJson.slides[1])[0].data.items[0].text === 'Пункт',
);

const [, audioContent, externalAudio] = slideFragments(theoryJson.slides[1]);

check(
  'теория: аудио ссылается на исходный файл и сохраняет ширину',
  audioContent?.type === 'audio' &&
    audioContent.data.fileId === audioFile.id &&
    audioContent.data.url === audioFile.path &&
    audioContent.width === 66,
  audioContent,
);
check(
  'теория: аудио сохраняет название, длительность и выравнивание',
  audioContent?.data.title === 'Звонок с клиентом' &&
    audioContent.data.duration === 12.5 &&
    audioContent.data.align === 'left' &&
    audioContent.data.mimeType === 'audio/mpeg',
  audioContent?.data,
);
check(
  'теория: внешнее аудио без файла сохранено как есть',
  externalAudio?.type === 'audio' &&
    externalAudio.data.fileId === null &&
    externalAudio.data.url === 'https://example.com/records/call.mp3',
  externalAudio?.data,
);

const framedCard = theoryJson.slides[2].contents[0];
check(
  'теория: карточка едет как есть — слайд с карточкой не оборачивается',
  theoryJson.slides[2].contents.length === 1 &&
    framedCard?.type === 'card' &&
    framedCard.width === 66 &&
    framedCard.data?.title === 'Суть за 30 секунд' &&
    framedCard.data?.titleDoc?.type === 'doc' &&
    framedCard.data?.header?.icon === 'book' &&
    framedCard.data?.padding === 24 &&
    framedCard.data?.fill?.color === '#FFF3BF' &&
    framedCard.data?.border?.color === '#4B3F9E' &&
    framedCard.data?.border?.width === 2 &&
    framedCard.data?.contents?.map((content) => content.type).join(',') === 'text,card',
  theoryJson.slides[2].contents,
);
check(
  'теория: подкарточка во всю ширину, её чек-лист на месте',
  framedCard?.data?.contents?.[1]?.type === 'card' &&
    framedCard.data.contents[1].width === 100 &&
    framedCard.data.contents[1].data?.title === 'Подкарточка' &&
    framedCard.data.contents[1].data?.contents?.[0]?.type === 'checklist' &&
    framedCard.data.contents[1].data?.contents?.[0]?.data?.items?.[0]?.text === 'Пункт',
  framedCard?.data?.contents?.[1],
);

const testJson = manifest.blocks[1];
const [singleJson, matchJson, cardJson] = testJson.questions;

check(
  'тест: группа и три вопроса',
  testJson.groups.length === 1 && testJson.groups[0].name === 'Группа A' && testJson.questions.length === 3,
);
check('тест: вопрос группы получает groupIndex', singleJson.groupIndex === 0, singleJson.groupIndex);
check(
  'тест: варианты и пояснение',
  singleJson.options.length === 2 && singleJson.options[0].isCorrect === true && singleJson.explanation?.type === 'doc',
  singleJson.options,
);
check(
  'тест: пары сопоставления',
  matchJson.type === 'match' && matchJson.pairs.length === 2 && matchJson.pairs[1].right === '2',
);
check('тест: карточка', cardJson.type === 'card' && cardJson.data.front === 'Вопрос');
check(
  'памятка: слайд с карточкой и телом из фрагментов',
  manifest.blocks[2].memoSlides.length === 1 &&
    manifest.blocks[2].memoSlides[0].cells.length === 1 &&
    manifest.blocks[2].memoSlides[0].cells[0].titleDoc?.type === 'doc' &&
    cardBodyView(manifest.blocks[2].memoSlides[0].cells[0].body).contents[0].type === 'text',
  manifest.blocks[2].memoSlides,
);
check(
  'глоссарий: два термина, у второго тело из текста и аудио',
  manifest.blocks[3].terms.length === 2 &&
    manifest.blocks[3].terms.map((term) => cardBodyView(term.definition).contents.length).join(',') === '1,2',
  manifest.blocks[3].terms,
);

const glossaryAudio = manifest.blocks[3]?.terms?.[1]
  ? cardBodyView(manifest.blocks[3].terms[1].definition).contents[1]
  : null;

check(
  'глоссарий: аудио в теле термина ссылается на файл и хранит подпись',
  glossaryAudio?.type === 'audio' &&
    glossaryAudio.data.fileId === audioFile.id &&
    glossaryAudio.data.url === audioFile.path &&
    glossaryAudio.data.title === 'Озвучка термина' &&
    glossaryAudio.data.duration === 5.4,
  glossaryAudio,
);
check(
  'глоссарий: раздел с терминами в манифесте',
  manifest.blocks[3].glossarySections?.length === 1 &&
    manifest.blocks[3].glossarySections[0].title === 'Раздел 1' &&
    manifest.blocks[3].glossarySections[0].terms.length === 2,
  manifest.blocks[3].glossarySections,
);
check(
  'манифест: два файла — картинка и аудио со своими mimeType',
  manifest.files.length === 2 &&
    manifest.files.filter((file) => file.mimeType === 'image/png').length === 1 &&
    manifest.files.filter((file) => file.mimeType === 'audio/mpeg').length === 1,
  manifest.files,
);
check(
  'манифест: счётчик аудиофрагментов (2 в теории + 1 в теле термина)',
  manifest.stats?.audio === 3,
  manifest.stats,
);

const imageEntry = manifest.files[0] ? zip.getEntry(manifest.files[0].name) : null;
check(
  'картинка в архиве совпадает по байтам',
  Boolean(imageEntry) && imageEntry.getData().equals(PIXEL_PNG),
);

const audioManifestFile = manifest.files.find((file) => file.mimeType === 'audio/mpeg');
const audioEntry = audioManifestFile ? zip.getEntry(audioManifestFile.name) : null;
check(
  'аудио в архиве совпадает по байтам',
  Boolean(audioEntry) && audioEntry.getData().equals(AUDIO_BYTES),
  audioManifestFile,
);

const parsed = readCourseArchive(exported.buffer);
check('архив проходит валидатор импорта', parsed.ok === true, parsed.message);

// ===== аудио: ссылка на файл, которого нет в архиве → 400 (п. 8.3) =====
const orphanZip = new AdmZip(exported.buffer);
const orphanManifest = JSON.parse(orphanZip.readAsText('course.json'));
const orphanAudio = slideFragments(orphanManifest.blocks[0].slides[1])[1];
orphanAudio.data = {
  ...orphanAudio.data,
  fileId: null,
  url: '/uploads/step14-orphan.mp3',
};
orphanZip.updateFile('course.json', Buffer.from(JSON.stringify(orphanManifest), 'utf8'));

const orphanParsed = readCourseArchive(orphanZip.toBuffer());
check(
  'импорт: аудио со ссылкой на файл вне архива — валидатор отклоняет',
  orphanParsed.ok === false && /отсутствует в архиве/.test(orphanParsed.message ?? ''),
  orphanParsed,
);

const orphanImport = await sendArchive(orphanZip.toBuffer(), { token });
check(
  'импорт: архив с аудио на файл вне архива -> 400',
  orphanImport.status === 400 && /отсутствует в архиве/.test(orphanImport.body?.message ?? ''),
  orphanImport.body,
);

// ===== round-trip: импорт экспортированного архива =====
const imported = await sendArchive(exported.buffer, { token });
const stats = imported.body?.stats;

check('импорт экспортированного архива -> 201', imported.status === 201, imported.body);
check(
  // `stats.contents` — фрагменты верхнего уровня слайда: два старых слайда
  // обёрнуты в одну карточку (п. 6 ТЗ «Карточка»), третий слайд со своей
  // карточкой остаётся как есть — итого три записи контента.
  'импорт: счётчики совпадают',
  stats?.blocks === 4 &&
    stats.slides === 3 &&
    stats.contents === 3 &&
    stats.groups === 1 &&
    stats.questions === 3 &&
    stats.memoSlides === 1 &&
    stats.memoCells === 1 &&
    stats.terms === 2 &&
    stats.files === 2 &&
    stats.audio === 3,
  stats,
);
check(
  'импорт: название и описание курса',
  imported.body?.course?.title === course.title && imported.body?.course?.description === course.description,
);

const importedId = imported.body?.course?.id;
const reExported = await download(`/api/courses/${importedId}/export`, token);
check('повторный экспорт импортированного курса -> 200', reExported.status === 200, reExported.status);

const secondManifest = JSON.parse(new AdmZip(reExported.buffer).readAsText('course.json'));
const firstView = normalizeManifest(manifest);
const secondView = normalizeManifest(secondManifest);

check(
  'round-trip: манифесты эквивалентны',
  JSON.stringify(firstView) === JSON.stringify(secondView),
  firstDifference(firstView, secondView),
);

const reexportedCard = secondManifest.blocks[0].slides[2].contents[0];
check(
  'импорт: карточка с подкарточкой осталась одной карточкой (повторно не обёрнута)',
  secondManifest.blocks[0].slides[2].contents.length === 1 &&
    reexportedCard?.type === 'card' &&
    reexportedCard.data?.title === 'Суть за 30 секунд' &&
    reexportedCard.data?.header?.icon === 'book' &&
    reexportedCard.data?.padding === 24 &&
    reexportedCard.data?.fill?.color === '#FFF3BF' &&
    reexportedCard.data?.contents?.map((content) => content.type).join(',') === 'text,card',
  secondManifest.blocks[0].slides[2].contents,
);
check(
  'импорт: подкарточка сохранила название, ширину и чек-лист',
  reexportedCard?.data?.contents?.[1]?.type === 'card' &&
    reexportedCard.data.contents[1].width === 100 &&
    reexportedCard.data.contents[1].data?.title === 'Подкарточка' &&
    reexportedCard.data.contents[1].data?.contents?.[0]?.type === 'checklist',
  reexportedCard?.data?.contents?.[1],
);

const importedFile = secondManifest.files[0]
  ? await prisma.file.findFirst({ where: { path: secondManifest.files[0].path } })
  : null;
const importedDisk = importedFile ? path.join(UPLOADS_DIR, path.basename(importedFile.path)) : '';

check(
  'импорт: картинка на диске под новым именем и с теми же байтами',
  Boolean(importedFile) &&
    importedFile.id !== imageFile.id &&
    fs.existsSync(importedDisk) &&
    fs.readFileSync(importedDisk).equals(PIXEL_PNG),
);
check(
  'импорт: картинка контента ссылается на новый файл',
  slideFragments(secondManifest.blocks[0].slides[0])[1].data.fileId === importedFile?.id,
);
check('импорт: обложка блока обновлена на новый файл', secondManifest.blocks[0].coverImage === importedFile?.path);

const secondAudioFile = secondManifest.files.find((file) => file.mimeType === 'audio/mpeg');
const importedAudioRecord = secondAudioFile
  ? await prisma.file.findFirst({ where: { path: secondAudioFile.path } })
  : null;
const importedAudioDisk = importedAudioRecord
  ? path.join(UPLOADS_DIR, path.basename(importedAudioRecord.path))
  : '';

check(
  'импорт: аудио на диске под новым именем и с теми же байтами',
  Boolean(importedAudioRecord) &&
    importedAudioRecord.id !== audioFile.id &&
    importedAudioRecord.mimeType === 'audio/mpeg' &&
    fs.existsSync(importedAudioDisk) &&
    fs.readFileSync(importedAudioDisk).equals(AUDIO_BYTES),
  importedAudioRecord,
);
check(
  'импорт: аудио в теории ссылается на новый файл',
  slideFragments(secondManifest.blocks[0].slides[1])[1].data.fileId === importedAudioRecord?.id &&
    slideFragments(secondManifest.blocks[0].slides[1])[1].data.url === importedAudioRecord?.path,
  slideFragments(secondManifest.blocks[0].slides[1])[1].data,
);
check(
  'импорт: аудио в теле термина ссылается на тот же новый файл',
  cardBodyView(secondManifest.blocks[3].terms[1].definition).contents[1].data.fileId ===
    importedAudioRecord?.id,
);
check(
  'импорт: внешнее аудио осталось внешней ссылкой',
  slideFragments(secondManifest.blocks[0].slides[1])[2].data.fileId === null &&
    slideFragments(secondManifest.blocks[0].slides[1])[2].data.url === 'https://example.com/records/call.mp3',
  slideFragments(secondManifest.blocks[0].slides[1])[2].data,
);

// ===== 409: файл из БД пропал с диска =====
const missingCourse = await prisma.course.create({
  data: { title: `${TEST_PREFIX} без файла`, order: 1001 },
});
const missingBlock = await prisma.block.create({
  data: { courseId: missingCourse.id, type: 'theory', title: 'Битый блок', order: 0 },
});
const missingSlide = await prisma.theorySlide.create({
  data: { blockId: missingBlock.id, order: 0 },
});
const missingFile = await prisma.file.create({
  data: { path: '/uploads/step14-missing.png', mimeType: 'image/png', size: 10 },
});

await prisma.theoryContent.create({
  data: {
    slideId: missingSlide.id,
    type: 'image',
    data: { fileId: missingFile.id, url: missingFile.path, alt: '', caption: '', width: 100, align: 'center' },
    order: 0,
  },
});

const missingExport = await download(`/api/courses/${missingCourse.id}/export`, token);
let missingBody = null;
try {
  missingBody = JSON.parse(missingExport.buffer.toString('utf8'));
} catch {
  missingBody = null;
}

check('файл пропал с диска -> 409', missingExport.status === 409, missingExport.status);
check(
  '409: сообщение про папку загрузок',
  /папке загрузок/.test(missingBody?.message ?? ''),
  missingBody,
);

// ===== курс без блоков =====
const emptyCourse = await prisma.course.create({ data: { title: `${TEST_PREFIX} пустой`, order: 1002 } });
const emptyExport = await download(`/api/courses/${emptyCourse.id}/export`, token);
const emptyManifest =
  emptyExport.status === 200 ? JSON.parse(new AdmZip(emptyExport.buffer).readAsText('course.json')) : null;

check(
  'курс без блоков: 200 и пустой манифест',
  emptyExport.status === 200 && emptyManifest?.blocks?.length === 0 && emptyManifest?.files?.length === 0,
  emptyManifest,
);

const emptyImport = await sendArchive(emptyExport.buffer, { token });
check(
  'курс без блоков импортируется',
  emptyImport.status === 201 && emptyImport.body?.stats?.blocks === 0,
  emptyImport.body,
);

// ===== картинка без файла и внешняя ссылка =====
const plainCourse = await prisma.course.create({
  data: { title: `${TEST_PREFIX} пустая картинка`, order: 1003 },
});
const plainBlock = await prisma.block.create({
  data: { courseId: plainCourse.id, type: 'theory', title: 'Пустые картинки', order: 0 },
});
const plainSlide = await prisma.theorySlide.create({
  data: { blockId: plainBlock.id, order: 0 },
});

await prisma.theoryContent.createMany({
  data: [
    {
      slideId: plainSlide.id,
      type: 'image',
      data: { fileId: null, url: '', alt: '', caption: '', width: 100, align: 'center' },
      order: 0,
    },
    {
      slideId: plainSlide.id,
      type: 'image',
      data: {
        fileId: null,
        url: 'https://example.com/pic.png',
        alt: 'Внешняя',
        caption: '',
        width: 100,
        align: 'center',
      },
      order: 1,
    },
  ],
});

const plainExport = await download(`/api/courses/${plainCourse.id}/export`, token);
const plainManifest =
  plainExport.status === 200 ? JSON.parse(new AdmZip(plainExport.buffer).readAsText('course.json')) : null;

check(
  'картинка без файла и внешняя ссылка: 200 без files/',
  plainExport.status === 200 && plainManifest?.files?.length === 0,
  { status: plainExport.status, files: plainManifest?.files },
);
check(
  'внешняя картинка сохранена как есть',
  slideFragments(plainManifest?.blocks[0].slides[0])[1]?.data.url === 'https://example.com/pic.png',
  slideFragments(plainManifest?.blocks[0].slides[0])[1]?.data,
);
check(
  'архив с внешней картинкой проходит валидатор импорта',
  plainExport.status === 200 && readCourseArchive(plainExport.buffer).ok === true,
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const testFiles = await prisma.file.findMany({
  where: { createdAt: { gte: startedAt } },
  select: { id: true, path: true },
});

await prisma.file.deleteMany({ where: { id: { in: testFiles.map((file) => file.id) } } });

for (const file of testFiles) {
  try {
    fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(file.path)));
  } catch {
    // файла уже нет — не мешает проверке
  }
}

await prisma.auditLog.deleteMany({
  where: { entity: { in: ['Course', 'File'] }, createdAt: { gte: startedAt } },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'step14-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовые файлы удалены с диска',
  testFiles.every((file) => !fs.existsSync(path.join(UPLOADS_DIR, path.basename(file.path)))),
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('step14-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-step14: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;
