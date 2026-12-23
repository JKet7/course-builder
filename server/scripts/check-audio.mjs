// Проверки типа контента «Аудио» (ТЗ «Аудио»): нормализация data, белый список
// MIME, черновик без ссылки, тело карточки «Глоссарий»/«Памятка» и то, что тест
// аудио не принимает. Чистые функции server/src/utils — сервер и БД не нужны.
//
// Запуск: node scripts/check-audio.mjs
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUDIO_ALIGNS,
  AUDIO_LIMITS,
  AUDIO_MIME_TYPES,
  AUDIO_TITLE_LIMIT,
  CONTENT_BLOCK_TYPES,
  CONTENT_TYPES,
  defaultContentData,
  normalizeContentData,
} from '../src/utils/content.js';
import { normalizeContentBody } from '../src/utils/contentBody.js';
import { buildBlockHelp } from '../src/utils/help.js';
import { normalizeQuestion } from '../src/utils/questions.js';

const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

const normalize = (data) => normalizeContentData('audio', data);
const okData = (data) => normalize(data).data ?? {};
const fails = (data) => normalize(data).ok === false;

const MP3 = {
  fileId: 'file-1',
  url: '/uploads/abc.mp3',
  title: 'Звонок клиенту',
  duration: 12.34,
  mimeType: 'audio/mpeg',
  size: 345678,
  align: 'left',
};

// --- Тип и значения по умолчанию -------------------------------------------

check('audio: есть в списке типов контента', CONTENT_TYPES.includes('audio'), CONTENT_TYPES.join(', '));
check(
  'audio: фрагменты контента живут в теории, памятке и глоссарии',
  CONTENT_BLOCK_TYPES.join(',') === 'theory,memo,glossary',
  CONTENT_BLOCK_TYPES.join(','),
);
check('audio: в тесте фрагментов контента нет (аудио туда не добавить)', !CONTENT_BLOCK_TYPES.includes('test'));

const draft = defaultContentData('audio');
check(
  'audio: черновик — пустая ссылка, 0 секунд, по центру',
  draft.url === '' &&
    draft.duration === 0 &&
    draft.align === 'center' &&
    draft.fileId === null &&
    draft.size === 0 &&
    draft.mimeType === '',
  JSON.stringify(draft),
);

const withoutData = normalizeContentData('audio', null);
check(
  'audio: POST без data даёт черновик (редактор добавит ссылку)',
  withoutData.ok && withoutData.data.url === '' && withoutData.data.align === 'center',
  JSON.stringify(withoutData),
);

// --- Обычные данные --------------------------------------------------------

const good = normalize(MP3);
check('audio: файл с /uploads/ принимается', good.ok, good.message);
check(
  'audio: поля сохраняются',
  good.data.url === MP3.url &&
    good.data.fileId === 'file-1' &&
    good.data.title === MP3.title &&
    good.data.size === 345678 &&
    good.data.align === 'left',
  JSON.stringify(good.data),
);
check('audio: mimeType из белого списка сохраняется', good.data.mimeType === 'audio/mpeg', good.data.mimeType);

const external = okData({ url: 'https://example.com/voice.ogg' });
check(
  'audio: внешняя ссылка https принимается без файла',
  external.url === 'https://example.com/voice.ogg' && external.fileId === null && external.size === 0,
  JSON.stringify(external),
);
check('audio: http тоже принимается', okData({ url: 'http://example.com/a.wav' }).url === 'http://example.com/a.wav');
check('audio: пробелы вокруг ссылки обрезаются', okData({ url: '  /uploads/a.mp3  ' }).url === '/uploads/a.mp3');

// --- Длительность ----------------------------------------------------------

check(
  'audio: duration округляется до 0.1',
  okData({ url: '/uploads/a.mp3', duration: 12.3456 }).duration === 12.3,
  okData({ url: '/uploads/a.mp3', duration: 12.3456 }).duration,
);
check('audio: duration строкой приводится к числу', okData({ url: '/uploads/a.mp3', duration: '61.44' }).duration === 61.4);
check('audio: отрицательный duration — 0', okData({ url: '/uploads/a.mp3', duration: -5 }).duration === 0);
check('audio: duration мусором — 0', okData({ url: '/uploads/a.mp3', duration: 'abc' }).duration === 0);
check('audio: duration без значения — 0', okData({ url: '/uploads/a.mp3' }).duration === 0);
check('audio: 40 минут сохраняются как есть', okData({ url: '/uploads/a.mp3', duration: 2400 }).duration === 2400);
check(
  'audio: duration ограничена сутками',
  okData({ url: '/uploads/a.mp3', duration: 99999999 }).duration === AUDIO_LIMITS.duration,
);

