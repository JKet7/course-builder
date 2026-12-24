// Одноразовая миграция старых курсов (ТЗ «Карточка», п. 6, подзадача 6).
//
// Каждый слайд «Теории», в котором нет ни одной карточки, получает одну карточку
// без названия: все его фрагменты переносятся внутрь (wrapContentsInCard из
// content.js), порядок и ширины сохраняются. Сам слайд остаётся на месте —
// вместо старых строк TheoryContent появляется одна строка type = 'card',
// data = { titleDoc: пустой, header/padding/fill/border по умолчанию,
// contents: [прежние фрагменты] }.
//
// Миграция идемпотентна: слайд, где карточка уже есть (в том числе после
// первого прогона), не трогается — второй запуск пишет «нечего мигрировать».
// Перед первой записью копируется файл базы (server/prisma/backups/dev-*.db).
//
// Запуск:
//   node scripts/migrate-cards.mjs              — бэкап + миграция
//   node scripts/migrate-cards.mjs --dry-run    — только подсчёт, без записи
//   node scripts/migrate-cards.mjs --no-backup  — без копии базы
//
// Путь к базе берётся из DATABASE_URL (server/.env) — тот же, что у сервера
// (src/config/prisma.js), поэтому прогон не зависит от текущего каталога.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_DATA_VERSION, normalizeContentData, wrapContentsInCard } from '../src/utils/content.js';
import { resolveDatabaseUrl } from '../src/config/prisma.js';

/** Поля фрагмента, которые нужны обёртке: id становится id вложения. */
export const SLIDE_CONTENTS_SELECT = {
  id: true,
  type: true,
  width: true,
  data: true,
  order: true,
  createdAt: true,
};

/**
 * Локальный файл SQLite из DATABASE_URL: `file:./dev.db` → абсолютный путь.
 * Не файл (postgres://, пусто) или файла нет — null: бэкап невозможен.
 */
export function databaseFile(url = process.env.DATABASE_URL ?? '') {
  const resolved = resolveDatabaseUrl(url ?? '');
  const match = /^file:(?!\/\/)(.+)$/i.exec(resolved);
  if (!match) return null;

  const file = path.resolve(match[1]);
  return existsSync(file) ? file : null;
}

/**
 * Копия базы перед миграцией: server/prisma/backups/<имя>-<метка времени>.db.
 * Возвращает путь к копии или null, если файла базы нет.
 */
export function backupDatabase({ url, dir } = {}) {
  const source = databaseFile(url);
  if (!source) return null;

  const targetDir = dir ?? path.join(path.dirname(source), 'backups');
  mkdirSync(targetDir, { recursive: true });

  // Метка времени в имени: двоеточия и точки из ISO заменяем на дефис
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(targetDir, `${path.basename(source, path.extname(source))}-${stamp}.db`);

  copyFileSync(source, target);
  return target;
}

/**
 * Слайды, которые ещё не мигрированы: есть фрагменты и нет ни одной карточки
 * (п. 6 ТЗ). Пустой слайд и слайд с карточкой не трогаем.
 */
export function pendingSlides(slides) {
  return (Array.isArray(slides) ? slides : []).filter((slide) => {
    const items = Array.isArray(slide?.contents) ? slide.contents : [];
    return items.length > 0 && !items.some((item) => item?.type === 'card');
  });
}

/** Все слайды «Теории» с фрагментами в порядке слайда (по order, затем id). */
export async function readSlides(client) {
  return client.theorySlide.findMany({
    orderBy: { id: 'asc' },
    select: {
      id: true,
      blockId: true,
      title: true,
      contents: { orderBy: [{ order: 'asc' }, { id: 'asc' }], select: SLIDE_CONTENTS_SELECT },
    },
  });
}

/**
 * Данные новой карточки для слайда: обёртка (wrapContentsInCard) + нормализация
 * карточки (normalizeContentData) — та же проверка, что при импорте архива.
 * Возвращает { ok: true, data } либо { ok: false, message }.
 */
export function cardForSlide(contents) {
  const wrapped = wrapContentsInCard(
    contents.map((item) => ({ id: item.id, type: item.type, width: item.width, data: item.data })),
  );

  return normalizeContentData('card', wrapped[0]?.data ?? null);
}

