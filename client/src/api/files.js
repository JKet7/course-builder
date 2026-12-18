import api, { getErrorMessage } from './axios.js';
import { validateAudioFile } from '../utils/audio.js';

// Аудио: белый список форматов, лимит 200 МБ и проверка файла живут в
// utils/audio.js (чистый модуль, его проверяет scripts/audio-check.mjs) —
// здесь только загрузка и повторный экспорт для единообразия с картинкой/видео.
export { MAX_AUDIO_SIZE, validateAudioFile } from '../utils/audio.js';

/**
 * Ограничения загрузки картинок (совпадает с server/src/utils/uploads.js).
 * SVG разрешён, но на сервере из него вырезаются скрипты (см. sanitizeSvg).
 */
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];

/** Ограничения загрузки видео (совпадает с server/src/utils/uploads.js). */
export const MAX_VIDEO_SIZE = 200 * 1024 * 1024;
export const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/ogg'];

/** Проверка файла до отправки: возвращает текст ошибки или null. */
export function validateImageFile(file) {
  if (!file) return 'Файл не выбран';
  if (!IMAGE_MIME_TYPES.includes(file.type)) return 'Можно загружать только PNG, JPEG, WebP, GIF или SVG';
  if (file.size > MAX_IMAGE_SIZE) return 'Файл больше 5 МБ';
  return null;
}

/** Проверка видеофайла до отправки: возвращает текст ошибки или null. */
export function validateVideoFile(file) {
  if (!file) return 'Файл не выбран';
  if (!VIDEO_MIME_TYPES.includes(file.type)) return 'Можно загружать только MP4, WebM или OGG';
  if (file.size > MAX_VIDEO_SIZE) return `Файл больше ${MAX_VIDEO_SIZE / (1024 * 1024)} МБ`;
  return null;
}

/**
 * Таймаут загрузки файла.
 *
 * Общий таймаут запросов (20 с, см. axios.js) для загрузок мал: аудио бывает
 * до 200 МБ, и на медленном канале отправка идёт минутами, а обрыв по
 * таймауту оставлял бы автора без результата. Поэтому время считаем от
 * размера: запас 60 с плюс передача из расчёта минимум 100 КБ/с.
 *
 * Функция экспортируется: тем же расчётом пользуется импорт ZIP-архива курса
 * (api/courseImport.js) — архив с аудио бывает до 250 МБ.
 */
const UPLOAD_TIMEOUT_BASE = 60 * 1000;
const UPLOAD_MIN_SPEED = 100 * 1024;

export function uploadTimeout(size) {
  const bytes = Number(size);
  const transfer = Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes / UPLOAD_MIN_SPEED) * 1000 : 0;
  return UPLOAD_TIMEOUT_BASE + transfer;
}

/**
 * POST /api/files общий для картинок, видео и аудио: FormData с полем `file`.
 *
 * onProgress(percent) — необязательный обработчик хода отправки: целое 0–100
 * (картинка и видео его не передают, аудио — показывает полоску прогресса).
 */
async function uploadFile(file, fallbackMessage, onProgress) {
  const form = new FormData();
  form.append('file', file);

  const total = Number(file?.size) || 0;
  const report = typeof onProgress === 'function' ? onProgress : null;

  try {
    const { data } = await api.post('/files', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: uploadTimeout(total),
      onUploadProgress: report
        ? (event) => {
            const loaded = Number(event?.loaded) || 0;
            const size = Number(event?.total) || total;
            report(size > 0 ? Math.min(100, Math.round((loaded / size) * 100)) : 0);
          }
        : undefined,
    });

    if (report) report(100);
    return { ok: true, file: data.file };
  } catch (error) {
    return { ok: false, message: getErrorMessage(error, fallbackMessage) };
  }
}

/**
 * Загрузка картинки.
 * Возвращает { ok: true, file: { id, url, mimeType, size } } | { ok: false, message }.
 */
export async function uploadImage(file) {
  const validationError = validateImageFile(file);
  if (validationError) return { ok: false, message: validationError };

  return uploadFile(file, 'Не удалось загрузить картинку');
}

/**
 * Загрузка видеофайла (MP4/WebM/OGG, до 200 МБ).
 * Возвращает { ok: true, file: { id, url, mimeType, size } } | { ok: false, message }.
 */
export async function uploadVideo(file) {
  const validationError = validateVideoFile(file);
  if (validationError) return { ok: false, message: validationError };

  return uploadFile(file, 'Не удалось загрузить видео');
}

/**
 * Загрузка аудиофайла (MP3/WAV/M4A/AAC/OGG/Opus/FLAC/WebM, до 200 МБ).
 *
 * Файл сначала проверяется на клиенте (validateAudioFile из utils/audio.js):
 * формат из белого списка и размер, чтобы не гонять 200 МБ на сервер ради
 * ошибки 400. onProgress(percent) — необязательный обработчик хода отправки
 * (целое 0–100), по нему редактор рисует полоску прогресса.
 *
 * Возвращает { ok: true, file: { id, url, mimeType, size } } | { ok: false, message }.
 */
export async function uploadAudio(file, onProgress) {
  const validationError = validateAudioFile(file);
  if (validationError) return { ok: false, message: validationError };

  return uploadFile(file, 'Не удалось загрузить аудио', onProgress);
}

