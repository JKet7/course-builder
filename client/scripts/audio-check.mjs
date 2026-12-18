/**
 * Проверка утилит аудио без браузера (п. 4.1 ТЗ «Аудио»):
 * длительность mm:ss / h:mm:ss, детерминированная волна, белый список
 * форматов и лимит 200 МБ.
 *
 * С этапа 5 здесь же проверяются реестр активного плеера
 * (utils/audioPlayer.js, п. 5.3) и зеркало сервера в helpers.js: тип «Аудио»,
 * выравнивание, умолчания и ширина колонки в ряду (п. 6.7).
 *
 * Запуск: node scripts/audio-check.mjs
 * Отчёт: client/audio-check.json
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import {
  AUDIO_DEFAULT_SPEED,
  AUDIO_EXTENSIONS,
  AUDIO_EXTENSION_MIME,
  AUDIO_LARGE_SIZE,
  AUDIO_MIME_EXTENSIONS,
  AUDIO_MIME_TYPES,
  AUDIO_SPEEDS,
  AUDIO_WAVE_BARS,
  AUDIO_WAVE_MAX_BARS,
  AUDIO_WAVE_MIN,
  MAX_AUDIO_SIZE,
  audioExtension,
  audioFileName,
  audioMimeForUrl,
  audioMimeType,
  audioProgress,
  audioSeekTime,
  audioTitle,
  audioWave,
  audioWaveSeed,
  formatAudioDuration,
  formatAudioRemaining,
  formatAudioSpeed,
  isAudioExtension,
  isAudioMime,
  isAudioSpeed,
  isDirectAudioUrl,
  isLargeAudioFile,
  isUploadedAudioUrl,
  normalizeAudioSpeed,
  validateAudioFile,
} from '../src/utils/audio.js';
import {
  claimAudioPlayer,
  hasActiveAudioPlayer,
  isActiveAudioPlayer,
  releaseAudioPlayer,
} from '../src/utils/audioPlayer.js';
import {
  AUDIO_ALIGNS,
  AUDIO_TITLE_LIMIT,
  CONTENT_TYPES,
  contentRowSpans,
  getContentType,
  normalizeContentData,
} from '../src/utils/helpers.js';

const results = [];

const check = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true, detail: '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
};

const MB = 1024 * 1024;

/** Волна для «/uploads/voice.mp3» (6 столбиков): снимок для проверки неизменности. */
const GOLDEN_WAVE = [0.61, 0.57, 0.32, 0.49, 0.44, 0.33];

// ===== Длительность: mm:ss и h:mm:ss =====
check('formatAudioDuration: минуты и секунды', () => {
  assert.equal(formatAudioDuration(12), '00:12');
  assert.equal(formatAudioDuration(90), '01:30');
  assert.equal(formatAudioDuration(599), '09:59');
  assert.equal(formatAudioDuration(3599), '59:59');
});

check('formatAudioDuration: часы — h:mm:ss', () => {
  assert.equal(formatAudioDuration(3600), '1:00:00');
  assert.equal(formatAudioDuration(3661), '1:01:01');
  assert.equal(formatAudioDuration(36000), '10:00:00');
  assert.equal(formatAudioDuration(86399), '23:59:59');
});

check('formatAudioDuration: доли секунды отбрасываются вниз', () => {
  assert.equal(formatAudioDuration(12.9), '00:12');
  assert.equal(formatAudioDuration(59.6), '00:59');
  assert.equal(formatAudioDuration('12.5'), '00:12');
});

check('formatAudioDuration: неизвестная длительность — --:--', () => {
  for (const value of [0, -5, NaN, Infinity, null, undefined, 'abc', '']) {
    assert.equal(formatAudioDuration(value), '--:--', `значение ${String(value)}`);
  }
});

