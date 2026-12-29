/**
 * Смоук: разделы курса (ТЗ «Разделы»).
 * Запуск (из папки server): node scripts/smoke-sections.mjs
 *
 * Проверяется: GET/POST/PUT/DELETE /api/sections, .../duplicate и .../reorder —
 * порядок разделов, поля title/description/coverImage, валидация, 404/400/403,
 * копия раздела со всеми блоками встаёт сразу после оригинала, каскадное
 * удаление блока вместе с разделом, запрет удалить служебный «Без раздела»
 * с блоками, запись в AuditLog (entity: 'Section').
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
const TEST_PREFIX = 'Разделы:';

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'sections-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'sections-reader', passwordHash: 'not-used', role: 'reader' },
});
const readerToken = signToken(reader);

const admin = await req('/api/auth/login', {
  method: 'POST',
  body: { login: 'admin', password: 'admin123' },
});
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

const course = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: `${TEST_PREFIX} разделы` },
});
const courseId = course.body?.course?.id;
check('курс создан', Boolean(courseId), course.body);

/** Второй курс — для проверки «раздел не из этого курса». */
const otherCourse = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: `${TEST_PREFIX} другой курс` },
});
const otherCourseId = otherCourse.body?.course?.id;

const listSections = async (inCourseId = courseId) => {
  const res = await req(`/api/sections?courseId=${inCourseId}`, { token });
  return res;
};
const titlesOf = (sections) => (sections ?? []).map((section) => section.title).join(',');

// ===== пустой список =====
const empty = await listSections();
check(
  'GET разделов нового курса -> 200 и пустой список',
  empty.status === 200 && Array.isArray(empty.body?.sections) && empty.body.sections.length === 0,
  empty.body,
);

const noCourseId = await req('/api/sections', { token });
check('GET без courseId -> 400', noCourseId.status === 400, noCourseId.body);

const unknownCourse = await listSections('no-such-course');
check('GET неизвестный курс -> 404', unknownCourse.status === 404, unknownCourse.body);

// ===== создание =====
const createSection = (body) => req('/api/sections', { method: 'POST', token, body });

const first = await createSection({
  courseId,
  title: 'Раздел 1',
  description: 'Описание раздела',
  coverImage: '/uploads/cover.png',
});
const firstId = first.body?.section?.id;
check(
  'POST раздела -> 201, поля и order = 0',
  first.status === 201 &&
    Boolean(firstId) &&
    first.body.section.title === 'Раздел 1' &&
    first.body.section.description === 'Описание раздела' &&
    first.body.section.coverImage === '/uploads/cover.png' &&
    first.body.section.order === 0 &&
    first.body.section.system === false &&
    first.body.section.blocksCount === 0,
  first.body,
);

const second = await createSection({ courseId, title: 'Раздел 2' });
const secondId = second.body?.section?.id;
check(
  'POST раздела без описания -> 201, order = 1',
  second.status === 201 && second.body.section.order === 1 && second.body.section.description === null,
  second.body,
);

const third = await createSection({ courseId, title: 'Раздел 3' });
const thirdId = third.body?.section?.id;
check('POST третьего раздела -> 201', third.status === 201 && third.body.section.order === 2, third.body);

const listed = await listSections();
check(
  'GET отдаёт разделы по порядку',
  listed.status === 200 && titlesOf(listed.body?.sections) === 'Раздел 1,Раздел 2,Раздел 3',
  titlesOf(listed.body?.sections),
);

// ===== валидация =====
const noTitle = await createSection({ courseId, title: '' });
check('POST без названия -> 400', noTitle.status === 400, noTitle.body);

const longTitle = await createSection({ courseId, title: 'я'.repeat(201) });
check('POST название длиннее 200 -> 400', longTitle.status === 400, longTitle.body);

const noCourse = await createSection({ title: 'Раздел без курса' });
check('POST без courseId -> 400', noCourse.status === 400, noCourse.body);

const foreignCourse = await createSection({ courseId: 'no-such-course', title: 'Раздел' });
check('POST неизвестный курс -> 404', foreignCourse.status === 404, foreignCourse.body);

const readerCreate = await req('/api/sections', {
  method: 'POST',
  token: readerToken,
  body: { courseId, title: 'Раздел читателя' },
});
check('читатель: POST -> 403', readerCreate.status === 403, readerCreate.body);

// ===== правка =====
const updated = await req(`/api/sections/${firstId}`, {
  method: 'PUT',
  token,
  body: { title: 'Раздел 1 (изм.)', description: '', coverImage: null },
});
check(
  'PUT: новое название, description/coverImage очищены в null',
  updated.status === 200 &&
    updated.body.section.title === 'Раздел 1 (изм.)' &&
    updated.body.section.description === null &&
    updated.body.section.coverImage === null,
  updated.body,
);

