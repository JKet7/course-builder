import { useRef, useState } from 'react';
import EditorField, { EditorActions } from './EditorField.jsx';
import AudioBubble from '../AudioBubble.jsx';
import Icon from '../../ui/Icon.jsx';
import { MAX_AUDIO_SIZE, uploadAudio, validateAudioFile } from '../../../api/files.js';
import { AUDIO_ALIGNS, AUDIO_TITLE_LIMIT, normalizeContentData } from '../../../utils/helpers.js';
import {
  AUDIO_EXTENSIONS,
  audioMimeForUrl,
  formatAudioDuration,
  isAudioSource,
  isLargeAudioFile,
} from '../../../utils/audio.js';

/**
 * Редактор аудио: загрузка файла (drag&drop или выбор), прямая ссылка на
 * аудиофайл, подпись и выравнивание (этап 6 ТЗ «Аудио»).
 *
 * Отличия от видео:
 * - встраиваемых плееров у аудио нет: только свой файл (/uploads/…) или
 *   прямой http(s)-адрес с аудио-расширением (isAudioSource);
 * - сервер строго требует url (normalizeAudio → 400), поэтому черновик без
 *   ссылки в onChange не уходит: он остаётся в форме, пока автор не загрузит
 *   файл или не вставит ссылку (п. 6.5 ТЗ);
 * - длительность приходит из метаданных записи (AudioBubble → onDuration) и
 *   сохраняется в data.duration с шагом 0.1 с; до метаданных — 0 и «--:--»;
 * - «Убрать» нет: пустой url сервер не принимает, поэтому запись убирают
 *   удалением фрагмента целиком.
 */
