// Проверки сборки справки о блоке (Правка 7): примечания и обратные ссылки.
// Чистые функции server/src/utils/help.js — сервер и БД не нужны.
//
// Запуск: node scripts/check-help.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HELP_COURSE_SELECT,
  blockUpdatedAt,
  buildBlockHelp,
  collectBlockMentions,
  collectBlockNotes,
  collectDocLinks,
  collectDocNotes,
  collectPlainLinks,
  collectPlainNotes,
} from '../src/utils/help.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

/** Tiptap-документ из одной строки. */
const doc = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Строка с примечанием (метка inlineNote, Правка 5). */
const notedDoc = (text, noteId, noteText) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text, marks: [{ type: 'inlineNote', attrs: { noteId, text: noteText } }] }],
    },
  ],
});

/** Строка с внутренней ссылкой (метка link, Правка 6). */
const linkedDoc = (text, target) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text,
          marks: [
            {
              type: 'link',
              attrs: {
                href: `/block/${target.targetBlockId}?${target.targetType ?? 'slide'}=${target.targetId ?? ''}`,
                linkKind: 'internal',
                targetType: target.targetType ?? 'slide',
                targetId: target.targetId ?? '',
                targetBlockId: target.targetBlockId,
                targetLabel: target.targetLabel ?? '',
              },
            },
          ],
        },
      ],
    },
  ],
});

// --- Примечания и ссылки в одном документе ---------------------------------

const mixed = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Перед ' },
        { type: 'text', text: 'срок', marks: [{ type: 'inlineNote', attrs: { noteId: 'n1', text: '  Хранить\n три года  ' } }] },
      ],
    },
    {
      type: 'paragraph',
      content: [{ type: 'text', text: 'срок', marks: [{ type: 'inlineNote', attrs: { noteId: 'n1', text: 'Повтор' } }] }],
    },
    {
      type: 'paragraph',
      content: [{ type: 'text', text: 'без', marks: [{ type: 'inlineNote', attrs: { noteId: '', text: 'без id' } }] }],
    },
  ],
};

const mixedNotes = collectDocNotes(mixed);
check('doc notes: found once per noteId', mixedNotes.length === 1, JSON.stringify(mixedNotes));
check('doc notes: whitespace collapsed', mixedNotes[0]?.text === 'Хранить три года', mixedNotes[0]?.text);
check('doc notes: empty noteId skipped', mixedNotes.every((note) => note.noteId !== ''));

const linksDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'внутренняя',
          marks: [
            {
              type: 'link',
              attrs: { linkKind: 'internal', targetBlockId: 'b2', targetType: 'memo', targetId: 'c1', targetLabel: 'Памятка' },
            },
          ],
        },
        { type: 'text', text: 'внешняя', marks: [{ type: 'link', attrs: { linkKind: 'external', href: 'https://example.com' } }] },
        { type: 'text', text: 'без цели', marks: [{ type: 'link', attrs: { linkKind: 'internal', href: '/block/b3' } }] },
      ],
    },
  ],
};
const docLinks = collectDocLinks(linksDoc);
check('doc links: only internal links with target block', docLinks.length === 1, JSON.stringify(docLinks));
check('doc links: target fields kept', docLinks[0]?.targetBlockId === 'b2' && docLinks[0]?.targetType === 'memo');

const plainNotes = collectPlainNotes({
  notes: [
    { id: 'p1', text: ' Примечание  поля ' },
    { id: 'p2', text: '' },
    { id: '', text: 'без id' },
    { id: 'p3', text: 'x'.repeat(400) },
  ],
});
check('plain notes: empty texts and ids dropped', plainNotes.length === 2, JSON.stringify(plainNotes.map((n) => n.noteId)));
check(
  'plain notes: text trimmed and clipped',
  plainNotes[0]?.text === 'Примечание поля' && plainNotes[1]?.text.endsWith('…'),
  plainNotes[1]?.text?.slice(-3),
);

const plainLinks = collectPlainLinks({
  links: [
    { id: 'l1', kind: 'internal', targetBlockId: 'b2', targetType: 'slide', targetId: 's1' },
    { id: 'l2', kind: 'external', href: 'https://example.com' },
    { id: 'l3', kind: 'internal' },
  ],
});
check('plain links: only internal links with target block', plainLinks.length === 1, JSON.stringify(plainLinks));

// --- Курс: блоки всех четырёх типов ---------------------------------------

