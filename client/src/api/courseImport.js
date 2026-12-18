import api, { getErrorMessage } from './axios.js';
import { uploadTimeout } from './files.js';

/**
 * Ограничения импорта (совпадает с server/src/utils/courseArchive.js).
 * Здесь — потолок для архива с аудио (250 МБ): аудиозаписи весят десятки
 * мегабайт. Курс без аудио сервер по-прежнему не примет больше 50 МБ и скажет
 * об этом сам — «Архив больше 50 МБ».
 */
export const MAX_ARCHIVE_SIZE = 250 * 1024 * 1024;

/** Проверка архива до отправки: возвращает текст ошибки или null. */
export function validateArchiveFile(file) {
  if (!file) return 'Файл не выбран';
  if (!/\.zip$/i.test(file.name)) return 'Ожидается ZIP-архив (.zip)';
  if (file.size > MAX_ARCHIVE_SIZE) return 'Архив больше 250 МБ';
  return null;
}

/**
 * POST /api/courses/import (multipart, поле `file`).
 * Возвращает { ok: true, course, stats } | { ok: false, message }.
 *
 * Таймаут считается по размеру архива (как у загрузки аудио): 250 МБ на
 * медленном канале идут минутами, а общий таймаут в 20 с оборвал бы импорт.
 */
export async function importCourseArchive(file) {
  const validationError = validateArchiveFile(file);
  if (validationError) return { ok: false, message: validationError };

  const form = new FormData();
  form.append('file', file);

  try {
    const { data } = await api.post('/courses/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: uploadTimeout(file.size),
    });
    return { ok: true, course: data.course, stats: data.stats };
  } catch (error) {
    return { ok: false, message: getErrorMessage(error, 'Не удалось импортировать курс') };
  }
}