export default function AudioEditor({ content, onChange }) {
  const [data, setData] = useState(() => normalizeContentData('audio', content.data));
  const dataRef = useRef(data);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState(null);
  const [largeFile, setLargeFile] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  const url = String(data.url ?? '').trim();
  // Ссылка есть, но это не /uploads/… и не прямой аудиофайл — показываем
  // ошибку под полем и НЕ рисуем плеер по заведомо битому адресу.
  const urlInvalid = Boolean(url) && !isAudioSource(url);
  const hasAudio = Boolean(url) && !urlInvalid;

  /** Новые данные: в форму сразу, на сервер — только если есть годная ссылка. */
  const update = (patch) => {
    const next = { ...dataRef.current, ...patch };
    dataRef.current = next;
    setData(next);

    if (isAudioSource(next.url)) onChange(next);
  };

  const handleFile = async (file) => {
    if (!file || uploading) return;

    // Формат и размер проверяем до отправки (п. 6.2 ТЗ): 200 МБ зря не гоним.
    const validationError = validateAudioFile(file);
    if (validationError) {
      setUploadError(validationError);
      setLargeFile(false);
      return;
    }

    setUploadError(null);
    setLargeFile(isLargeAudioFile(file));
    setProgress(0);
    setUploading(true);

    const result = await uploadAudio(file, (percent) => setProgress(percent));
    setUploading(false);
    setProgress(0);

    if (!result.ok) {
      setUploadError(result.message);
      setLargeFile(false);
      return;
    }

    // Старый файл не удаляем (п. 6.6 ТЗ): на него могут ссылаться другие фрагменты.
    update({
      url: result.file.url,
      fileId: result.file.id ?? null,
      mimeType: result.file.mimeType || audioMimeForUrl(result.file.url),
      size: Number(result.file.size) || Number(file.size) || 0,
      duration: 0,
    });
    setLargeFile(false);
  };

  const handleUrlChange = (value) => {
    // Внешняя ссылка: fileId: null, size: 0, mimeType по расширению (п. 6.6 ТЗ).
    // Длительность относилась к прежней записи — её снова дадут метаданные.
    update({
      url: value,
      fileId: null,
      size: 0,
      mimeType: audioMimeForUrl(value),
      duration: 0,
    });
  };

  /** Длительность из метаданных плеера → data.duration (п. 6.4 ТЗ). */
  const handleDuration = (seconds) => {
    const total = Number(seconds);
    if (!Number.isFinite(total) || total <= 0) return;

    // Шаг 0.1 с, как на сервере: то же значение не запускает лишнее сохранение.
    const rounded = Math.round(total * 10) / 10;
    if (Math.abs(rounded - (Number(dataRef.current.duration) || 0)) < 0.05) return;

    update({ duration: rounded });
  };

  const pickFile = () => inputRef.current?.click();

  return (
    <div className="content-editor-form">
      <input
        ref={inputRef}
        type="file"
        accept={AUDIO_EXTENSIONS.join(',')}
        className="visually-hidden"
        tabIndex={-1}
        onChange={(event) => {
          handleFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      <div
        className={['audio-dropzone', dragging ? 'is-dragging' : '', hasAudio ? 'has-file' : ''].filter(Boolean).join(' ')}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragging(false);
          handleFile(event.dataTransfer?.files?.[0]);
        }}
      >
        {hasAudio ? (
          <>
            <AudioBubble data={data} onDuration={handleDuration} />
            <EditorActions>
              <button type="button" className="btn btn--secondary btn--sm" onClick={pickFile} disabled={uploading}>
                <Icon name={uploading ? 'loader' : 'upload'} size={14} className={uploading ? 'icon--spin' : undefined} />
                {uploading ? 'Загружаем…' : 'Заменить аудио'}
              </button>
              <span className="content-field__hint">
                Чтобы убрать аудио, удалите фрагмент целиком — корзина в шапке карточки
              </span>
            </EditorActions>
          </>
        ) : (
          <button type="button" className="audio-dropzone__btn" onClick={pickFile} disabled={uploading}>
            <Icon name={uploading ? 'loader' : 'headphones'} size={22} className={uploading ? 'icon--spin' : undefined} />
            <span>{uploading ? 'Загружаем аудио…' : 'Перетащите аудиофайл сюда или нажмите, чтобы выбрать'}</span>
            <span className="content-field__hint">
              MP3, WAV, M4A, AAC, OGG, Opus, FLAC, WebM — до {MAX_AUDIO_SIZE / (1024 * 1024)} МБ
            </span>
          </button>
        )}
      </div>

      {uploading && (
        <div className="audio-upload" role="status">
          <div className="audio-upload__track">
            <div className="audio-upload__bar" style={{ width: `${progress}%` }} />
          </div>
          <span className="audio-upload__label">Загрузка… {progress}%</span>
        </div>
      )}

      {uploading && largeFile && (
        <p className="content-field__hint">Загрузка может занять время — файл больше 50 МБ</p>
      )}

      {uploadError && <p className="content-field__error">{uploadError}</p>}

      <EditorField
        label="Ссылка на аудиофайл"
        hint="Прямой адрес файла: https://…/запись.mp3. Встраиваемые плееры (YouTube, SoundCloud) не поддерживаются"
        error={urlInvalid ? 'Нужна прямая ссылка на аудиофайл' : null}
      >
        <input
          className="input input--sm"
          type="url"
          value={data.url}
          placeholder="https://example.com/audio.mp3"
          onChange={(event) => handleUrlChange(event.target.value)}
        />
      </EditorField>

      <EditorField
        label="Подпись"
        hint={`Название записи в плеере и в печати. Не длиннее ${AUDIO_TITLE_LIMIT} символов`}
      >
        <input
          className="input input--sm"
          type="text"
          value={data.title}
          maxLength={AUDIO_TITLE_LIMIT}
          placeholder="Например: Вводный инструктаж"
          onChange={(event) => update({ title: event.target.value })}
        />
      </EditorField>

      <EditorField
        label="Выравнивание в колонке"
        hint="Ширина колонки — в шапке карточки: 33, 50, 66 или 100 %. Плеер занимает всю колонку, выравнивание прижимает его внутри неё"
      >
        <select
          className="tool-select tool-select--sm"
          value={data.align}
          onChange={(event) => update({ align: event.target.value })}
        >
          {AUDIO_ALIGNS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </EditorField>

      <p className="content-field__hint">
        Длительность записи: {formatAudioDuration(data.duration)} — берётся из метаданных и сохраняется вместе с
        фрагментом; до метаданных показывается «--:--»
      </p>
    </div>
  );
}