const theoryBlock = {
  id: 't1',
  type: 'theory',
  title: 'Настройка системы',
  updatedAt: '2026-11-10T08:00:00.000Z',
  slides: [
    {
      id: 's1',
      title: 'Введение',
      contents: [
        {
          id: 'c1',
          type: 'text',
          data: notedDoc('Ежегодно', 'n1', 'Проверка раз в год'),
          updatedAt: '2026-11-12T10:00:00.000Z',
        },
        {
          id: 'c2',
          type: 'table',
          data: {
            columns: 1,
            rows: 1,
            cells: [['Срок']],
            notes: [{ id: 'n2', text: 'Срок хранения', field: 'cell', ref: '0-0', from: 0, to: 4, word: 'Срок' }],
            links: [
              {
                id: 'l1',
                kind: 'internal',
                field: 'cell',
                ref: '0-0',
                from: 0,
                to: 4,
                word: 'Срок',
                targetType: 'memo',
                targetId: 'mc1',
                targetBlockId: 'm1',
              },
            ],
          },
        },
      ],
    },
    {
      id: 's2',
      title: 'Проверка',
      contents: [
        {
          id: 'c3',
          type: 'text',
          data: linkedDoc('памятка', { targetBlockId: 'm1', targetType: 'memo', targetId: 'mc1' }),
        },
      ],
    },
  ],
};

const memoBlock = {
  id: 'm1',
  type: 'memo',
  title: 'Памятка по охране труда',
  updatedAt: '2026-11-11T09:00:00.000Z',
  memoSlides: [
    {
      id: 'ms1',
      title: 'Слайд 1',
      cells: [
        {
          id: 'mc1',
          title: 'Сроки',
          titleDoc: notedDoc('Сроки', 'n11', 'Из приказа'),
          body: notedDoc('Срок', 'n10', 'Хранить три года'),
        },
        {
          id: 'mc2',
          title: 'Ссылка',
          titleDoc: linkedDoc('глоссарий', { targetBlockId: 'g1' }),
          body: linkedDoc('теория', { targetBlockId: 't1', targetType: 'slide', targetId: 's1' }),
        },
      ],
    },
  ],
};

const glossaryBlock = {
  id: 'g1',
  type: 'glossary',
  title: 'Глоссарий',
  updatedAt: '2026-11-09T09:00:00.000Z',
  glossarySections: [
    {
      id: 'gs1',
      title: 'Термины продаж',
      order: 0,
      terms: [
        { id: 'gterm1', term: 'Охрана труда', definition: notedDoc('система', 'n20', 'Набор мероприятий') },
        { id: 'gterm2', term: 'Инструктаж', definition: doc('Проводится при приёме') },
      ],
    },
    {
      id: 'gs2',
      title: 'IT-словарь',
      order: 1,
      terms: [{ id: 'gterm3', term: 'Сервер', definition: notedDoc('машина', 'n21', 'Стоит в стойке') }],
    },
  ],
};

// Старый блок без разделов: плоский список терминов должен читаться как раньше
const legacyGlossaryBlock = {
  id: 'g2',
  type: 'glossary',
  title: 'Старый глоссарий',
  updatedAt: '2026-11-09T09:00:00.000Z',
  terms: [{ id: 'old1', term: 'Проба', definition: notedDoc('образец', 'n22', 'Берётся со склада') }],
};

const testBlock = {
  id: 'q1',
  type: 'test',
  title: 'Тест по модулю 1',
  updatedAt: '2026-11-08T09:00:00.000Z',
  questions: [
    { id: 'qq1', explanation: notedDoc('проверка', 'n30', 'После инструктажа') },
    { id: 'qq2', explanation: linkedDoc('памятка', { targetBlockId: 'm1', targetType: 'memo', targetId: 'mc2' }) },
  ],
};

const unknownBlock = {
  id: 'x1',
  type: 'unknown',
  title: 'Неизвестный',
  updatedAt: '2026-11-01T09:00:00.000Z',
  slides: [{ id: 'sx', contents: [{ id: 'cx', type: 'text', data: notedDoc('x', 'nx', 'не должно попасть') }] }],
};

const course = {
  id: 'course-1',
  title: 'Охрана труда',
  blocks: [theoryBlock, memoBlock, glossaryBlock, testBlock, unknownBlock],
};

// --- Примечания и обратные ссылки по блокам --------------------------------

const theoryNotes = collectBlockNotes(theoryBlock);
check('notes (theory): two notes in document order', theoryNotes.length === 2, JSON.stringify(theoryNotes.map((n) => n.noteId)));
check(
  'notes (theory): places and hrefs',
  theoryNotes[0]?.place === 'слайд 1' &&
    theoryNotes[0]?.href === '/block/t1?slide=s1' &&
    theoryNotes[1]?.noteId === 'n2' &&
    theoryNotes[1]?.place === 'слайд 1',
  `${theoryNotes[0]?.place} ${theoryNotes[0]?.href}`,
);

