/**
 * Смоук Шага 13: импорт курса из ZIP-архива.
 * Запуск (из папки server): node scripts/smoke-step13.mjs
 *
 * Экспорта ещё нет (Шаг 14), поэтому архив собирается в самом скрипте:
 * course.json + files/pixel.png. Проверяются разбор архива, права, откат
 * при ошибках и главное — замена fileId/url картинок на новые.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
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

/** POST /api/courses/import с архивом в поле `file`. */
function sendArchive(buffer, { token, filename = 'course.zip' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/zip' }), filename);
  return req('/api/courses/import', { method: 'POST', form, token });
}

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });

/**
 * Фрагменты слайда: архив без карточек при импорте оборачивается в одну
 * карточку без названия (ТЗ «Карточка», п. 3.3 и 6), поэтому содержимое
 * слайда ищем внутри неё.
 */
function slideFragments(slide) {
  const list = slide?.contents ?? [];
  const card = list.find((item) => item?.type === 'card');

  return card ? (card.data?.contents ?? []) : list;
}
// Аудит пишется в res.on('finish') асинхронно — даём записи дойти до БД
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const startedAt = new Date();
const TEST_PREFIX = 'Шаг 13:';

// 1×1 PNG — настоящая картинка, которую можно отдать статикой и сверить по байтам
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const textDoc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// Запись (ТЗ «Аудио», п. 10.2): заголовок ID3 + добивка, чтобы файл прошёл
// проверку сигнатуры и совпал по байтам после импорта.
const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1021, 5)]);
const AUDIO_NAME = 'files/record.mp3';

/** Манифест курса: теория с картинкой и аудио, тест и глоссарий. */
function buildManifest({ fileId, url, audioFileId, audioUrl, overrides = {} } = {}) {
  return {
    format: 'course-builder',
    version: 1,
    exportedAt: new Date().toISOString(),
    course: { title: `${TEST_PREFIX} импорт`, description: 'Проверка импорта архива' },
    files: [
      ...(fileId ? [{ id: fileId, path: url, name: 'files/pixel.png', mimeType: 'image/png' }] : []),
      ...(audioFileId
        ? [{ id: audioFileId, path: audioUrl, name: AUDIO_NAME, mimeType: 'audio/mpeg' }]
        : []),
    ],
    blocks: [
      {
        type: 'theory',
        title: 'Теория',
        description: 'Слайды с текстом и картинкой',
        coverImage: url ?? null,
        slides: [
          {
            title: 'Слайд 1',
            contents: [
              { type: 'text', width: 66, data: textDoc('Первый слайд') },
              {
                type: 'image',
                width: 33,
                data: { fileId: fileId ?? null, url: url ?? '', alt: 'Пиксель', caption: 'Точка', width: 100, align: 'center' },
              },
              {
                type: 'audio',
                width: 66,
                data: {
                  fileId: audioFileId ?? null,
                  url: audioUrl ?? '',
                  title: 'Озвучка слайда',
                  duration: 30,
                  mimeType: 'audio/mpeg',
                  size: AUDIO_BYTES.length,
                  align: 'center',
                },
              },
            ],
          },
          {
            title: 'Слайд 2',
            contents: [
              {
                type: 'checklist',
                data: { title: 'Чек-лист', columns: 1, items: [{ id: '1', text: 'Пункт', checked: true }] },
              },
            ],
          },
        ],
      },
      {
        type: 'test',
        title: 'Тест',
        groups: [{ name: 'Группа A' }],
        questions: [
          {
            type: 'single',
            data: { text: 'Сколько будет 2 + 2?' },
            options: [
              { text: '4', isCorrect: true },
              { text: '5', isCorrect: false },
            ],
            explanation: textDoc('Потому что'),
            groupIndex: 0,
          },
          {
            type: 'match',
            data: { text: 'Сопоставьте буквы и цифры' },
            pairs: [
              { left: 'a', right: '1' },
              { left: 'b', right: '2' },
            ],
          },
          { type: 'card', data: { front: 'Вопрос', back: 'Ответ' } },
        ],
      },
      {
        type: 'glossary',
        title: 'Глоссарий',
        terms: [{ term: 'Курс', definition: textDoc('Набор блоков') }],
      },
    ],
    ...overrides,
  };
}