// --- Подпись и лишние поля -------------------------------------------------

const longTitle = okData({ url: '/uploads/a.mp3', title: 'а'.repeat(250) });
check(
  `audio: title обрезается до ${AUDIO_TITLE_LIMIT}`,
  longTitle.title.length === AUDIO_TITLE_LIMIT,
  longTitle.title.length,
);

const extra = okData({
  url: '/uploads/a.mp3',
  notes: [{ id: 'n1', text: 'сноска', field: 'title' }],
  links: [{ id: 'l1', href: 'https://example.com', field: 'title' }],
  caption: 'старое поле',
  width: 50,
  important: { radius: 10 },
});
check(
  'audio: лишние поля отбрасываются (notes, links, caption, width)',
  extra.notes === undefined && extra.links === undefined && extra.caption === undefined && extra.width === undefined,
  Object.keys(extra).join(','),
);
check(
  'audio: набор полей ровно по ТЗ (fill — заливка подложки, border — рамка подложки, cardBorder — рамка карточки)',
  Object.keys(extra).sort().join(',') === 'align,border,cardBorder,duration,fileId,fill,mimeType,size,title,url',
  Object.keys(extra).sort().join(','),
);

// --- MIME ---------------------------------------------------------------------

check('audio: белый список MIME — 12 форматов', AUDIO_MIME_TYPES.length === 12, AUDIO_MIME_TYPES.join(', '));

for (const mime of [
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/aac',
  'audio/x-m4a',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/x-flac',
  'audio/webm',
]) {
  check(
    `audio: MIME ${mime} из белого списка сохраняется`,
    AUDIO_MIME_TYPES.includes(mime) && okData({ url: '/uploads/a.mp3', mimeType: mime }).mimeType === mime,
  );
}

check(
  'audio: чужой MIME (video/mp4) сбрасывается в пустую строку',
  okData({ url: '/uploads/a.mp3', mimeType: 'video/mp4' }).mimeType === '',
  okData({ url: '/uploads/a.mp3', mimeType: 'video/mp4' }).mimeType,
);
check(
  'audio: синоним audio/mp3 в data не хранится (сервер пишет audio/mpeg)',
  okData({ url: '/uploads/a.mp3', mimeType: 'audio/mp3' }).mimeType === '',
);
check('audio: пустой MIME допустим (внешняя ссылка)', okData({ url: 'https://example.com/a.mp3' }).mimeType === '');

// --- fileId, size, align -----------------------------------------------------

check('audio: fileId строкой сохраняется без пробелов', okData({ url: '/uploads/a.mp3', fileId: ' clx1 ' }).fileId === 'clx1');
check('audio: пустой fileId — null', okData({ url: '/uploads/a.mp3', fileId: '' }).fileId === null);
check('audio: файл без fileId — null', okData({ url: '/uploads/a.mp3' }).fileId === null);
check('audio: size строкой приводится к числу', okData({ url: '/uploads/a.mp3', size: '2048' }).size === 2048);
check('audio: отрицательный size — 0', okData({ url: '/uploads/a.mp3', size: -1 }).size === 0);
check('audio: дробный size округляется', okData({ url: '/uploads/a.mp3', size: 10.6 }).size === 11);
check('audio: align по умолчанию — center', okData({ url: '/uploads/a.mp3' }).align === 'center');
check(
  'audio: align left и right сохраняются',
  okData({ url: '/uploads/a.mp3', align: 'left' }).align === 'left' &&
    okData({ url: '/uploads/a.mp3', align: 'right' }).align === 'right',
);
check('audio: список выравниваний — left/center/right', AUDIO_ALIGNS.join(',') === 'left,center,right', AUDIO_ALIGNS.join(','));

// --- Ошибки: 400 на неверную ссылку ------------------------------------------