const memoNotes = collectBlockNotes(memoBlock);
check(
  'notes (memo): title note first, then body note',
  memoNotes.length === 2 &&
    memoNotes[0].noteId === 'n11' &&
    memoNotes[0].place === 'слайд 1, карточка 1' &&
    memoNotes[0].href === '/block/m1?memo=mc1' &&
    memoNotes[1].noteId === 'n10' &&
    memoNotes[1].place === 'слайд 1, карточка 1',
  JSON.stringify(memoNotes),
);

const glossaryNotes = collectBlockNotes(glossaryBlock);
check(
  'notes (glossary): term place with section and name',
  glossaryNotes.length === 2 &&
    glossaryNotes[0].place === 'глоссарий «Термины продаж», термин «Охрана труда»' &&
    glossaryNotes[0].href === '/block/g1?term=gterm1' &&
    glossaryNotes[1].place === 'глоссарий «IT-словарь», термин «Сервер»' &&
    glossaryNotes[1].href === '/block/g1?term=gterm3',
  JSON.stringify(glossaryNotes),
);

const legacyGlossaryNotes = collectBlockNotes(legacyGlossaryBlock);
check(
  'notes (glossary legacy): flat terms keep old place',
  legacyGlossaryNotes.length === 1 &&
    legacyGlossaryNotes[0].place === 'термин «Проба»' &&
    legacyGlossaryNotes[0].href === '/block/g2?term=old1',
  JSON.stringify(legacyGlossaryNotes),
);

const testNotes = collectBlockNotes(testBlock);
check(
  'notes (test): only explanation notes',
  testNotes.length === 1 && testNotes[0].place === 'вопрос 1' && testNotes[0].href === '/block/q1?question=qq1',
  JSON.stringify(testNotes),
);

check('notes (unknown type): nothing collected', collectBlockNotes(unknownBlock).length === 0);

// Ячейки таблицы — Tiptap-документы: их примечания и ссылки тоже попадают в справку
const docTableBlock = {
  id: 't2',
  type: 'theory',
  title: 'Таблица документами',
  updatedAt: '2026-11-13T09:00:00.000Z',
  slides: [
    {
      id: 's3',
      title: 'Таблица',
      contents: [
        {
          id: 'c4',
          type: 'table',
          data: {
            columns: 2,
            rows: 1,
            headerRow: false,
            cells: [
              [
                notedDoc('Срок', 'n40', 'Из ГОСТ'),
                linkedDoc('памятка', { targetBlockId: 'm1', targetType: 'memo', targetId: 'mc1' }),
              ],
            ],
            merges: [],
          },
        },
      ],
    },
  ],
};

const docTableNotes = collectBlockNotes(docTableBlock);
check(
  'notes (table cells): примечание из документа ячейки',
  docTableNotes.length === 1 && docTableNotes[0].noteId === 'n40' && docTableNotes[0].place === 'слайд 1',
  JSON.stringify(docTableNotes),
);
check(
  'mentions (table cells): ссылка из документа ячейки',
  collectBlockMentions({ blocks: [docTableBlock] }, 'm1').length === 1,
  JSON.stringify(collectBlockMentions({ blocks: [docTableBlock] }, 'm1')),
);