check('formatAudioRemaining: оставшееся время со знаком минус', () => {
  assert.equal(formatAudioRemaining(30, 90), '-01:00');
  assert.equal(formatAudioRemaining(0, 90), '-01:30');
  assert.equal(formatAudioRemaining(88.5, 90), '-00:01');
  assert.equal(formatAudioRemaining(89.5, 90), '-00:00');
  assert.equal(formatAudioRemaining(90, 90), '-00:00');
  assert.equal(formatAudioRemaining(100, 90), '-00:00');
  assert.equal(formatAudioRemaining(3661, 7200), '-58:59');
});

check('formatAudioRemaining: длительность неизвестна — --:--', () => {
  assert.equal(formatAudioRemaining(10, 0), '--:--');
  assert.equal(formatAudioRemaining(10, null), '--:--');
});

// ===== Прогресс и перемотка =====
check('audioProgress: доля 0–1 с ограничением', () => {
  assert.equal(audioProgress(30, 90), 30 / 90);
  assert.equal(audioProgress(0, 0), 0);
  assert.equal(audioProgress(10, 0), 0);
  assert.equal(audioProgress(10, null), 0);
  assert.equal(audioProgress(-5, 90), 0);
  assert.equal(audioProgress(100, 90), 1);
  assert.equal(audioProgress('abc', 90), 0);
});

check('audioSeekTime: клик по волне → секунда в записи', () => {
  assert.equal(audioSeekTime(0.5, 60), 30);
  assert.equal(audioSeekTime(0, 60), 0);
  assert.equal(audioSeekTime(1, 60), 60);
  assert.equal(audioSeekTime(2, 60), 60);
  assert.equal(audioSeekTime(-1, 60), 0);
  assert.equal(audioSeekTime(0.333, 100), 33.3);
  assert.equal(audioSeekTime(0.5, 0), 0);
  assert.equal(audioSeekTime(0.5, null), 0);
});

// ===== Волна: детерминизм =====
const waveData = { fileId: 'clxvoice1', url: '/uploads/1abc-voice.mp3' };

check('audioWave: одинаковый url — одинаковая волна (детерминизм)', () => {
  assert.deepEqual(audioWave(waveData), audioWave(waveData));
  assert.deepEqual(audioWave(waveData), audioWave({ ...waveData }));
  assert.deepEqual(audioWave({ url: '/uploads/a.mp3' }), audioWave({ url: '/uploads/a.mp3' }));
  assert.deepEqual(audioWave({ url: '/uploads/a.mp3' }), audioWave({ fileId: null, url: '/uploads/a.mp3' }));
});

check('audioWave: разные записи — разные волны', () => {
  assert.notDeepEqual(audioWave({ url: '/uploads/a.mp3' }), audioWave({ url: '/uploads/b.mp3' }));
  assert.notDeepEqual(
    audioWave({ fileId: 'f1', url: '/uploads/a.mp3' }),
    audioWave({ fileId: 'f2', url: '/uploads/a.mp3' }),
  );
});

check('audioWaveSeed: сначала fileId, затем url', () => {
  assert.equal(audioWaveSeed({ fileId: ' f1 ', url: '/uploads/a.mp3' }), 'f1');
  assert.equal(audioWaveSeed({ fileId: null, url: ' /uploads/a.mp3 ' }), '/uploads/a.mp3');
  assert.equal(audioWaveSeed({}), '');
  assert.deepEqual(
    audioWave({ fileId: 'f1', url: '/uploads/a.mp3' }),
    audioWave({ fileId: 'f1', url: '/uploads/b.mp3' }),
  );
});

check('audioWave: длина и число столбиков', () => {
  assert.equal(audioWave(waveData).length, AUDIO_WAVE_BARS);
  assert.equal(audioWave(waveData, 5).length, 5);
  assert.equal(audioWave(waveData, 500).length, AUDIO_WAVE_MAX_BARS);
  assert.equal(audioWave(waveData, 0).length, AUDIO_WAVE_BARS);
  assert.equal(audioWave(waveData, 'abc').length, AUDIO_WAVE_BARS);
  assert.equal(audioWave(waveData, 1).length, 1);
  assert.equal(audioWave(null).length, AUDIO_WAVE_BARS);
});

