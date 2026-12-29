import { useId, useState } from 'react';
import { useBlockStore } from '../../store/blockStore.js';
import { useSectionStore } from '../../store/sectionStore.js';
import { BLOCK_TYPES, getBlockContentLabel, getBlockIcon, getBlockTypeLabel } from '../../utils/helpers.js';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';
import { Input, Textarea } from '../ui/Input.jsx';
import Modal from '../ui/Modal.jsx';

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 4000;

const TYPE_HINTS = {
  theory: 'Слайды: текст, картинки, видео, таблицы',
  test: 'Вопросы: один/несколько ответов, соответствие, карточки',
  glossary: 'Термины и определения с поиском',
};

// Те же ограничения, что в server/src/routes/blockRoutes.js.
// Обложки у блока нет (ТЗ «Разделы», п. 2.2): она переехала на раздел,
// у блока остаётся название и краткое описание.
function validateBlock(values) {
  const errors = {};
  const title = values.title.trim();

  if (!BLOCK_TYPES.includes(values.type)) errors.type = 'Тип: выберите тип блока';

  if (!title) errors.title = 'Название: обязательное поле';
  else if (title.length > TITLE_MAX) errors.title = `Название: не длиннее ${TITLE_MAX} символов`;

  if (values.description.length > DESCRIPTION_MAX) {
    errors.description = `Описание: не длиннее ${DESCRIPTION_MAX} символов`;
  }

  return errors;
}

/** Выбор типа блока — три плитки вместо выпадающего списка. */
function TypePicker({ value, onChange, disabled, error }) {
  return (
    <div className="field">
      <span className="field__label" id="block-type-label">
        Тип блока
      </span>

      <div className="type-picker" role="radiogroup" aria-labelledby="block-type-label">
        {BLOCK_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={value === type}
            className={['type-picker__option', value === type ? 'is-active' : ''].filter(Boolean).join(' ')}
            onClick={() => !disabled && onChange(type)}
            disabled={disabled}
          >
            <Icon name={getBlockIcon(type)} size={18} />
            <span className="type-picker__name">{getBlockTypeLabel(type)}</span>
            <span className="type-picker__hint">{TYPE_HINTS[type]}</span>
          </button>
        ))}
      </div>

      {error ? <span className="field__error">{error}</span> : null}
    </div>
  );
}

/**
 * Создание и настройка блока: тип, название и краткое описание.
 * Обложки у блока нет (ТЗ «Разделы», п. 2.2) — она переехала на раздел,
 * поэтому поле обложки и coverImage в payload не отправляются.
 * courseId — обязателен при создании, block — при редактировании.
 * sectionId — раздел, в котором создаётся блок (кнопка «Добавить блок»
 * в раскрытом разделе); без него блок попадает в конец курса, то есть
 * в служебный раздел «Без раздела» (его создаёт сервер).
 * initialType — тип, выбранный в меню «Добавить блок» до открытия окна.
 */
export default function BlockSettingsModal({
  courseId,
  sectionId = null,
  initialType = null,
  block = null,
  onClose,
}) {
  const isEdit = Boolean(block?.id);
  const formId = useId();

  const addBlock = useBlockStore((state) => state.addBlock);
  const updateBlock = useBlockStore((state) => state.updateBlock);

  const [values, setValues] = useState({
    type: BLOCK_TYPES.includes(initialType) ? initialType : block?.type ?? 'theory',
    title: block?.title ?? '',
    description: block?.description ?? '',
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Тип можно менять, только пока внутри нет контента (то же правило на сервере)
  const typeLocked = isEdit && (block?.contentCount ?? 0) > 0;

  const handleChange = (name) => (event) => {
    const { value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setFieldErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
    setFormError(null);
  };

  const handleTypeChange = (type) => {
    setValues((prev) => ({ ...prev, type }));
    setFieldErrors((prev) => (prev.type ? { ...prev, type: undefined } : prev));
    setFormError(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;

    const localErrors = validateBlock(values);
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    const payload = {
      type: values.type,
      title: values.title.trim(),
      description: values.description.trim(),
    };

    setSubmitting(true);
    setFormError(null);

    const result = isEdit
      ? await updateBlock(block.id, payload)
      : await addBlock({ ...payload, courseId, ...(sectionId ? { sectionId } : {}) });
    setSubmitting(false);

    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      setFormError(result.message);
      return;
    }

    // Блок без раздела сервер кладёт в служебный «Без раздела» и создаёт его
    // при необходимости: подтягиваем разделы, иначе новый блок не появится
    // в аккордеоне, а счётчики разделов останутся прежними.
    if (!isEdit) {
      const { sections, fetchSections } = useSectionStore.getState();
      if (courseId && !sections.some((section) => section.id === result.block?.sectionId)) {
        fetchSections(courseId);
      }
    }

    onClose();
  };

  return (
    <Modal
      title={isEdit ? 'Настройки блока' : 'Новый блок'}
      subtitle={
        isEdit
          ? 'Название и описание можно менять в любой момент'
          : sectionId
            ? 'Блок появится в конце раздела'
            : 'Блок появится в конце курса'
      }
      size="lg"
      onClose={submitting ? undefined : onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Отмена
          </Button>
          <Button type="submit" form={formId} disabled={submitting}>
            {submitting ? (
              <Icon name="loader" size={16} className="icon--spin" />
            ) : (
              <Icon name="save" size={16} />
            )}
            {isEdit ? 'Сохранить' : 'Создать блок'}
          </Button>
        </>
      }
    >
      <form id={formId} className="form" onSubmit={handleSubmit} noValidate>
        <TypePicker
          value={values.type}
          onChange={handleTypeChange}
          disabled={typeLocked}
          error={fieldErrors.type}
        />

        {typeLocked && (
          <p className="field__hint">Тип нельзя изменить: внутри блока уже есть контент.</p>
        )}

        <Input
          label="Название"
          value={values.title}
          onChange={handleChange('title')}
          error={fieldErrors.title}
          maxLength={TITLE_MAX}
          placeholder="Например, Введение в технику безопасности"
          required
        />

        <Textarea
          label="Описание"
          rows={2}
          value={values.description}
          onChange={handleChange('description')}
          error={fieldErrors.description}
          hint={`${values.description.length} из ${DESCRIPTION_MAX} символов`}
          maxLength={DESCRIPTION_MAX}
          placeholder="Пара предложений о блоке (необязательно)"
        />

        {formError && (
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} />
            <span className="alert__text">{formError}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}

/** Удаление блока с подтверждением (контент внутри удаляется каскадом). */
export function BlockDeleteModal({ block, onClose }) {
  const deleteBlock = useBlockStore((state) => state.deleteBlock);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleConfirm = async () => {
    if (submitting) return;

    setSubmitting(true);
    setError(null);
    const result = await deleteBlock(block.id);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    onClose();
  };

  const contentCount = block.contentCount ?? 0;

  return (
    <ConfirmModal
      title="Удалить блок?"
      confirmLabel="Удалить блок"
      loading={submitting}
      error={error}
      onConfirm={handleConfirm}
      onCancel={onClose}
      message={
        <>
          <p className="modal__text">
            Блок «{block.title}» будет удалён без возможности восстановления.
          </p>
          {contentCount > 0 && (
            <p className="modal__text modal__text--muted">
              Вместе с блоком удалится всё его содержимое:{' '}
              {contentCount} {getBlockContentLabel(block.type, contentCount)}.
            </p>
          )}
        </>
      }
    />
  );
}

