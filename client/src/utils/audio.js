/**
 * Аудио: длительность, статичная волна, белый список форматов и лимиты.
 *
 * Модуль чистый (без DOM и React), поэтому его целиком проверяет
 * client/scripts/audio-check.mjs без браузера.
 *
 * Волна — статичная SVG-картинка: она не считается по звуку (файл не
 * декодируется, для 40-минутной записи это дорого), а растёт из хеша
 * `fileId`/`url`. Поэтому при каждом рендере и на любом устройстве одна и та же
 * запись выглядит одинаково: тот же url даёт ту же волну.
 *
 * Форматы и лимиты совпадают с server/src/utils/uploads.js (AUDIO_MIME_EXT,
 * MAX_AUDIO_SIZE): сервер — источник истины, здесь только зеркало для
 * проверки файла до отправки и для подсказок в редакторе.
 */

/** Расширения аудиофайлов из белого списка. */
export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.webm'];

/**
 * Канонические MIME аудио (как в AUDIO_MIME_TYPES на сервере).
 * Синоним `audio/mp3` (так .mp3 называет Safari) — в AUDIO_MIME_ALIASES.
 */
export const AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/x-flac',
  'audio/webm',
];

/** Синонимы MIME от браузеров: приводим к каноническому виду. */
export const AUDIO_MIME_ALIASES = { 'audio/mp3': 'audio/mpeg' };

/** Какие расширения допустимы для каждого MIME (как на сервере). */
export const AUDIO_MIME_EXTENSIONS = {
  'audio/mpeg': ['.mp3'],
  'audio/wav': ['.wav'],
  'audio/x-wav': ['.wav'],
  'audio/wave': ['.wav'],
  'audio/mp4': ['.m4a'],
  'audio/x-m4a': ['.m4a'],
  'audio/aac': ['.aac', '.m4a'],
  'audio/ogg': ['.ogg', '.opus'],
  'audio/opus': ['.opus', '.ogg'],
  'audio/flac': ['.flac'],
  'audio/x-flac': ['.flac'],
  'audio/webm': ['.webm'],
};

/** Расширение → MIME по умолчанию: для внешней ссылки mimeType берём отсюда. */
export const AUDIO_EXTENSION_MIME = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
};

/** Максимальный размер аудиофайла — 200 МБ (как MAX_AUDIO_SIZE на сервере). */
export const MAX_AUDIO_SIZE = 200 * 1024 * 1024;

/** Файл больше 50 МБ: загрузка идёт долго — показываем предупреждение. */
export const AUDIO_LARGE_SIZE = 50 * 1024 * 1024;

/** Длительность ещё неизвестна (метаданные не загрузились). */
export const AUDIO_UNKNOWN_DURATION = '--:--';

/** Сколько столбиков в волне по умолчанию. */
export const AUDIO_WAVE_BARS = 48;

/** Больше столбиков не рисуем, даже если попросили. */
export const AUDIO_WAVE_MAX_BARS = 240;

/** Минимальная высота столбика (доля от максимума): «тихие» места видны. */
export const AUDIO_WAVE_MIN = 0.25;

/* ------------------------------------------------------------ длительность */

/** Два знака: 5 → «05». */
const pad2 = (value) => String(value).padStart(2, '0');

/**
 * Длительность или позиция в плеере: `mm:ss`, а с часами — `h:mm:ss`.
 *
 * Секунды отбрасываются вниз (как в плеерах: 12.9 с показываются как 0:12),
 * потому что округление вверх показывало бы «1:00» на записи длиной 59.6 с.
 * Ноль, отрицательное число и мусор — «--:--»: длительность ещё неизвестна,
 * до события loadedmetadata.
 */
