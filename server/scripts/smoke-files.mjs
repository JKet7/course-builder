/**
 * Смоук-тест загрузки картинок (Шаг 10): POST/DELETE /api/files и статика /uploads.
 * Запуск: node scripts/smoke-files.mjs
 */
import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import { MAX_IMAGE_SIZE, UPLOADS_DIR } from '../src/utils/uploads.js';

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function req(pathName, { method = 'GET', body, token, form } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(base + pathName, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, body: json, contentType: res.headers.get('content-type') };
}

const checks = [];
const check = (name, ok, details) => checks.push({ name, ok: Boolean(ok), details });
const startedAt = new Date();

// Минимальный PNG 1×1 — достаточно, чтобы проверить mimeType и сохранение на диск.
const PNG_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const formWith = (buffer, mimeType, filename, field = 'file') => {
  const form = new FormData();
  form.append(field, new Blob([buffer], { type: mimeType }), filename);
  return form;
};

/**
 * Заливка аудио потоком: тело multipart собирается из одного мегабайтного
 * буфера, поэтому 200+ МБ не держим в памяти. Нужна для проверки лимита
 * размера (ТЗ «Аудио», п. 10.1) — обычный fetch столько не отправит.
 */
function sendOversizedAudio(token, totalBytes) {
  return new Promise((resolve) => {
    const boundary = `----smoke-files-${Date.now().toString(36)}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.mp3"\r\n` +
        'Content-Type: audio/mpeg\r\n\r\n',
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const chunk = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1024 * 1024 - 3, 1)]);

    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };

    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/files',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': head.length + totalBytes + tail.length,
        },
      },
      (response) => {
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', (part) => {
          raw += part;
        });
        response.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(raw);
          } catch {
            body = null;
          }
          finish({ status: response.statusCode, body });
        });
      },
    );

    request.on('error', (error) => finish({ status: 0, body: { message: error.message } }));

    let left = totalBytes;
    const pump = () => {
      while (left > 0) {
        const size = Math.min(chunk.length, left);
        left -= size;
        const piece = size === chunk.length ? chunk : chunk.subarray(0, size);

        // Сокет не принял порцию целиком — ждём drain и продолжаем с остатком.
        if (!request.write(piece)) {
          request.once('drain', pump);
          return;
        }
      }
      request.end(tail);
    };

    request.write(head);
    pump();
  });
}

const login = await req('/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'admin123' } });
const token = login.body?.token;
check('login admin', login.status === 200 && Boolean(token), login.status);

check('POST /files без токена -> 401', (await req('/api/files', { method: 'POST', form: formWith(PNG_PIXEL, 'image/png', 'a.png') })).status === 401);

const noField = await req('/api/files', { method: 'POST', token, form: formWith(PNG_PIXEL, 'image/png', 'a.png', 'upload') });
check('POST /files с неверным полем -> 400', noField.status === 400, noField);

const noFile = await req('/api/files', { method: 'POST', token, form: new FormData() });
check('POST /files без файла -> 400', noFile.status === 400 && /не передан/i.test(noFile.body?.message ?? ''), noFile);

const notImage = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(Buffer.from('hello'), 'text/plain', 'note.txt'),
});
check('POST /files не картинка -> 400', notImage.status === 400 && /изображения/i.test(notImage.body?.message ?? ''), notImage);

// Лимит мультера общий (как у видео), поэтому картинка > 5 МБ отсекается в контроллере
const tooBigImage = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(Buffer.alloc(MAX_IMAGE_SIZE + 1), 'image/png', 'big.png'),
});
check(
  'POST /files картинка больше 5 МБ -> 400',
  tooBigImage.status === 400 && /5 МБ/.test(tooBigImage.body?.message ?? ''),
  tooBigImage,
);

const uploaded = await req('/api/files', { method: 'POST', token, form: formWith(PNG_PIXEL, 'image/png', 'pixel.png') });
const file = uploaded.body?.file;
check('POST /files картинка -> 201', uploaded.status === 201 && Boolean(file?.id), uploaded);
check('POST /files: url /uploads/*', typeof file?.url === 'string' && file.url.startsWith('/uploads/'), file);
check('POST /files: mimeType и size', file?.mimeType === 'image/png' && file?.size === PNG_PIXEL.length, file);

const stat = await req(file.url);
check('GET /uploads/<файл> -> 200 image/png', stat.status === 200 && String(stat.contentType).includes('image/png'), stat);

const stored = file?.id ? await prisma.file.findUnique({ where: { id: file.id } }) : null;
check('файл записан в БД с uploadedBy', Boolean(stored?.uploadedBy) && stored?.path === file?.url, stored);

