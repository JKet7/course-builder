import { useRef, useState } from 'react';
import { IMAGE_MIME_TYPES, uploadImage } from '../../api/files.js';
import Icon from './Icon.jsx';

/** Лимит длины ссылки на обложку (совпадает с server/src/routes/sectionRoutes.js). */
export const COVER_MAX = 500;

/**
 * Обложка: файл (выбор, drag&drop, вставка из буфера) или ссылка.
 * Файл сразу загружается в /api/files, в форму попадает его адрес.
 *
 * Поле обложки есть только у раздела (ТЗ «Разделы», п. 2.1, 2.2): у блока
 * обложку убрали, она переехала на раздел. Разметка и классы .cover-field
 * остались прежними, подпись задаёт SectionModal.
 */
export default function CoverField({ value, onChange, error, label = 'Фоновая картинка (путь или URL)' }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = async (file) => {
    if (!file || uploading) return;

    setUploading(true);
    setUploadError(null);

    const result = await uploadImage(file);
    setUploading(false);

    if (!result.ok) {
      setUploadError(result.message);
      return;
    }

    onChange(result.file.url);
  };

  /** Вставка картинки из буфера обмена (Ctrl+V на области). */
  const handlePaste = (event) => {
    const item = [...(event.clipboardData?.items ?? [])].find((entry) => entry.type.startsWith('image/'));
    if (!item) return;

    const file = item.getAsFile();
    if (!file) return;

    event.preventDefault();
    handleFile(file);
  };

  return (
    <div className="field">
      <span className="field__label">{label}</span>

      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_MIME_TYPES.join(',')}
        className="visually-hidden"
        tabIndex={-1}
        onChange={(event) => {
          handleFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      <div
        className={['cover-field', dragging ? 'is-dragging' : '', value ? 'has-image' : ''].filter(Boolean).join(' ')}
        tabIndex={0}
        onPaste={handlePaste}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          handleFile(event.dataTransfer?.files?.[0]);
        }}
      >
        {value ? <img className="cover-field__image" src={value} alt="" /> : null}

        <div className="cover-field__row">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            <Icon name={uploading ? 'loader' : 'upload'} size={14} className={uploading ? 'icon--spin' : undefined} />
            {uploading ? 'Загружаем…' : value ? 'Заменить файл' : 'Выбрать файл'}
          </button>

          {value ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange('')} disabled={uploading}>
              <Icon name="trash" size={14} />
              Убрать
            </button>
          ) : null}
        </div>

        <span className="field__hint">
          Перетащите файл сюда или вставьте картинку из буфера (Ctrl+V). PNG, JPEG, WebP, GIF — до 5 МБ.
        </span>
      </div>

      <input
        className={error ? 'input input--invalid' : 'input'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={COVER_MAX}
        placeholder="images/cover.png или https://…"
        aria-label="Ссылка на обложку"
      />

      {uploadError && <span className="field__error">{uploadError}</span>}
      {error && <span className="field__error">{error}</span>}
    </div>
  );
}