// Карточка-контейнер (ТЗ «Карточка», п. 3.5): обход заходит в contents карточки
// и подкарточки, а место сноски показывает путь до неё.
const cardTheoryBlock = {
  id: 't3',
  type: 'theory',
  title: 'Карточки',
  updatedAt: '2026-11-14T09:00:00.000Z',
  slides: [
    {
      id: 'cs1',
      title: 'Карточка',
      contents: [
        { id: 'cc1', type: 'text', data: notedDoc('До карточки', 'n50', 'Примечание слайда') },
        {
          id: 'cc2',
          type: 'card',
          data: {
            title: 'Суть за 30 секунд',
            titleDoc: notedDoc('Суть за 30 секунд', 'n55', 'Из шапки карточки'),
            contents: [
              { id: 'cc2-1', type: 'text', width: 100, data: notedDoc('В карточке', 'n51', 'Примечание карточки') },
              {
                id: 'cc2-2',
                type: 'card',
                width: 100,
                data: {
                  title: 'Пример',
                  titleDoc: doc('Пример'),
                  contents: [
                    {
                      id: 'cc2-2-1',
                      type: 'checklist',
                      width: 100,
                      data: {
                        title: 'Чек-лист',
                        columns: 1,
                        items: [{ id: '1', text: 'Пункт', checked: false }],
                        notes: [
                          {
                            id: 'n52',
                            text: 'Примечание подкарточки',
                            field: 'item',
                            ref: '0-0',
                            from: 0,
                            to: 5,
                            word: 'Пункт',
                          },
                        ],
                        links: [
                          {
                            id: 'lc1',
                            kind: 'internal',
                            field: 'item',
                            ref: '0-0',
                            word: 'Пункт',
                            targetType: 'glossary',
                            targetId: 'gterm1',
                            targetBlockId: 'g1',
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                id: 'cc2-3',
                type: 'text',
                width: 100,
                data: linkedDoc('памятка', { targetBlockId: 'm1', targetType: 'memo', targetId: 'mc1' }),
              },
            ],
          },
        },
        {
          id: 'cc3',
          type: 'card',
          data: {
            title: '',
            titleDoc: { type: 'doc', content: [{ type: 'paragraph' }] },
            contents: [
              {
                id: 'cc3-1',
                type: 'text',
                width: 100,
                data: notedDoc('Без названия', 'n54', 'Примечание карточки без названия'),
              },
            ],
          },
        },
        {
          id: 'cc4',
          type: 'text',
          data: linkedDoc('тест', { targetBlockId: 'q1', targetType: 'question', targetId: 'qq1' }),
        },
      ],
    },
  ],
};

const cardNotes = collectBlockNotes(cardTheoryBlock);
check(
  'notes (cards): сноски карточек и подкарточек по порядку документа',
  cardNotes.map((note) => note.noteId).join(',') === 'n50,n55,n51,n52,n54',
  JSON.stringify(cardNotes.map((note) => `${note.noteId}:${note.place}`)),
);
check(
  'notes (cards): место — слайд → карточка',
  cardNotes[1]?.place === 'слайд 1 → карточка «Суть за 30 секунд»' &&
    cardNotes[1]?.href === '/block/t3?slide=cs1' &&
    cardNotes[2]?.place === 'слайд 1 → карточка «Суть за 30 секунд»' &&
    cardNotes[2]?.href === '/block/t3?slide=cs1',
  `${cardNotes[1]?.place} ${cardNotes[1]?.href}`,
);
check(
  'notes (cards): место вложенной — карточка → карточка',
  cardNotes[3]?.place === 'слайд 1 → карточка «Суть за 30 секунд» → карточка «Пример»',
  cardNotes[3]?.place,
);
check(
  'notes (cards): карточка без названия — «Без названия»',
  cardNotes[4]?.place === 'слайд 1 → карточка «Без названия»',
  cardNotes[4]?.place,
);
check(
  'notes (cards): сноска мимо карточки остаётся на слайде',
  cardNotes[0]?.place === 'слайд 1',
  cardNotes[0]?.place,
);

const cardMentions = collectBlockMentions({ blocks: [cardTheoryBlock] }, 'm1');
check(
  'mentions (cards): ссылка из карточки',
  cardMentions.length === 1 &&
    cardMentions[0].place === 'слайд 1 → карточка «Суть за 30 секунд»' &&
    cardMentions[0].href === '/block/t3?slide=cs1',
  JSON.stringify(cardMentions),
);
const subCardMentions = collectBlockMentions({ blocks: [cardTheoryBlock] }, 'g1');
check(
  'mentions (cards): ссылка из подкарточки',
  subCardMentions.length === 1 &&
    subCardMentions[0].place === 'слайд 1 → карточка «Суть за 30 секунд» → карточка «Пример»',
  JSON.stringify(subCardMentions),
);
const slideMentions = collectBlockMentions({ blocks: [cardTheoryBlock] }, 'q1');
check(
  'mentions (cards): ссылка мимо карточки — место «слайд 1»',
  slideMentions.length === 1 && slideMentions[0].place === 'слайд 1',
  JSON.stringify(slideMentions),
);

const cardHelp = buildBlockHelp(cardTheoryBlock, { blocks: [] });
check(
  'help (cards): нумерация сносок и totals',
  cardHelp.notes.length === 5 &&
    cardHelp.notes.map((note) => note.number).join(',') === '1,2,3,4,5' &&
    cardHelp.totals.notes === 5,
  JSON.stringify(cardHelp.totals),
);

const memoMentions = collectBlockMentions(course, 'm1');
check(
  'mentions: theory slides and test question',
  memoMentions.length === 3 &&
    memoMentions[0].blockId === 't1' &&
    memoMentions[0].place === 'слайд 1' &&
    memoMentions[1].place === 'слайд 2' &&
    memoMentions[2].blockId === 'q1' &&
    memoMentions[2].place === 'вопрос 2',
  JSON.stringify(memoMentions.map((item) => `${item.blockId}:${item.place}`)),
);
check(
  'mentions: href points to the mention place',
  memoMentions[0]?.href === '/block/t1?slide=s1' && memoMentions[2]?.href === '/block/q1?question=qq2',
  memoMentions[2]?.href,
);
check(
  'mentions: block title and type kept',
  memoMentions[0]?.blockTitle === 'Настройка системы' && memoMentions[0]?.blockType === 'theory',
);
check('mentions: self links are not counted', collectBlockMentions(course, 't1').every((item) => item.blockId !== 't1'));
check(
  'mentions: theory slide linked from memo cell',
  collectBlockMentions(course, 't1').some((item) => item.blockId === 'm1' && item.place === 'слайд 1, карточка 2'),
  JSON.stringify(collectBlockMentions(course, 't1').map((item) => `${item.blockId}:${item.place}`)),
);
check(
  'mentions: link from memo title is indexed',
  collectBlockMentions(course, 'g1').some((item) => item.blockId === 'm1' && item.place === 'слайд 1, карточка 2'),
  JSON.stringify(collectBlockMentions(course, 'g1').map((item) => `${item.blockId}:${item.place}`)),
);
check('mentions: unknown target gives empty list', collectBlockMentions(course, 'nope').length === 0);
check('mentions: unknown type block contributes nothing', collectBlockMentions(course, 'x1').length === 0);
check('mentions: course without blocks gives empty list', collectBlockMentions({}, 'm1').length === 0);

check(
  'updatedAt: max of block and content dates',
  blockUpdatedAt(theoryBlock) === '2026-11-12T10:00:00.000Z',
  blockUpdatedAt(theoryBlock),
);
check('updatedAt: block date for memo', blockUpdatedAt(memoBlock) === '2026-11-11T09:00:00.000Z');
check('updatedAt: null without dates', blockUpdatedAt({ id: 'b', type: 'memo' }) === null);

// --- Ответ для модалки -----------------------------------------------------

const help = buildBlockHelp(theoryBlock, course);
check('help: numbers are sequential', help.notes[0]?.number === 1 && help.notes[1]?.number === 2, JSON.stringify(help.notes));
check(
  'help: block info',
  help.block.id === 't1' && help.block.type === 'theory' && help.block.title === 'Настройка системы',
);
check('help: totals equal list lengths', help.totals.notes === 2 && help.totals.mentions === help.mentions.length);
check('help: mentions excluded self block', help.mentions.every((item) => item.blockId !== 't1'), JSON.stringify(help.mentions));
check('help: null block gives null', buildBlockHelp(null, course) === null);

const emptyHelp = buildBlockHelp({ id: 'empty', type: 'theory', title: 'Пусто', slides: [] }, { blocks: [] });
check(
  'help: empty block keeps sections empty',
  emptyHelp.notes.length === 0 && emptyHelp.mentions.length === 0 && emptyHelp.totals.notes === 0,
);

const longHelp = buildBlockHelp(
  {
    id: 'long',
    type: 'theory',
    title: 'Длинный',
    slides: [{ id: 'sl', contents: [{ id: 'cl', data: notedDoc('слово', 'nlong', 'я'.repeat(400)) }] }],
  },
  { blocks: [] },
);
check(
  'help: long note text clipped',
  longHelp.notes[0]?.text.length === 300 && longHelp.notes[0].text.endsWith('…'),
  String(longHelp.notes[0]?.text.length),
);

check(
  'select: course blocks include all four content kinds',
  Boolean(
    HELP_COURSE_SELECT.blocks.select.slides.select.contents.select.data &&
      HELP_COURSE_SELECT.blocks.select.questions.select.explanation &&
      HELP_COURSE_SELECT.blocks.select.memoSlides.select.cells.select.body &&
      HELP_COURSE_SELECT.blocks.select.memoSlides.select.cells.select.titleDoc &&
      HELP_COURSE_SELECT.blocks.select.glossarySections.select.title &&
      HELP_COURSE_SELECT.blocks.select.glossarySections.select.terms.select.definition &&
      HELP_COURSE_SELECT.blocks.select.terms.select.definition &&
      HELP_COURSE_SELECT.blocks.select.updatedAt,
  ),
);

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-help-report.txt');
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