const emptyTitle = await req(`/api/sections/${firstId}`, {
  method: 'PUT',
  token,
  body: { title: '   ' },
});
check('PUT с пустым названием -> 400', emptyTitle.status === 400, emptyTitle.body);

const emptyBody = await req(`/api/sections/${firstId}`, { method: 'PUT', token, body: {} });
check('PUT без полей -> 400', emptyBody.status === 400, emptyBody.body);

const putNotFound = await req('/api/sections/no-such-section', {
  method: 'PUT',
  token,
  body: { title: 'Раздел' },
});
check('PUT неизвестный раздел -> 404', putNotFound.status === 404, putNotFound.body);

const readerUpdate = await req(`/api/sections/${firstId}`, {
  method: 'PUT',
  token: readerToken,
  body: { title: 'Правка читателя' },
});
check('читатель: PUT -> 403', readerUpdate.status === 403, readerUpdate.body);

const afterUpdate = await listSections();
check(
  'порядок после правки не изменился',
  titlesOf(afterUpdate.body?.sections) === 'Раздел 1 (изм.),Раздел 2,Раздел 3',
  titlesOf(afterUpdate.body?.sections),
);

// ===== перестановка =====
const reordered = await req('/api/sections/reorder', {
  method: 'PUT',
  token,
  body: { courseId, orderedIds: [thirdId, firstId, secondId] },
});
check(
  'PUT reorder -> 200 и новый порядок',
  reordered.status === 200 && titlesOf(reordered.body?.sections) === 'Раздел 3,Раздел 1 (изм.),Раздел 2',
  titlesOf(reordered.body?.sections),
);

const reloaded = await listSections();
check(
  'GET отдаёт разделы в новом порядке',
  titlesOf(reloaded.body?.sections) === 'Раздел 3,Раздел 1 (изм.),Раздел 2',
  titlesOf(reloaded.body?.sections),
);

const reorder = (body, inToken = token) =>
  req('/api/sections/reorder', { method: 'PUT', token: inToken, body });

const reorderMissing = await reorder({ courseId, orderedIds: [thirdId, firstId] });
check('reorder: пропуск id -> 400', reorderMissing.status === 400, reorderMissing.body);

const reorderDuplicate = await reorder({ courseId, orderedIds: [thirdId, thirdId, firstId, secondId] });
check('reorder: повтор id -> 400', reorderDuplicate.status === 400, reorderDuplicate.body);

const otherSection = await createSection({ courseId: otherCourseId, title: 'Чужой раздел' });
const reorderForeign = await reorder({
  courseId,
  orderedIds: [thirdId, firstId, secondId, otherSection.body?.section?.id],
});
check('reorder: раздел другого курса -> 400', reorderForeign.status === 400, reorderForeign.body);

const reorderEmpty = await reorder({ courseId, orderedIds: [] });
check('reorder: пустой список -> 400', reorderEmpty.status === 400, reorderEmpty.body);

const reorderReader = await reorder({ courseId, orderedIds: [thirdId, firstId, secondId] }, readerToken);
check('reorder: читатель -> 403', reorderReader.status === 403, reorderReader.body);

const reorderUnknownCourse = await reorder({ courseId: 'no-such-course', orderedIds: ['x'] });
check('reorder: неизвестный курс -> 404', reorderUnknownCourse.status === 404, reorderUnknownCourse.body);

const stillOrdered = await listSections();
check(
  'после отказов порядок прежний',
  titlesOf(stillOrdered.body?.sections) === 'Раздел 3,Раздел 1 (изм.),Раздел 2',
  titlesOf(stillOrdered.body?.sections),
);

// ===== блоки в разделах =====
const createBlock = async (title) => {
  const res = await req('/api/blocks', { method: 'POST', token, body: { courseId, type: 'theory', title } });
  return res.body?.block?.id;
};

/** Блок в раздел напрямую в БД: здесь проверяются разделы, а не перенос блока. */
const putInSection = (blockId, sectionId) =>
  prisma.block.update({ where: { id: blockId }, data: { sectionId } });

const b1 = await createBlock('Блок 1');
const b2 = await createBlock('Блок 2');
const otherBlock = await createBlock('Блок другого раздела');
check('блоки созданы', Boolean(b1 && b2 && otherBlock), { b1, b2, otherBlock });

await putInSection(b1, firstId);
await putInSection(b2, firstId);
await putInSection(otherBlock, secondId);

const counted = await listSections();
const firstCounted = (counted.body?.sections ?? []).find((section) => section.id === firstId);
check('GET: blocksCount считает блоки раздела', firstCounted?.blocksCount === 2, firstCounted);