export function formatAudioDuration(value) {
  const total = Number(value);
  if (!Number.isFinite(total) || total <= 0) return AUDIO_UNKNOWN_DURATION;

  const seconds = Math.floor(total);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;

  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(rest)}` : `${pad2(minutes)}:${pad2(rest)}`;
}

/**
 * Оставшееся время для плеера: «-01:30» (как в голосовых мессенджерах).
 * Пока длительность неизвестна — «--:--» без минуса.
 */
export function formatAudioRemaining(current, duration) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) return AUDIO_UNKNOWN_DURATION;

  const left = Math.max(0, total - (Number(current) || 0));
  return `-${formatAudioDuration(Math.max(left, 0.001))}`;
}

/** Доля проигранного: 0–1 (0, если длительность ещё неизвестна). */
export function audioProgress(current, duration) {
  const time = Number(current);
  const total = Number(duration);
  if (!Number.isFinite(time) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, time / total));
}

/** Секунда, куда перематывает клик по волне: доля 0–1 → время в записи. */
export function audioSeekTime(ratio, duration) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) return 0;

  const share = Math.min(1, Math.max(0, Number(ratio) || 0));
  return Math.round(total * share * 10) / 10;
}

/* ------------------------------------------------- скорость воспроизведения */

/**
 * Скорости воспроизведения в плеере: стандартный набор плееров и мессенджеров.
 * Замедление (0.25x/0.5x) помогает разобрать длинную запись, ускорение
 * (1.5x/2x) — прослушать её быстрее. Значение живёт только в плеере и на
 * сервер не уходит: data фрагмента от скорости не меняется.
 */
export const AUDIO_SPEEDS = [0.25, 0.5, 1, 1.5, 2];

/** Обычная скорость — 1x, с неё начинает каждый плеер. */
export const AUDIO_DEFAULT_SPEED = 1;

/** Скорость из набора AUDIO_SPEEDS? */
export function isAudioSpeed(value) {
  return AUDIO_SPEEDS.includes(Number(value));
}

/**
 * Скорость из набора, а мусор и значения вне списка (0, 3, «abc») — 1x.
 * Нужна и для select (браузер отдаёт строку), и для защиты от чужих значений
 * в разметке.
 */
export function normalizeAudioSpeed(value) {
  const speed = Number(value);
  return isAudioSpeed(speed) ? speed : AUDIO_DEFAULT_SPEED;
}

/**
 * Подпись скорости для кнопки и пункта списка: 0.25 → «0.25x», 1 → «1x»,
 * 1.5 → «1.5x», 2 → «2x». Дробная часть — через точку, как в плеерах.
 */
export function formatAudioSpeed(value) {
  return `${normalizeAudioSpeed(value)}x`;
}

/* ------------------------------------------------------------------ волна */

/** Хеш строки (FNV-1a, 32 бита): зерно волны. */
function hashSeed(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Псевдослучайные числа mulberry32: последовательность зависит только от зерна. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Зерно волны: id файла, а для внешней ссылки — адрес.
 * Один и тот же url (или один и тот же файл) — одна и та же волна.
 */
export function audioWaveSeed(data) {
  const fileId = String(data?.fileId ?? '').trim();
  if (fileId) return fileId;
  return String(data?.url ?? '').trim();
}

/**
 * Высота столбиков волны: массив долей 0.25–1 с шагом 0.01.
 *
 * Это не спектр записи, а «псевдо-осциллограмма»: случайное блуждание от хеша
 * с отражением от краёв (иначе волна прилипала бы к верху или к низу). Шаг
 * округлён до 0.01, поэтому массив одинаков на всех машинах и при каждом
 * рендере — его можно сравнить и проверкой.
 */
export function audioWave(data, count = AUDIO_WAVE_BARS) {
  const requested = Math.round(Number(count));
  const bars = Math.min(
    AUDIO_WAVE_MAX_BARS,
    Math.max(1, Number.isFinite(requested) && requested > 0 ? requested : AUDIO_WAVE_BARS),
  );
  const random = mulberry32(hashSeed(audioWaveSeed(data)));

  const heights = [];
  let level = 0.55;

  for (let index = 0; index < bars; index += 1) {
    level += (random() - 0.5) * 0.55;

    // Отражение от краёв: столбики гуляют по всей высоте, а не липнут к границе.
    if (level < AUDIO_WAVE_MIN) level = AUDIO_WAVE_MIN + (AUDIO_WAVE_MIN - level);
    if (level > 1) level = 1 - (level - 1);

    heights.push(Math.round(Math.min(1, Math.max(AUDIO_WAVE_MIN, level)) * 100) / 100);
  }

  return heights;
}

/* ------------------------------------------------------------ белый список */

/** Расширение имени файла или адреса в нижнем регистре ('.mp3'); иначе ''. */
export function audioExtension(value) {
  const text = String(value ?? '').split(/[?#]/)[0];
  const match = /\.([a-z0-9]+)$/i.exec(text);
  return match ? `.${match[1].toLowerCase()}` : '';
}

/** Расширение из белого списка? */
export function isAudioExtension(value) {
  return AUDIO_EXTENSIONS.includes(audioExtension(value));
}

/** MIME аудио из белого списка (с учётом синонима audio/mp3)? Пустая строка — нет. */
export function audioMimeType(value) {
  const type = String(value ?? '').split(';')[0].trim().toLowerCase();
  const canonical = AUDIO_MIME_ALIASES[type] ?? type;
  return AUDIO_MIME_TYPES.includes(canonical) ? canonical : '';
}

/** MIME аудио из белого списка? */
export function isAudioMime(value) {
  return Boolean(audioMimeType(value));
}

/** MIME по расширению файла или адреса: для внешней ссылки и подсказок. */
export function audioMimeForUrl(value) {
  return AUDIO_EXTENSION_MIME[audioExtension(value)] ?? '';
}

/** Ссылка на загруженный на сервер файл (/uploads/…). */
export function isUploadedAudioUrl(value) {
  return String(value ?? '').trim().startsWith('/uploads/');
}

/**
 * Прямая ссылка на аудиофайл: http(s) и аудио-расширение в пути.
 * Встраиваемых плееров (YouTube, SoundCloud и т. п.) у аудио нет — только файл.
 */
export function isDirectAudioUrl(value) {
  const url = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return false;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  return ['http:', 'https:'].includes(parsed.protocol) && isAudioExtension(parsed.pathname);
}

/**
 * Ссылка на аудио, которую примет сервер и покажет плеер.
 *
 * На сервере (normalizeAudio) url проверяется шаблоном `/uploads/<имя>` или
 * `http(s)://…` без пробелов; клиент дополнительно требует у внешнего адреса
 * аудио-расширение (п. 5 ТЗ: только прямой аудиофайл, без встраиваемых
 * плееров). Черновик без такой ссылки редактор не отправляет (п. 6.5 ТЗ).
 */