/** ZIP с манифестом; картинка и запись кладутся в files/ (или во вложенную папку). */
function buildArchive(manifest, { withImage = true, withAudio, prefix = '' } = {}) {
  const zip = new AdmZip();
  // Аудио кладём в архив, если манифест его обещает: тест «файла нет в ZIP»
  // отключает запись явно (withAudio: false).
  const hasAudioInManifest = (manifest.files ?? []).some((item) => String(item?.mimeType).startsWith('audio/'));

  zip.addFile(`${prefix}course.json`, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  if (withImage) zip.addFile(`${prefix}files/pixel.png`, PIXEL_PNG);
  if (withAudio ?? hasAudioInManifest) zip.addFile(`${prefix}${AUDIO_NAME}`, AUDIO_BYTES);
  return zip.toBuffer();
}

/** Байты по адресу /uploads/... через тот же сервер. */
async function fetchUpload(url) {
  const res = await fetch(base + url);
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
}

const uploadedPaths = () => fs.readdirSync(UPLOADS_DIR);

// ===== чистая песочница =====
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.user.deleteMany({ where: { login: { startsWith: 'step13-' } } });

const reader = await prisma.user.create({
  data: { login: 'step13-reader', passwordHash: 'not-used', role: 'reader' },
});
const readerToken = signToken(reader);

const admin = await req('/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'admin123' } });
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

const courseCount = () => prisma.course.count();
const fileCount = () => prisma.file.count();

check('POST /courses/import без токена -> 401', (await sendArchive(buildArchive(buildManifest()))).status === 401);

const readerImport = await sendArchive(buildArchive(buildManifest()), { token: readerToken });
check('POST /courses/import reader-ом -> 403', readerImport.status === 403, readerImport.status);

// Исходная картинка: грузим через API, как это делает редактор слайда.
const sourceForm = new FormData();
sourceForm.append('file', new Blob([PIXEL_PNG], { type: 'image/png' }), 'pixel.png');
const uploaded = await req('/api/files', { method: 'POST', token, form: sourceForm });
const sourceFile = uploaded.body?.file;
check('исходная картинка загружена', uploaded.status === 201 && Boolean(sourceFile?.id), uploaded.status);

const sourceImage = await fetchUpload(sourceFile.url);
check('исходная картинка отдаётся статикой', sourceImage.status === 200);

// ===== ошибки разбора: 400 и ничего не создано =====
const coursesBefore = await courseCount();
const filesBefore = await fileCount();
const uploadsBefore = uploadedPaths().length;

// Аудио в архиве: id/url исходника условные — импорт всё равно заводит новый
// File, а проверяем мы замену ссылок и сохранность полей фрагмента.
const SOURCE_AUDIO = { id: 'step13-record-file', url: '/uploads/step13-record.mp3' };

const manifestWithSource = (overrides) =>
  buildManifest({
    fileId: sourceFile.id,
    url: sourceFile.url,
    audioFileId: SOURCE_AUDIO.id,
    audioUrl: SOURCE_AUDIO.url,
    overrides,
  });

const notZip = await sendArchive(Buffer.from('это не архив', 'utf8'), { token });
check('не ZIP -> 400', notZip.status === 400 && /ZIP/.test(notZip.body?.message ?? ''), notZip.body);

const onlyFiles = new AdmZip();
onlyFiles.addFile('files/pixel.png', PIXEL_PNG);
const noManifest = await sendArchive(onlyFiles.toBuffer(), { token });
check(
  'архив без course.json -> 400',
  noManifest.status === 400 && /course\.json/.test(noManifest.body?.message ?? ''),
  noManifest.body,
);

const brokenJsonZip = new AdmZip();
brokenJsonZip.addFile('course.json', Buffer.from('{ "course": ', 'utf8'));
const brokenJson = await sendArchive(brokenJsonZip.toBuffer(), { token });
check('битый JSON -> 400', brokenJson.status === 400, brokenJson.body);

const wrongFormat = await sendArchive(
  buildArchive(manifestWithSource({ format: 'other-format' })),
  { token },
);
check('чужой format -> 400', wrongFormat.status === 400, wrongFormat.body);

const futureVersion = await sendArchive(buildArchive(manifestWithSource({ version: 99 })), { token });
check(
  'версия архива новее -> 400',
  futureVersion.status === 400 && /версия/i.test(futureVersion.body?.message ?? ''),
  futureVersion.body,
);

const emptyTitle = await sendArchive(
  buildArchive(manifestWithSource({ course: { title: '   ' } })),
  { token },
);
check('пустое название курса -> 400', emptyTitle.status === 400, emptyTitle.body);

const badBlockType = await sendArchive(
  buildArchive(manifestWithSource({ blocks: [{ type: 'quiz', title: 'Блок' }] })),
  { token },
);
check(
  'неизвестный тип блока -> 400',
  badBlockType.status === 400 && badBlockType.body?.message?.includes('blocks[0].type'),
  badBlockType.body,
);

const extraContent = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [{ type: 'theory', title: 'Теория', questions: [{ type: 'card', data: { front: 'a' } }] }],
    }),
  ),
  { token },
);
check('чужое содержимое у блока -> 400', extraContent.status === 400, extraContent.body);

