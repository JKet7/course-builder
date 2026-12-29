/**
 * Смоук: разделы в GET /api/courses/:id и в дереве ссылок /links
 * (ТЗ «Разделы», подзадача 4).
 * Запуск (из папки server): node scripts/smoke-course-tree.mjs
 *
 * Проверяется: разделы курса по порядку с блоками и blocksCount, пустой
 * раздел в дереве, порядок блоков внутри раздела, порядок разделов после
 * reorder, перенос блока между разделами, «Без раздела» для сирот (в том
 * числе починка старых данных), плоский blocks для совместимости,
 * дерево /links «раздел → блок → элементы», доступ читателя и 404.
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

  return { status: res.status, body: json, headers: res.headers };
}

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });
// Аудит пишется в res.on('finish') асинхронно — даём записи дойти до БД
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const startedAt = new Date();
const TEST_PREFIX = 'Дерево курса:';

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'coursetree-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'coursetree-reader', passwordHash: 'not-used', role: 'reader' },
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
  body: { title: `${TEST_PREFIX} курс`, description: 'Курс с разделами' },
});
const courseId = course.body?.course?.id;
check('курс создан', Boolean(courseId), course.body);

const emptyCourse = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: `${TEST_PREFIX} пустой` },
});
const emptyCourseId = emptyCourse.body?.course?.id;

const emptyGet = await req(`/api/courses/${emptyCourseId}`, { token });
check(
  'пустой курс: sections = [], blocks = [], blocksCount = 0',
  emptyGet.status === 200 &&
    Array.isArray(emptyGet.body?.course?.sections) &&
    emptyGet.body.course.sections.length === 0 &&
    emptyGet.body.course.blocks.length === 0 &&
    emptyGet.body.course.blocksCount === 0,
  emptyGet.body,
);

// ===== курс с разделами: два раздела и блок-сирота =====
const createSection = async (title, extra = {}) =>
  (
    await req('/api/sections', {
      method: 'POST',
      token,
      body: { courseId, title, ...extra },
    })
  ).body?.section?.id;

const sectionOne = await createSection('Раздел 1', {
  description: 'Описание раздела 1',
  coverImage: 'https://example.com/cover.png',
});
const sectionTwo = await createSection('Раздел 2');
check('разделы созданы', Boolean(sectionOne && sectionTwo), { sectionOne, sectionTwo });

const createBlock = async (type, title, sectionId) => {
  const res = await req('/api/blocks', {
    method: 'POST',
    token,
    body: { courseId, type, title, ...(sectionId ? { sectionId } : {}) },
  });
  return res.body?.block?.id;
};

const theoryOne = await createBlock('theory', 'Теория 1', sectionOne);
const testOne = await createBlock('test', 'Тест 1', sectionOne);
const glossaryOne = await createBlock('glossary', 'Глоссарий 1', sectionOne);
const orphanBlock = await createBlock('theory', 'Сирота');
check(
  'блоки созданы',
  Boolean(theoryOne && testOne && glossaryOne && orphanBlock),
  { theoryOne, testOne, glossaryOne, orphanBlock },
);

// Содержимое блоков — напрямую в БД: смоук про чтение дерева, не про контент.
for (const [index, title] of ['Слайд 1', 'Слайд 2'].entries()) {
  await prisma.theorySlide.create({ data: { blockId: theoryOne, title, order: index } });
}
for (const [index, text] of ['Вопрос 1', 'Вопрос 2'].entries()) {
  await prisma.testQuestion.create({
    data: { blockId: testOne, type: 'single', data: { text }, order: index },
  });
}
const glossarySection = await prisma.glossarySection.create({
  data: { blockId: glossaryOne, title: 'Термины', order: 0 },
});
for (const [index, term] of ['Бета', 'Альфа'].entries()) {
  await prisma.glossaryTerm.create({
    data: {
      blockId: glossaryOne,
      sectionId: glossarySection.id,
      term,
      definition: { version: 2, contents: [] },
      order: index,
    },
  });
}

// ===== GET /api/courses/:id: разделы с блоками =====
const getCourse = (id = courseId, inToken = token) => req(`/api/courses/${id}`, { token: inToken });
const sectionsOf = (body) => body?.course?.sections ?? [];
const titlesOf = (items) => items.map((item) => item.title).join(',');

const first = await getCourse();
const tree = sectionsOf(first.body);
check(
  'GET курса: три раздела в порядке курса, последний — служебный «Без раздела»',
  first.status === 200 &&
    titlesOf(tree) === 'Раздел 1,Раздел 2,Без раздела' &&
    tree.map((section) => section.system).join(',') === 'false,false,true',
  { titles: titlesOf(tree), system: tree.map((section) => section.system) },
);
check(
  'GET курса: у раздела описание, обложка и blocksCount',
  tree[0]?.description === 'Описание раздела 1' &&
    tree[0]?.coverImage === 'https://example.com/cover.png' &&
    tree[0]?.blocksCount === 3,
  tree[0],
);
check(
  'GET курса: блоки раздела по порядку, без содержимого',
  titlesOf(tree[0]?.blocks ?? []) === 'Теория 1,Тест 1,Глоссарий 1' &&
    (tree[0]?.blocks ?? []).map((block) => block.order).join(',') === '0,1,2' &&
    (tree[0]?.blocks ?? []).every((block) => block.slides === undefined && block.questions === undefined),
  tree[0]?.blocks,
);
check(
  'GET курса: пустой раздел остаётся в дереве (blocks = [], blocksCount = 0)',
  tree[1]?.blocks?.length === 0 && tree[1]?.blocksCount === 0,
  tree[1],
);
check(
  'GET курса: сирота лежит в «Без раздела»',
  tree[2]?.blocks?.length === 1 &&
    tree[2].blocks[0].id === orphanBlock &&
    tree[2].blocksCount === 1,
  tree[2],
);
check(
  'GET курса: плоский blocks и blocksCount остаются для совместимости',
  first.body?.course?.blocks?.length === 4 && first.body?.course?.blocksCount === 4,
  { blocks: first.body?.course?.blocks?.length, blocksCount: first.body?.course?.blocksCount },
);

const orphanSectionId = tree[2]?.id;

// ===== порядок блоков и перенос между разделами видны в дереве =====
const reordered = await req('/api/blocks/reorder', {
  method: 'PUT',
  token,
  body: { sectionId: sectionOne, orderedIds: [glossaryOne, theoryOne, testOne] },
});
const afterReorder = sectionsOf((await getCourse()).body);
check(
  'reorder блока в разделе: дерево отдаёт новый порядок',
  reordered.status === 200 && titlesOf(afterReorder[0]?.blocks ?? []) === 'Глоссарий 1,Теория 1,Тест 1',
  { status: reordered.status, titles: titlesOf(afterReorder[0]?.blocks ?? []) },
);

const moved = await req(`/api/blocks/${theoryOne}/section`, {
  method: 'PUT',
  token,
  body: { sectionId: sectionTwo },
});
const afterMove = sectionsOf((await getCourse()).body);
check(
  'перенос блока: он ушёл из старого раздела и встал в новый',
  moved.status === 200 &&
    titlesOf(afterMove[0]?.blocks ?? []) === 'Глоссарий 1,Тест 1' &&
    afterMove[0]?.blocksCount === 2 &&
    titlesOf(afterMove[1]?.blocks ?? []) === 'Теория 1' &&
    afterMove[1]?.blocks[0]?.order === 0 &&
    afterMove[1]?.blocksCount === 1,
  { status: moved.status, first: afterMove[0], second: afterMove[1] },
);

// ===== GET /api/courses/:id/links: дерево «раздел → блок → элементы» =====
const links = await req(`/api/courses/${courseId}/links`, { token });
const linkSections = links.body?.course?.sections ?? [];
check(
  'links: разделы по порядку, у служебного раздела есть system',
  links.status === 200 &&
    titlesOf(linkSections) === 'Раздел 1,Раздел 2,Без раздела' &&
    linkSections.map((section) => section.system).join(',') === 'false,false,true',
  { status: links.status, titles: titlesOf(linkSections) },
);
check(
  'links: внутри раздела блоки с элементами (глоссарий и тест)',
  titlesOf(linkSections[0]?.blocks ?? []) === 'Глоссарий 1,Тест 1' &&
    titlesOf(linkSections[0]?.blocks?.[0]?.items ?? []) === 'Альфа,Бета' &&
    titlesOf(linkSections[0]?.blocks?.[1]?.items ?? []) === 'Вопрос 1,Вопрос 2',
  linkSections[0],
);
check(
  'links: теория во втором разделе отдаёт слайды по порядку',
  titlesOf(linkSections[1]?.blocks ?? []) === 'Теория 1' &&
    titlesOf(linkSections[1]?.blocks?.[0]?.items ?? []) === 'Слайд 1,Слайд 2' &&
    linkSections[1]?.blocks?.[0]?.items?.map((item) => item.index).join(',') === '0,1',
  linkSections[1],
);
check(
  'links: сирота в «Без раздела», плоский blocks остаётся для старого клиента',
  titlesOf(linkSections[2]?.blocks ?? []) === 'Сирота' &&
    (linkSections[2]?.blocks?.[0]?.items ?? []).length === 0 &&
    (links.body?.course?.blocks ?? []).length === 4 &&
    links.body.course.blocks.every((block) => Array.isArray(block.items)),
  { orphanSection: linkSections[2], flat: links.body?.course?.blocks?.length },
);
check(
  'links: у блоков есть sectionId своего раздела (и в дереве, и в плоском списке)',
  linkSections.every((section) => section.blocks.every((block) => block.sectionId === section.id)) &&
    linkSections.every((section) =>
      links.body.course.blocks
        .filter((block) => block.sectionId === section.id)
        .every((block) => section.blocks.some((item) => item.id === block.id)),
    ),
  linkSections.map((section) => section.blocks.map((block) => block.sectionId)),
);
check(
  'links: ответ не кешируется',
  (links.headers.get('cache-control') ?? '').includes('no-store'),
  links.headers.get('cache-control'),
);

// ===== перенос обратно и порядок разделов =====
await req(`/api/blocks/${theoryOne}/section`, {
  method: 'PUT',
  token,
  body: { sectionId: sectionOne },
});
const backTree = sectionsOf((await getCourse()).body);
check(
  'возврат блока: он встал в конец своего раздела',
  titlesOf(backTree[0]?.blocks ?? []) === 'Глоссарий 1,Тест 1,Теория 1',
  backTree[0]?.blocks,
);

const reorderedSections = await req('/api/sections/reorder', {
  method: 'PUT',
  token,
  body: { courseId, orderedIds: [sectionTwo, sectionOne, orphanSectionId] },
});
const treeByOrder = sectionsOf((await getCourse()).body);
const linksByOrder = (await req(`/api/courses/${courseId}/links`, { token })).body?.course?.sections ?? [];
check(
  'порядок разделов: новый порядок виден и в курсе, и в дереве ссылок',
  reorderedSections.status === 200 &&
    titlesOf(treeByOrder) === 'Раздел 2,Раздел 1,Без раздела' &&
    titlesOf(linksByOrder) === 'Раздел 2,Раздел 1,Без раздела',
  { status: reorderedSections.status, tree: titlesOf(treeByOrder), links: titlesOf(linksByOrder) },
);

// ===== сироты: починка старых данных при чтении =====
await prisma.block.update({ where: { id: orphanBlock }, data: { sectionId: null } });
const healed = await getCourse();
const healedOrphanSection = sectionsOf(healed.body).find((section) => section.system);
check(
  'блок без раздела: GET курса переносит его в «Без раздела»',
  titlesOf(healedOrphanSection?.blocks ?? []) === 'Сирота' &&
    (await prisma.block.findUnique({ where: { id: orphanBlock }, select: { sectionId: true } }))?.sectionId ===
      orphanSectionId,
  healedOrphanSection,
);

// Курс без разделов и один старый блок: раздел создаётся при чтении.
const oldBlock = await prisma.block.create({
  data: { courseId: emptyCourseId, type: 'theory', title: 'Старый блок', order: 0 },
});
const healedLinks = await req(`/api/courses/${emptyCourseId}/links`, { token });
const healedEmpty = await getCourse(emptyCourseId);
check(
  'links курса без разделов: создаётся «Без раздела» и в нём старый блок',
  healedLinks.status === 200 &&
    titlesOf(healedLinks.body?.course?.sections ?? []) === 'Без раздела' &&
    healedLinks.body.course.sections[0].blocks?.[0]?.id === oldBlock.id &&
    titlesOf(healedEmpty.body?.course?.sections ?? []) === 'Без раздела' &&
    healedEmpty.body.course.sections[0].blocks?.[0]?.id === oldBlock.id,
  { links: healedLinks.body?.course?.sections, course: healedEmpty.body?.course?.sections },
);

// ===== доступы и 404 =====
const readerCourse = await getCourse(courseId, readerToken);
const readerLinks = await req(`/api/courses/${courseId}/links`, { token: readerToken });
check(
  'читатель: курс и дерево ссылок доступны',
  readerCourse.status === 200 && readerLinks.status === 200 && titlesOf(sectionsOf(readerCourse.body)) === 'Раздел 2,Раздел 1,Без раздела',
  { course: readerCourse.status, links: readerLinks.status },
);

const missingCourse = await getCourse('no-such-course');
const missingLinks = await req('/api/courses/no-such-course/links', { token });
check(
  'неизвестный курс: 404 у курса и у дерева ссылок',
  missingCourse.status === 404 &&
    missingLinks.status === 404 &&
    missingCourse.body?.message === 'Курс не найден' &&
    missingLinks.body?.message === 'Курс не найден',
  { course: missingCourse.status, links: missingLinks.status },
);

// ===== очистка =====
await pause();
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: { entity: { in: ['Course', 'Block', 'Section'] }, createdAt: { gte: startedAt } },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'coursetree-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'coursetree-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('course-tree-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-course-tree: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;