export function isAudioSource(value) {
  const url = String(value ?? '').trim();
  if (!url || /\s/.test(url)) return false;
  return isUploadedAudioUrl(url) || isDirectAudioUrl(url);
}

/** Имя файла из адреса: «/uploads/abc.mp3» → «abc.mp3», «…/Voice%20Note.wav?x=1» → «Voice Note.wav». */
export function audioFileName(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';

  let clean = text.split(/[?#]/)[0];

  // У абсолютной ссылки берём только путь: иначе «https://site/» дал бы имя хоста.
  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).pathname;
    } catch {
      return '';
    }
  }

  // Адрес папки («/uploads/») имени файла не содержит.
  if (clean.endsWith('/')) return '';

  const segment = clean.split('/').filter(Boolean).pop() ?? '';
  if (!segment) return '';

  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Подпись записи: data.title, а если пусто — «Аудио, mm:ss» (так же в печати).
 * Пока длительность неизвестна — просто «Аудио».
 */
export function audioTitle(data) {
  const title = String(data?.title ?? '').trim();
  if (title) return title;

  const duration = Number(data?.duration);
  return Number.isFinite(duration) && duration > 0 ? `Аудио, ${formatAudioDuration(duration)}` : 'Аудио';
}

/** Файл больше 50 МБ: перед загрузкой стоит предупредить, что это надолго. */
export function isLargeAudioFile(file) {
  return Number(file?.size) > AUDIO_LARGE_SIZE;
}

/**
 * Проверка файла до отправки: возвращает текст ошибки или null.
 *
 * Проверяем и расширение, и MIME (как на сервере): MIME присылает браузер, и
 * для .flac или .opus он бывает пустым — тогда решает расширение. Если MIME
 * есть, он должен быть из белого списка и подходить к расширению
 * (audio/mpeg + .wav — ошибка).
 */
export function validateAudioFile(file) {
  if (!file) return 'Файл не выбран';

  const extension = audioExtension(file.name);
  if (!AUDIO_EXTENSIONS.includes(extension)) return 'Формат не поддерживается';

  const rawType = String(file.type ?? '').split(';')[0].trim().toLowerCase();
  if (rawType) {
    const mime = audioMimeType(rawType);
    if (!mime) return 'Формат не поддерживается';
    if (!AUDIO_MIME_EXTENSIONS[mime].includes(extension)) return 'Формат не поддерживается';
  }

  if (Number(file.size) > MAX_AUDIO_SIZE) return 'Файл больше 200 МБ';

  return null;
}
