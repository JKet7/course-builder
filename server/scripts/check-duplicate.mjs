// Проверки дублирования фрагментов (ТЗ «Дублирование фрагментов и карточек»):
// чистые функции server/src/utils/content.js — копия карточки (новые id у всех
// вложений, collapsed — false, « (копия)» только у внешней карточки, пустое
// название без приписки), копия вложенного фрагмента и подкарточки (встаёт сразу
// после оригинала, в той же карточке), лимит 50 фрагментов. Сервер и БД не нужны.
//
// Запуск: node scripts/check-duplicate.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CARD_FRAGMENT_ID,
  CARD_LIMITS,
  CARD_PADDING,
  appendDocText,
  duplicateCardData,
  duplicateNestedContents,
  duplicateNestedFragment,
  newFragmentId,
  normalizeContentData,
} from '../src/utils/content.js';
import { docToText } from '../src/utils/tiptap.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

const doc = (text, marks) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] }],
});

const ids = (contents) => contents.map((item) => item.id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fresh = (before, list) => list.every((id) => !before.includes(id));

// --- id копии ------------------------------------------------------------------------

const newId = newFragmentId();
check('id фрагмента: латиница, цифры и «-» (CARD_FRAGMENT_ID)', CARD_FRAGMENT_ID.test(newId), newId);
check('id фрагмента: у двух копий id разные', newFragmentId() !== newFragmentId());

// --- Копия вложенных фрагментов (п. 3, 5 ТЗ) ----------------------------------------

const fill = { color: '#2F71C8', color2: '', direction: 'down', opacity: 80 };
const source = [
  { id: 'f1', type: 'text', width: 66, data: doc('Текст', [{ type: 'bold' }]) },
  { id: 'f2', type: 'text', width: 100, data: { ...doc('Второй текст'), fill, notes: 'Примечание' } },
];

const copied = duplicateNestedContents(source);

check('копия вложений: фрагментов столько же', copied.length === 2, String(copied.length));
check(
  'копия вложений: новые id у всех копий',
  fresh(ids(source), ids(copied)) && ids(copied).every((id) => CARD_FRAGMENT_ID.test(id)),
  ids(copied).join(', '),
);
check('копия вложений: тип и ширина как у оригинала', copied[0].type === 'text' && copied[0].width === 66,
  `${copied[0].type}:${copied[0].width}`);
check('копия вложений: data как есть — текст с выделением, заливка и примечание',
  same(copied[0].data, source[0].data) && same(copied[1].data, source[1].data),
  JSON.stringify(copied[1].data));

copied[1].data.notes = 'Изменено в копии';
check('копия вложений: data — глубокая копия, оригинал не меняется', source[1].data.notes === 'Примечание');

// Подкарточка: копируется целиком, название без « (копия)», collapsed — false
const subcard = {
  id: 'sub1',
  type: 'card',
  width: 100,
  data: {
    title: 'Подкарточка',
    titleDoc: doc('Подкарточка'),
    collapsed: true,
    contents: [{ id: 'deep1', type: 'code', width: 100, data: { code: 'let a = 1;', language: 'js' } }],
  },
};

const [subCopy] = duplicateNestedContents([subcard]);

check('подкарточка в копии: новый id и collapsed — false',
  subCopy.id !== subcard.id && subCopy.data.collapsed === false, `${subCopy.id}, collapsed=${subCopy.data.collapsed}`);
check('подкарточка в копии: название прежнее, без « (копия)»', subCopy.data.title === 'Подкарточка', subCopy.data.title);
check('подкарточка в копии: вложение с новым id и тем же data',
  subCopy.data.contents.length === 1 &&
    subCopy.data.contents[0].id !== 'deep1' &&
    same(subCopy.data.contents[0].data, subcard.data.contents[0].data),
  JSON.stringify(subCopy.data.contents));


// --- Название копии внешней карточки (п. 4 ТЗ) --------------------------------------

const titled = appendDocText(doc('Введение', [{ type: 'bold' }]), ' (копия)');

check('название копии: « (копия)» в том же абзаце', titled.content.length === 1, String(titled.content.length));
check('название копии: текст — «Введение (копия)»', docToText(titled) === 'Введение (копия)', docToText(titled));
check('название копии: выделение оригинала сохранено, приписка без меток',
  same(titled.content[0].content[0].marks, [{ type: 'bold' }]) && titled.content[0].content[1].marks === undefined,
  JSON.stringify(titled.content[0].content));

const twoParagraphs = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Первый' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Второй' }] },
  ],
};
const appended = appendDocText(twoParagraphs, ' (копия)');
check('название копии: приписка у последнего абзаца, абзацы сохранены',
  appended.content.length === 2 && docToText(appended) === 'Первый Второй (копия)', docToText(appended));

