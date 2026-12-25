// Одноразовая миграция «Важного» в обычный текст (ТЗ «Удаление блока «Памятка»
// и типа контента «Важное»», п. 3.1).
//
// Каждый TheoryContent с type = 'important' становится фрагментом type = 'text':
// data — тот же Tiptap-документ (data.type === 'doc'), поле data.important
// срезается; width, order, slideId и createdAt сохраняются, dataVersion
// выставляется текущим (CURRENT_DATA_VERSION).
//
// Миграция идемпотентна: после первого прогона фрагментов с type = 'important'
// не остаётся — повторный запуск пишет «нечего мигрировать». Перед первой
// записью копируется файл базы (server/prisma/backups/dev-*.db) — бэкап тот же,
// что у migrate-cards.mjs (backupDatabase).
//
// Запуск:
//   node scripts/migrate-drop-important.mjs              — бэкап + миграция
//   node scripts/migrate-drop-important.mjs --dry-run    — только подсчёт, без записи
//   node scripts/migrate-drop-important.mjs --no-backup  — без копии базы
//
// Путь к базе берётся из DATABASE_URL (server/.env) — тот же, что у сервера
// (src/config/prisma.js), поэтому прогон не зависит от текущего каталога.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_DATA_VERSION } from '../src/utils/content.js';
import { backupDatabase } from './migrate-cards.mjs';

/** Поля фрагмента, которые нужны миграции. */
export const IMPORTANT_SELECT = {
  id: true,
  type: true,
  width: true,
  data: true,
  order: true,
  slideId: true,
  createdAt: true,
  dataVersion: true,
};

/** Фрагменты «Важного» в порядке слайда (по слайду, order, затем id). */
export async function readImportantContents(client) {
  return client.theoryContent.findMany({
    where: { type: 'important' },
    orderBy: [{ slideId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
    select: IMPORTANT_SELECT,
  });
}

/**
 * Данные бывшего «Важного» для типа text: тот же Tiptap-документ, только без
 * data.important (оформление фона/рамки теряется, текст остаётся).
 * Возвращает { ok: true, data } либо { ok: false, message } для битых записей.
 */
export function textDataForImportant(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.type !== 'doc') {
    return { ok: false, message: 'ожидается Tiptap-документ (data.type = "doc")' };
  }

  const rest = { ...data };
  delete rest.important;
  return { ok: true, data: rest };
}

/**
 * Миграция: все фрагменты «Важного» переводятся в текст.
 *
 * Записи идут одной транзакцией: либо мигрируют все фрагменты, либо ни один.
 * Фрагмент, чьи данные не прошли проверку (не Tiptap-документ), пропускается
 * и попадает в skipped — его данные остаются как были.
 *
 * options:
 *   dryRun — только посчитать, ничего не писать и не бэкапить;
 *   backup — делать копию базы перед записью (по умолчанию true);
 *   backupDir — куда положить копию (по умолчанию server/prisma/backups);
 *   url — DATABASE_URL для бэкапа (по умолчанию process.env.DATABASE_URL).
 *
 * Возвращает { contents, skipped, backup }:
 *   contents — сколько фрагментов переведено в текст (или будет при dryRun),
 *   skipped — [{ contentId, message }] фрагменты, которые не удалось перевести,
 *   backup — путь к копии базы или null.
 */
export async function migrateDropImportant(client, options = {}) {
  const { dryRun = false, backup = true, backupDir, url } = options;

  const rows = await readImportantContents(client);
  const result = { contents: 0, skipped: [], backup: null };

  if (rows.length === 0) return result;

  const ready = [];
  for (const row of rows) {
    const converted = textDataForImportant(row.data);
    if (!converted.ok) {
      result.skipped.push({ contentId: row.id, message: converted.message });
      continue;
    }
    ready.push({ row, data: converted.data });
  }

  if (ready.length === 0) return result;

  if (dryRun) {
    result.contents = ready.length;
    return result;
  }

  if (backup) result.backup = backupDatabase({ url, dir: backupDir });

  const operations = ready.map(({ row, data }) =>
    client.theoryContent.update({
      where: { id: row.id },
      // width, order, slideId и createdAt не трогаем — они остаются как были
      data: { type: 'text', data, dataVersion: CURRENT_DATA_VERSION },
    }),
  );

  await client.$transaction(operations);

  result.contents = ready.length;
  return result;
}

/* ------------------------------------------------------------ запуск из консоли */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const backup = !args.has('--no-backup');

  const { default: prisma } = await import('../src/config/prisma.js');
  const log = (message) => console.log(`[migrate-drop-important] ${message}`);

  try {
    if (dryRun) log('пробный прогон: база не меняется, бэкап не делается');

    const result = await migrateDropImportant(prisma, { dryRun, backup });

    for (const item of result.skipped) log(`пропущен фрагмент ${item.contentId}: ${item.message}`);

    if (result.contents === 0) {
      log(
        result.skipped.length > 0
          ? 'мигрировать нечего: «Важное» не прошло проверку (data — не Tiptap-документ)'
          : 'нечего мигрировать: «Важного» в базе нет',
      );
    } else {
      if (result.backup) log(`бэкап базы: ${result.backup}`);
      else if (backup && !dryRun) {
        log('бэкап не сделан: файл базы не найден (DATABASE_URL — не локальный файл SQLite)');
      }

      log(`${dryRun ? 'будет переведено' : 'переведено'} в текст фрагментов: ${result.contents}`);
      if (result.skipped.length > 0) log(`пропущено фрагментов: ${result.skipped.length}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}
