/**
 * Смоук переработки глоссария (разделы и термины, Шаг 2 плана):
 * разделы `/api/glossary-sections`, термины с `sectionId`, `titleDoc`,
 * `related` и порядком редактора `/api/terms`.
 *
 * Запуск (из папки server): node scripts/smoke-glossary.mjs
 *
 * Проверяется: разделы блока (CRUD, авто-имя «Раздел N», счётчик терминов,
 * порядок, права, чужой тип блока), термины (раздел по sectionId или первый
 * раздел/авто-«Раздел 1» для старых вызовов, форматированный заголовок
 * titleDoc, связанные термины только этого блока и без самого себя, порядок
 * в разделе и reorder, перенос в другой раздел, импорт CSV в раздел), чистка
 * ссылок related при удалении термина и раздела, каскад терминов вместе с
 * разделом, аудит `Term`/`GlossarySection`, а также перенос разделов через
 * дублирование блока, импорт старого файла блока и архив курса (экспорт →
 * импорт: названия, порядок, `titleDoc`, `relatedIndexes`; старый архив с
 * плоскими `terms` — «Раздел 1»).
 *
 * Аудио (ТЗ «Аудио», п. 8.4 и 8.5): дублирование блока копирует аудиофрагмент
 * со ссылкой на тот же файл (файлы не дублируются), экспорт и импорт файла
 * блока переносят аудио, а ссылка на отсутствующий на сервере файл → 400.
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

async function req(pathname, { method = 'GET', body, form, token } = {}) {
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

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });
// Аудит пишется в res.on('finish') асинхронно — даём записи дойти до БД
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const startedAt = new Date();
const TEST_PREFIX = 'Глоссарий-смоук:';

const textDoc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const emptyDoc = () => ({ type: 'doc', content: [{ type: 'paragraph' }] });
// MP3-«запись»: сигнатура ID3 и 1024 байта «тела» (ТЗ «Аудио», п. 8.4 и 8.5).
const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1021, 7)]);
/** Простой текст Tiptap-документа внутри первого фрагмента тела карточки. */
const bodyText = (definition) => {
  const collect = (node) =>
    node?.text ??
    (Array.isArray(node?.content) ? node.content.map(collect).filter(Boolean).join('') : '');
  return collect(definition?.contents?.[0]?.data ?? null);
};

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'glossary-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'glossary-reader', passwordHash: 'not-used', role: 'reader' },
});
const readerToken = signToken(reader);

const admin = await req('/api/auth/login', {
  method: 'POST',
  body: { login: 'admin', password: 'admin123' },
});
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

// ===== хелперы API =====
const createCourse = async (title) => {
  const res = await req('/api/courses', { method: 'POST', token, body: { title } });
  return res.body?.course;
};

const createBlock = async (courseId, type, title = 'Блок') => {
  const res = await req('/api/blocks', {
    method: 'POST',
    token,
    body: { courseId, type, title },
  });
  return res.body?.block;
};

const listSections = (blockId) => req(`/api/glossary-sections?blockId=${blockId}`, { token });
const createSection = (body) => req('/api/glossary-sections', { method: 'POST', token, body });
const updateSection = (id, body) =>
  req(`/api/glossary-sections/${id}`, { method: 'PUT', token, body });
const deleteSection = (id) => req(`/api/glossary-sections/${id}`, { method: 'DELETE', token });
const reorderSections = (body) =>
  req('/api/glossary-sections/reorder', { method: 'PUT', token, body });

const listTerms = (blockId) => req(`/api/terms?blockId=${blockId}`, { token });
const createTerm = (body) => req('/api/terms', { method: 'POST', token, body });
const updateTerm = (id, body) => req(`/api/terms/${id}`, { method: 'PUT', token, body });
const deleteTerm = (id) => req(`/api/terms/${id}`, { method: 'DELETE', token });
const reorderTerms = (body) => req('/api/terms/reorder', { method: 'PUT', token, body });
const importTerms = (body) => req('/api/terms/bulk', { method: 'POST', token, body });
const getTerm = async (blockId, termId) => {
  const res = await listTerms(blockId);
  return (res.body?.terms ?? []).find((term) => term.id === termId) ?? null;
};

/** POST /api/blocks/import: JSON-манифест блока в поле `file` (multipart). */
const importBlockManifest = (courseId, manifest) => {
  const form = new FormData();
  form.append('file', new Blob([JSON.stringify(manifest)], { type: 'application/json' }), 'block.json');
  form.append('courseId', courseId);
  return req('/api/blocks/import', { method: 'POST', form, token });
};

/** GET архива курса: бинарный ответ. */
async function download(pathname, authToken) {
  const res = await fetch(base + pathname, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
  });

  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
}