// Блок «Памятка» удалён из продукта: архивы с ним не импортируются
const memoBlockArchive = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'memo',
          title: 'Памятка',
          memoSlides: [{ title: 'Слайд', cells: [{ title: 'Карточка', body: textDoc('Текст') }] }],
        },
      ],
    }),
  ),
  { token },
);
check(
  'архив с блоком «Памятка» -> 400',
  memoBlockArchive.status === 400 && memoBlockArchive.body?.message?.includes('blocks[0].type'),
  memoBlockArchive.body,
);

const memoFieldsInTheory = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'theory',
          title: 'Теория',
          memoSlides: [{ title: 'Слайд', cells: [] }],
          slides: [],
        },
      ],
    }),
  ),
  { token },
);
check(
  'поля памятки в блоке теории -> 400',
  memoFieldsInTheory.status === 400 && /Памятка/.test(memoFieldsInTheory.body?.message ?? ''),
  memoFieldsInTheory.body,
);

// Тип фрагмента «Важное» удалён: архив с ним отклоняется с путём до фрагмента
const importantFragmentArchive = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'theory',
          title: 'Теория',
          slides: [{ title: 'Слайд', contents: [{ type: 'important', data: textDoc('Важное') }] }],
        },
      ],
    }),
  ),
  { token },
);
check(
  'архив с фрагментом «important» -> 400 с путём',
  importantFragmentArchive.status === 400 &&
    importantFragmentArchive.body?.message?.includes('blocks[0].slides[0].contents[0].type'),
  importantFragmentArchive.body,
);


const missingFile = await sendArchive(
  buildArchive(manifestWithSource(), { withImage: false }),
  { token },
);
check(
  'файла из манифеста нет в ZIP -> 400',
  missingFile.status === 400 && /в архиве нет файла/.test(missingFile.body?.message ?? ''),
  missingFile.body,
);

const missingRef = await sendArchive(
  buildArchive(
    manifestWithSource({
      files: [],
      blocks: [
        {
          type: 'theory',
          title: 'Теория',
          slides: [
            {
              contents: [
                { type: 'image', data: { fileId: sourceFile.id, url: sourceFile.url, alt: '', caption: '' } },
              ],
            },
          ],
        },
      ],
    }),
  ),
  { token },
);
check(
  'картинка ссылается на файл вне архива -> 400',
  missingRef.status === 400 && /отсутствует в архиве/.test(missingRef.body?.message ?? ''),
  missingRef.body,
);

// Аудио (ТЗ «Аудио», п. 10.2): запись из манифеста должна лежать в ZIP,
// а ссылка на файл вне архива — отказ до создания курса.
const missingAudioFile = await sendArchive(buildArchive(manifestWithSource(), { withAudio: false }), { token });
check(
  'аудиофайла из манифеста нет в ZIP -> 400',
  missingAudioFile.status === 400 && /в архиве нет файла/.test(missingAudioFile.body?.message ?? ''),
  missingAudioFile.body,
);

const outsideAudioManifest = buildManifest({ audioFileId: SOURCE_AUDIO.id, audioUrl: SOURCE_AUDIO.url });
outsideAudioManifest.files = [];
const audioOutsideArchive = await sendArchive(buildArchive(outsideAudioManifest), { token });
check(
  'аудио ссылается на файл вне архива -> 400',
  audioOutsideArchive.status === 400 &&
    /отсутствует в архиве/.test(audioOutsideArchive.body?.message ?? ''),
  audioOutsideArchive.body,
);