const headingTitle = { type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'Итог' }] }] };
const headingCopy = appendDocText(headingTitle, ' (копия)');
check('название копии: после заголовка приписка отдельным абзацем',
  headingCopy.content.length === 2 && docToText(headingCopy) === 'Итог (копия)', docToText(headingCopy));

// --- Копия карточки слайда (п. 3–4 ТЗ) ----------------------------------------------

const cardData = {
  title: 'Введение',
  titleDoc: doc('Введение'),
  collapsed: true,
  header: { icon: 'book', showToggle: true, background: '#2F71C8', color: '', fill },
  padding: CARD_PADDING.default,
  fill,
  border: { color: '#2F71C8', width: 2, style: 'dashed', radius: 12 },
  contents: [source[0], subcard],
};

const cardCopy = duplicateCardData(cardData, { suffix: ' (копия)' });

check('копия карточки: название — «Введение (копия)»',
  cardCopy.title === 'Введение (копия)' && docToText(cardCopy.titleDoc) === 'Введение (копия)', cardCopy.title);
check('копия карточки: collapsed — false', cardCopy.collapsed === false, String(cardCopy.collapsed));
check('копия карточки: вложения и подкарточка с новыми id',
  fresh(['f1', 'sub1', 'deep1'], [...ids(cardCopy.contents), ...ids(cardCopy.contents[1].data.contents)]),
  JSON.stringify([...ids(cardCopy.contents), ...ids(cardCopy.contents[1].data.contents)]));
check('копия карточки: подкарточка без приписки к названию и развёрнута',
  cardCopy.contents[1].data.title === 'Подкарточка' && cardCopy.contents[1].data.collapsed === false,
  cardCopy.contents[1].data.title);
check('копия карточки: шапка, заливка, рамка и отступы как у оригинала',
  same(cardCopy.header, cardData.header) &&
    same(cardCopy.fill, cardData.fill) &&
    same(cardCopy.border, cardData.border) &&
    cardCopy.padding === cardData.padding,
  JSON.stringify(cardCopy.header));

cardCopy.contents[0].data = doc('Правка копии');
check('копия карточки: оригинал не меняется', cardData.contents[0].data.content[0].content[0].text === 'Текст');

const blankCard = duplicateCardData({ title: '', titleDoc: doc(''), contents: [] }, { suffix: ' (копия)' });
const emptyDoc = { type: 'doc', content: [{ type: 'paragraph' }] };
const emptyCard = duplicateCardData({ title: '', titleDoc: emptyDoc, contents: [] }, { suffix: ' (копия)' });
check('копия карточки: пустое название остаётся пустым (без « (копия)»)',
  blankCard.title === '' && emptyCard.title === '' && docToText(emptyCard.titleDoc) === '',
  `«${blankCard.title}» / «${emptyCard.title}»`);

const normalizedCopy = normalizeContentData('card', duplicateCardData(cardData, { suffix: ' (копия)' }));
check('копия карточки: проходит normalizeContentData (п. 3 ТЗ)',
  normalizedCopy.ok && normalizedCopy.data.title === 'Введение (копия)' && normalizedCopy.data.contents.length === 2,
  normalizedCopy.ok ? JSON.stringify(normalizedCopy.data.title) : normalizedCopy.message);


// --- Копия вложенного фрагмента (п. 2, 6 ТЗ) -----------------------------------------

const cardContents = [
  source[0],
  source[1],
  { ...subcard, data: { ...subcard.data, contents: [...subcard.data.contents] } },
];

const textResult = duplicateNestedFragment(cardContents, 'f1');

check('вложенный фрагмент: копия встаёт сразу после оригинала',
  ids(textResult.contents).join(',') === `f1,${textResult.copy.id},f2,sub1`,
  ids(textResult.contents).join(','));
check('вложенный фрагмент: копия — тот же тип, ширина и data',
  textResult.copy.type === 'text' && textResult.copy.width === 66 && same(textResult.copy.data, source[0].data));
check('вложенный фрагмент: оригиналы не двигаются',
  ids(textResult.contents).filter((id) => ['f1', 'f2', 'sub1'].includes(id)).join(',') === 'f1,f2,sub1');

const subResult = duplicateNestedFragment(cardContents, 'sub1');
check('подкарточка: копия встаёт во внешней карточке сразу после оригинала',
  ids(subResult.contents).join(',') === `f1,f2,sub1,${subResult.copy.id}`,
  ids(subResult.contents).join(','));