/** POST /api/courses/import с архивом в поле `file`. */
function sendArchive(buffer, { filename = 'course.zip' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/zip' }), filename);
  return req('/api/courses/import', { method: 'POST', form, token });
}

/** ZIP из одного course.json — для старых архивов без разделов глоссария. */
function legacyArchive(manifest) {
  const zip = new AdmZip();
  zip.addFile('course.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
  return zip.toBuffer();
}

// ===== подготовка: курс, два глоссария, блок теории и чужой курс =====
const course = await createCourse(`${TEST_PREFIX} основной`);
const block = await createBlock(course.id, 'glossary', 'Глоссарий');
const freshBlock = await createBlock(course.id, 'glossary', 'Глоссарий без разделов');
const theoryBlock = await createBlock(course.id, 'theory', 'Теория');
const otherCourse = await createCourse(`${TEST_PREFIX} чужой`);
const otherBlock = await createBlock(otherCourse.id, 'glossary', 'Чужой глоссарий');
check(
  'созданы курсы и блоки',
  Boolean(course?.id && block?.id && freshBlock?.id && theoryBlock?.id && otherBlock?.id),
  { course, block, freshBlock, theoryBlock, otherBlock },
);

// ===== разделы глоссария =====
const noAuth = await req(`/api/glossary-sections?blockId=${block.id}`);
check('GET разделов без токена → 401', noAuth.status === 401, noAuth.status);

const noBlockId = await req('/api/glossary-sections', { token });
check('GET разделов без blockId → 400', noBlockId.status === 400, noBlockId);

const emptySections = await listSections(block.id);
check(
  'у нового глоссария разделов нет',
  emptySections.status === 200 && Array.isArray(emptySections.body?.sections) &&
    emptySections.body.sections.length === 0,
  emptySections.body,
);

const theoryGuard = await listSections(theoryBlock.id);
check('разделы в блоке «Теория» → 400', theoryGuard.status === 400, theoryGuard.body);

const created1 = await createSection({ blockId: block.id });
const created2 = await createSection({ blockId: block.id });
const created3 = await createSection({ blockId: block.id, title: '  IT-словарь  ' });
const created4 = await createSection({ blockId: block.id });

const r1 = created1.body?.section;
const r2 = created2.body?.section;
const r3 = created3.body?.section;
const r4 = created4.body?.section;

check(
  'первый раздел без названия → «Раздел 1»',
  created1.status === 201 && r1?.title === 'Раздел 1' && r1?.termsCount === 0 &&
    r1?.order === 0,
  created1.body,
);
check('второй раздел без названия → «Раздел 2»', r2?.title === 'Раздел 2', created2.body);
check('своё название раздела обрезается', r3?.title === 'IT-словарь', created3.body);
check(
  'новый раздел без названия → «Раздел 3» (номер после наибольшего)',
  r4?.title === 'Раздел 3' && r4?.order === 3,
  created4.body,
);

const overdue = await createSection({ blockId: block.id, title: 'x'.repeat(500) });
check(
  'слишком длинное название раздела → 400',
  overdue.status === 400 && Boolean(overdue.body?.errors?.title),
  overdue.body,
);

const readerSection = await req('/api/glossary-sections', {
  method: 'POST',
  token: readerToken,
  body: { blockId: block.id },
});
check('создание раздела читателем → 403', readerSection.status === 403, readerSection.status);

const theoryCreate = await createSection({ blockId: theoryBlock.id });
check('раздел в блоке «Теория» → 400', theoryCreate.status === 400, theoryCreate.body);

const renamed = await updateSection(r4.id, { title: '  Финансы  ' });
check('переименование раздела', renamed.status === 200 && renamed.body?.section?.title === 'Финансы', renamed.body);

const emptyTitle = await updateSection(r4.id, { title: '   ' });
check(
  'пустое название раздела → 400',
  emptyTitle.status === 400 && Boolean(emptyTitle.body?.errors?.section),
  emptyTitle.body,
);

const missingSection = await updateSection('no-such-section', { title: 'Нет' });
check('переименование несуществующего раздела → 404', missingSection.status === 404, missingSection.body);

// Порядок разделов: [IT-словарь, Раздел 1, Финансы, Раздел 2]
const reordered = await reorderSections({
  blockId: block.id,
  orderedIds: [r3.id, r1.id, r4.id, r2.id],
});
check(
  'порядок разделов сохраняется',
  reordered.status === 200 &&
    reordered.body?.sections?.map((section) => section.id).join() ===
      [r3.id, r1.id, r4.id, r2.id].join() &&
    reordered.body.sections.every((section, index) => section.order === index),
  reordered.body,
);

const partialReorder = await reorderSections({ blockId: block.id, orderedIds: [r3.id] });
check(
  'неполный порядок разделов → 400 с missingIds',
  partialReorder.status === 400 && partialReorder.body?.missingIds?.length === 3,
  partialReorder.body,
);

const foreignReorder = await reorderSections({
  blockId: block.id,
  orderedIds: [r3.id, r1.id, r4.id, r2.id, 'not-a-section'],
});
check(
  'чужой id в порядке разделов → 400 с unknownIds',
  foreignReorder.status === 400 && foreignReorder.body?.unknownIds?.includes('not-a-section'),
  foreignReorder.body,
);

// ===== термины: раздел, titleDoc, related, порядок =====
const foreignSection = (await createSection({ blockId: otherBlock.id })).body?.section;
const foreignTerm = (await createTerm({ blockId: otherBlock.id, term: 'Чужой', definition: 'Ч' }))
  .body?.term;
check('созданы чужие раздел и термин', Boolean(foreignSection?.id && foreignTerm?.id), {
  foreignSection,
  foreignTerm,
});

const termNoBlock = await createTerm({ term: 'Без блока', definition: 'x' });
check('термин без blockId → 400', termNoBlock.status === 400, termNoBlock.body);

const termTheory = await createTerm({ blockId: theoryBlock.id, term: 'Не тут', definition: 'x' });
check('термин в блоке «Теория» → 400', termTheory.status === 400, termTheory.body);

const termNoTitle = await createTerm({ blockId: block.id, definition: 'Без заголовка' });
check(
  'термин без term и titleDoc → 400',
  termNoTitle.status === 400 && termNoTitle.body?.errors?.term,
  termNoTitle.body,
);

const termEmptyDoc = await createTerm({
  blockId: block.id,
  titleDoc: emptyDoc(),
  definition: 'Пустой заголовок',
});
check(
  'термин с пустым titleDoc → 400',
  termEmptyDoc.status === 400 && termEmptyDoc.body?.errors?.term,
  termEmptyDoc.body,
);

const termBadDoc = await createTerm({
  blockId: block.id,
  titleDoc: 'просто строка',
  definition: 'Не документ',
});
check(
  'термин с titleDoc не Tiptap-документом → 400',
  termBadDoc.status === 400 && termBadDoc.body?.errors?.term,
  termBadDoc.body,
);

const termForeignSection = await createTerm({
  blockId: block.id,
  sectionId: foreignSection.id,
  term: 'Не в том разделе',
  definition: 'x',
});
check(
  'термин с чужим sectionId → 400',
  termForeignSection.status === 400 && termForeignSection.body?.errors?.sectionId,
  termForeignSection.body,
);

// Старый вызов без sectionId попадает в первый раздел блока
const termA = (
  await createTerm({ blockId: block.id, term: 'Актив', definition: 'Имущество организации' })
).body?.term;
check(
  'термин без sectionId → первый раздел блока',
  termA?.sectionId === r3.id && termA?.order === 0 && termA?.titleDoc === null &&
    Array.isArray(termA?.related) && termA.related.length === 0 &&
    bodyText(termA?.definition) === 'Имущество организации',
  termA,
);

const termB = (
  await createTerm({
    blockId: block.id,
    sectionId: r1.id,
    term: 'Баланс',
    definition: 'Отчёт о состоянии',
  })
).body?.term;
const termC = (
  await createTerm({
    blockId: block.id,
    sectionId: r1.id,
    titleDoc: textDoc('  Выручка  '),
    definition: 'Доход от продаж',
  })
).body?.term;
check(
  'термин с sectionId встаёт в конец раздела',
  termB?.sectionId === r1.id && termB?.order === 0 && termC?.order === 1,
  { termB, termC },
);
check(
  'заголовок из titleDoc: текст выведен в term, документ сохранён',
  termC?.term === 'Выручка' && termC?.titleDoc?.type === 'doc',
  termC,
);

// related: без повторов, без себя и только термины своего блока
const relatedC = await updateTerm(termC.id, {
  related: [termA.id, 'ghost-term', termC.id, termA.id, termA.id],
});
check(
  'related чистится от повторов, себя и несуществующих',
  relatedC.status === 200 && relatedC.body?.term?.related?.join() === termA.id,
  relatedC.body,
);

const relatedB = await updateTerm(termB.id, {
  related: [termA.id, termC.id, foreignTerm.id],
});
check(
  'related отбрасывает термины чужого блока',
  relatedB.status === 200 &&
    relatedB.body?.term?.related?.join() === [termA.id, termC.id].join(),
  relatedB.body,
);

const relatedBad = await updateTerm(termB.id, { related: termA.id });
check(
  'related не массивом → 400',
  relatedBad.status === 400 && relatedBad.body?.errors?.related,
  relatedBad.body,
);

// Обновление только definition не трогает форматированный заголовок
const bodyOnly = await updateTerm(termC.id, { definition: 'Доход компании' });
check(
  'обновление definition сохраняет titleDoc и term',
  bodyOnly.status === 200 && bodyOnly.body?.term?.titleDoc?.type === 'doc' &&
    bodyOnly.body.term.term === 'Выручка' &&
    bodyText(bodyOnly.body.term.definition) === 'Доход компании',
  bodyOnly.body,
);

// Простой term вместо titleDoc снимает форматированный заголовок
const plainTitle = await updateTerm(termC.id, { term: 'Выручка от продаж' });
check(
  'обновление простым term снимает titleDoc',
  plainTitle.status === 200 && plainTitle.body?.term?.term === 'Выручка от продаж' &&
    plainTitle.body.term.titleDoc === null,
  plainTitle.body,
);

const emptyUpdate = await updateTerm(termC.id, {});
check('обновление термина без полей → 400', emptyUpdate.status === 400, emptyUpdate.body);

const missingTerm = await updateTerm('no-such-term', { term: 'Нет' });
check('обновление несуществующего термина → 404', missingTerm.status === 404, missingTerm.body);

// Порядок редактора внутри раздела
const termReorder = await reorderTerms({
  blockId: block.id,
  sectionId: r1.id,
  orderedIds: [termC.id, termB.id],
});
check(
  'порядок терминов раздела сохраняется',
  termReorder.status === 200 &&
    termReorder.body?.terms?.map((term) => term.id).join() === [termC.id, termB.id].join() &&
    termReorder.body.terms.every((term, index) => term.order === index),
  termReorder.body,
);

const termReorderPartial = await reorderTerms({
  blockId: block.id,
  sectionId: r1.id,
  orderedIds: [termC.id],
});
check(
  'неполный порядок терминов → 400 с missingIds',
  termReorderPartial.status === 400 && termReorderPartial.body?.missingIds?.includes(termB.id),
  termReorderPartial.body,
);

const termReorderForeign = await reorderTerms({
  blockId: block.id,
  sectionId: r1.id,
  orderedIds: [termC.id, termB.id, termA.id],
});
check(
  'термин другого раздела в порядке → 400 с unknownIds',
  termReorderForeign.status === 400 && termReorderForeign.body?.unknownIds?.includes(termA.id),
  termReorderForeign.body,
);

const termReorderForeignSection = await reorderTerms({
  blockId: block.id,
  sectionId: foreignSection.id,
  orderedIds: [termC.id],
});
check(
  'порядок терминов в чужом разделе → 400',
  termReorderForeignSection.status === 400 &&
    Boolean(termReorderForeignSection.body?.errors?.sectionId),
  termReorderForeignSection.body,
);

// Перенос термина в другой раздел: встаёт в конец списка
const movedB = await updateTerm(termB.id, { sectionId: r4.id });
check(
  'перенос термина в другой раздел',
  movedB.status === 200 && movedB.body?.term?.sectionId === r4.id &&
    movedB.body.term.order === 0,
  movedB.body,
);

const movedForeign = await updateTerm(termB.id, { sectionId: foreignSection.id });
check(
  'перенос термина в чужой раздел → 400',
  movedForeign.status === 400 && Boolean(movedForeign.body?.errors?.sectionId),
  movedForeign.body,
);

// Импорт CSV в раздел
const imported = await importTerms({
  blockId: block.id,
  sectionId: r2.id,
  terms: [
    { term: 'Гамма', definition: 'Третий' },
    { term: 'Дельта', definition: 'Четвёртый' },
  ],
});
const gamma = imported.body?.terms?.find((term) => term.term === 'Гамма');
const delta = imported.body?.terms?.find((term) => term.term === 'Дельта');
check(
  'импорт CSV в раздел: строки в конце раздела по порядку файла',
  imported.status === 201 && imported.body?.created === 2 &&
    gamma?.sectionId === r2.id && gamma?.order === 0 &&
    delta?.sectionId === r2.id && delta?.order === 1,
  imported.body,
);

const imported2 = await importTerms({
  blockId: block.id,
  sectionId: r2.id,
  terms: [{ term: 'Эпсилон', definition: 'Пятый' }],
});
check(
  'повторный импорт продолжает порядок раздела',
  imported2.status === 201 && imported2.body?.terms?.[0]?.order === 2,
  imported2.body,
);

const importedFirst = await importTerms({
  blockId: block.id,
  terms: [{ term: 'Дзета', definition: 'Шестой' }],
});
check(
  'импорт без sectionId → первый раздел блока',
  importedFirst.status === 201 && importedFirst.body?.terms?.[0]?.sectionId === r3.id,
  importedFirst.body,
);

const importedForeign = await importTerms({
  blockId: block.id,
  sectionId: foreignSection.id,
  terms: [{ term: 'Не туда', definition: 'x' }],
});
check(
  'импорт в чужой раздел → 400',
  importedForeign.status === 400 && Boolean(importedForeign.body?.errors?.sectionId),
  importedForeign.body,
);

const importedEmpty = await importTerms({ blockId: block.id, terms: [] });
check('импорт с пустым списком → 400', importedEmpty.status === 400, importedEmpty.body);

const importedBadRow = await importTerms({
  blockId: block.id,
  sectionId: r2.id,
  terms: [{ term: '', definition: 'Без термина' }],
});
check(
  'импорт с пустым термином в строке → 400 с номером строки',
  importedBadRow.status === 400 &&
    Boolean(importedBadRow.body?.errors?.terms?.includes('Строка 1')),
  importedBadRow.body,
);

// Счётчик терминов у разделов
const sectionsWithCounts = (await listSections(block.id)).body?.sections ?? [];
const countOf = (sectionId) =>
  sectionsWithCounts.find((section) => section.id === sectionId)?.termsCount;
check(
  'termsCount считается по разделам',
  countOf(r3.id) === 2 && countOf(r1.id) === 1 && countOf(r4.id) === 1 && countOf(r2.id) === 3,
  sectionsWithCounts,
);

// ===== старый вызов в блоке без разделов создаёт «Раздел 1» =====
const freshTerm = (
  await createTerm({ blockId: freshBlock.id, term: 'Свежий', definition: 'Новый термин' })
).body?.term;
const freshSections = (await listSections(freshBlock.id)).body?.sections ?? [];
check(
  'термин без sectionId в блоке без разделов создаёт «Раздел 1»',
  freshSections.length === 1 && freshSections[0].title === 'Раздел 1' &&
    freshSections[0].id === freshTerm?.sectionId && freshSections[0].termsCount === 1,
  { freshTerm, freshSections },
);

// ===== удаление термина и раздела чистит related =====
const deletedA = await deleteTerm(termA.id);
const afterDeleteC = await getTerm(block.id, termC.id);
const afterDeleteB = await getTerm(block.id, termB.id);
check(
  'удаление термина убирает его из related других терминов',
  deletedA.status === 200 && afterDeleteC?.related?.length === 0 &&
    afterDeleteB?.related?.join() === termC.id,
  { deletedA: deletedA.body, afterDeleteC, afterDeleteB },
);

const deletedMissing = await deleteTerm('no-such-term');
check('удаление несуществующего термина → 404', deletedMissing.status === 404, deletedMissing.body);

// Связанный термин из другого раздела: удаление раздела чистит ссылку
const relatedAcross = await updateTerm(termC.id, { related: [gamma.id, termB.id] });
check(
  'related могут ссылаться на термины другого раздела этого блока',
  relatedAcross.status === 200 &&
    relatedAcross.body?.term?.related?.join() === [gamma.id, termB.id].join(),
  relatedAcross.body,
);

const deletedSection = await deleteSection(r2.id);
const termsInR2 = await prisma.glossaryTerm.count({ where: { sectionId: r2.id } });
const termsInBlock = await prisma.glossaryTerm.count({ where: { blockId: block.id } });
const afterSectionC = await getTerm(block.id, termC.id);
check(
  'удаление раздела удаляет его термины каскадом',
  deletedSection.status === 200 && termsInR2 === 0 && termsInBlock === 3,
  { deletedSection: deletedSection.body, termsInR2, termsInBlock },
);
check(
  'удаление раздела убирает его термины из related',
  afterSectionC?.related?.join() === termB.id,
  afterSectionC,
);

const deletedSectionAgain = await deleteSection(r2.id);
check('повторное удаление раздела → 404', deletedSectionAgain.status === 404, deletedSectionAgain.body);

// ===== дублирование блока: разделы, заголовки и связи =====
const dupSource = await createBlock(course.id, 'glossary', 'Глоссарий для копии');
const dupSecFirst = (await createSection({ blockId: dupSource.id, title: 'Первый' })).body?.section;
const dupSecSecond = (await createSection({ blockId: dupSource.id, title: 'Второй' })).body?.section;

const dupTermA = (
  await createTerm({
    blockId: dupSource.id,
    sectionId: dupSecFirst.id,
    titleDoc: textDoc('Альфа'),
    definition: 'Первый термин',
  })
).body?.term;
const dupTermB = (
  await createTerm({
    blockId: dupSource.id,
    sectionId: dupSecFirst.id,
    term: 'Бета',
    definition: 'Второй термин',
  })
).body?.term;
const dupTermC = (
  await createTerm({
    blockId: dupSource.id,
    sectionId: dupSecSecond.id,
    term: 'Гамма',
    definition: 'Термин второго раздела',
  })
).body?.term;
const dupRelated = await updateTerm(dupTermA.id, { related: [dupTermC.id] });

const duplicated = await req(`/api/blocks/${dupSource.id}/duplicate`, { method: 'POST', token });
const copy = duplicated.body?.block;
check(
  'дублирование глоссария -> 201, копия с новым id',
  dupRelated.status === 200 && duplicated.status === 201 && Boolean(copy?.id) &&
    copy.id !== dupSource.id && copy.title === 'Глоссарий для копии (копия)',
  duplicated.body,
);

const copySections = (await listSections(copy?.id ?? 'none')).body?.sections ?? [];
const copyTerms = (await listTerms(copy?.id ?? 'none')).body?.terms ?? [];
check(
  'копия: разделы с названиями, порядком и счётчиками',
  copySections.length === 2 &&
    copySections[0].title === 'Первый' && copySections[0].termsCount === 2 &&
    copySections[1].title === 'Второй' && copySections[1].termsCount === 1,
  copySections,
);

const copyA = copyTerms.find((term) => term.term === 'Альфа');
const copyC = copyTerms.find((term) => term.term === 'Гамма');
check(
  'копия: titleDoc, раздел и порядок терминов сохранены',
  copyA?.titleDoc?.type === 'doc' && copyA.sectionId === copySections[0].id && copyA.order === 0 &&
    Boolean(copyTerms.find((term) => term.term === 'Бета' && term.order === 1)) &&
    copyC?.sectionId === copySections[1].id && copyC.order === 0,
  { copyA, copyC },
);
check(
  'копия: related переведены на термины копии',
  Array.isArray(copyA?.related) && copyA.related.join() === copyC?.id &&
    !copyA.related.includes(dupTermC.id),
  { related: copyA?.related, expected: copyC?.id, source: dupTermC.id },
);

// ===== импорт блока из старого файла без разделов =====
const legacyImport = await importBlockManifest(course.id, {
  format: 'course-builder',
  version: 1,
  kind: 'block',
  block: {
    type: 'glossary',
    title: 'Старый глоссарий',
    terms: [{ term: 'Старый термин', definition: textDoc('Было в старом файле') }],
  },
});
const legacyBlock = legacyImport.body?.block;
const legacySections = legacyBlock ? (await listSections(legacyBlock.id)).body?.sections ?? [] : [];
const legacyTerms = legacyBlock ? (await listTerms(legacyBlock.id)).body?.terms ?? [] : [];
check(
  'импорт старого файла блока: плоские terms → «Раздел 1»',
  legacyImport.status === 201 && legacySections.length === 1 &&
    legacySections[0].title === 'Раздел 1' && legacySections[0].termsCount === 1 &&
    legacyTerms[0]?.sectionId === legacySections[0].id &&
    legacyTerms[0]?.term === 'Старый термин' &&
    bodyText(legacyTerms[0]?.definition) === 'Было в старом файле',
  { legacyImport: legacyImport.body, legacySections, legacyTerms },
);

// ===== архив курса: экспорт → импорт разделов, порядка, titleDoc и related =====
const archCourse = await createCourse(`${TEST_PREFIX} архив`);
const archBlock = await createBlock(archCourse.id, 'glossary', 'Архивный глоссарий');
const archSales = (await createSection({ blockId: archBlock.id, title: 'Термины продаж' })).body?.section;
const archIt = (await createSection({ blockId: archBlock.id, title: 'IT-словарь' })).body?.section;
const archA = (
  await createTerm({
    blockId: archBlock.id,
    sectionId: archSales?.id,
    titleDoc: textDoc('Лид'),
    definition: 'Потенциальный клиент',
  })
).body?.term;
const archB = (
  await createTerm({
    blockId: archBlock.id,
    sectionId: archSales?.id,
    term: 'Сделка',
    definition: 'Соглашение сторон',
  })
).body?.term;
const archC = (
  await createTerm({
    blockId: archBlock.id,
    sectionId: archIt?.id,
    term: 'API',
    definition: 'Программный интерфейс',
  })
).body?.term;
const archRelated = await updateTerm(archA.id, { related: [archC.id, archB.id] });

const archExport = await download(`/api/courses/${archCourse.id}/export`, token);
const archManifest = archExport.status === 200
  ? JSON.parse(new AdmZip(archExport.buffer).readAsText('course.json'))
  : null;
const manifestGlossary = archManifest?.blocks?.[0] ?? null;
const manifestSales = manifestGlossary?.glossarySections?.[0] ?? null;
check(
  'архив курса: разделы глоссария с названиями, порядком и titleDoc',
  archExport.status === 200 && archRelated.status === 200 &&
    manifestGlossary?.type === 'glossary' &&
    manifestGlossary?.glossarySections?.length === 2 &&
    manifestSales?.title === 'Термины продаж' && manifestSales?.terms?.length === 2 &&
    manifestSales.terms[0].term === 'Лид' && manifestSales.terms[0].titleDoc?.type === 'doc' &&
    manifestSales.terms[1].term === 'Сделка' &&
    manifestGlossary.glossarySections[1].title === 'IT-словарь' &&
    manifestGlossary.glossarySections[1].terms?.length === 1 &&
    manifestGlossary.glossarySections[1].terms[0].term === 'API',
  { status: archExport.status, glossary: manifestGlossary },
);
check(
  'архив курса: relatedIndexes — номера связанных терминов блока',
  [...(manifestSales?.terms?.[0]?.relatedIndexes ?? [])].sort().join() === '1,2',
  manifestSales?.terms?.[0]?.relatedIndexes,
);
check(
  'архив курса: плоский terms остаётся для старых версий',
  manifestGlossary?.terms?.length === 3 &&
    manifestGlossary.terms.map((term) => term.term).join() === 'Лид,Сделка,API',
  manifestGlossary?.terms,
);

const archImport = await sendArchive(archExport.buffer);
const importedCourse = archImport.body?.course;
const importedBlocks = importedCourse
  ? (await req(`/api/blocks?courseId=${importedCourse.id}`, { token })).body?.blocks ?? []
  : [];
const importedGlossary = importedBlocks[0] ?? null;
const importedSections = importedGlossary
  ? ((await listSections(importedGlossary.id)).body?.sections ?? [])
  : [];
const importedTerms = importedGlossary
  ? ((await listTerms(importedGlossary.id)).body?.terms ?? [])
  : [];
const importedA = importedTerms.find((term) => term.term === 'Лид') ?? null;
const importedB = importedTerms.find((term) => term.term === 'Сделка') ?? null;
const importedC = importedTerms.find((term) => term.term === 'API') ?? null;
check(
  'импорт архива курса: разделы и порядок терминов восстановлены',
  archImport.status === 201 && importedSections.length === 2 &&
    importedSections.map((section) => section.title).join() === 'Термины продаж,IT-словарь' &&
    importedSections[0].termsCount === 2 && importedSections[1].termsCount === 1 &&
    importedA?.sectionId === importedSections[0].id && importedA?.order === 0 &&
    importedB?.sectionId === importedSections[0].id && importedB?.order === 1 &&
    importedC?.sectionId === importedSections[1].id && importedC?.order === 0,
  { archImport: archImport.body, importedSections, importedTerms },
);
check(
  'импорт архива курса: titleDoc и related переведены на новые id',
  importedA?.titleDoc?.type === 'doc' &&
    [...(importedA?.related ?? [])].sort().join() ===
      [importedB?.id, importedC?.id].sort().join(),
  { related: importedA?.related, expected: [importedB?.id, importedC?.id] },
);

// Старый архив: плоские terms без glossarySections → один раздел «Раздел 1»
const legacyArchiveImport = await sendArchive(
  legacyArchive({
    format: 'course-builder',
    version: 1,
    course: { title: `${TEST_PREFIX} старый архив`, description: '' },
    files: [],
    blocks: [
      {
        type: 'glossary',
        title: 'Старый архивный глоссарий',
        terms: [{ term: 'Плоский термин', definition: textDoc('Из старого архива') }],
      },
    ],
  }),
  { filename: 'legacy.zip' },
);
const legacyArchiveBlocks = legacyArchiveImport.body?.course
  ? (await req(`/api/blocks?courseId=${legacyArchiveImport.body.course.id}`, { token })).body?.blocks ?? []
  : [];
const legacyArchiveBlock = legacyArchiveBlocks[0] ?? null;
const legacyArchiveSections = legacyArchiveBlock
  ? ((await listSections(legacyArchiveBlock.id)).body?.sections ?? [])
  : [];
const legacyArchiveTerms = legacyArchiveBlock
  ? ((await listTerms(legacyArchiveBlock.id)).body?.terms ?? [])
  : [];
check(
  'старый архив курса: плоские terms → «Раздел 1»',
  legacyArchiveImport.status === 201 && legacyArchiveSections.length === 1 &&
    legacyArchiveSections[0].title === 'Раздел 1' && legacyArchiveSections[0].termsCount === 1 &&
    legacyArchiveTerms[0]?.sectionId === legacyArchiveSections[0].id &&
    legacyArchiveTerms[0]?.term === 'Плоский термин' &&
    bodyText(legacyArchiveTerms[0]?.definition) === 'Из старого архива',
  { legacyArchiveImport: legacyArchiveImport.body, legacyArchiveSections, legacyArchiveTerms },
);

// ===== аудио в блоке: дублирование и импорт файла блока (ТЗ «Аудио», 8.4, 8.5) =====
const audioName = `glossary-audio-${Date.now().toString(36)}.mp3`;
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.writeFileSync(path.join(UPLOADS_DIR, audioName), AUDIO_BYTES);

const audioFile = await prisma.file.create({
  data: { path: `/uploads/${audioName}`, mimeType: 'audio/mpeg', size: AUDIO_BYTES.length },
});
const audioData = {
  fileId: audioFile.id,
  url: audioFile.path,
  title: 'Озвучка термина',
  duration: 7.5,
  mimeType: 'audio/mpeg',
  size: AUDIO_BYTES.length,
  align: 'center',
};

const audioCourse = await createCourse(`${TEST_PREFIX} аудио`);
const audioGlossary = await createBlock(audioCourse.id, 'glossary', 'Глоссарий с аудио');
const audioSection = (await createSection({ blockId: audioGlossary.id, title: 'Аудио-раздел' })).body?.section;
const audioTerm = (
  await createTerm({
    blockId: audioGlossary.id,
    sectionId: audioSection?.id,
    term: 'Запись',
    definition: 'Черновик',
  })
).body?.term;

// Тело термина кладём сразу в формате фрагментов: через API текст превратился бы
// в документ, а нам нужен готовый набор «текст + аудио».
await prisma.glossaryTerm.update({
  where: { id: audioTerm.id },
  data: {
    definition: {
      version: 2,
      contents: [
        { id: 'text-1', type: 'text', width: 100, data: textDoc('Озвученный термин') },
        { id: 'audio-1', type: 'audio', width: 100, data: audioData },
      ],
    },
  },
});

// Теория с аудио в слайде — для дублирования блока другого типа.
const audioTheory = await createBlock(audioCourse.id, 'theory', 'Теория с аудио');
const audioSlide = await prisma.theorySlide.create({
  data: { blockId: audioTheory.id, title: 'Слайд', order: 0 },
});
await prisma.theoryContent.create({
  data: { slideId: audioSlide.id, type: 'audio', data: audioData, width: 66, order: 0 },
});

const filesBeforeDup = await prisma.file.count();

// 8.5: дублирование блока — фрагмент копируется, файлы не дублируются.
const dupGlossary = await req(`/api/blocks/${audioGlossary.id}/duplicate`, { method: 'POST', token });
const dupGlossaryTerms = dupGlossary.body?.block
  ? ((await listTerms(dupGlossary.body.block.id)).body?.terms ?? [])
  : [];
const dupGlossaryAudio = dupGlossaryTerms
  .flatMap((term) => term.definition?.contents ?? [])
  .find((fragment) => fragment?.type === 'audio');

check(
  'аудио (8.5): дублирование глоссария копирует фрагмент со ссылкой на тот же файл',
  dupGlossary.status === 201 &&
    dupGlossaryAudio?.data?.fileId === audioFile.id &&
    dupGlossaryAudio?.data?.url === audioFile.path &&
    dupGlossaryAudio?.data?.duration === 7.5 &&
    dupGlossaryAudio?.data?.title === 'Озвучка термина',
  { status: dupGlossary.status, data: dupGlossaryAudio?.data },
);

const dupTheory = await req(`/api/blocks/${audioTheory.id}/duplicate`, { method: 'POST', token });
const dupTheoryBlocks = dupTheory.body?.block
  ? await prisma.theoryContent.findMany({
      where: { slide: { blockId: dupTheory.body.block.id } },
      select: { type: true, data: true, width: true },
    })
  : [];
// Слайд без карточек при дублировании оборачивается в одну карточку без названия
// (ТЗ «Карточка», п. 3.3 и 6): фрагменты слайда ищем в том числе внутри неё.
const dupTheoryFragments = dupTheoryBlocks.flatMap((content) =>
  content.type === 'card' ? content.data?.contents ?? [] : [content],
);
const dupTheoryAudio = dupTheoryFragments.find((content) => content.type === 'audio');

check(
  'аудио (8.5): дублирование теории — тот же файл и та же ширина, новых файлов нет',
  dupTheory.status === 201 &&
    dupTheoryAudio?.data?.fileId === audioFile.id &&
    dupTheoryAudio?.data?.url === audioFile.path &&
    dupTheoryAudio?.width === 66 &&
    (await prisma.file.count()) === filesBeforeDup,
  { status: dupTheory.status, data: dupTheoryAudio?.data },
);

// 8.4: экспорт и импорт файла блока с аудио (файл уже лежит на этом сервере).
const audioBlockExport = await req(`/api/blocks/${audioGlossary.id}/export`, { token });
const exportAudioFragment = audioBlockExport.body?.block?.glossarySections?.[0]?.terms?.[0]?.definition?.contents?.find(
  (fragment) => fragment?.type === 'audio',
);

check(
  'аудио (8.4): экспорт блока отдаёт фрагмент со ссылкой на файл',
  audioBlockExport.status === 200 &&
    exportAudioFragment?.data?.fileId === audioFile.id &&
    exportAudioFragment?.data?.url === audioFile.path,
  exportAudioFragment,
);

const audioBlockImport = await importBlockManifest(audioCourse.id, audioBlockExport.body);
const importedAudioTerms = audioBlockImport.body?.block
  ? ((await listTerms(audioBlockImport.body.block.id)).body?.terms ?? [])
  : [];
const importedAudioFragment = importedAudioTerms
  .flatMap((term) => term.definition?.contents ?? [])
  .find((fragment) => fragment?.type === 'audio');

check(
  'аудио (8.4): импорт файла блока с аудио → 201, ссылка остаётся на тот же файл',
  audioBlockImport.status === 201 &&
    importedAudioFragment?.data?.fileId === audioFile.id &&
    importedAudioFragment?.data?.url === audioFile.path &&
    importedAudioFragment?.data?.duration === 7.5 &&
    (await prisma.file.count()) === filesBeforeDup,
  { status: audioBlockImport.status, message: audioBlockImport.body?.message, data: importedAudioFragment?.data },
);

const brokenAudioManifest = JSON.parse(JSON.stringify(audioBlockExport.body));
if (brokenAudioManifest?.block?.glossarySections?.[0]?.terms?.[0]?.definition?.contents?.[1]) {
  brokenAudioManifest.block.glossarySections[0].terms[0].definition.contents[1].data = {
    ...audioData,
    fileId: null,
    url: '/uploads/no-such-audio.mp3',
  };
}

const brokenAudioImport = await importBlockManifest(audioCourse.id, brokenAudioManifest);
check(
  'аудио (8.4): импорт блока со ссылкой на отсутствующий файл → 400',
  brokenAudioImport.status === 400 && /отсутствует в архиве/.test(brokenAudioImport.body?.message ?? ''),
  brokenAudioImport.body,
);

// ===== права читателя =====
const readerList = await req(`/api/terms?blockId=${block.id}`, { token: readerToken });
check('читатель видит термины → 200', readerList.status === 200, readerList.status);

const readerCreateTerm = await req('/api/terms', {
  method: 'POST',
  token: readerToken,
  body: { blockId: block.id, term: 'Нельзя', definition: 'x' },
});
check('создание термина читателем → 403', readerCreateTerm.status === 403, readerCreateTerm.status);

const readerReorder = await req('/api/terms/reorder', {
  method: 'PUT',
  token: readerToken,
  body: { blockId: block.id, orderedIds: [termC.id] },
});
check('порядок терминов читателем → 403', readerReorder.status === 403, readerReorder.status);

// ===== аудит =====
await pause(300);
const auditRows = await prisma.auditLog.findMany({
  where: { createdAt: { gte: startedAt }, entity: { in: ['Term', 'GlossarySection'] } },
  select: { entity: true, entityId: true },
});
const auditedEntities = new Set(auditRows.map((row) => row.entity));
check(
  'аудит: записи Term и GlossarySection',
  auditedEntities.has('Term') && auditedEntities.has('GlossarySection') &&
    auditRows.some((row) => row.entity === 'Term' && row.entityId === termC.id),
  auditRows.slice(0, 10),
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

// Тестовый аудиофайл: запись в БД и файл на диске.
await prisma.file.deleteMany({ where: { id: audioFile.id } });
try {
  fs.unlinkSync(path.join(UPLOADS_DIR, audioName));
} catch {
  // файла уже нет — не мешает проверке
}

await prisma.auditLog.deleteMany({
  where: {
    entity: { in: ['Course', 'Block', 'Term', 'GlossarySection'] },
    createdAt: { gte: startedAt },
  },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'glossary-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'glossary-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('glossary-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-glossary: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;