const noCorrectOption = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'test',
          title: 'Тест',
          questions: [
            {
              type: 'single',
              data: { text: 'Вопрос' },
              options: [
                { text: 'a', isCorrect: false },
                { text: 'b', isCorrect: false },
              ],
            },
          ],
        },
      ],
    }),
  ),
  { token },
);
check('вопрос без верного варианта -> 400', noCorrectOption.status === 400, noCorrectOption.body);

const badGroupIndex = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'test',
          title: 'Тест',
          groups: [{ name: 'Одна' }],
          questions: [{ type: 'card', data: { front: 'a' }, groupIndex: 5 }],
        },
      ],
    }),
  ),
  { token },
);
check('groupIndex вне диапазона -> 400', badGroupIndex.status === 400, badGroupIndex.body);

const futureData = await sendArchive(
  buildArchive(
    manifestWithSource({
      blocks: [
        {
          type: 'theory',
          title: 'Теория',
          slides: [{ contents: [{ type: 'text', dataVersion: 99, data: textDoc('текст') }] }],
        },
      ],
    }),
  ),
  { token },
);
check('dataVersion новее -> 400', futureData.status === 400, futureData.body);


check('ошибки не создали курсы', (await courseCount()) === coursesBefore);
check('ошибки не создали записи File', (await fileCount()) === filesBefore);
check('ошибки не оставили файлов на диске', uploadedPaths().length === uploadsBefore);

// ===== успешный импорт =====
const importResponse = await sendArchive(buildArchive(manifestWithSource()), { token });
const imported = importResponse.body?.course;
const stats = importResponse.body?.stats;

check('POST /courses/import -> 201', importResponse.status === 201, importResponse.body?.message);
check(
  // `stats.contents` считает фрагменты верхнего уровня слайда: старые слайды
  // архива обёрнуты в одну карточку (п. 6 ТЗ «Карточка»), поэтому их по два —
  // по карточке на слайд.
  'stats: 3 блока, 2 слайда, 2 фрагмента (карточки-обёртки), 1 группа, 3 вопроса, 1 карточка, 1 термин, 2 файла (1 аудио)',
  stats?.blocks === 3 &&
    stats?.slides === 2 &&
    stats?.contents === 2 &&
    stats?.groups === 1 &&
    stats?.questions === 3 &&
    stats?.terms === 1 &&
    stats?.files === 2 &&
    stats?.audio === 1,
  stats,
);

const courseId = imported?.id;
const detail = await req(`/api/courses/${courseId}`, { token });
const blocks = detail.body?.course?.blocks ?? [];
check(
  'GET /courses/:id: блоки в порядке архива',
  blocks.map((block) => block.type).join(',') === 'theory,test,glossary',
  blocks.map((block) => block.type).join(','),
);
check(
  'заголовок и описание курса из архива',
  detail.body?.course?.title === `${TEST_PREFIX} импорт` && Boolean(detail.body?.course?.description),
);

const list = await req('/api/courses', { token });
check('импортированный курс попал в список', (list.body?.courses ?? []).some((course) => course.id === courseId));

const theoryId = blocks.find((block) => block.type === 'theory')?.id;
const slides = await req(`/api/slides?blockId=${theoryId}`, { token });
const slideList = slides.body?.slides ?? [];
check(
  'теория: 2 слайда, старый слайд обёрнут в одну карточку с 3 фрагментами',
  slideList.length === 2 &&
    slideList[0]?.contents?.length === 1 &&
    slideList[0].contents[0]?.type === 'card' &&
    slideList[0].contents[0]?.data?.title === '' &&
    (slideList[0].contents[0]?.data?.contents?.length ?? 0) === 3,
  slideList[0]?.contents?.[0],
);

const imageContent = slideFragments(slideList[0]).find((content) => content.type === 'image');
check('картинка: ширина колонки из архива', imageContent?.width === 33, imageContent?.width);
check(
  'картинка: fileId заменён на новый',
  Boolean(imageContent?.data?.fileId) && imageContent.data.fileId !== sourceFile.id,
  `${sourceFile.id} -> ${imageContent?.data?.fileId}`,
);
check(
  'картинка: url заменён на новый',
  typeof imageContent?.data?.url === 'string' &&
    imageContent.data.url.startsWith('/uploads/') &&
    imageContent.data.url !== sourceFile.url,
  `${sourceFile.url} -> ${imageContent?.data?.url}`,
);