for (const url of [
  '',
  '   ',
  'uploads/a.mp3',
  '/other/a.mp3',
  '/uploads/',
  'ftp://example.com/a.mp3',
  'javascript:alert(1)',
  'file:///a.mp3',
  'https://',
  '/uploads/a b.mp3',
]) {
  check(`audio: неверная ссылка «${url}» → 400`, fails({ url }), JSON.stringify(normalize({ url })));
}

const badUrl = normalize({ url: 'ftp://example.com/a.mp3' });
check('audio: текст ошибки ссылки понятен', /Ссылка на аудио/.test(badUrl.message ?? ''), badUrl.message);

// --- Ошибки: 400 на неверное выравнивание ------------------------------------

for (const align of ['top', 'justify', '', 'LEFT']) {
  check(`audio: неверное выравнивание «${align}» → 400`, fails({ url: '/uploads/a.mp3', align }));
}

const badAlign = normalize({ url: '/uploads/a.mp3', align: 'top' });
check('audio: текст ошибки выравнивания понятен', /Выравнивание/.test(badAlign.message ?? ''), badAlign.message);

// --- Глоссарий и памятка: тело карточки (contentBody v2) ---------------------

const body = normalizeContentBody({
  version: 2,
  contents: [
    {
      id: 'a1',
      type: 'audio',
      width: 50,
      data: { url: '/uploads/abc.mp3', title: 'Запись', duration: 2400, mimeType: 'audio/mpeg', size: 1024 },
    },
    { id: 'a2', type: 'audio', data: { url: 'https://example.com/voice.ogg' } },
  ],
});
check(
  'audio: глоссарий/памятка принимают фрагмент аудио',
  body.ok && body.body.contents.length === 2,
  body.message ?? JSON.stringify(body.body?.contents?.length),
);
check(
  'audio: в теле карточки сохраняются duration, title и ширина колонки',
  body.ok &&
    body.body.contents[0].data.duration === 2400 &&
    body.body.contents[0].data.title === 'Запись' &&
    body.body.contents[0].width === 50,
);
check(
  'audio: внешняя ссылка в теле карточки — без файла и размера',
  body.ok && body.body.contents[1].data.fileId === null && body.body.contents[1].data.size === 0,
);

const badBody = normalizeContentBody({
  version: 2,
  contents: [{ id: 'a1', type: 'audio', data: { url: 'ftp://example.com/a.mp3' } }],
});
check(
  'audio: в теле карточки неверная ссылка → ошибка',
  badBody.ok === false && /Ссылка на аудио/.test(badBody.message ?? ''),
  badBody.message,
);

// --- Справка о блоке (п. 3.1): аудио не даёт сносок, но двигает дату ---------

const helpBlock = {
  id: 'block-audio',
  type: 'theory',
  title: 'Аудио',
  updatedAt: '2026-01-01T10:00:00.000Z',
  slides: [
    {
      id: 'slide-1',
      title: 'Слайд',
      contents: [
        {
          id: 'content-1',
          type: 'audio',
          data: okData({ fileId: 'file-1', url: '/uploads/voice.mp3', title: 'Запись', duration: 12 }),
          updatedAt: '2026-11-20T10:00:00.000Z',
        },
      ],
    },
  ],
};

const help = buildBlockHelp(helpBlock, { id: 'course-1', blocks: [helpBlock] });
check('audio: в справке нет сносок от аудио', help.notes.length === 0 && help.totals.notes === 0, JSON.stringify(help.notes));
check(
  'audio: дата обновления блока берётся по фрагменту аудио',
  help.updatedAt === '2026-11-20T10:00:00.000Z',
  help.updatedAt,
);
check('audio: блок с одним аудио не пустой — фрагмент на месте', helpBlock.slides[0].contents.length === 1);

// --- Тест: аудио туда не попадает --------------------------------------------
// В блоке «Тест» нет фрагментов контента — только вопросы, а тип вопроса «audio»
// не из списка QUESTION_TYPES. Поэтому аудио в тесте невозможно (400 как у видео).

const testQuestion = normalizeQuestion('audio', { data: { text: 'Вопрос' } });
check(
  'audio: в тесте «audio» не принимается даже как тип вопроса → 400',
  testQuestion.ok === false && /Тип вопроса/.test(testQuestion.message ?? ''),
  testQuestion.message,
);

const failed = results.filter((item) => !item.ok);

// Подробный отчёт пишем файлом: консоль Windows ломает кириллицу.
const reportPath = join(tmpdir(), 'check-audio-report.txt');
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