/**
 * Миграция: старые слайды оборачиваются в одну карточку без названия.
 *
 * Все записи идут одной транзакцией: либо мигрируют все слайды, либо ни один.
 * Слайд, чьи фрагменты не прошли нормализацию (битые данные), пропускается и
 * попадает в skipped — его данные остаются как были.
 *
 * options:
 *   dryRun — только посчитать, ничего не писать и не бэкапить;
 *   backup — делать копию базы перед записью (по умолчанию true);
 *   backupDir — куда положить копию (по умолчанию server/prisma/backups);
 *   url — DATABASE_URL для бэкапа (по умолчанию process.env.DATABASE_URL).
 *
 * Возвращает { slides, fragments, comments, skipped, backup }:
 *   slides — сколько слайдов мигрировано (или будет при dryRun),
 *   fragments — сколько фрагментов перенесено в карточки,
 *   comments — сколько комментариев удалено вместе со старыми фрагментами
 *              (Comment ссылается на TheoryContent каскадом),
 *   skipped — [{ slideId, message }] слайды, которые не удалось обернуть,
 *   backup — путь к копии базы или null.
 */
export async function migrateCards(client, options = {}) {
  const { dryRun = false, backup = true, backupDir, url } = options;

  const slides = await readSlides(client);
  const pending = pendingSlides(slides);
  const result = { slides: 0, fragments: 0, comments: 0, skipped: [], backup: null };

  if (pending.length === 0) return result;

  const cards = [];
  for (const slide of pending) {
    const card = cardForSlide(slide.contents);
    if (!card.ok) {
      result.skipped.push({ slideId: slide.id, message: card.message });
      continue;
    }
    cards.push({ slide, data: card.data });
  }

  if (cards.length === 0) return result;

  if (dryRun) {
    result.slides = cards.length;
    result.fragments = cards.reduce((total, item) => total + item.slide.contents.length, 0);
    return result;
  }

  if (backup) result.backup = backupDatabase({ url, dir: backupDir });

  const oldIds = cards.flatMap((item) => item.slide.contents.map((content) => content.id));
  const comments = await client.comment.count({ where: { contentId: { in: oldIds } } });

  const operations = [];
  for (const { slide, data } of cards) {
    const ids = slide.contents.map((content) => content.id);
    // Карточка встаёт на место первого фрагмента: порядок на слайде не меняется
    const order = Math.min(...slide.contents.map((content) => content.order));
    const createdAt = slide.contents.reduce(
      (earliest, content) => (content.createdAt < earliest ? content.createdAt : earliest),
      slide.contents[0].createdAt,
    );

    operations.push(client.theoryContent.deleteMany({ where: { id: { in: ids } } }));
    operations.push(
      client.theoryContent.create({
        data: {
          slideId: slide.id,
          type: 'card',
          width: 100,
          order,
          dataVersion: CURRENT_DATA_VERSION,
          data,
          createdAt,
        },
      }),
    );
  }

  await client.$transaction(operations);

  result.slides = cards.length;
  result.fragments = oldIds.length;
  result.comments = comments;
  return result;
}

/* ------------------------------------------------------------ запуск из консоли */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const backup = !args.has('--no-backup');

  const { default: prisma } = await import('../src/config/prisma.js');
  const log = (message) => console.log(`[migrate-cards] ${message}`);

  try {
    if (dryRun) log('пробный прогон: база не меняется, бэкап не делается');

    const result = await migrateCards(prisma, { dryRun, backup });

    for (const item of result.skipped) log(`пропущен слайд ${item.slideId}: ${item.message}`);

    if (result.slides === 0) {
      log(
        result.skipped.length > 0
          ? 'мигрировать нечего: все слайды с фрагментами не прошли проверку'
          : 'нечего мигрировать: слайдов без карточки нет',
      );
    } else {
      if (result.backup) log(`бэкап базы: ${result.backup}`);
      else if (backup && !dryRun) {
        log('бэкап не сделан: файл базы не найден (DATABASE_URL — не локальный файл SQLite)');
      }

      log(
        `${dryRun ? 'будет мигрировано' : 'мигрировано'} слайдов: ${result.slides}, ` +
          `фрагментов в карточках: ${result.fragments}` +
          (dryRun ? '' : `, удалено комментариев старых фрагментов: ${result.comments}`),
      );
      if (result.skipped.length > 0) log(`пропущено слайдов: ${result.skipped.length}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}