// ===== дублирование раздела =====
const duplicated = await req(`/api/sections/${firstId}/duplicate`, { method: 'POST', token });
const copyId = duplicated.body?.section?.id;
check(
  'POST duplicate -> 201 и название с «(копия)»',
  duplicated.status === 201 &&
    duplicated.body.section.title === 'Раздел 1 (изм.) (копия)' &&
    duplicated.body.section.blocksCount === 2,
  duplicated.body,
);

const afterCopy = await listSections();
check(
  'копия встала сразу после оригинала',
  titlesOf(afterCopy.body?.sections) === 'Раздел 3,Раздел 1 (изм.),Раздел 1 (изм.) (копия),Раздел 2,Без раздела',
  titlesOf(afterCopy.body?.sections),
);

const copyBlocks = await prisma.block.findMany({
  where: { sectionId: copyId },
  orderBy: { order: 'asc' },
  select: { id: true, title: true, order: true, sectionId: true },
});
check(
  'в копии — свои копии блоков в том же порядке',
  copyBlocks.length === 2 &&
    copyBlocks.map((block) => block.title).join(',') === 'Блок 1,Блок 2' &&
    !copyBlocks.some((block) => block.id === b1 || block.id === b2) &&
    copyBlocks.every((block) => block.sectionId === copyId),
  copyBlocks,
);

const copyNotFound = await req('/api/sections/no-such-section/duplicate', { method: 'POST', token });
check('duplicate неизвестного раздела -> 404', copyNotFound.status === 404, copyNotFound.body);

const copyReader = await req(`/api/sections/${firstId}/duplicate`, { method: 'POST', token: readerToken });
check('читатель: duplicate -> 403', copyReader.status === 403, copyReader.body);

// ===== удаление: каскад =====
const removedCopy = await req(`/api/sections/${copyId}`, { method: 'DELETE', token });
check(
  'DELETE раздела -> 200 и число удалённых блоков',
  removedCopy.status === 200 && removedCopy.body?.blocksCount === 2,
  removedCopy.body,
);
check(
  'блоки копии удалены каскадом',
  (await prisma.block.count({ where: { sectionId: copyId } })) === 0,
);

const deleteNotFound = await req('/api/sections/no-such-section', { method: 'DELETE', token });
check('DELETE неизвестного раздела -> 404', deleteNotFound.status === 404, deleteNotFound.body);

const deleteReader = await req(`/api/sections/${firstId}`, { method: 'DELETE', token: readerToken });
check('читатель: DELETE -> 403', deleteReader.status === 403, deleteReader.body);

// ===== служебный раздел «Без раздела» =====
// Создаётся сам, когда блок появляется вне раздела (POST /api/blocks без sectionId).
const orphan = await prisma.section.findFirst({ where: { courseId, system: true } });
check('служебный «Без раздела» создан автоматически', Boolean(orphan?.id), orphan);

const orphanBlock = await createBlock('Блок без раздела');
await putInSection(orphanBlock, orphan.id);

const orphanDelete = await req(`/api/sections/${orphan.id}`, { method: 'DELETE', token });
check(
  'служебный раздел с блоком не удаляется -> 400',
  orphanDelete.status === 400 && orphanDelete.body?.blocksCount === 1,
  orphanDelete.body,
);
check('служебный раздел остался в БД', (await prisma.section.count({ where: { id: orphan.id } })) === 1);

await putInSection(orphanBlock, secondId);
const orphanDeleteEmpty = await req(`/api/sections/${orphan.id}`, { method: 'DELETE', token });
check('пустой служебный раздел удаляется -> 200', orphanDeleteEmpty.status === 200, orphanDeleteEmpty.body);

// ===== удаление обычного раздела с блоками =====
const removedSecond = await req(`/api/sections/${secondId}`, { method: 'DELETE', token });
check(
  'DELETE раздела с блоками -> 200, blocksCount = 2',
  removedSecond.status === 200 && removedSecond.body?.blocksCount === 2,
  removedSecond.body,
);
check(
  'блоки удалённого раздела исчезли из БД',
  (await prisma.block.count({ where: { id: { in: [otherBlock, orphanBlock] } } })) === 0,
);

// ===== аудит =====
await pause();
const logs = await prisma.auditLog.findMany({
  where: { entity: 'Section', createdAt: { gte: startedAt } },
  select: { action: true, entityId: true },
});
check(
  'действия с разделами пишутся в AuditLog (entity: Section)',
  ['create', 'update', 'delete'].every((action) => logs.some((log) => log.action === action)) &&
    logs.some((log) => log.entityId === firstId),
  logs,
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: { entity: { in: ['Course', 'Block', 'Section'] }, createdAt: { gte: startedAt } },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'sections-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'sections-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('sections-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-sections: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;