// Видео для фрагмента «Видео»: тот же эндпоинт, лимит 200 МБ, сохраняем с расширением .mp4
const MP4_STUB = Buffer.from('fake-mp4-bytes');
const uploadedVideo = await req('/api/files', { method: 'POST', token, form: formWith(MP4_STUB, 'video/mp4', 'clip.mp4') });
const video = uploadedVideo.body?.file;
check('POST /files видео -> 201', uploadedVideo.status === 201 && Boolean(video?.id), uploadedVideo);
check(
  'POST /files видео: url .mp4, mimeType и size',
  video?.mimeType === 'video/mp4' && /\.mp4$/.test(video?.url ?? '') && video?.size === MP4_STUB.length,
  video,
);

const videoStat = video?.url ? await req(video.url) : { status: 0, contentType: null };
check(
  'GET /uploads/<видео> -> 200 video/mp4',
  videoStat.status === 200 && String(videoStat.contentType).includes('video/mp4'),
  videoStat,
);

const removedVideo = video?.id ? await req(`/api/files/${video.id}`, { method: 'DELETE', token }) : { status: 0 };
check('DELETE /files/:id видео -> 200', removedVideo.status === 200 && removedVideo.body?.ok === true, removedVideo);

// Аудио (ТЗ «Аудио», п. 10.1): тот же эндпоинт, свой лимит 200 МБ, проверка
// расширения и сигнатуры файла, канонический MIME для mp3.
const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1021, 7)]);

const notAudio = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(AUDIO_BYTES, 'text/plain', 'record.mp3'),
});
check(
  'POST /files аудио с чужим MIME -> 400',
  notAudio.status === 400 && /аудио/i.test(notAudio.body?.message ?? ''),
  notAudio,
);

const wrongExt = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(AUDIO_BYTES, 'audio/mpeg', 'record.wav'),
});
check(
  'POST /files mp3 с расширением .wav -> 400',
  wrongExt.status === 400 && /не поддерживается/i.test(wrongExt.body?.message ?? ''),
  wrongExt,
);

const uploadsBeforeFake = fs.existsSync(UPLOADS_DIR) ? fs.readdirSync(UPLOADS_DIR).sort() : [];
const fakeAudio = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0)]), 'audio/mpeg', 'fake.mp3'),
});
check(
  'POST /files exe под видом .mp3 -> 400 (сигнатура), uploads чист',
  fakeAudio.status === 400 &&
    /не похож на аудио/i.test(fakeAudio.body?.message ?? '') &&
    JSON.stringify(fs.readdirSync(UPLOADS_DIR).sort()) === JSON.stringify(uploadsBeforeFake),
  fakeAudio,
);

const uploadedAudio = await req('/api/files', {
  method: 'POST',
  token,
  form: formWith(AUDIO_BYTES, 'audio/mp3', 'record.mp3'),
});
const audio = uploadedAudio.body?.file;
check('POST /files аудио (audio/mp3) -> 201', uploadedAudio.status === 201 && Boolean(audio?.id), uploadedAudio);
check(
  'POST /files аудио: canonical mimeType audio/mpeg, .mp3, size',
  audio?.mimeType === 'audio/mpeg' && /\.mp3$/.test(audio?.url ?? '') && audio?.size === AUDIO_BYTES.length,
  audio,
);

const audioStat = audio?.url ? await req(audio.url) : { status: 0, contentType: null };
check(
  'GET /uploads/<аудио> -> 200 audio/mpeg',
  audioStat.status === 200 && String(audioStat.contentType).includes('audio/mpeg'),
  audioStat,
);

const removedAudio = audio?.id ? await req(`/api/files/${audio.id}`, { method: 'DELETE', token }) : { status: 0 };
check(
  'DELETE /files/:id аудио -> 200, файл с диска убран',
  removedAudio.status === 200 &&
    removedAudio.body?.ok === true &&
    !fs.existsSync(path.join(UPLOADS_DIR, path.basename(audio?.url ?? 'x'))),
  removedAudio,
);

// Остальные форматы из белого списка: каждый со своей сигнатурой в первых байтах.
const AUDIO_FORMATS = [
  { mime: 'audio/wav', ext: '.wav', bytes: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(4)]) },
  { mime: 'audio/ogg', ext: '.ogg', bytes: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(12)]) },
  { mime: 'audio/flac', ext: '.flac', bytes: Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(12)]) },
  { mime: 'audio/mp4', ext: '.m4a', bytes: Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(8)]) },
  { mime: 'audio/webm', ext: '.webm', bytes: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(12)]) },
];

for (const format of AUDIO_FORMATS) {
  const response = await req('/api/files', {
    method: 'POST',
    token,
    form: formWith(format.bytes, format.mime, `record${format.ext}`),
  });
  const uploadedFile = response.body?.file;

  check(
    `POST /files аудио ${format.ext} -> 201`,
    response.status === 201 &&
      uploadedFile?.mimeType === format.mime &&
      String(uploadedFile?.url).endsWith(format.ext) &&
      uploadedFile?.size === format.bytes.length,
    response,
  );

  if (uploadedFile?.id) await req(`/api/files/${uploadedFile.id}`, { method: 'DELETE', token });
}

