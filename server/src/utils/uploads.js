import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Папка загруженных файлов: server/uploads (в .gitignore). */
export const UPLOADS_DIR = fileURLToPath(new URL('../../uploads', import.meta.url));

/** Разрешённые типы картинок и расширения, с которыми сохраняем файл на диск. */
export const IMAGE_MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

/** SVG-файл — единственный формат, который может содержать скрипты. */
export const SVG_MIME_TYPE = 'image/svg+xml';

/** Максимальный размер картинки — 5 МБ. */
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

/** Разрешённые типы видео и расширения, с которыми сохраняем файл на диске. */
export const VIDEO_MIME_EXT = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogg',
};

/** Максимальный размер видео — 200 МБ. */
export const MAX_VIDEO_SIZE = 200 * 1024 * 1024;

/**
 * Разрешённые типы аудио и расширения, с которыми сохраняем файл на диске.
 * `audio/mp3` — так .mp3 называет Safari, поэтому синоним принимаем, а в БД
 * пишем канонический `audio/mpeg` (см. AUDIO_MIME_ALIASES).
 */
export const AUDIO_MIME_EXT = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/webm': '.webm',
};

/** Синонимы MIME от браузеров: приводим к каноническому виду перед записью в БД. */
export const AUDIO_MIME_ALIASES = { 'audio/mp3': 'audio/mpeg' };

/** Максимальный размер аудио — 200 МБ (хватает 40-минутной записи WAV/FLAC). */
export const MAX_AUDIO_SIZE = 200 * 1024 * 1024;

/**
 * Какие расширения допустимы для каждого аудио-MIME. Проверяем и MIME, и
 * расширение: MIME присылает клиент, поэтому одного его мало.
 */
export const AUDIO_MIME_EXTENSIONS = {
  'audio/mpeg': ['.mp3'],
  'audio/mp3': ['.mp3'],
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

/** Расширения аудиофайлов из белого списка (для архивов и проверок). */
export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.webm'];

/** Все разрешённые загрузки: MIME → расширение файла на диске. */
export const MIME_EXT = { ...IMAGE_MIME_EXT, ...VIDEO_MIME_EXT, ...AUDIO_MIME_EXT };

/** Расширение имени файла в нижнем регистре ('.mp3'); пустая строка, если его нет. */
export const fileExtension = (name) => path.extname(String(name ?? '')).toLowerCase();

/**
 * Вид аудио по первым байтам файла. Пакета `file-type` в проекте нет, а
 * расширению и MIME от клиента доверять нельзя, поэтому сигнатуры форматов
 * проверяем сами. ADTS (AAC) тоже начинается с 0xFF, поэтому его проверяем
 * раньше MP3.
 */
function audioKindByHead(head) {
  const ascii = (from, to) => head.slice(from, to).toString('latin1');

  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 4) === 'fLaC') return 'flac';
  if ((ascii(0, 4) === 'RIFF' || ascii(0, 4) === 'RF64') && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(4, 8) === 'ftyp') return 'm4a';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  if (ascii(0, 3) === 'ID3') return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return 'aac';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'mp3';

  return '';
}

/** Какой вид аудио ожидаем по расширению файла. */
const AUDIO_KIND_BY_EXT = {
  '.mp3': ['mp3'],
  '.wav': ['wav'],
  '.m4a': ['m4a'],
  '.aac': ['aac', 'm4a'],
  '.ogg': ['ogg'],
  '.opus': ['ogg'],
  '.flac': ['flac'],
  '.webm': ['webm'],
};

/**
 * Проверка сигнатуры аудиофайла: exe или картинку, переименованную в .mp3,
 * нужно отсечь до записи в БД. Возвращает пустую строку, если файл похож на
 * аудио заявленного формата, иначе — понятное сообщение для 400.
 */
export function checkAudioSignature(filePath, ext) {
  const allowed = AUDIO_KIND_BY_EXT[ext];
  if (!allowed) return 'Формат аудио не поддерживается';

  let head = Buffer.alloc(0);

  try {
    const fd = fs.openSync(filePath, 'r');
    head = Buffer.alloc(12);
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
  } catch {
    return 'Не удалось прочитать загруженный файл';
  }

  if (!allowed.includes(audioKindByHead(head))) {
    return 'Файл не похож на аудио в заявленном формате';
  }

  return '';
}

/** Публичный адрес файла по имени на диске. */
export const publicFileUrl = (filename) => `/uploads/${filename}`;

/**
 * Уникальное имя файла на диске: время в base36 + случайный хвост.
 * Используется и загрузкой картинок, и импортом архива (Шаг 13).
 */
export const uniqueUploadFilename = (ext = '') =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${ext}`;

/** Создаёт папку загрузок, если её ещё нет. */
export function ensureUploadsDir() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  return UPLOADS_DIR;
}

/** Удаляет файл с диска; отсутствие файла не считается ошибкой. */
export function removeUploadedFile(filename) {
  if (!filename) return;

  try {
    fs.unlinkSync(path.join(UPLOADS_DIR, filename));
  } catch {
    // файла уже нет — запись в БД всё равно удаляем
  }
}

/**
 * Чистка загруженного SVG: вырезает скрипты, обработчики событий и
 * javascript:-ссылки. Файл отдаётся с того же домена, поэтому без чистки
 * SVG стал бы способом выполнить чужой код (а ещё его можно вставить
 * картинкой — тогда скрипты не нужны вовсе).
 * Возвращает true, если файл пришлось изменить.
 */
export function sanitizeSvgFile(filePath) {
  let source;

  try {
    source = fs.readFileSync(filePath, 'utf8');
  } catch {
    return false;
  }

  const clean = source
    .replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<(foreignObject|iframe|embed|object|audio|video)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/(href|xlink:href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');

  if (clean === source) return false;

  try {
    fs.writeFileSync(filePath, clean, 'utf8');
  } catch {
    return false;
  }

  return true;
}
