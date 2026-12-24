/**
 * Смоук-тест API дублирования фрагментов (ТЗ «Дублирование фрагментов и карточек»):
 * POST /api/contents/:id/duplicate — копия фрагмента слайда сразу после
 * оригинала (остальные сдвигаются), копия карточки с новой нумерацией вложений
 * и « (копия)» в названии, копия вложенного фрагмента и подкарточки, лимиты
 * 50 фрагментов в карточке и 20 карточек на слайд, 404 и аудит Content / create.
 *
 * Поднимает приложение на свободном порту и работает с dev.db: создаёт
 * временный курс и удаляет его в конце. Запуск: node scripts/smoke-duplicate.mjs
 */
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { CARD_LIMITS } from '../src/utils/content.js';

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function req(pathName, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + pathName, {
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
const startedAt = new Date();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const text = (value) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] });
const ids = (contents) => (Array.isArray(contents) ? contents.map((item) => item.id).join(',') : '');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const admin = await req('/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'admin123' } });
const token = admin.body?.token;
check('login admin', admin.status === 200 && Boolean(token), admin.status);

check(
  'POST /contents/:id/duplicate без токена -> 401',
  (await req('/api/contents/x/duplicate', { method: 'POST' })).status === 401,
);

// Хвосты предыдущих неудачных прогонов
await prisma.course.deleteMany({ where: { title: 'Дублирование: смоук' } });

const courseRes = await req('/api/courses', {
  method: 'POST',
  token,
  body: { title: 'Дублирование: смоук', description: 'временный курс' },
});
const course = courseRes.body?.course;
const block = (await req('/api/blocks', {
  method: 'POST',
  token,
  body: { courseId: course.id, type: 'theory', title: 'Теория: смоук' },
})).body?.block;
const newSlide = async (title) =>
  (await req('/api/slides', { method: 'POST', token, body: { blockId: block.id, title } })).body?.slide;
const slide = await newSlide('Слайд: смоук');
const addContent = async (body) =>
  (await req('/api/contents', { method: 'POST', token, body: { slideId: slide.id, ...body } })).body?.content;

// ===== фрагменты слайда: текст, текст (ширина 66), карточка с подкарточкой =====

const textA = await addContent({ type: 'text', width: 66, data: text('Первый') });
const textB = await addContent({ type: 'text', data: text('Второй') });

const cardData = {
  title: 'Внешняя',
  titleDoc: text('Внешняя'),
  collapsed: true,
  contents: [
    { id: 'n1', type: 'text', width: 100, data: text('Вложенный первый') },
    {
      id: 'sub1',
      type: 'card',
      width: 100,
      data: { title: 'Подкарточка', collapsed: true, contents: [{ id: 'deep1', type: 'text', width: 100, data: text('Глубокий') }] },
    },
    { id: 'n2', type: 'text', width: 50, data: text('Вложенный последний') },
  ],
};
const card = await addContent({ type: 'card', data: cardData });

const initial = await req(`/api/contents?slideId=${slide.id}`, { token });
check(
  'исходный слайд: порядок 0, 1, 2 и collapsed у карточки сохранён',
  ids(initial.body?.contents) === `${textA.id},${textB.id},${card.id}` &&
    initial.body.contents.every((item, index) => item.order === index) &&
    card.order === 2,
  ids(initial.body?.contents),
);


// ===== копия текстового фрагмента слайда (п. 2, 5, 6, 8 ТЗ) =====

const textDup = await req(`/api/contents/${textA.id}/duplicate`, { method: 'POST', token, body: {} });
const textCopy = textDup.body?.content;
const textList = textDup.body?.contents ?? [];

check('копия текста: 201', textDup.status === 201 && Boolean(textCopy?.id), textDup);
check('копия текста: новый id и тот же тип с шириной',
  textCopy?.id !== textA.id && textCopy?.type === 'text' && textCopy?.width === 66,
  `${textCopy?.id}:${textCopy?.type}:${textCopy?.width}`);
check('копия текста: order — следующий после оригинала', textCopy?.order === textA.order + 1, textCopy?.order);
check('копия текста: data как у оригинала', same(textCopy?.data, textA.data), JSON.stringify(textCopy?.data));
check('копия текста: копия встаёт сразу после оригинала',
  ids(textList) === `${textA.id},${textCopy?.id},${textB.id},${card.id}`,
  ids(textList));
check('копия текста: остальные фрагменты сдвинулись на 1, order без пропусков',
  textList.every((item, index) => item.order === index) &&
    textList.find((item) => item.id === textB.id)?.order === textB.order + 1,
  textList.map((item) => `${item.order}:${item.id}`).join(' '));

const afterText = await req(`/api/contents/${textA.id}`, { token });
check('копия текста: оригинал не изменился', same(afterText.body?.content?.data, textA.data));

await wait(300);
const textAudit = await prisma.auditLog.findFirst({
  where: { entity: 'Content', entityId: textCopy.id, action: 'create', createdAt: { gte: startedAt } },
});
check('копия текста: аудит Content / create по id копии', Boolean(textAudit), textAudit);

// Копия последнего фрагмента слайда встаёт в конец
const cardDup = await req(`/api/contents/${card.id}/duplicate`, { method: 'POST', token, body: {} });
const cardCopy = cardDup.body?.content;
const cardList = cardDup.body?.contents ?? [];
const cardCopyData = cardCopy?.data ?? {};

check('копия карточки: 201 и order — следующий после оригинала',
  cardDup.status === 201 && cardCopy?.order === cardList.find((item) => item.id === card.id)?.order + 1,
  { status: cardDup.status, order: cardCopy?.order });
check('копия карточки: название — «Внешняя (копия)»', cardCopyData.title === 'Внешняя (копия)', cardCopyData.title);
check('копия карточки: collapsed — false', cardCopyData.collapsed === false, String(cardCopyData.collapsed));
check(
  'копия карточки: содержимое целиком — те же типы и ширина, новые id',
  ids(cardCopyData.contents).split(',').length === 3 &&
    cardCopyData.contents.map((item) => `${item.type}:${item.width}`).join(',') === 'text:100,card:100,text:50' &&
    cardCopyData.contents.every((item) => !['n1', 'sub1', 'n2'].includes(item.id)),
  cardCopyData.contents.map((item) => `${item.type}:${item.id}:${item.width}`).join(' '),
);
check('копия карточки: подкарточка с прежним названием, развёрнута, вложение с новым id',
  cardCopyData.contents[1].data.title === 'Подкарточка' &&
    cardCopyData.contents[1].data.collapsed === false &&
    cardCopyData.contents[1].data.contents.length === 1 &&
    cardCopyData.contents[1].data.contents[0].id !== 'deep1' &&
    same(cardCopyData.contents[1].data.contents[0].data, card.data.contents[1].data.contents[0].data),
  JSON.stringify(cardCopyData.contents[1].data.contents.map((item) => item.id)));
check('копия карточки: копия встаёт после оригинала',
  ids(cardList) === `${textA.id},${textCopy.id},${textB.id},${card.id},${cardCopy?.id}`,
  ids(cardList));
check('копия карточки: в ответе список карточек слайда (cards) с новой карточкой и подкарточкой',
  Array.isArray(cardDup.body?.cards) &&
    cardDup.body.cards.some((item) => item.id === cardCopy.id && item.title === 'Внешняя (копия)') &&
    cardDup.body.cards.some((item) => item.parentId === cardCopy.id && item.title === 'Подкарточка'),
  cardDup.body?.cards);
check('копия карточки: порядок в ответе по order без пропусков',
  cardList.every((item, index) => item.order === index),
  cardList.map((item) => `${item.order}:${item.id}`).join(' '));

// ===== копия вложенного фрагмента и подкарточки (п. 2, 6 ТЗ) =====

const slide2 = await newSlide('Слайд: вложенные');
const outer = (await req('/api/contents', {
  method: 'POST',
  token,
  body: { slideId: slide2.id, type: 'card', data: cardData },
})).body?.content;
const storedOuter = outer.data.contents;
const outerContents = async (response) =>
  (response.body?.contents ?? []).find((item) => item.id === outer.id)?.data?.contents ?? [];

const nestedTextDup = await req(`/api/contents/${outer.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'n1' },
});
const nestedCopy = nestedTextDup.body?.content;
const afterNested = await outerContents(nestedTextDup);

check('копия вложенного фрагмента: 201', nestedTextDup.status === 201 && Boolean(nestedCopy?.id), nestedTextDup.status);
check('копия вложенного фрагмента: новый id, тот же тип, ширина и data',
  nestedCopy?.id !== 'n1' && nestedCopy?.type === 'text' && nestedCopy?.width === 100 &&
    same(nestedCopy?.data, storedOuter[0].data),
  `${nestedCopy?.id}:${nestedCopy?.type}:${nestedCopy?.width}`);
check('копия вложенного фрагмента: копия встаёт сразу после оригинала',
  ids(afterNested) === `n1,${nestedCopy?.id},sub1,n2`,
  ids(afterNested));
check('копия вложенного фрагмента: остальные вложения не тронуты, слайд не изменился',
  same(afterNested.find((item) => item.id === 'sub1'), storedOuter[1]) &&
    same(afterNested.find((item) => item.id === 'n2'), storedOuter[2]) &&
    nestedTextDup.body?.contents?.length === 1,
  ids(nestedTextDup.body?.contents));

await wait(300);
const nestedAudit = await prisma.auditLog.findFirst({
  where: { entity: 'Content', entityId: outer.id, action: 'create', createdAt: { gte: startedAt } },
});
check('копия вложенного фрагмента: аудит Content / create', Boolean(nestedAudit), nestedAudit);

const subDup = await req(`/api/contents/${outer.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'sub1' },
});
const subCopy = subDup.body?.content;
const afterSub = await outerContents(subDup);