check('audioWave: высоты в 0.25–1 с шагом 0.01', () => {
  for (const seed of ['/uploads/a.mp3', '/uploads/b.wav', 'https://cdn.site/voice.flac', '']) {
    for (const height of audioWave({ url: seed })) {
      assert.ok(height >= AUDIO_WAVE_MIN && height <= 1, `высота ${height} у «${seed}»`);
      assert.equal(Math.round(height * 100) / 100, height, `шаг 0.01 у ${height}`);
    }
  }
});

check('audioWave: волна гуляет по высоте, а не липнет к краю', () => {
  for (let index = 0; index < 25; index += 1) {
    const heights = audioWave({ url: `/uploads/voice-${index}.mp3` });
    const spread = Math.max(...heights) - Math.min(...heights);
    assert.ok(Math.max(...heights) > 0.65, `нет высоких столбиков: ${Math.max(...heights)}`);
    assert.ok(spread > 0.3, `плоская волна: разброс ${spread}`);
  }
});

check('audioWave: снимок волны не меняется (одинакова на всех машинах)', () => {
  assert.deepEqual(audioWave({ url: '/uploads/voice.mp3' }, 6), GOLDEN_WAVE);
});

// ===== Белый список форматов =====
check('audioExtension: расширение в нижнем регистре, без ?query и #хеша', () => {
  assert.equal(audioExtension('Voice.MP3'), '.mp3');
  assert.equal(audioExtension('/uploads/a.b.flac'), '.flac');
  assert.equal(audioExtension('https://cdn.site/voice.wav?dl=1'), '.wav');
  assert.equal(audioExtension('https://cdn.site/voice.ogg#t=10'), '.ogg');
  assert.equal(audioExtension('voice'), '');
  assert.equal(audioExtension('track.'), '');
  assert.equal(audioExtension(null), '');
  assert.equal(audioExtension(''), '');
});