const newImage = await fetchUpload(imageContent.data.url);
check('новый файл отдаётся и совпадает по байтам', newImage.status === 200 && newImage.buffer.equals(PIXEL_PNG));

const oldImage = await fetchUpload(sourceFile.url);
check('исходный файл курса-источника не тронут', oldImage.status === 200 && oldImage.buffer.equals(PIXEL_PNG));

const importedFile = await prisma.file.findUnique({
  where: { id: imageContent.data.fileId },
  select: { path: true, mimeType: true, size: true },
});
check(
  'File: путь, тип и размер',
  importedFile?.path === imageContent.data.url &&
    importedFile.mimeType === 'image/png' &&
    importedFile.size === PIXEL_PNG.length,
  importedFile,
);

check(
  'обложка блока переехала на новый файл',
  blocks.find((block) => block.type === 'theory')?.coverImage === imageContent.data.url,
);

// ===== аудио в импортированном курсе (ТЗ «Аудио», п. 10.2) =====
const audioContent = slideFragments(slideList[0]).find((content) => content.type === 'audio');

check(
  'аудио: третий фрагмент слайда, ширина колонки из архива',
  slideFragments(slideList[0]).map((content) => content.type).join(',') === 'text,image,audio' &&
    audioContent?.width === 66,
  { order: slideFragments(slideList[0]).map((content) => content.type).join(','), width: audioContent?.width },
);

check(
  'аудио: fileId и url заменены на новые',
  Boolean(audioContent?.data?.fileId) &&
    audioContent.data.fileId !== SOURCE_AUDIO.id &&
    typeof audioContent?.data?.url === 'string' &&
    audioContent.data.url.startsWith('/uploads/') &&
    audioContent.data.url !== SOURCE_AUDIO.url,
  { fileId: `${SOURCE_AUDIO.id} -> ${audioContent?.data?.fileId}`, url: `${SOURCE_AUDIO.url} -> ${audioContent?.data?.url}` },
);

check(
  'аудио: duration, title, mimeType, size и align сохранены',
  audioContent?.data?.duration === 30 &&
    audioContent?.data?.title === 'Озвучка слайда' &&
    audioContent?.data?.mimeType === 'audio/mpeg' &&
    audioContent?.data?.size === AUDIO_BYTES.length &&
    audioContent?.data?.align === 'center',
  audioContent?.data,
);

const newAudio = audioContent?.data?.url
  ? await fetchUpload(audioContent.data.url)
  : { status: 0, buffer: Buffer.alloc(0) };
check(
  'новый аудиофайл отдаётся и совпадает по байтам',
  newAudio.status === 200 && newAudio.buffer.equals(AUDIO_BYTES),
  { status: newAudio.status, size: newAudio.buffer.length },
);

const importedAudioFile = audioContent?.data?.fileId
  ? await prisma.file.findUnique({
      where: { id: audioContent.data.fileId },
      select: { path: true, mimeType: true, size: true },
    })
  : null;
check(
  'File: аудио — путь, тип и размер',
  importedAudioFile?.path === audioContent?.data?.url &&
    importedAudioFile?.mimeType === 'audio/mpeg' &&
    importedAudioFile?.size === AUDIO_BYTES.length,
  importedAudioFile,
);

// Внешняя ссылка на аудио: файла в архиве нет, ссылка остаётся как была.
const externalManifest = buildManifest({
  overrides: {
    course: { title: `${TEST_PREFIX} внешнее аудио` },
    blocks: [
      {
        type: 'theory',
        title: 'Теория',
        slides: [
          {
            title: 'Слайд',
            contents: [
              {
                type: 'audio',
                width: 100,
                data: {
                  fileId: null,
                  url: 'https://cdn.example.com/record.mp3',
                  title: 'Внешняя запись',
                  duration: 12,
                  mimeType: 'audio/mpeg',
                  size: 0,
                  align: 'left',
                },
              },
            ],
          },
        ],
      },
    ],
  },
});
const filesBeforeExternal = await fileCount();
const externalImport = await sendArchive(buildArchive(externalManifest), { token });
const externalBlocks = externalImport.body?.course
  ? ((await req(`/api/courses/${externalImport.body.course.id}`, { token })).body?.course?.blocks ?? [])
  : [];
