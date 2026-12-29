/**
 * Смоук: блоки в разделах (ТЗ «Разделы», подзадача 3).
 * Запуск (из папки server): node scripts/smoke-block-sections.mjs
 *
 * Проверяется: создание блока в разделе (POST /api/blocks с sectionId), блок
 * без раздела → служебный «Без раздела», перенос блока между разделами
 * (PUT /api/blocks/:id/section), перестановка блоков внутри раздела
 * (PUT /api/blocks/reorder с sectionId), дублирование блока в тот же раздел,
 * копия курса с разделами, ошибки 400/403/404.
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
const TEST_PREFIX = 'Блоки в разделах:';

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'blocksections-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'blocksections-reader', passwordHash: 'not-used', role: 'reader' },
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
  body: { title: `${TEST_PREFIX} курс` },
});
const courseId = course.body?.course?.id;
check('курс создан', Boolean(courseId), course.body);

const otherCourse = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: `${TEST_PREFIX} другой курс` },
});
const otherCourseId = otherCourse.body?.course?.id;

const createSection = async (inCourseId, title) => {
  const res = await req('/api/sections', { method: 'POST', token, body: { courseId: inCourseId, title } });
  return res.body?.section?.id;
};

const sectionA = await createSection(courseId, 'Раздел A');
const sectionB = await createSection(courseId, 'Раздел B');
const foreignSection = await createSection(otherCourseId, 'Чужой раздел');
check('разделы созданы', Boolean(sectionA && sectionB && foreignSection), {
  sectionA,
  sectionB,
  foreignSection,
});

const listSections = async (inCourseId = courseId) =>
  (await req(`/api/sections?courseId=${inCourseId}`, { token })).body?.sections ?? [];

const createBlock = (body, inToken = token) =>
  req('/api/blocks', { method: 'POST', token: inToken, body: { courseId, type: 'theory', ...body } });

// ===== создание блока в разделе =====
const inA1 = await createBlock({ sectionId: sectionA, title: 'A-блок 1' });
check(
  'POST с sectionId -> 201, блок в разделе, order = 0',
  inA1.status === 201 &&
    inA1.body.block.sectionId === sectionA &&
    inA1.body.block.section?.id === sectionA &&
    inA1.body.block.section?.title === 'Раздел A' &&
    inA1.body.block.order === 0,
  inA1.body,
);

const inA2 = await createBlock({ sectionId: sectionA, title: 'A-блок 2' });
check('второй блок раздела -> order = 1', inA2.status === 201 && inA2.body.block.order === 1, inA2.body);

const inA3 = await createBlock({ sectionId: sectionA, title: 'A-блок 3' });
check('третий блок раздела -> order = 2', inA3.status === 201 && inA3.body.block.order === 2, inA3.body);

const inB1 = await createBlock({ sectionId: sectionB, title: 'B-блок 1' });
check(
  'блок другого раздела нумеруется со своего нуля',
  inB1.status === 201 && inB1.body.block.order === 0,
  inB1.body,
);

// ===== сироты → «Без раздела» =====
const orphanCreate = await createBlock({ title: 'Сирота 1' });
const orphanSection = (await listSections()).find((section) => section.system);
check(
  'блок без sectionId -> 201 в служебном «Без раздела»',
  orphanCreate.status === 201 &&
    Boolean(orphanSection) &&
    orphanCreate.body.block.sectionId === orphanSection.id &&
    orphanCreate.body.block.section?.title === 'Без раздела',
  { block: orphanCreate.body, orphanSection },
);
check(
  'служебный раздел в конце списка и считает блоки',
  orphanSection?.blocksCount === 1 && orphanSection?.title === 'Без раздела',
  orphanSection,
);

const orphanCreate2 = await createBlock({ title: 'Сирота 2' });
check(
  'второй блок без раздела идёт в тот же служебный раздел',
  orphanCreate2.status === 201 && orphanCreate2.body.block.sectionId === orphanSection.id,
  orphanCreate2.body,
);
check(
  'служебный раздел не дублируется',
  (await listSections()).filter((section) => section.system).length === 1,
  await listSections(),
);

// ===== ошибки создания =====
const foreignCreate = await createBlock({ sectionId: foreignSection, title: 'Чужой раздел' });
check('POST с разделом другого курса -> 404', foreignCreate.status === 404, foreignCreate.body);

const unknownSectionCreate = await createBlock({ sectionId: 'no-such-section', title: 'Неизвестный' });
check('POST с неизвестным разделом -> 404', unknownSectionCreate.status === 404, unknownSectionCreate.body);

const readerCreate = await createBlock({ sectionId: sectionA, title: 'Читатель' }, readerToken);
check('читатель: POST блока -> 403', readerCreate.status === 403, readerCreate.body);

// ===== список блоков курса =====
const listBlocks = async () => (await req(`/api/blocks?courseId=${courseId}`, { token })).body?.blocks ?? [];
const allBlocks = await listBlocks();
check(
  'GET /api/blocks отдаёт sectionId и section у всех блоков',
  allBlocks.length === 6 && allBlocks.every((block) => Boolean(block.sectionId) && Boolean(block.section?.title)),
  allBlocks.map((block) => [block.title, block.section?.title]),
);

// ===== перенос блока между разделами =====
const move = (blockId, body, inToken = token) =>
  req(`/api/blocks/${blockId}/section`, { method: 'PUT', token: inToken, body });

const moved = await move(inA2.body.block.id, { sectionId: sectionB });
check(
  'PUT /:id/section -> 200, блок в конце нового раздела',
  moved.status === 200 && moved.body.block.sectionId === sectionB && moved.body.block.order === 1,
  moved.body,
);

const afterMove = await listBlocks();
check(
  'в старом разделе осталось 2 блока с прежним порядком',
  afterMove
    .filter((block) => block.sectionId === sectionA)
    .map((block) => block.title)
    .join(',') === 'A-блок 1,A-блок 3',
  afterMove.filter((block) => block.sectionId === sectionA).map((block) => [block.title, block.order]),
);

const sameSection = await move(inA1.body.block.id, { sectionId: sectionA });
check(
  'перенос в тот же раздел -> 200, порядок не меняется',
  sameSection.status === 200 &&
    sameSection.body.block.sectionId === sectionA &&
    sameSection.body.block.order === inA1.body.block.order,
  sameSection.body,
);

const moveToOrphan = await move(inB1.body.block.id, { sectionId: null });
check(
  'пустой sectionId -> блок уходит в «Без раздела»',
  moveToOrphan.status === 200 && moveToOrphan.body.block.sectionId === orphanSection.id,
  moveToOrphan.body,
);

const moveBack = await move(inB1.body.block.id, { sectionId: sectionB });
check(
  'возврат в раздел -> order в конце раздела',
  moveBack.status === 200 && moveBack.body.block.sectionId === sectionB && moveBack.body.block.order === 2,
  moveBack.body,
);

const moveForeign = await move(inA1.body.block.id, { sectionId: foreignSection });
check('перенос в раздел другого курса -> 404', moveForeign.status === 404, moveForeign.body);

const moveUnknownBlock = await move('no-such-block', { sectionId: sectionA });
check('перенос неизвестного блока -> 404', moveUnknownBlock.status === 404, moveUnknownBlock.body);

const moveReader = await move(inA1.body.block.id, { sectionId: sectionB }, readerToken);
check('читатель: перенос блока -> 403', moveReader.status === 403, moveReader.body);


// ===== перестановка внутри раздела =====
const reorder = (body, inToken = token) =>
  req('/api/blocks/reorder', { method: 'PUT', token: inToken, body });

const sectionABlocks = (await listBlocks())
  .filter((block) => block.sectionId === sectionA)
  .map((block) => block.id);

const reordered = await reorder({ sectionId: sectionA, orderedIds: [...sectionABlocks].reverse() });
check(
  'PUT reorder с sectionId -> 200 и новый порядок раздела',
  reordered.status === 200 &&
    reordered.body.blocks.length === 2 &&
    reordered.body.blocks[0].id === sectionABlocks[1] &&
    reordered.body.blocks[0].order === 0 &&
    reordered.body.blocks.every((block) => block.sectionId === sectionA),
  reordered.body,
);

const reorderPartial = await reorder({ sectionId: sectionA, orderedIds: [sectionABlocks[0]] });
check('reorder: неполный список -> 400', reorderPartial.status === 400, reorderPartial.body);

const reorderForeign = await reorder({
  sectionId: sectionA,
  orderedIds: [...sectionABlocks, inB1.body.block.id],
});
check('reorder: блок другого раздела -> 400', reorderForeign.status === 400, reorderForeign.body);

const reorderUnknownSection = await reorder({ sectionId: 'no-such-section', orderedIds: [inA1.body.block.id] });
check('reorder: неизвестный раздел -> 404', reorderUnknownSection.status === 404, reorderUnknownSection.body);

const reorderNoScope = await reorder({ orderedIds: [inA1.body.block.id] });
check('reorder без sectionId и courseId -> 400', reorderNoScope.status === 400, reorderNoScope.body);

const reorderReader = await reorder({ sectionId: sectionA, orderedIds: sectionABlocks }, readerToken);
check('читатель: reorder -> 403', reorderReader.status === 403, reorderReader.body);

const courseWide = await reorder({
  courseId,
  orderedIds: (await listBlocks()).map((block) => block.id),
});
check('старый режим reorder (courseId) продолжает работать -> 200', courseWide.status === 200, courseWide.body);

// ===== дублирование блока в тот же раздел =====
const sourceBlock = (await listBlocks()).find((block) => block.sectionId === sectionB);
const duplicated = await req(`/api/blocks/${sourceBlock.id}/duplicate`, { method: 'POST', token });
const sectionBAfterCopy = (await listBlocks()).filter((block) => block.sectionId === sectionB);
check(
  'POST duplicate -> 201, копия в том же разделе и в конце раздела',
  duplicated.status === 201 &&
    duplicated.body.block.sectionId === sectionB &&
    duplicated.body.block.title === `${sourceBlock.title} (копия)` &&
    sectionBAfterCopy[sectionBAfterCopy.length - 1].id === duplicated.body.block.id,
  { created: duplicated.body, sectionBAfterCopy: sectionBAfterCopy.map((b) => [b.title, b.order]) },
);

const orphanBlock = (await listBlocks()).find((block) => block.sectionId === orphanSection.id);
const orphanCopy = await req(`/api/blocks/${orphanBlock.id}/duplicate`, { method: 'POST', token });
const systemSections = (await listSections()).filter((section) => section.system);
check(
  'копия блока из «Без раздела» остаётся в служебном разделе',
  orphanCopy.status === 201 &&
    orphanCopy.body.block.sectionId === orphanSection.id &&
    systemSections.length === 1,
  { created: orphanCopy.body, systemSections },
);

// ===== копия курса с разделами =====
const courseCopy = await req(`/api/courses/${courseId}/duplicate`, { method: 'POST', token });
const copyId = courseCopy.body?.course?.id;
const copySections = copyId ? await listSections(copyId) : [];
const copyBlocks = copyId
  ? await prisma.block.findMany({
      where: { courseId: copyId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { title: true, sectionId: true, order: true },
    })
  : [];
const copySectionTitles = copySections.map((section) => section.title).join(',');
check(
  'копия курса: разделы перенесены в том же порядке',
  courseCopy.status === 201 && copySectionTitles === 'Раздел A,Раздел B,Без раздела',
  { status: courseCopy.status, copySectionTitles },
);
check(
  'копия курса: блоки остались в своих разделах и упорядочены',
  copyBlocks.length === 8 &&
    copyBlocks.every((block) => Boolean(block.sectionId)) &&
    new Set(copyBlocks.map((block) => block.sectionId)).size === copySections.length &&
    copyBlocks
      .filter((block) => block.sectionId === copySections[0]?.id)
      .map((block) => block.order)
      .join(',') === '0,1',
  copyBlocks,
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: { entity: { in: ['Course', 'Block', 'Section'] }, createdAt: { gte: startedAt } },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'blocksections-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'blocksections-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('block-sections-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-block-sections: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;