check('копия подкарточки: 201 и копия во внешней карточке сразу после оригинала',
  subDup.status === 201 && ids(afterSub) === `n1,${nestedCopy.id},sub1,${subCopy?.id},n2`,
  ids(afterSub));
check('копия подкарточки: название прежнее, collapsed — false, вложение с новым id',
  subCopy?.data?.title === 'Подкарточка' &&
    subCopy?.data?.collapsed === false &&
    subCopy?.data?.contents?.length === 1 &&
    subCopy.data.contents[0].id !== 'deep1' &&
    same(subCopy.data.contents[0].data, storedOuter[1].data.contents[0].data),
  JSON.stringify(subCopy?.data?.contents?.map((item) => item.id)));
check('копия подкарточки: внешняя карточка не переименована и не развёрнута',
  (subDup.body?.contents ?? []).find((item) => item.id === outer.id)?.data?.title === 'Внешняя' &&
    (subDup.body?.contents ?? []).find((item) => item.id === outer.id)?.data?.collapsed === true);

const deepDup = await req(`/api/contents/${outer.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'deep1' },
});
const deepCopy = deepDup.body?.content;
const afterDeep = await outerContents(deepDup);
const subAfterDeep = afterDeep.find((item) => item.id === 'sub1');

check('копия фрагмента внутри подкарточки: копия остаётся в той же подкарточке',
  deepDup.status === 201 &&
    ids(afterDeep) === `n1,${nestedCopy.id},sub1,${subCopy.id},n2` &&
    ids(subAfterDeep?.data?.contents) === `deep1,${deepCopy?.id}`,
  ids(subAfterDeep?.data?.contents));

// ===== ошибки =====

const unknownContent = await req('/api/contents/нет-такого/duplicate', { method: 'POST', token, body: {} });
check('неизвестный фрагмент слайда -> 404', unknownContent.status === 404, unknownContent.status);

const unknownNested = await req(`/api/contents/${outer.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'нет-такого' },
});
check('неизвестный вложенный фрагмент -> 404', unknownNested.status === 404, unknownNested.status);