const externalSlides = externalBlocks[0]
  ? ((await req(`/api/slides?blockId=${externalBlocks[0].id}`, { token })).body?.slides ?? [])
  : [];
const externalAudio = slideFragments(externalSlides[0]).find((content) => content.type === 'audio');

check(
  'внешняя ссылка на аудио: импорт -> 201, файл не требуется и ссылка не меняется',
  externalImport.status === 201 &&
    externalAudio?.data?.url === 'https://cdn.example.com/record.mp3' &&
    externalAudio?.data?.fileId === null &&
    externalAudio?.data?.duration === 12 &&
    (await fileCount()) === filesBeforeExternal,
  { status: externalImport.status, message: externalImport.body?.message, externalAudio },
);


// ===== тест и глоссарий =====
const testId = blocks.find((block) => block.type === 'test')?.id;
const groups = await req(`/api/test-groups?blockId=${testId}`, { token });
const questions = await req(`/api/questions?blockId=${testId}`, { token });
const questionList = questions.body?.questions ?? [];

check('тест: одна группа', (groups.body?.groups ?? []).length === 1);
check('тест: три вопроса в порядке архива', questionList.length === 3);

const single = questionList.find((question) => question.type === 'single');
check(
  'single: два варианта, один верный, группа по groupIndex',
  (single?.options ?? []).length === 2 &&
    (single?.options ?? []).filter((option) => option.isCorrect).length === 1 &&
    single?.groupId === groups.body?.groups?.[0]?.id,
  single?.groupId,
);
check('пояснение вопроса — Tiptap-документ', single?.explanation?.type === 'doc');

const match = questionList.find((question) => question.type === 'match');
check('match: две пары', (match?.pairs ?? []).length === 2);

const card = questionList.find((question) => question.type === 'card');
check('card: без вариантов, стороны на месте', (card?.options ?? []).length === 0 && card?.data?.front === 'Вопрос');

const glossaryId = blocks.find((block) => block.type === 'glossary')?.id;
const terms = await req(`/api/terms?blockId=${glossaryId}`, { token });
check(
  'глоссарий: термин с определением',
  terms.body?.terms?.[0]?.term === 'Курс' && Boolean(terms.body?.terms?.[0]?.definition),
);

// ===== повторный импорт: файлы не переиспользуются =====
const secondResponse = await sendArchive(buildArchive(manifestWithSource()), { token });
check('повторный импорт того же архива -> 201', secondResponse.status === 201, secondResponse.body?.message);

const secondDetail = await req(`/api/courses/${secondResponse.body?.course?.id}`, { token });
const secondTheoryId = (secondDetail.body?.course?.blocks ?? []).find((block) => block.type === 'theory')?.id;
const secondSlides = await req(`/api/slides?blockId=${secondTheoryId}`, { token });
const secondImage = slideFragments(secondSlides.body?.slides?.[0]).find((content) => content.type === 'image');

check(
  'повторный импорт: у картинки свой новый fileId',
  Boolean(secondImage?.data?.fileId) && secondImage.data.fileId !== imageContent.data.fileId,
  `${imageContent.data?.fileId} vs ${secondImage?.data?.fileId}`,
);
check('повторный импорт: новый файл доступен', (await fetchUpload(secondImage.data.url)).status === 200);

// ===== архив с вложенной папкой =====
const nestedResponse = await sendArchive(
  buildArchive(manifestWithSource({ course: { title: `${TEST_PREFIX} вложенная папка` } }), {
    prefix: 'course/',
  }),
  { token },
);
check('архив с course/ внутри -> 201', nestedResponse.status === 201, nestedResponse.body?.message);