check('подкарточка: копия целиком — вложение с новым id',
  subResult.copy.data.contents.length === 1 && subResult.copy.data.contents[0].id !== 'deep1');

const deepResult = duplicateNestedFragment(cardContents, 'deep1');
check('фрагмент внутри подкарточки: копия остаётся в той же подкарточке',
  ids(deepResult.contents).join(',') === 'f1,f2,sub1' &&
    ids(deepResult.contents[2].data.contents).length === 2 &&
    deepResult.contents[2].data.contents[0].id === 'deep1' &&
    deepResult.contents[2].data.contents[1].id === deepResult.copy.id,
  ids(deepResult.contents[2].data.contents).join(','));
check('фрагмент внутри подкарточки: остальные фрагменты не трогаются',
  same(deepResult.contents[0], source[0]) && same(deepResult.contents[1], source[1]));

const missing = duplicateNestedFragment(cardContents, 'нет-такого');
check('неизвестный id: копии нет, список прежний',
  missing.copy === null && missing.limit === null && same(missing.contents, cardContents));

// --- Лимит 50 фрагментов в карточке (п. 7 ТЗ) -----------------------------------------

const full = Array.from({ length: CARD_LIMITS.contents }, (_, index) => ({
  id: `f${index}`,
  type: 'text',
  width: 100,
  data: doc(`Абзац ${index}`),
}));

const limited = duplicateNestedFragment(full, 'f0');
check(`лимит ${CARD_LIMITS.contents} фрагментов: копия не создаётся, список прежний`,
  limited.copy === null && limited.limit === 'contents' && limited.contents.length === CARD_LIMITS.contents,
  `limit=${limited.limit}, длина=${limited.contents.length}`);

const almostFull = full.slice(0, CARD_LIMITS.contents - 1);
const lastSlot = duplicateNestedFragment(almostFull, 'f0');
check(`лимит ${CARD_LIMITS.contents} фрагментов: последний свободный слот ещё дублируется`,
  lastSlot.copy !== null && lastSlot.limit === null && lastSlot.contents.length === CARD_LIMITS.contents,
  `длина=${lastSlot.contents.length}`);

const fullSubcard = [{
  id: 'sub1',
  type: 'card',
  width: 100,
  data: { title: 'Подкарточка', collapsed: false, contents: full },
}];
const limitedDeep = duplicateNestedFragment(fullSubcard, 'f0');
check('лимит: в подкарточке тоже 50 фрагментов — копия не создаётся',
  limitedDeep.copy === null && limitedDeep.limit === 'contents', String(limitedDeep.limit));

// --- Своё название пункта «Содержания» в копии (ТЗ «Переименование в содержании») ---

const outlineCopy = duplicateCardData(
  normalizeContentData('card', {
    title: 'Карточка A',
    outlineTitle: 'Своё имя',
    contents: [
      { id: 'sub-1', type: 'card', data: { title: 'Подкарточка', outlineTitle: 'Имя подкарточки' } },
    ],
  }).data,
  { suffix: ' (копия)' },
);
check(
  'копия карточки: своё имя пункта «Содержания» получает ту же приписку',
  outlineCopy.outlineTitle === 'Своё имя (копия)' &&
    outlineCopy.title === 'Карточка A (копия)' &&
    outlineCopy.contents[0].data.outlineTitle === 'Имя подкарточки',
  JSON.stringify({
    outlineTitle: outlineCopy.outlineTitle,
    title: outlineCopy.title,
    nested: outlineCopy.contents[0].data.outlineTitle,
  }),
);

const emptyOutlineCopy = duplicateCardData(
  normalizeContentData('card', { title: 'Карточка B', outlineTitle: '' }).data,
  { suffix: ' (копия)' },
);
check(
  'копия карточки: пустое имя пункта остаётся пустым (п. 6 ТЗ)',
  emptyOutlineCopy.outlineTitle === '' && emptyOutlineCopy.title === 'Карточка B (копия)',
  JSON.stringify({ outlineTitle: emptyOutlineCopy.outlineTitle, title: emptyOutlineCopy.title }),
);

// --- Отчёт ---------------------------------------------------------------------------

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-duplicate-report.txt');
const report = results
  .map((item) => `${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? `\n        ${item.detail}` : ''}`)
  .join('\n');
writeFileSync(reportPath, `${report}\n\n${results.length - failed.length}/${results.length} проверок пройдено\n`, 'utf8');

for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.ok || !item.detail ? '' : ` (${item.detail})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(`Отчёт: ${reportPath}`);
process.exitCode = failed.length ? 1 : 0;
