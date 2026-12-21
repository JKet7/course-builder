/**
 * Смоук: перестановка вариантов ответа и пар сопоставления перетаскиванием
 * в редакторе теста.
 * Запуск (из папки server): node scripts/smoke-step17.mjs
 *
 * Проверяется: PUT /api/questions/:id/options/reorder и .../pairs/reorder —
 * успех (200 и новый порядок), пропуск и дубликат id -> 400, чужой id -> 400,
 * пустой список -> 400, вопроса нет -> 404, читатель -> 403; порядок остаётся
 * после перезагрузки (GET отдаёт по order), дублирование вопроса сохраняет
 * порядок, переходы («Логика перехода») остаются на своих вариантах, а не на
 * позициях, и перестановка пишется в AuditLog (entity: 'Question').
 */
import 'dotenv/config';
import fs from 'node:fs';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { signToken } from '../src/utils/jwt.js';

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function req(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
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
const TEST_PREFIX = 'Шаг 17:';

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'step17-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'step17-reader', passwordHash: 'not-used', role: 'reader' },
});
const readerToken = signToken(reader);

const admin = await req('/api/auth/login', {
  method: 'POST',
  body: { login: 'admin', password: 'admin123' },
});
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

const course = await req('/api/courses', { method: 'POST', token, body: { title: `${TEST_PREFIX} порядок` } });
const courseId = course.body?.course?.id;

const createBlock = (title) =>
  req('/api/blocks', { method: 'POST', token, body: { courseId, type: 'test', title } });
const block = await createBlock('Тест: варианты');
const matchBlock = await createBlock('Тест: пары');
const blockId = block.body?.block?.id;
const matchBlockId = matchBlock.body?.block?.id;
check(
  'созданы курс и два блока «Тест»',
  Boolean(courseId && blockId && matchBlockId),
  { course: course.status, block: block.status, match: matchBlock.status },
);

const createQuestion = (body, inBlockId = blockId) =>
  req('/api/questions', { method: 'POST', token, body: { blockId: inBlockId, ...body } });
const listQuestions = (inBlockId = blockId) => req(`/api/questions?blockId=${inBlockId}`, { token });
const orderOf = (list) => (list ?? []).map((item) => item.id);
const textsOf = (list) => (list ?? []).map((item) => item.text ?? item.left);

// ===== вопрос «Один ответ»: три варианта =====
const q1 = await createQuestion({
  type: 'single',
  data: { text: 'Вопрос с вариантами' },
  options: [
    { text: 'Альфа', isCorrect: true },
    { text: 'Бета', isCorrect: false },
    { text: 'Гамма', isCorrect: false },
  ],
});
const q1Id = q1.body?.question?.id;
const q2 = await createQuestion({
  type: 'single',
  data: { text: 'Второй вопрос' },
  options: [
    { text: 'Да', isCorrect: true },
    { text: 'Нет', isCorrect: false },
  ],
});
const q2Id = q2.body?.question?.id;
const q2OptionId = q2.body?.question?.options?.[0]?.id;
check('вопросы с вариантами созданы', Boolean(q1Id && q2Id && q2OptionId), { q1: q1.status, q2: q2.status });

// Ветвление: у первого варианта переход на второй вопрос.
const branching = await req('/api/test-settings', {
  method: 'PUT',
  token,
  body: { blockId, branching: true },
});
check(
  'ветвление включено',
  branching.status === 200 && branching.body?.settings?.branching === true,
  branching.body,
);

const linked = await req(`/api/questions/${q1Id}`, {
  method: 'PUT',
  token,
  body: {
    options: [
      { text: 'Альфа', branchAction: 'next', branchNextId: q2Id },
      { text: 'Бета', branchAction: 'next', branchNextId: null },
      { text: 'Гамма', branchAction: 'finish', branchNextId: null },
    ],
  },
});
const before = linked.body?.question?.options ?? [];
const beforeIds = orderOf(before);
check('переход варианта сохранён', before.length === 3 && before[0].branchNextId === q2Id, before);

// ===== перестановка вариантов =====
const reversedIds = [...beforeIds].reverse();
const reordered = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: reversedIds },
});
check(
  'PUT options/reorder -> 200 и новый порядок',
  reordered.status === 200 && orderOf(reordered.body?.options).join() === reversedIds.join(),
  { status: reordered.status, order: orderOf(reordered.body?.options) },
);
check(
  'перестановка не пересоздаёт варианты (id те же)',
  orderOf(reordered.body?.options).slice().sort().join() === beforeIds.slice().sort().join(),
  orderOf(reordered.body?.options),
);

// Переход остаётся на своём варианте, а не на позиции.
const moved = reordered.body?.options?.[2];
check(
  'переход остался на своём варианте',
  moved?.text === 'Альфа' &&
    moved?.branchNextId === q2Id &&
    reordered.body?.options?.[0]?.branchAction === 'finish',
  reordered.body?.options,
);

// Чтение после «перезагрузки» отдаёт по order.
const reloaded = await listQuestions();
const q1Reloaded = (reloaded.body?.questions ?? []).find((question) => question.id === q1Id);
check(
  'GET отдаёт варианты в сохранённом порядке',
  orderOf(q1Reloaded?.options).join() === reversedIds.join(),
  orderOf(q1Reloaded?.options),
);