// Превышение 200 МБ: тело льётся потоком, поэтому в памяти держим один мегабайт.
const uploadsBeforeHuge = fs.readdirSync(UPLOADS_DIR).sort();
const audioRowsBeforeHuge = await prisma.file.count({ where: { mimeType: 'audio/mpeg' } });
const hugeAudio = await sendOversizedAudio(token, 200 * 1024 * 1024 + 1024 * 1024);
const extraUploads = fs
  .readdirSync(UPLOADS_DIR)
  .filter((name) => !uploadsBeforeHuge.includes(name));
// Если multer не успел убрать недописанный файл — убираем сами, чтобы не сорить.
for (const name of extraUploads) {
  try {
    fs.unlinkSync(path.join(UPLOADS_DIR, name));
  } catch {
    // уже удалён
  }
}

check(
  'POST /files аудио больше 200 МБ -> 400',
  hugeAudio.status === 400 && /200\s*МБ/.test(hugeAudio.body?.message ?? ''),
  hugeAudio,
);
check(
  'POST /files аудио больше 200 МБ: запись не создана, uploads чист',
  (await prisma.file.count({ where: { mimeType: 'audio/mpeg' } })) === audioRowsBeforeHuge &&
    extraUploads.length === 0,
  { extraUploads, audioRowsBeforeHuge },
);


// Читателю загрузка запрещена
const readerLogin = 'files-smoke-reader';
await prisma.user.deleteMany({ where: { login: readerLogin } });
await prisma.user.create({
  data: { login: readerLogin, passwordHash: await bcrypt.hash('reader123', 10), role: 'reader' },
});
const readerToken = (await req('/api/auth/login', { method: 'POST', body: { login: readerLogin, password: 'reader123' } })).body?.token;
const forbidden = await req('/api/files', { method: 'POST', token: readerToken, form: formWith(PNG_PIXEL, 'image/png', 'pixel.png') });
check('POST /files читателем -> 403', forbidden.status === 403, forbidden);

// Читатель не может загрузить и аудио (отдельно от картинки: у аудио свой лимит и белый список).
const uploadsBeforeReaderAudio = fs.readdirSync(UPLOADS_DIR).sort();
const audioRowsBeforeReader = await prisma.file.count({ where: { mimeType: 'audio/mpeg' } });
const forbiddenAudio = await req('/api/files', {
  method: 'POST',
  token: readerToken,
  form: formWith(AUDIO_BYTES, 'audio/mpeg', 'record.mp3'),
});
check('POST /files аудио читателем -> 403', forbiddenAudio.status === 403, forbiddenAudio);
check(
  'POST /files аудио читателем: файл и запись не созданы',
  fs.readdirSync(UPLOADS_DIR).filter((name) => !uploadsBeforeReaderAudio.includes(name)).length === 0 &&
    (await prisma.file.count({ where: { mimeType: 'audio/mpeg' } })) === audioRowsBeforeReader,
  { uploadsBeforeReaderAudio },
);

const removed = await req(`/api/files/${file?.id}`, { method: 'DELETE', token });
check('DELETE /files/:id -> 200', removed.status === 200 && removed.body?.ok === true, removed);

const afterDelete = await req(file.url);
check('GET удалённого файла -> 404', afterDelete.status === 404, afterDelete.status);
check('запись File удалена', (await prisma.file.findUnique({ where: { id: file.id } })) === null);
check('файл удалён с диска', !fs.existsSync(path.join(UPLOADS_DIR, path.basename(file.url))));

const auditRows = await prisma.auditLog.findMany({ where: { entity: 'File', createdAt: { gte: startedAt } } });
check(
  'audit: File create и delete',
  auditRows.some((row) => row.action === 'create') && auditRows.some((row) => row.action === 'delete'),
  auditRows,
);

// ===== очистка =====
await prisma.auditLog.deleteMany({ where: { entity: 'File', createdAt: { gte: startedAt } } });
await prisma.user.deleteMany({ where: { login: readerLogin } });

const failed = checks.filter((item) => !item.ok);
const outPath = path.join(os.tmpdir(), 'smoke-files-result.json');
fs.writeFileSync(outPath, JSON.stringify({ passed: checks.length - failed.length, total: checks.length, checks }, null, 2), 'utf8');

console.log(`smoke-files: ${checks.length - failed.length}/${checks.length} passed`);
for (const item of failed) {
  console.log(`FAIL  ${item.name} — ${JSON.stringify(item.details)}`);
}

server.close();
await prisma.$disconnect();
process.exitCode = failed.length ? 1 : 0;