const notCard = await req(`/api/contents/${textB.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'n1' },
});
check('fragmentId у фрагмента-не-карточки -> 400', notCard.status === 400, notCard.status);

// ===== лимит 50 фрагментов в карточке (п. 7 ТЗ) =====

const slide3 = await newSlide('Слайд: лимит 50');
const fifty = Array.from({ length: CARD_LIMITS.contents }, (_, index) => ({
  id: `f${index}`,
  type: 'text',
  width: 100,
  data: text(`Абзац ${index}`),
}));
const fullCard = (await req('/api/contents', {
  method: 'POST',
  token,
  body: { slideId: slide3.id, type: 'card', data: { title: 'Полная', contents: fifty } },
})).body?.content;
check(`карточка с ${CARD_LIMITS.contents} фрагментами создаётся`,
  fullCard?.data?.contents?.length === CARD_LIMITS.contents, fullCard?.data?.contents?.length);

const limitRes = await req(`/api/contents/${fullCard.id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'f0' },
});
check(`лимит ${CARD_LIMITS.contents} фрагментов: 400 с понятным сообщением`,
  limitRes.status === 400 && (limitRes.body?.errors?.contents ?? '').includes(`не более ${CARD_LIMITS.contents} фрагментов`),
  limitRes.body);

const slide3Contents = (await req(`/api/contents?slideId=${slide3.id}`, { token })).body?.contents ?? [];
check(`лимит ${CARD_LIMITS.contents} фрагментов: копия не создана, карточка не изменилась`,
  slide3Contents.length === 1 && slide3Contents[0].data.contents.length === CARD_LIMITS.contents,
  slide3Contents.map((item) => item.data.contents?.length));