// ===== валидация: пропуск, дубликат, чужой id, пустой список =====
const missing = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: reversedIds.slice(0, 2) },
});
check(
  'пропуск id -> 400 и missingIds',
  missing.status === 400 && (missing.body?.missingIds ?? []).length === 1,
  missing.body,
);

const duplicate = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: [reversedIds[0], reversedIds[0], reversedIds[1]] },
});
check('дубликат id -> 400', duplicate.status === 400, duplicate.body);

const foreign = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: [...reversedIds.slice(0, 2), q2OptionId] },
});
check(
  'чужой id (вариант другого вопроса) -> 400 и unexpectedIds',
  foreign.status === 400 && (foreign.body?.unexpectedIds ?? []).length === 1,
  foreign.body,
);

const empty = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: [] },
});
check('пустой список -> 400', empty.status === 400, empty.body);

const notFound = await req('/api/questions/no-such-question/options/reorder', {
  method: 'PUT',
  token,
  body: { orderedIds: ['x'] },
});
check('нет вопроса -> 404', notFound.status === 404, notFound.body);

const readerOrder = await req(`/api/questions/${q1Id}/options/reorder`, {
  method: 'PUT',
  token: readerToken,
  body: { orderedIds: reversedIds },
});
check('читатель -> 403', readerOrder.status === 403, readerOrder.body);

// После всех отказов порядок не сломался.
const afterErrors = await listQuestions();
const q1AfterErrors = (afterErrors.body?.questions ?? []).find((question) => question.id === q1Id);
check(
  'после ошибок порядок прежний',
  orderOf(q1AfterErrors?.options).join() === reversedIds.join(),
  orderOf(q1AfterErrors?.options),
);

// ===== дублирование сохраняет порядок =====
const duplicated = await req(`/api/questions/${q1Id}/duplicate`, { method: 'POST', token });
const copy = duplicated.body?.question;
check(
  'дубликат сохраняет порядок вариантов',
  duplicated.status === 201 && textsOf(copy?.options).join() === textsOf(reordered.body?.options).join(),
  { status: duplicated.status, options: textsOf(copy?.options) },
);

// ===== пары сопоставления =====
const match = await createQuestion(
  {
    type: 'match',
    data: { text: 'Сопоставьте' },
    pairs: [
      { left: 'Один', right: '1' },
      { left: 'Два', right: '2' },
      { left: 'Три', right: '3' },
    ],
  },
  matchBlockId,
);
const matchId = match.body?.question?.id;
const pairIds = orderOf(match.body?.question?.pairs);
const pairsReversed = [...pairIds].reverse();
check('пары созданы', Boolean(matchId && pairIds.length === 3), match.body?.question?.pairs);

const pairsOrdered = await req(`/api/questions/${matchId}/pairs/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: pairsReversed },
});
check(
  'PUT pairs/reorder -> 200 и новый порядок',
  pairsOrdered.status === 200 &&
    orderOf(pairsOrdered.body?.pairs).join() === pairsReversed.join() &&
    textsOf(pairsOrdered.body?.pairs).join() === 'Три,Два,Один',
  { status: pairsOrdered.status, pairs: textsOf(pairsOrdered.body?.pairs) },
);

const pairsReloaded = await listQuestions(matchBlockId);
const matchReloaded = (pairsReloaded.body?.questions ?? []).find((question) => question.id === matchId);
check(
  'GET отдаёт пары в сохранённом порядке',
  orderOf(matchReloaded?.pairs).join() === pairsReversed.join(),
  orderOf(matchReloaded?.pairs),
);

const pairsMissing = await req(`/api/questions/${matchId}/pairs/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: pairsReversed.slice(0, 2) },
});
check('пары: пропуск id -> 400', pairsMissing.status === 400, pairsMissing.body);

const pairsForeign = await req(`/api/questions/${matchId}/pairs/reorder`, {
  method: 'PUT',
  token,
  body: { orderedIds: [...pairsReversed.slice(0, 2), q2OptionId] },
});
check('пары: чужой id -> 400', pairsForeign.status === 400, pairsForeign.body);

const pairsReader = await req(`/api/questions/${matchId}/pairs/reorder`, {
  method: 'PUT',
  token: readerToken,
  body: { orderedIds: pairsReversed },
});
check('пары: читатель -> 403', pairsReader.status === 403, pairsReader.body);

const pairsNotFound = await req('/api/questions/no-such-question/pairs/reorder', {
  method: 'PUT',
  token,
  body: { orderedIds: ['x'] },
});
check('пары: нет вопроса -> 404', pairsNotFound.status === 404, pairsNotFound.body);

const matchCopy = await req(`/api/questions/${matchId}/duplicate`, { method: 'POST', token });
check(
  'дубликат сохраняет порядок пар',
  matchCopy.status === 201 &&
    textsOf(matchCopy.body?.question?.pairs).join() === textsOf(pairsOrdered.body?.pairs).join(),
  textsOf(matchCopy.body?.question?.pairs),
);

// ===== аудит =====
await pause();
const logs = await prisma.auditLog.findMany({
  where: { entity: 'Question', entityId: q1Id, createdAt: { gte: startedAt } },
  select: { action: true, entityId: true },
});
check(
  'перестановка пишется в AuditLog (entity: Question, action: update)',
  logs.some((log) => log.action === 'update' && log.entityId === q1Id),
  logs,
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: {
    entity: { in: ['Course', 'Block', 'Question', 'TestSettings'] },
    createdAt: { gte: startedAt },
  },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'step17-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'step17-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('step17-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-step17: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;
