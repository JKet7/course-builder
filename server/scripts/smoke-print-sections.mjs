/**
 * Смоук: печать курса с разделами (ТЗ «Разделы», п. 7.2, подзадача 5).
 * Запуск (из папки server): node scripts/smoke-print-sections.mjs
 *
 * Проверяется: read-model печати отдаёт разделы по порядку с их блоками,
 * у раздела только печатаемые поля (название, описание), блоки внутри раздела
 * идут по порядку цепочки и несут содержимое своего типа, пустой раздел
 * остаётся заголовком без блоков, сироты попадают в «Без раздела»,
 * плоский blocks сохранён для старого клиента, перенос блока и reorder
 * разделов видны в документе, доступ читателя, 404, no-store, пустой курс
 * и отсутствие записи в аудите.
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
const TEST_PREFIX = 'Печать разделов:';

// ===== чистая песочница =====
await prisma.user.deleteMany({ where: { login: { startsWith: 'printsec-' } } });
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });

const reader = await prisma.user.create({
  data: { login: 'printsec-reader', passwordHash: 'not-used', role: 'reader' },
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
  body: { title: `${TEST_PREFIX} курс`, description: 'Курс для печати' },
});
const courseId = course.body?.course?.id;
check('курс создан', Boolean(courseId), course.body);

const emptyCourse = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: `${TEST_PREFIX} пустой` },
});
const emptyCourseId = emptyCourse.body?.course?.id;

const printOf = (id = courseId, inToken = token) => req(`/api/courses/${id}/print`, { token: inToken });
const sectionsOf = (body) => body?.course?.sections ?? [];
const titlesOf = (items) => items.map((item) => item.title).join(',');

const emptyPrint = await printOf(emptyCourseId);
check(
  'пустой курс: sections = [] и blocks = []',
  emptyPrint.status === 200 &&
    Array.isArray(emptyPrint.body?.course?.sections) &&
    emptyPrint.body.course.sections.length === 0 &&
    Array.isArray(emptyPrint.body?.course?.blocks) &&
    emptyPrint.body.course.blocks.length === 0,
  { status: emptyPrint.status, course: emptyPrint.body?.course },
);

// ===== разделы курса: с описанием, пустой и только с названием =====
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
const sectionThree = await createSection('Раздел 3');
check('разделы созданы', Boolean(sectionOne && sectionTwo && sectionThree), {
  sectionOne,
  sectionTwo,
  sectionThree,
});

const createBlock = async (type, title, sectionId) => {
  const res = await req('/api/blocks', {
    method: 'POST',
    token,
    body: { courseId, type, title, ...(sectionId ? { sectionId } : {}) },
  });
  return res.body?.block?.id;
};

// Глоссарий создаём первым, а теорию — последней: печать обязана идти по order.
const glossaryBlock = await createBlock('glossary', 'Глоссарий 1', sectionOne);
const testBlock = await createBlock('test', 'Тест 1', sectionOne);
const theoryBlock = await createBlock('theory', 'Теория 1', sectionOne);
const orphanBlock = await createBlock('theory', 'Сирота');
check(
  'блоки созданы',
  Boolean(glossaryBlock && testBlock && theoryBlock && orphanBlock),
  { glossaryBlock, testBlock, theoryBlock, orphanBlock },
);

// Содержимое — напрямую в БД: смоук про печатную модель, не про редакторы.
for (const [index, title] of ['Слайд 2', 'Слайд 1'].entries()) {
  await prisma.theorySlide.create({
    data: { blockId: theoryBlock, title, order: index === 0 ? 1 : 0 },
  });
}
for (const [index, text] of ['Вопрос 2', 'Вопрос 1'].entries()) {
  await prisma.testQuestion.create({
    data: { blockId: testBlock, type: 'single', data: { text }, order: index === 0 ? 1 : 0 },
  });
}
const glossarySection = await prisma.glossarySection.create({
  data: { blockId: glossaryBlock, title: 'Термины', order: 0 },
});
for (const [index, term] of ['Бета', 'Альфа'].entries()) {
  await prisma.glossaryTerm.create({
    data: {
      blockId: glossaryBlock,
      sectionId: glossarySection.id,
      term,
      definition: { version: 2, contents: [] },
      order: index,
    },
  });
}

// ===== документ печати: разделы и блоки =====
const print = await printOf();
const tree = sectionsOf(print.body);
check(
  'печать: разделы по порядку курса, сирота — в «Без раздела»',
  print.status === 200 && titlesOf(tree) === 'Раздел 1,Раздел 2,Раздел 3,Без раздела',
  { status: print.status, titles: titlesOf(tree) },
);
check(
  'печать: у раздела только печатаемые поля (id, title, description, order, blocks)',
  tree.every((section) => Object.keys(section).sort().join(',') === 'blocks,description,id,order,title') &&
    tree[0]?.description === 'Описание раздела 1' &&
    tree[1]?.description === null,
  tree.map((section) => Object.keys(section).sort()),
);
check(
  'печать: блоки раздела идут по порядку цепочки',
  titlesOf(tree[0]?.blocks ?? []) === 'Глоссарий 1,Тест 1,Теория 1',
  tree[0]?.blocks?.map((block) => block.title),
);
check(
  'печать: содержимое блока — только его типа',
  (tree[0]?.blocks ?? []).every((block) =>
    block.type === 'theory'
      ? block.slides?.length > 0 && block.questions === undefined && block.glossarySections === undefined
      : block.type === 'test'
        ? block.questions?.length > 0 && block.slides === undefined && block.glossarySections === undefined
        : block.glossarySections?.length > 0 && block.slides === undefined && block.questions === undefined,
  ),
  tree[0]?.blocks?.map((block) => Object.keys(block)),
);
check(
  'печать: слайды, вопросы и глоссарий внутри блоков по порядку',
  tree[0]?.blocks?.[2]?.slides?.map((slide) => slide.title).join(',') === 'Слайд 1,Слайд 2' &&
    tree[0]?.blocks?.[1]?.questions?.map((question) => question.data?.text).join(',') === 'Вопрос 1,Вопрос 2' &&
    tree[0]?.blocks?.[0]?.glossarySections?.[0]?.title === 'Термины' &&
    tree[0]?.blocks?.[0]?.glossarySections?.[0]?.terms?.map((term) => term.term).join(',') === 'Бета,Альфа',
  {
    slides: tree[0]?.blocks?.[2]?.slides?.map((slide) => slide.title),
    questions: tree[0]?.blocks?.[1]?.questions?.map((question) => question.data?.text),
    glossary: tree[0]?.blocks?.[0]?.glossarySections,
  },
);
check(
  'печать: пустые разделы остаются заголовками без блоков',
  tree[1]?.blocks?.length === 0 && tree[2]?.blocks?.length === 0 && tree[2]?.title === 'Раздел 3',
  { second: tree[1], third: tree[2] },
);
check(
  'печать: сирота лежит в служебном «Без раздела»',
  tree[3]?.blocks?.length === 1 &&
    tree[3].blocks[0].id === orphanBlock &&
    tree[3].blocks[0].title === 'Сирота',
  tree[3],
);
check(
  'печать: плоский blocks сохранён для старого клиента',
  // Плоский список — по order курса, поэтому с деревом сверяем состав, не порядок
  (print.body?.course?.blocks ?? []).length === 4 &&
    print.body.course.blocks
      .map((block) => block.id)
      .sort()
      .join(',') ===
      tree
        .flatMap((section) => section.blocks)
        .map((block) => block.id)
        .sort()
        .join(','),
  { flat: print.body?.course?.blocks?.map((block) => block.title) },
);
check(
  'печать: курс и отсутствие кеша на месте',
  print.body?.course?.title === `${TEST_PREFIX} курс` &&
    print.body?.course?.description === 'Курс для печати' &&
    (print.headers.get('cache-control') ?? '').includes('no-store'),
  { title: print.body?.course?.title, cache: print.headers.get('cache-control') },
);

const orphanSectionId = tree[3]?.id;

// ===== изменения курса видны в печати =====
const moved = await req(`/api/blocks/${theoryBlock}/section`, {
  method: 'PUT',
  token,
  body: { sectionId: sectionTwo },
});
const afterMove = sectionsOf((await printOf()).body);
check(
  'печать: перенос блока между разделами виден в документе',
  moved.status === 200 &&
    titlesOf(afterMove[0]?.blocks ?? []) === 'Глоссарий 1,Тест 1' &&
    titlesOf(afterMove[1]?.blocks ?? []) === 'Теория 1' &&
    titlesOf(afterMove[2]?.blocks ?? []) === '',
  {
    status: moved.status,
    first: afterMove[0]?.blocks?.map((block) => block.title),
    second: afterMove[1]?.blocks?.map((block) => block.title),
  },
);

const reorderedBlocks = await req('/api/blocks/reorder', {
  method: 'PUT',
  token,
  body: { sectionId: sectionOne, orderedIds: [testBlock, glossaryBlock] },
});
const afterBlockReorder = sectionsOf((await printOf()).body);
check(
  'печать: новый порядок блоков внутри раздела',
  reorderedBlocks.status === 200 && titlesOf(afterBlockReorder[0]?.blocks ?? []) === 'Тест 1,Глоссарий 1',
  { status: reorderedBlocks.status, titles: afterBlockReorder[0]?.blocks?.map((block) => block.title) },
);

const reorderedSections = await req('/api/sections/reorder', {
  method: 'PUT',
  token,
  body: { courseId, orderedIds: [sectionThree, sectionTwo, sectionOne, orphanSectionId] },
});
const afterSectionReorder = sectionsOf((await printOf()).body);
check(
  'печать: новый порядок разделов',
  reorderedSections.status === 200 &&
    titlesOf(afterSectionReorder) === 'Раздел 3,Раздел 2,Раздел 1,Без раздела' &&
    titlesOf(afterSectionReorder[1]?.blocks ?? []) === 'Теория 1' &&
    titlesOf(afterSectionReorder[2]?.blocks ?? []) === 'Тест 1,Глоссарий 1',
  {
    status: reorderedSections.status,
    titles: titlesOf(afterSectionReorder),
    blocks: afterSectionReorder.map((section) => section.blocks?.map((block) => block.title)),
  },
);

// ===== сироты: блок без раздела попадает в «Без раздела» при чтении =====
await prisma.block.update({ where: { id: orphanBlock }, data: { sectionId: null } });
const healed = sectionsOf((await printOf()).body);
const healedOrphan = healed.find((section) => section.title === 'Без раздела');
check(
  'печать: блок без раздела переносится в «Без раздела» и печатается в нём',
  titlesOf(healedOrphan?.blocks ?? []) === 'Сирота' &&
    (await prisma.block.findUnique({ where: { id: orphanBlock }, select: { sectionId: true } }))?.sectionId ===
      orphanSectionId,
  healedOrphan,
);

// Курс без разделов (старые данные): один блок — печать создаёт «Без раздела».
const oldBlock = await prisma.block.create({
  data: { courseId: emptyCourseId, type: 'theory', title: 'Старый блок', order: 0 },
});
const oldPrint = await printOf(emptyCourseId);
check(
  'печать старого курса: создаётся «Без раздела» со старым блоком',
  titlesOf(oldPrint.body?.course?.sections ?? []) === 'Без раздела' &&
    oldPrint.body.course.sections[0].blocks?.[0]?.id === oldBlock.id &&
    oldPrint.body.course.blocks?.[0]?.id === oldBlock.id,
  oldPrint.body?.course?.sections,
);

// ===== доступ, 404, аудит =====
const asReader = await printOf(courseId, readerToken);
check(
  'читатель может печатать: 200 и дерево разделов на месте',
  asReader.status === 200 && titlesOf(sectionsOf(asReader.body)) === 'Раздел 3,Раздел 2,Раздел 1,Без раздела',
  { status: asReader.status, titles: titlesOf(sectionsOf(asReader.body)) },
);

const missing = await printOf('no-such-course');
const noToken = await req(`/api/courses/${courseId}/print`);
check(
  'неизвестный курс: 404, без токена: 401',
  missing.status === 404 && missing.body?.message === 'Курс не найден' && noToken.status === 401,
  { missing: missing.status, noToken: noToken.status },
);

await pause();
// Курсы и блоки в этом смоуке создаются через API и пишутся в журнал, поэтому
// проверяем не «журнал пуст», а что чтения печати его не пополняют.
const auditBefore = await prisma.auditLog.count({ where: { entity: 'Course', createdAt: { gte: startedAt } } });
await printOf();
await printOf(courseId, readerToken);
await pause();
const auditAfter = await prisma.auditLog.count({ where: { entity: 'Course', createdAt: { gte: startedAt } } });
check('аудит: GET print не пишет журнал', auditAfter === auditBefore, { before: auditBefore, after: auditAfter });

// ===== очистка =====
await prisma.course.deleteMany({ where: { title: { startsWith: TEST_PREFIX } } });
await prisma.auditLog.deleteMany({
  where: { entity: { in: ['Course', 'Block', 'Section'] }, createdAt: { gte: startedAt } },
});
await prisma.user.deleteMany({ where: { login: { startsWith: 'printsec-' } } });

check(
  'очистка: тестовые курсы удалены',
  (await prisma.course.count({ where: { title: { startsWith: TEST_PREFIX } } })) === 0,
);
check(
  'очистка: тестовый пользователь удалён',
  (await prisma.user.count({ where: { login: { startsWith: 'printsec-' } } })) === 0,
);

const out = {
  passed: checks.filter((item) => item.ok).length,
  failed: checks.filter((item) => !item.ok).length,
  checks,
};
fs.writeFileSync('print-sections-result.json', JSON.stringify(out, null, 2), 'utf8');

console.log(`smoke-print-sections: ${out.passed}/${checks.length} passed`);
for (const item of checks.filter((entry) => !entry.ok)) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = out.failed ? 1 : 0;