// ===== архив с карточкой и подкарточкой (ТЗ «Карточка», п. 3.3) =====
// Слайд, где карточка уже есть, не оборачивается: карточка и её подкарточка
// импортируются как есть, stats считает одну запись контента.
const cardArchive = buildArchive(
  {
    format: 'course-builder',
    version: 1,
    exportedAt: new Date().toISOString(),
    course: { title: `${TEST_PREFIX} карточки`, description: 'Импорт карточек' },
    files: [],
    blocks: [
      {
        type: 'theory',
        title: 'Теория',
        slides: [
          {
            title: 'Слайд с карточкой',
            contents: [
              {
                type: 'card',
                width: 100,
                data: {
                  titleDoc: textDoc('Суть за 30 секунд'),
                  title: 'Суть за 30 секунд',
                  header: { icon: 'book', showToggle: true },
                  padding: 24,
                  contents: [
                    { type: 'text', width: 50, data: textDoc('Текст в карточке') },
                    {
                      type: 'card',
                      width: 33,
                      data: {
                        title: 'Подкарточка',
                        contents: [
                          {
                            type: 'checklist',
                            data: { title: 'Список', columns: 1, items: [{ id: '1', text: 'Пункт', checked: true }] },
                          },
                        ],
                      },
                    },
                  ],
                  fill: { color: '#FFF3BF' },
                  // Рамка по отдельным сторонам (ТЗ «Рамка по отдельным сторонам»):
                  // sides едет в архиве как есть.
                  border: { color: '#4B3F9E', width: 2, style: 'solid', sides: ['left'] },
                },
              },
            ],
          },
        ],
      },
    ],
  },
  { withImage: false, withAudio: false },
);

const cardImport = await sendArchive(cardArchive, { token });
const cardImportBlocks = cardImport.body?.course
  ? ((await req(`/api/courses/${cardImport.body.course.id}`, { token })).body?.course?.blocks ?? [])
  : [];
const cardImportSlides = cardImportBlocks[0]
  ? ((await req(`/api/slides?blockId=${cardImportBlocks[0].id}`, { token })).body?.slides ?? [])
  : [];
const importedCardContents = cardImportSlides[0]?.contents ?? [];
const importedCard = importedCardContents[0];

check(
  'архив с карточкой: слайд не оборачивается, карточка едет как есть',
  cardImport.status === 201 &&
    importedCardContents.length === 1 &&
    importedCard?.type === 'card' &&
    importedCard.width === 100 &&
    importedCard.data?.title === 'Суть за 30 секунд' &&
    importedCard.data?.header?.icon === 'book' &&
    importedCard.data?.padding === 24 &&
    importedCard.data?.fill?.color === '#FFF3BF' &&
    importedCard.data?.border?.color === '#4B3F9E' &&
    importedCard.data?.contents?.map((content) => content.type).join(',') === 'text,card',
  importedCardContents,
);
check(
  'архив с карточкой: стороны рамки sides доехали до данных',
  importedCard?.data?.border?.sides?.join(',') === 'left' && importedCard.data.cardBorder?.sides?.length === 4,
  { border: importedCard?.data?.border, cardBorder: importedCard?.data?.cardBorder },
);
check(
  'архив с карточкой: подкарточка во всю ширину, её чек-лист сохранён',
  importedCard?.data?.contents?.[1]?.type === 'card' &&
    importedCard.data.contents[1].width === 100 &&
    importedCard.data.contents[1].data?.title === 'Подкарточка' &&
    importedCard.data.contents[1].data?.contents?.[0]?.type === 'checklist' &&
    importedCard.data.contents[1].data?.contents?.[0]?.data?.items?.[0]?.text === 'Пункт',
  importedCard?.data?.contents?.[1],
);
check(
  'архив с карточкой: stats — 1 блок, 1 слайд, 1 фрагмент',
  cardImport.body?.stats?.blocks === 1 &&
    cardImport.body?.stats?.slides === 1 &&
    cardImport.body?.stats?.contents === 1,
  cardImport.body?.stats,
);

// ===== аудит =====
await pause();
const courseAudit = await prisma.auditLog.findFirst({
  where: { entity: 'Course', action: 'create', entityId: courseId, createdAt: { gte: startedAt } },
  select: { userId: true },
});
check('аудит: create Course с entityId импортированного курса', Boolean(courseAudit?.userId), courseAudit);

// ===== очистка =====
const testFiles = await prisma.file.findMany({
  where: { createdAt: { gte: startedAt } },
  select: { id: true, path: true },
});

await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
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
await prisma.user.deleteMany({ where: { login: { startsWith: 'step13-' } } });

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
fs.writeFileSync('step13-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-step13: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;