check('isAudioExtension: 8 форматов из списка и чужие расширения', () => {
  assert.deepEqual(AUDIO_EXTENSIONS, ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.webm']);
  for (const extension of AUDIO_EXTENSIONS) {
    assert.ok(isAudioExtension(`voice${extension}`), extension);
  }
  for (const extension of ['.mp4', '.exe', '.txt', '.m4v', '.mov', '.wma', '.aiff']) {
    assert.equal(isAudioExtension(`voice${extension}`), false, extension);
  }
});

check('audioMimeType: белый список MIME и синоним audio/mp3', () => {
  assert.equal(AUDIO_MIME_TYPES.length, 12);
  assert.equal(audioMimeType('audio/mpeg'), 'audio/mpeg');
  assert.equal(audioMimeType('audio/mp3'), 'audio/mpeg');
  assert.equal(audioMimeType('Audio/MP3'), 'audio/mpeg');
  assert.equal(audioMimeType('audio/mpeg; codecs="mp3"'), 'audio/mpeg');
  assert.equal(audioMimeType(' audio/x-wav '), 'audio/x-wav');
  assert.equal(audioMimeType('video/mp4'), '');
  assert.equal(audioMimeType('audio/x-matroska'), '');
  assert.equal(audioMimeType(''), '');
  assert.equal(audioMimeType(null), '');
  assert.equal(isAudioMime('audio/flac'), true);
  assert.equal(isAudioMime('video/mp4'), false);
});

check('audioMimeForUrl: MIME по расширению — для внешней ссылки', () => {
  assert.equal(audioMimeForUrl('/uploads/a.mp3'), 'audio/mpeg');
  assert.equal(audioMimeForUrl('https://cdn.site/y.wav'), 'audio/wav');
  assert.equal(audioMimeForUrl('https://cdn.site/y.m4a?x=1'), 'audio/mp4');
  assert.equal(audioMimeForUrl('https://cdn.site/y.aac'), 'audio/aac');
  assert.equal(audioMimeForUrl('https://cdn.site/y.ogg'), 'audio/ogg');
  assert.equal(audioMimeForUrl('https://cdn.site/y.opus'), 'audio/opus');
  assert.equal(audioMimeForUrl('https://cdn.site/y.flac'), 'audio/flac');
  assert.equal(audioMimeForUrl('https://cdn.site/y.webm'), 'audio/webm');
  assert.equal(audioMimeForUrl('https://cdn.site/y.mp4'), '');
});

check('isUploadedAudioUrl и isDirectAudioUrl: свой файл и прямая ссылка', () => {
  assert.equal(isUploadedAudioUrl('/uploads/a.mp3'), true);
  assert.equal(isUploadedAudioUrl(' /uploads/a.mp3 '), true);
  assert.equal(isUploadedAudioUrl('https://cdn.site/a.mp3'), false);
  assert.equal(isDirectAudioUrl('https://example.com/a.mp3'), true);
  assert.equal(isDirectAudioUrl('http://example.com/a.WAV'), true);
  assert.equal(isDirectAudioUrl('https://example.com/a.mp3?token=1'), true);
  assert.equal(isDirectAudioUrl('https://example.com/page'), false);
  assert.equal(isDirectAudioUrl('https://youtube.com/watch?v=1'), false);
  assert.equal(isDirectAudioUrl('ftp://example.com/a.mp3'), false);
  assert.equal(isDirectAudioUrl('/uploads/a.mp3'), false);
  assert.equal(isDirectAudioUrl('https://example.com/a.mp4'), false);
  assert.equal(isDirectAudioUrl('javascript:alert(1)'), false);
  assert.equal(isDirectAudioUrl('https://'), false);
  assert.equal(isDirectAudioUrl(''), false);
});

check('audioFileName: имя файла из адреса (для поиска и печати)', () => {
  assert.equal(audioFileName('/uploads/1abc-voice.mp3'), '1abc-voice.mp3');
  assert.equal(audioFileName('https://cdn.site/files/Voice%20Note.wav?dl=1'), 'Voice Note.wav');
  assert.equal(audioFileName('https://cdn.site/a.ogg#t=10'), 'a.ogg');
  assert.equal(audioFileName('/uploads/'), '');
  assert.equal(audioFileName('https://cdn.site/'), '');
  assert.equal(audioFileName(''), '');
  assert.equal(audioFileName(null), '');
});

check('audioTitle: подпись, а без неё — «Аудио, mm:ss»', () => {
  assert.equal(audioTitle({ title: '  Запись разговора  ', duration: 90 }), 'Запись разговора');
  assert.equal(audioTitle({ title: '', duration: 90 }), 'Аудио, 01:30');
  assert.equal(audioTitle({ title: '', duration: 3661 }), 'Аудио, 1:01:01');
  assert.equal(audioTitle({ title: '', duration: 0 }), 'Аудио');
  assert.equal(audioTitle({}), 'Аудио');
  assert.equal(audioTitle(null), 'Аудио');
});

// ===== Лимит 200 МБ и проверка файла =====
const audioFile = (name, type = '', size = MB) => ({ name, type, size });

check('лимиты: 200 МБ — потолок, 50 МБ — предупреждение', () => {
  assert.equal(MAX_AUDIO_SIZE, 200 * MB);
  assert.equal(AUDIO_LARGE_SIZE, 50 * MB);
  assert.equal(isLargeAudioFile(audioFile('a.mp3', 'audio/mpeg', 50 * MB)), false);
  assert.equal(isLargeAudioFile(audioFile('a.mp3', 'audio/mpeg', 50 * MB + 1)), true);
  assert.equal(isLargeAudioFile(audioFile('a.wav', 'audio/wav', 200 * MB)), true);
  assert.equal(isLargeAudioFile(null), false);
});

check('validateAudioFile: годные файлы всех 8 форматов', () => {
  for (const extension of AUDIO_EXTENSIONS) {
    assert.equal(validateAudioFile(audioFile(`voice${extension}`, AUDIO_EXTENSION_MIME[extension])), null, extension);
    assert.equal(validateAudioFile(audioFile(`voice${extension}`, '')), null, `${extension} без MIME`);
  }
  assert.equal(validateAudioFile(audioFile('VOICE.MP3', 'AUDIO/MPEG')), null);
  assert.equal(validateAudioFile(audioFile('voice.mp3', 'audio/mp3')), null);
  assert.equal(validateAudioFile(audioFile('voice.m4a', 'audio/aac')), null);
  assert.equal(validateAudioFile(audioFile('voice.opus', 'audio/ogg')), null);
  assert.equal(validateAudioFile(audioFile('voice.ogg', 'audio/opus')), null);
  assert.equal(validateAudioFile(audioFile('voice.mp3', 'audio/mpeg', 200 * MB)), null);
});

check('validateAudioFile: ошибки — пусто, формат, размер', () => {
  assert.equal(validateAudioFile(null), 'Файл не выбран');
  assert.equal(validateAudioFile(audioFile('voice.exe', 'audio/mpeg')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice.mp4', 'video/mp4')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice', 'audio/mpeg')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice.jpg', 'image/jpeg')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice.mp3', 'video/mp4')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice.wav', 'audio/mpeg')), 'Формат не поддерживается');
  assert.equal(validateAudioFile(audioFile('voice.mp3', 'audio/mpeg', 200 * MB + 1)), 'Файл больше 200 МБ');
  assert.equal(validateAudioFile(audioFile('voice.wav', 'audio/x-wav', 201 * MB)), 'Файл больше 200 МБ');
});

check('AUDIO_MIME_EXTENSIONS: каждому MIME — только его расширения', () => {
  for (const mime of Object.keys(AUDIO_MIME_EXTENSIONS)) {
    assert.ok(AUDIO_MIME_TYPES.includes(mime), `MIME ${mime} вне белого списка`);
    for (const extension of AUDIO_MIME_EXTENSIONS[mime]) {
      assert.ok(AUDIO_EXTENSIONS.includes(extension), `расширение ${extension} вне списка`);
    }
  }
  assert.deepEqual(AUDIO_MIME_EXTENSIONS['audio/mpeg'], ['.mp3']);
  assert.deepEqual(AUDIO_MIME_EXTENSIONS['audio/aac'], ['.aac', '.m4a']);
  assert.equal(audioMimeType('audio/mp3'), 'audio/mpeg');
});

// ===== Скорость воспроизведения (0.25x / 0.5x / 1x / 1.5x / 2x) =====

check('AUDIO_SPEEDS: набор скоростей и 1x по умолчанию', () => {
  assert.deepEqual(AUDIO_SPEEDS, [0.25, 0.5, 1, 1.5, 2]);
  assert.equal(AUDIO_DEFAULT_SPEED, 1);
  assert.ok(AUDIO_SPEEDS.includes(AUDIO_DEFAULT_SPEED));
});

check('formatAudioSpeed: подписи 0.25x / 0.5x / 1x / 1.5x / 2x', () => {
  assert.deepEqual(AUDIO_SPEEDS.map(formatAudioSpeed), ['0.25x', '0.5x', '1x', '1.5x', '2x']);
  assert.equal(formatAudioSpeed('1.5'), '1.5x');
  assert.equal(formatAudioSpeed(0.25), '0.25x');
  assert.equal(formatAudioSpeed(2), '2x');
});

check('normalizeAudioSpeed: мусор и значения вне набора — 1x', () => {
  assert.equal(normalizeAudioSpeed('0.5'), 0.5);
  assert.equal(normalizeAudioSpeed(1.5), 1.5);
  assert.equal(normalizeAudioSpeed(0), 1);
  assert.equal(normalizeAudioSpeed(-1), 1);
  assert.equal(normalizeAudioSpeed(3), 1);
  assert.equal(normalizeAudioSpeed(0.75), 1);
  assert.equal(normalizeAudioSpeed('быстро'), 1);
  assert.equal(normalizeAudioSpeed(undefined), 1);
  assert.equal(formatAudioSpeed('быстро'), '1x');
  assert.equal(isAudioSpeed(0.5), true);
  assert.equal(isAudioSpeed(3), false);
});

// ===== Реестр активного плеера (п. 5.3: одна запись играет за раз) =====

check('audioPlayer: старт нового плеера ставит предыдущий на паузу', () => {
  const log = [];
  const first = () => log.push('first');
  const second = () => log.push('second');

  claimAudioPlayer(first);
  assert.equal(hasActiveAudioPlayer(), true);
  assert.equal(isActiveAudioPlayer(first), true);

  claimAudioPlayer(second);
  assert.deepEqual(log, ['first']);
  assert.equal(isActiveAudioPlayer(second), true);
  assert.equal(isActiveAudioPlayer(first), false);

  // Повторное заявление того же плеера не ставит его на паузу сам себя
  claimAudioPlayer(second);
  assert.deepEqual(log, ['first']);

  // Освободить чужое место нельзя: реестр освобождает только владелец
  releaseAudioPlayer(first);
  assert.equal(isActiveAudioPlayer(second), true);

  releaseAudioPlayer(second);
  assert.equal(hasActiveAudioPlayer(), false);

  // Повторное освобождение и не-функция — без ошибок
  releaseAudioPlayer(second);
  claimAudioPlayer(null);
  assert.equal(hasActiveAudioPlayer(), false);
});

check('audioPlayer: сбой паузы предыдущего не мешает новому плееру', () => {
  const broken = () => {
    throw new Error('плеер уже размонтирован');
  };
  const next = () => {};

  claimAudioPlayer(broken);
  claimAudioPlayer(next);
  assert.equal(isActiveAudioPlayer(next), true);

  releaseAudioPlayer(next);
});

// ===== Зеркало сервера в helpers.js (п. 6.7) =====

check('helpers: тип «Аудио» — в списке контента сразу после «Видео»', () => {
  const types = CONTENT_TYPES.map((item) => item.type);
  assert.equal(types.indexOf('audio'), types.indexOf('video') + 1);

  const meta = getContentType('audio');
  assert.equal(meta.label, 'Аудио');
  assert.equal(meta.icon, 'headphones');
});

check('helpers: AUDIO_ALIGNS и AUDIO_TITLE_LIMIT совпадают с сервером', () => {
  assert.deepEqual(AUDIO_ALIGNS.map((item) => item.value), ['left', 'center', 'right']);
  assert.equal(AUDIO_TITLE_LIMIT, 200);
});

check('helpers: умолчания audio совпадают с defaultContentData на сервере', () => {
  assert.deepEqual(normalizeContentData('audio', null), {
    fileId: null,
    url: '',
    title: '',
    duration: 0,
    mimeType: '',
    size: 0,
    align: 'center',
  });

  assert.deepEqual(normalizeContentData('audio', { url: '/uploads/a.mp3', title: 'Запись' }), {
    fileId: null,
    url: '/uploads/a.mp3',
    title: 'Запись',
    duration: 0,
    mimeType: '',
    size: 0,
    align: 'center',
  });
});

check('helpers: аудио держит авторскую ширину колонки в ряду (как видео)', () => {
  // Неполный ряд 33 % + 33 %: текст забирает остаток, аудио — свои 4 колонки
  assert.deepEqual(contentRowSpans([{ type: 'audio', width: 33 }, { type: 'text', width: 33 }]), [4, 8]);
  // Два «жёстких» блока не растягиваются вовсе
  assert.deepEqual(contentRowSpans([{ type: 'audio', width: 33 }, { type: 'video', width: 33 }]), [4, 4]);
});

const failed = results.filter((item) => !item.ok);
for (const item of results) {
  console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

await writeFile(
  fileURLToPath(new URL('../audio-check.json', import.meta.url)),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
