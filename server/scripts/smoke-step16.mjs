/**
 * Смоук Шага 16: режим ветвления как конструктор схем.
 * Запуск (из папки server): node scripts/smoke-step16.mjs
 *
 * Проверяется: ветвление включается только без вопросов match/card, перемешивание
 * и разделы в нём отключены, переходы вариантов ведут на вопрос этого же блока
 * (на себя — нельзя, на удалённый — сбрасывается), у варианта хранится итог
 * пути (finishComment — Tiptap JSON, отдаётся в GET, копируется при дублировании
 * и едет через архив), архив ветвящегося теста не хранит разделы и не создаёт
 * их при импорте, общего итога теста (settings.result) в ветвлении нет — ни в
 * GET/PUT, ни в архиве, ни после импорта, в ветвлении нет правильных вариантов
 * (вопрос без верного сохраняется, параметр времени не пишется), линейный
 * режим не изменился (общий итог теста по-прежнему сохраняется и едет в архив).
 */
import 'dotenv/config';
import fs from 'node:fs';
import AdmZip from 'adm-zip';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { signToken } from '../src/utils/jwt.js';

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

/** GET архива: бинарный ответ. */
async function download(pathname, token) {
  const res = await fetch(base + pathname, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
}

/** POST /api/courses/import с архивом в поле `file`. */
function sendArchive(buffer, { token, filename = 'course.zip' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/zip' }), filename);
  return req('/api/courses/import', { method: 'POST', form, token });
}

/** Пересобирает архив, изменив course.json. */
function repack(buffer, mutate) {
  const zip = new AdmZip(buffer);
  const manifest = JSON.parse(zip.readAsText('course.json'));
  mutate(manifest);
  zip.updateFile('course.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
  return zip.toBuffer();
}

/** Тестовый блок из манифеста архива. */
const manifestTest = (manifest) => manifest?.blocks?.find((entry) => entry.type === 'test');

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });
// Аудит пишется в res.on('finish') асинхронно — даём записи дойти до БД
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const startedAt = new Date();
const TEST_PREFIX = 'Шаг 16:';

const textDoc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'step16-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'step16-reader', passwordHash: 'not-used', role: 'reader' },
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

const createTestBlock = async (courseId) => {
  const res = await req('/api/blocks', {
    method: 'POST',
    token,
    body: { courseId, type: 'test', title: 'Тест' },
  });
  return res.body?.block;
};

const getSettings = (blockId) => req(`/api/test-settings?blockId=${blockId}`, { token });
const putSettings = (body) => req('/api/test-settings', { method: 'PUT', token, body });
const listQuestions = (blockId) => req(`/api/questions?blockId=${blockId}`, { token });
const listSections = (blockId) => req(`/api/test-sections?blockId=${blockId}`, { token });

const createQuestion = (blockId, body) =>
  req('/api/questions', { method: 'POST', token, body: { blockId, ...body } });

const singleBody = (text) => ({
  type: 'single',
  data: { text },
  options: [
    { text: 'Первый', isCorrect: true },
    { text: 'Второй', isCorrect: false },
  ],
});

const MATCH_BODY = {
  type: 'match',
  data: { text: 'Сопоставьте' },
  pairs: [
    { left: 'a', right: '1' },
    { left: 'b', right: '2' },
  ],
};

// ===== линейный тест: раздел и вопросы =====
const course = await createCourse(`${TEST_PREFIX} ветвление`);
const block = await createTestBlock(course.id);
check(
  'созданы курс и блок «Тест»',
  Boolean(course?.id && block?.id),
  { course: course?.id, block: block?.id },
);

const createdSection = await req('/api/test-sections', {
  method: 'POST',
  token,
  body: { blockId: block.id, title: 'Раздел 1' },
});
const sectionId = createdSection.body?.section?.id;
check(
  'POST /test-sections -> 201',
  createdSection.status === 201 && Boolean(sectionId),
  createdSection.body,
);

const q1 = await createQuestion(block.id, { ...singleBody('Вопрос 1'), sectionId });
const q2 = await createQuestion(block.id, { ...singleBody('Вопрос 2'), sectionId });
const q3 = await createQuestion(block.id, MATCH_BODY);
check(
  'линейный режим: вопрос привязан к разделу',
  q1.status === 201 && q1.body?.question?.sectionId === sectionId,
  q1.body?.question?.sectionId,
);

const defaults = await getSettings(block.id);
check(
  'настройки по умолчанию: ветвление выключено',
  defaults.status === 200 &&
    defaults.body?.settings?.branching === false &&
    defaults.body?.settings?.shuffleQuestions === false,
  defaults.body?.settings,
);

// ===== ветвление блокируют вопросы без вариантов =====
const blocked = await putSettings({ blockId: block.id, branching: true });
check(
  'ветвление при наличии match -> 400 и errors.branching',
  blocked.status === 400 && /Несовместимые вопросы: 3/.test(blocked.body?.errors?.branching ?? ''),
  blocked.body,
);

const afterBlocked = await getSettings(block.id);
check(
  'после 400 ветвление осталось выключенным',
  afterBlocked.body?.settings?.branching === false,
  afterBlocked.body?.settings,
);

const readerPut = await req('/api/test-settings', {
  method: 'PUT',
  token: readerToken,
  body: { blockId: block.id, branching: true },
});
check('настройки теста: читателю 403', readerPut.status === 403, readerPut.status);

// ===== линейный режим не изменился =====
const shuffleOn = await putSettings({ blockId: block.id, shuffleQuestions: true });
check(
  'линейный режим: перемешивание включается',
  shuffleOn.status === 200 &&
    shuffleOn.body?.settings?.shuffleQuestions === true &&
    shuffleOn.body?.settings?.branching === false,
  shuffleOn.body?.settings,
);

const removedQ3 = await req(`/api/questions/${q3.body?.question?.id}`, { method: 'DELETE', token });
check('match удалён', removedQ3.status === 200, removedQ3.status);

// ===== ветвление включено =====
const branchOn = await putSettings({
  blockId: block.id,
  branching: true,
  shuffleQuestions: true,
  shuffleOptions: true,
});
check(
  'ветвление: перемешивание принудительно выключено',
  branchOn.status === 200 &&
    branchOn.body?.settings?.branching === true &&
    branchOn.body?.settings?.shuffleQuestions === false &&
    branchOn.body?.settings?.shuffleOptions === false,
  branchOn.body?.settings,
);

// Общего итога теста в ветвлении нет: PUT с result его игнорирует и обнуляет.
// В запросе нет branching — режим берётся из сохранённой строки.
const branchResultPut = await putSettings({
  blockId: block.id,
  result: textDoc('Общий итог ветвления'),
});
const branchResultDb = await prisma.testSettings.findUnique({ where: { blockId: block.id } });
const branchResultGet = await getSettings(block.id);
check(
  'ветвление: общий итог теста не сохраняется',
  branchResultPut.status === 200 &&
    branchResultPut.body?.settings?.result === null &&
    branchResultDb?.result === null &&
    branchResultGet.body?.settings?.result === null,
  {
    put: branchResultPut.body?.settings?.result,
    db: branchResultDb?.result,
    get: branchResultGet.body?.settings?.result,
  },
);

// Устаревший общий итог из линейного режима в базе: наружу не отдаётся,
// а архив ветвящегося теста его не выгружает (проверяется ниже).
await prisma.testSettings.update({
  where: { blockId: block.id },
  data: { result: textDoc('Устаревший общий итог') },
});
const staleSettings = await getSettings(block.id);
check(
  'ветвление: устаревший общий итог из базы не отдаётся',
  staleSettings.status === 200 && staleSettings.body?.settings?.result === null,
  staleSettings.body?.settings,
);

// Таймера в ветвлении нет: параметр времени не сохраняется (и не применяется).
const withTime = await putSettings({ blockId: block.id, branching: true, timeLimit: 600 });
const timeSaved = await getSettings(block.id);
const timeKeys = (settings) => Object.keys(settings ?? {}).filter((key) => /time|timer/i.test(key));
check(
  'ветвление: параметр времени не сохраняется',
  withTime.status === 200 &&
    timeSaved.status === 200 &&
    timeKeys(withTime.body?.settings).length === 0 &&
    timeKeys(timeSaved.body?.settings).length === 0,
  timeSaved.body?.settings,
);

const afterBranch = await listQuestions(block.id);
const clearedIds = (afterBranch.body?.questions ?? []).map((question) => question.sectionId);
check(
  'ветвление: привязка вопросов к разделам снята',
  clearedIds.length > 0 && clearedIds.every((value) => value === null),
  clearedIds,
);

const sectionsWhileBranch = await listSections(block.id);
check(
  'ветвление: разделы не удаляются (вернутся при выключении)',
  sectionsWhileBranch.body?.sections?.length === 1,
  sectionsWhileBranch.body?.sections?.length,
);

const q4 = await createQuestion(block.id, { ...singleBody('Вопрос 4'), sectionId });
check(
  'ветвление: новый вопрос не привязывается к разделу',
  q4.status === 201 && q4.body?.question?.sectionId === null,
  q4.body?.question?.sectionId,
);

// ===== ветвление: правильных вариантов нет =====
const noCorrectOptions = [
  { text: 'Первый', isCorrect: false },
  { text: 'Второй', isCorrect: false },
];
const branchNoCorrect = await createQuestion(block.id, {
  type: 'single',
  data: { text: 'Вопрос без верного' },
  options: noCorrectOptions,
});
check(
  'ветвление: вопрос «Один ответ» без верного варианта -> 201',
  branchNoCorrect.status === 201 &&
    branchNoCorrect.body?.question?.options?.length === 2 &&
    branchNoCorrect.body.question.options.every((option) => option.isCorrect === false),
  branchNoCorrect.body,
);

const branchMultipleNoCorrect = await createQuestion(block.id, {
  type: 'multiple',
  data: { text: 'Несколько ответов без верного' },
  options: noCorrectOptions,
});
check(
  'ветвление: вопрос «Несколько ответов» без верного варианта -> 201',
  branchMultipleNoCorrect.status === 201 &&
    branchMultipleNoCorrect.body?.question?.options?.every((option) => option.isCorrect === false),
  branchMultipleNoCorrect.body,
);

if (branchNoCorrect.body?.question?.id) {
  await req(`/api/questions/${branchNoCorrect.body.question.id}`, { method: 'DELETE', token });
}
if (branchMultipleNoCorrect.body?.question?.id) {
  await req(`/api/questions/${branchMultipleNoCorrect.body.question.id}`, { method: 'DELETE', token });
}

const q1Id = q1.body?.question?.id;
const q2Id = q2.body?.question?.id;
const q4Id = q4.body?.question?.id;

const updateQ1 = (options) =>
  req(`/api/questions/${q1Id}`, { method: 'PUT', token, body: { options } });

// ===== переходы вариантов =====
const linked = await updateQ1([
  { text: 'К вопросу 2', isCorrect: true, branchAction: 'next', branchNextId: q2Id },
  { text: 'К итогу', isCorrect: false, branchAction: 'finish', branchNextId: q2Id },
  { text: 'В никуда', isCorrect: false, branchAction: 'next', branchNextId: 'no-such-question' },
]);
const linkedOptions = linked.body?.question?.options ?? [];
check(
  'переходы: next к вопросу и finish сохранены',
  linked.status === 200 &&
    linkedOptions.length === 3 &&
    linkedOptions[0].branchAction === 'next' &&
    linkedOptions[0].branchNextId === q2Id &&
    linkedOptions[1].branchAction === 'finish' &&
    linkedOptions[1].branchNextId === null,
  linkedOptions,
);
check(
  'переходы: неизвестная цель сбрасывается в «следующий»',
  linkedOptions[2]?.branchAction === 'next' && linkedOptions[2]?.branchNextId === null,
  linkedOptions[2],
);

const selfLink = await updateQ1([
  { text: 'Сам на себя', isCorrect: true, branchAction: 'next', branchNextId: q1Id },
  { text: 'Нет', isCorrect: false },
]);
check(
  'переход на этот же вопрос -> 400',
  selfLink.status === 400 &&
    /не может вести на этот же вопрос/.test(selfLink.body?.errors?.question ?? ''),
  selfLink.body,
);

// Ветвление: у существующего вопроса isCorrect не важен — сохраняем как есть.
const noCorrectUpdate = await updateQ1([
  { text: 'Первый', isCorrect: false, branchAction: 'next', branchNextId: q2Id },
  { text: 'Второй', isCorrect: false, branchAction: 'finish' },
]);
check(
  'ветвление: сохранение вопроса без верного варианта -> 200',
  noCorrectUpdate.status === 200 &&
    noCorrectUpdate.body?.question?.options?.length === 2 &&
    noCorrectUpdate.body.question.options.every((option) => option.isCorrect === false),
  noCorrectUpdate.body,
);

const matchInBranch = await createQuestion(block.id, MATCH_BODY);
check(
  'ветвление: match создать нельзя -> 400',
  matchInBranch.status === 400 &&
    /режиме ветвления/.test(matchInBranch.body?.errors?.question ?? ''),
  matchInBranch.body,
);

const cardInBranch = await req(`/api/questions/${q1Id}`, {
  method: 'PUT',
  token,
  body: { type: 'card', data: { front: 'a', back: 'b' } },
});
check(
  'ветвление: перевести вопрос в карточку нельзя -> 400',
  cardInBranch.status === 400 && /режиме ветвления/.test(cardInBranch.body?.errors?.question ?? ''),
  cardInBranch.body,
);

// ===== итог варианта (finishComment): хранится у варианта всегда =====
const textOf = (doc) => doc?.content?.[0]?.content?.[0]?.text;
const withComments = await updateQ1([
  {
    text: 'К вопросу 4',
    isCorrect: true,
    branchAction: 'next',
    branchNextId: q4Id,
    finishComment: textDoc('Итог на всякий случай'),
  },
  { text: 'К итогу', isCorrect: false, branchAction: 'finish', finishComment: textDoc('Вам подходит базовый комплект.') },
]);
const commentOptions = withComments.body?.question?.options ?? [];
check(
  'итог варианта: finishComment сохранён у next и у finish',
  withComments.status === 200 &&
    commentOptions.length === 2 &&
    commentOptions[0].branchNextId === q4Id &&
    textOf(commentOptions[0].finishComment) === 'Итог на всякий случай' &&
    commentOptions[1].branchAction === 'finish' &&
    textOf(commentOptions[1].finishComment) === 'Вам подходит базовый комплект.',
  commentOptions,
);

const commentsRead = await listQuestions(block.id);
const q1WithComments = (commentsRead.body?.questions ?? []).find((question) => question.id === q1Id);
check(
  'итог варианта: GET /api/questions отдаёт finishComment',
  textOf(q1WithComments?.options?.[0]?.finishComment) === 'Итог на всякий случай' &&
    textOf(q1WithComments?.options?.[1]?.finishComment) === 'Вам подходит базовый комплект.',
  q1WithComments?.options,
);

const badComment = await updateQ1([
  { text: 'К итогу', isCorrect: true, branchAction: 'finish', finishComment: { type: 'text', text: 'мусор' } },
  { text: 'Нет', isCorrect: false },
]);
check(
  'итог варианта: не Tiptap-документ -> 400 с номером варианта',
  badComment.status === 400 && /^Итог варианта 1:/.test(badComment.body?.errors?.question ?? ''),
  badComment.body,
);

const duplicate = await req(`/api/questions/${q1Id}/duplicate`, { method: 'POST', token });
check(
  'дублирование вопроса: finishComment копируется',
  duplicate.status === 201 &&
    textOf(duplicate.body?.question?.options?.[0]?.finishComment) === 'Итог на всякий случай' &&
    textOf(duplicate.body?.question?.options?.[1]?.finishComment) === 'Вам подходит базовый комплект.',
  duplicate.body?.question?.options,
);
if (duplicate.body?.question?.id) {
  await req(`/api/questions/${duplicate.body.question.id}`, { method: 'DELETE', token });
}

await updateQ1([
  { text: 'К вопросу 2', isCorrect: true, branchAction: 'next', branchNextId: q2Id },
  { text: 'К итогу', isCorrect: false, branchAction: 'finish' },
]);
const droppedTarget = await req(`/api/questions/${q2Id}`, { method: 'DELETE', token });
const afterDelete = await listQuestions(block.id);
const q1AfterDelete = (afterDelete.body?.questions ?? []).find((question) => question.id === q1Id);
check(
  'удаление цели: переход сброшен в «следующий», finish остался',
  droppedTarget.status === 200 &&
    q1AfterDelete?.options?.[0]?.branchAction === 'next' &&
    q1AfterDelete?.options?.[0]?.branchNextId === null &&
    q1AfterDelete?.options?.[1]?.branchAction === 'finish',
  q1AfterDelete?.options,
);

const finalLink = await updateQ1([
  { text: 'К вопросу 4', isCorrect: true, branchAction: 'next', branchNextId: q4Id },
  { text: 'К итогу', isCorrect: false, branchAction: 'finish', finishComment: textDoc('Вам подходит базовый комплект.') },
]);
check(
  'переход к вопросу 4 сохранён, у итога есть текст',
  finalLink.status === 200 &&
    finalLink.body?.question?.options?.[0]?.branchNextId === q4Id &&
    textOf(finalLink.body?.question?.options?.[1]?.finishComment) === 'Вам подходит базовый комплект.',
  finalLink.body?.question?.options,
);

// ===== архив: ветвление без разделов =====
const exported = await download(`/api/courses/${course.id}/export`, token);
check('экспорт курса с ветвлением -> 200', exported.status === 200, exported.status);

const manifest =
  exported.status === 200 ? JSON.parse(new AdmZip(exported.buffer).readAsText('course.json')) : null;
const testManifest = manifestTest(manifest);
check(
  'архив: у ветвящегося теста нет разделов',
  testManifest?.settings?.branching === true &&
    testManifest?.sections === undefined &&
    (testManifest?.questions ?? []).every((question) => question.sectionIndex === undefined),
  {
    settings: testManifest?.settings,
    sections: testManifest?.sections,
    indexes: (testManifest?.questions ?? []).map((question) => question.sectionIndex),
  },
);
check(
  'архив: у ветвящегося теста нет общего итога',
  testManifest?.settings?.branching === true && testManifest?.settings?.result === undefined,
  testManifest?.settings,
);
check(
  'архив: переходы записаны индексом вопроса',
  testManifest?.questions?.[0]?.options?.[0]?.branchAction === 'next' &&
    testManifest?.questions?.[0]?.options?.[0]?.branchNextIndex === 1 &&
    testManifest?.questions?.[0]?.options?.[1]?.branchAction === 'finish' &&
    testManifest?.questions?.[0]?.options?.[1]?.branchNextIndex === undefined,
  testManifest?.questions?.[0]?.options,
);
check(
  'архив: итог варианта сохранён',
  textOf(testManifest?.questions?.[0]?.options?.[1]?.finishComment) === 'Вам подходит базовый комплект.' &&
    testManifest?.questions?.[0]?.options?.[0]?.finishComment === undefined,
  testManifest?.questions?.[0]?.options,
);

// Подменяем архив: у итога варианта не Tiptap-документ — импорт должен отказать.
const brokenArchive = repack(exported.buffer, (draft) => {
  manifestTest(draft).questions[0].options[1].finishComment = { type: 'text', text: 'мусор' };
});
const brokenImport = await sendArchive(brokenArchive, { token });
check(
  'импорт: битый finishComment -> 400',
  brokenImport.status === 400 && /Итог варианта 2/.test(brokenImport.body?.message ?? ''),
  brokenImport.body,
);

// Подменяем архив: разделы, перемешивание и общий итог в нём есть, но тест
// ветвящийся; верных вариантов в ветвлении тоже нет — импорт должен пройти.
const tampered = repack(exported.buffer, (draft) => {
  const draftTest = manifestTest(draft);
  draftTest.sections = [{ title: 'Раздел из архива', result: textDoc('Итог раздела') }];
  draftTest.questions[0].sectionIndex = 0;
  draftTest.settings.shuffleQuestions = true;
  draftTest.settings.result = textDoc('Общий итог из архива');
  draftTest.questions.forEach((question) => {
    (question.options ?? []).forEach((option) => {
      option.isCorrect = false;
    });
  });
});

const imported = await sendArchive(tampered, { token });
check('импорт ветвящегося архива -> 201', imported.status === 201, imported.body);

const importedId = imported.body?.course?.id;
const importedCourse = importedId
  ? await req(`/api/courses/${importedId}`, { token })
  : { body: null };
const importedBlock = (importedCourse.body?.course?.blocks ?? []).find(
  (entry) => entry.type === 'test',
);

const importedSettings = await getSettings(importedBlock?.id);
check(
  'импорт: ветвление сохранено, перемешивание выключено',
  importedSettings.body?.settings?.branching === true &&
    importedSettings.body?.settings?.shuffleQuestions === false &&
    importedSettings.body?.settings?.shuffleOptions === false,
  importedSettings.body?.settings,
);

const importedSettingsRow = importedBlock?.id
  ? await prisma.testSettings.findUnique({ where: { blockId: importedBlock.id } })
  : null;
check(
  'импорт: общий итог ветвящегося архива отброшен',
  importedSettingsRow?.branching === true &&
    importedSettingsRow?.result === null &&
    importedSettings.body?.settings?.result === null,
  { db: importedSettingsRow?.result, settings: importedSettings.body?.settings },
);

const importedSections = await listSections(importedBlock?.id);
check(
  'импорт: разделы из архива проигнорированы',
  importedSections.body?.sections?.length === 0,
  importedSections.body?.sections,
);

const importedQuestions = await listQuestions(importedBlock?.id);
const importedList = importedQuestions.body?.questions ?? [];
check(
  'импорт: вопросы без разделов, переходы восстановлены',
  importedList.length === 2 &&
    importedList.every((question) => question.sectionId === null) &&
    importedList[0]?.options?.[0]?.branchAction === 'next' &&
    importedList[0]?.options?.[0]?.branchNextId === importedList[1]?.id &&
    importedList[0]?.options?.[1]?.branchAction === 'finish' &&
    importedList[0]?.options?.[1]?.branchNextId === null,
  { count: importedList.length, options: importedList[0]?.options, second: importedList[1]?.id },
);
check(
  'импорт: итог варианта восстановлен из архива',
  textOf(importedList[0]?.options?.[1]?.finishComment) === 'Вам подходит базовый комплект.' &&
    importedList[0]?.options?.[0]?.finishComment === null,
  importedList[0]?.options,
);
check(
  'импорт: вопрос ветвления без верных вариантов принят',
  importedList.length === 2 &&
    importedList.every((question) => question.options.every((option) => option.isCorrect === false)),
  importedList.map((question) => question.options),
);

// ===== линейный тест: разделы в архиве и при импорте =====
const linearCourse = await createCourse(`${TEST_PREFIX} линейный`);
const linearBlock = await createTestBlock(linearCourse.id);
const linearSection = await req('/api/test-sections', {
  method: 'POST',
  token,
  body: { blockId: linearBlock.id, title: 'Раздел линейный' },
});
const linearSectionId = linearSection.body?.section?.id;
const linearQuestion = await createQuestion(linearBlock.id, {
  ...singleBody('Линейный вопрос'),
  sectionId: linearSectionId,
});
const linearSettings = await putSettings({
  blockId: linearBlock.id,
  shuffleQuestions: true,
  shuffleOptions: true,
});
check(
  'линейный режим: раздел и перемешивание работают',
  linearQuestion.body?.question?.sectionId === linearSectionId &&
    linearSettings.body?.settings?.shuffleQuestions === true &&
    linearSettings.body?.settings?.shuffleOptions === true &&
    linearSettings.body?.settings?.branching === false,
  { sectionId: linearQuestion.body?.question?.sectionId, settings: linearSettings.body?.settings },
);

// Линейный тест: общий итог теста сохраняется и проверяется, как и раньше.
const linearResult = await putSettings({
  blockId: linearBlock.id,
  result: textDoc('Итог линейного теста'),
});
const linearBadResult = await putSettings({
  blockId: linearBlock.id,
  result: { type: 'text', text: 'мусор' },
});
check(
  'линейный режим: общий итог теста сохраняется и проверяется',
  linearResult.status === 200 &&
    textOf(linearResult.body?.settings?.result) === 'Итог линейного теста' &&
    linearBadResult.status === 400 &&
    /Итог теста:/.test(linearBadResult.body?.errors?.result ?? ''),
  { result: linearResult.body?.settings?.result, bad: linearBadResult.body },
);

// Линейный тест: правильный ответ обязателен, как и раньше.
const linearNoCorrect = await createQuestion(linearBlock.id, {
  type: 'single',
  data: { text: 'Линейный вопрос без верного' },
  options: noCorrectOptions,
});
check(
  'линейный режим: вопрос «Один ответ» без верного варианта -> 400',
  linearNoCorrect.status === 400 && /ровно один/.test(linearNoCorrect.body?.errors?.question ?? ''),
  linearNoCorrect.body,
);

const linearExport = await download(`/api/courses/${linearCourse.id}/export`, token);
const linearManifest =
  linearExport.status === 200
    ? JSON.parse(new AdmZip(linearExport.buffer).readAsText('course.json'))
    : null;
const linearTest = manifestTest(linearManifest);
check(
  'архив: линейный тест хранит разделы',
  linearTest?.sections?.length === 1 &&
    linearTest?.sections?.[0]?.title === 'Раздел линейный' &&
    linearTest?.questions?.[0]?.sectionIndex === 0 &&
    linearTest?.settings?.branching === false,
  { sections: linearTest?.sections, settings: linearTest?.settings },
);
check(
  'архив: линейный тест хранит общий итог',
  textOf(linearTest?.settings?.result) === 'Итог линейного теста',
  linearTest?.settings,
);

const linearImport = await sendArchive(linearExport.buffer, { token });
const linearImportedId = linearImport.body?.course?.id;
const linearImportedCourse = linearImportedId
  ? await req(`/api/courses/${linearImportedId}`, { token })
  : { body: null };
const linearImportedBlock = (linearImportedCourse.body?.course?.blocks ?? []).find(
  (entry) => entry.type === 'test',
);
const linearImportedSections = await listSections(linearImportedBlock?.id);
const linearImportedQuestions = await listQuestions(linearImportedBlock?.id);
const linearImportedSettings = await getSettings(linearImportedBlock?.id);
check(
  'импорт: линейный тест сохраняет раздел, привязку вопроса и общий итог',
  linearImport.status === 201 &&
    linearImportedSections.body?.sections?.length === 1 &&
    linearImportedQuestions.body?.questions?.[0]?.sectionId ===
      linearImportedSections.body?.sections?.[0]?.id &&
    linearImportedSettings.body?.settings?.shuffleQuestions === true &&
    textOf(linearImportedSettings.body?.settings?.result) === 'Итог линейного теста',
  {
    sections: linearImportedSections.body?.sections,
    settings: linearImportedSettings.body?.settings,
  },
);

// Линейный архив без верных вариантов: правило «ровно один верный» осталось.
const linearTampered = repack(linearExport.buffer, (draft) => {
  const draftTest = manifestTest(draft);
  (draftTest.questions[0].options ?? []).forEach((option) => {
    option.isCorrect = false;
  });
});
const linearBrokenImport = await sendArchive(linearTampered, { token });
check(
  'импорт: линейный вопрос без верного варианта -> 400',
  linearBrokenImport.status === 400 && /Один ответ/.test(linearBrokenImport.body?.message ?? ''),
  linearBrokenImport.body,
);

// ===== выключение ветвления возвращает разделы =====
const branchOff = await putSettings({ blockId: block.id, branching: false });
const reattached = await req(`/api/questions/${q1Id}`, {
  method: 'PUT',
  token,
  body: { sectionId },
});
check(
  'выключение ветвления: раздел снова привязывается к вопросу',
  branchOff.status === 200 &&
    branchOff.body?.settings?.branching === false &&
    reattached.status === 200 &&
    reattached.body?.question?.sectionId === sectionId,
  { settings: branchOff.body?.settings, sectionId: reattached.body?.question?.sectionId },
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: {
    entity: { in: ['Course', 'Question', 'Section', 'TestSettings'] },
    createdAt: { gte: startedAt },
  },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'step16-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'step16-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('step16-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-step16: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;