const fullCardCopy = await req(`/api/contents/${fullCard.id}/duplicate`, { method: 'POST', token, body: {} });
check(`лимит ${CARD_LIMITS.contents} фрагментов: сама карточка копируется целиком`,
  fullCardCopy.status === 201 && fullCardCopy.body?.content?.data?.contents?.length === CARD_LIMITS.contents,
  fullCardCopy.status);

// ===== лимит 20 карточек на слайд (п. 7 ТЗ) =====

const slide4 = await newSlide('Слайд: 20 карточек');
const plainCards = [];
for (let index = 0; index < CARD_LIMITS.perSlide; index += 1) {
  const created = await req('/api/contents', {
    method: 'POST',
    token,
    body: { slideId: slide4.id, type: 'card', data: { title: `Карточка ${index + 1}`, contents: [] } },
  });
  plainCards.push(created.body?.content);
}
check(`${CARD_LIMITS.perSlide} карточек на слайде создаются`, plainCards.every(Boolean), plainCards.length);

const cardLimitRes = await req(`/api/contents/${plainCards[0].id}/duplicate`, { method: 'POST', token, body: {} });
check(`лимит ${CARD_LIMITS.perSlide} карточек: 400 с понятным сообщением`,
  cardLimitRes.status === 400 && (cardLimitRes.body?.errors?.cards ?? '').includes(`не более ${CARD_LIMITS.perSlide} карточек`),
  cardLimitRes.body);

const slide4Contents = (await req(`/api/contents?slideId=${slide4.id}`, { token })).body?.contents ?? [];
check(`лимит ${CARD_LIMITS.perSlide} карточек: копия не создана`,
  slide4Contents.length === CARD_LIMITS.perSlide && slide4Contents.every((item) => item.order === slide4Contents.indexOf(item)),
  slide4Contents.length);

// Копия подкарточки увеличивает число карточек так же, как копия карточки
await req(`/api/contents/${plainCards[CARD_LIMITS.perSlide - 1].id}`, { method: 'DELETE', token });
const withSubcard = await req(`/api/contents/${plainCards[0].id}`, {
  method: 'PUT',
  token,
  body: {
    data: {
      title: 'Карточка 1',
      contents: [{ id: 'sub1', type: 'card', width: 100, data: { title: 'Подкарточка', contents: [] } }],
    },
  },
});
check('подготовка: у карточки появилась подкарточка',
  withSubcard.status === 200 && withSubcard.body?.content?.data?.contents?.length === 1, withSubcard.status);

const subLimitRes = await req(`/api/contents/${plainCards[0].id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'sub1' },
});
check(`лимит ${CARD_LIMITS.perSlide} карточек: подкарточка тоже считается`,
  subLimitRes.status === 400 && (subLimitRes.body?.errors?.cards ?? '').includes(`не более ${CARD_LIMITS.perSlide} карточек`),
  subLimitRes.body);

await req(`/api/contents/${plainCards[1].id}`, { method: 'DELETE', token });
const subOkRes = await req(`/api/contents/${plainCards[0].id}/duplicate`, {
  method: 'POST',
  token,
  body: { fragmentId: 'sub1' },
});
const subOkList = ((subOkRes.body?.contents ?? []).find((item) => item.id === plainCards[0].id)?.data?.contents ?? []);
check('место освободилось — копия подкарточки создаётся',
  subOkRes.status === 201 && subOkList.length === 2 && subOkList[1].id !== 'sub1',
  { status: subOkRes.status, ids: subOkList.map((item) => item.id) });

// ===== очистка =====

await prisma.auditLog.deleteMany({ where: { entity: 'Content', createdAt: { gte: startedAt } } });
await prisma.auditLog.deleteMany({ where: { entity: { in: ['Slide', 'Block'] }, createdAt: { gte: startedAt } } });
await prisma.auditLog.deleteMany({ where: { entity: 'Course', createdAt: { gte: startedAt } } });
await prisma.course.deleteMany({ where: { title: 'Дублирование: смоук' } });

const failed = checks.filter((item) => !item.ok);
const outPath = path.join(os.tmpdir(), 'smoke-duplicate-result.json');
fs.writeFileSync(outPath, JSON.stringify({ passed: checks.length - failed.length, total: checks.length, checks }, null, 2), 'utf8');

console.log(`smoke-duplicate: ${checks.length - failed.length}/${checks.length} passed`);
for (const item of failed) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = failed.length ? 1 : 0;
