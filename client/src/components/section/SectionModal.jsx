import { useId, useState } from 'react';
import { useBlockStore } from '../../store/blockStore.js';
import { useSectionStore } from '../../store/sectionStore.js';
import { pluralize } from '../../utils/helpers.js';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import CoverField, { COVER_MAX } from '../ui/CoverField.jsx';
import Icon from '../ui/Icon.jsx';
import { Input, Textarea } from '../ui/Input.jsx';
import Modal from '../ui/Modal.jsx';

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 4000;

// Те же ограничения, что в server/src/routes/sectionRoutes.js
function validateSection(values) {
  const errors = {};
  const title = values.title.trim();
  const cover = values.coverImage.trim();

  if (!title) errors.title = 'Название: обязательное поле';
  else if (title.length > TITLE_MAX) errors.title = `Название: не длиннее ${TITLE_MAX} символов`;

  if (values.description.length > DESCRIPTION_MAX) {
    errors.description = `Описание: не длиннее ${DESCRIPTION_MAX} символов`;
  }

  if (cover.length > COVER_MAX) {
    errors.coverImage = `Обложка: не длиннее ${COVER_MAX} символов`;
  } else if (cover && !/^(https?:\/\/|\/)/i.test(cover)) {
    errors.coverImage = 'Обложка: нужна ссылка http(s):// или путь от корня сайта';
  }

  return errors;
}

/**
 * Создание и правка раздела (ТЗ «Разделы», п. 3.3).
 * courseId — обязателен при создании, section — при редактировании.
 * Обложка необязательна: файл или ссылка, как у блока (api/files.js).
 */
export default function SectionModal({ courseId, section = null, onClose }) {
  const isEdit = Boolean(section?.id);
  const formId = useId();

  const addSection = useSectionStore((state) => state.addSection);
  const updateSection = useSectionStore((state) => state.updateSection);

  const [values, setValues] = useState({
    title: section?.title ?? '',
    description: section?.description ?? '',
    coverImage: section?.coverImage ?? '',
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const handleChange = (name) => (event) => {
    const { value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setFieldErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
    setFormError(null);
  };

  const handleCoverChange = (value) => {
    setValues((prev) => ({ ...prev, coverImage: value }));
    setFieldErrors((prev) => (prev.coverImage ? { ...prev, coverImage: undefined } : prev));
    setFormError(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;

    const localErrors = validateSection(values);
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    const payload = {
      title: values.title.trim(),
      description: values.description.trim(),
      coverImage: values.coverImage.trim(),
    };

    setSubmitting(true);
    setFormError(null);

    const result = isEdit ? await updateSection(section.id, payload) : await addSection(courseId, payload);
    setSubmitting(false);

    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      setFormError(result.message);
      return;
    }

    onClose();
  };

  return (
    <Modal
      title={isEdit ? 'Редактировать раздел' : 'Новый раздел'}
      subtitle={
        isEdit
          ? 'Название, описание и обложку можно менять в любой момент'
          : 'Раздел появится в конце курса'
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
            {isEdit ? 'Сохранить' : 'Создать раздел'}
          </Button>
        </>
      }
    >
      <form id={formId} className="form" onSubmit={handleSubmit} noValidate>
        <Input
          label="Название"
          value={values.title}
          onChange={handleChange('title')}
          error={fieldErrors.title}
          maxLength={TITLE_MAX}
          placeholder="Например, Введение"
          required
        />

        <Textarea
          label="Описание"
          rows={3}
          value={values.description}
          onChange={handleChange('description')}
          error={fieldErrors.description}
          hint={`${values.description.length} из ${DESCRIPTION_MAX} символов`}
          maxLength={DESCRIPTION_MAX}
          placeholder="Коротко о разделе (необязательно)"
        />

        <CoverField
          label="Обложка раздела (файл или ссылка)"
          value={values.coverImage}
          onChange={handleCoverChange}
          error={fieldErrors.coverImage}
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

/**
 * Удаление раздела с подтверждением: сервер удаляет раздел вместе с блоками
 * и всем их содержимым, поэтому в вопросе есть число блоков, а страница курса
 * после успеха перечитывает блоки (каскад прошёл не в клиенте).
 * Служебный «Без раздела» с блоками удалить нельзя — сервер вернёт ошибку,
 * она показывается в этом же окне.
 */
export function SectionDeleteModal({ section, onClose }) {
  const deleteSection = useSectionStore((state) => state.deleteSection);
  const fetchBlocks = useBlockStore((state) => state.fetchBlocks);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  // Свежий список блоков точнее счётчика раздела: блоки могли добавить только что.
  // Пока блоки не загружены (список пуст), берём blocksCount из раздела.
  const loadedBlocks = useBlockStore(
    (state) => state.blocks.filter((block) => block.sectionId === section?.id).length,
  );
  const blocksCount = loadedBlocks > 0 ? loadedBlocks : section?.blocksCount ?? 0;
  const blocksLabel = `${blocksCount} ${pluralize(blocksCount, ['блок', 'блока', 'блоков'])}`;

  const handleConfirm = async () => {
    if (submitting) return;

    setSubmitting(true);
    setError(null);

    const result = await deleteSection(section.id);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    await fetchBlocks(section.courseId);
    onClose();
  };

  return (
    <ConfirmModal
      title={blocksCount > 0 ? `Удалить раздел и ${blocksLabel}?` : 'Удалить раздел?'}
      message={
        <>
          <p className="modal__text">
            Раздел «{section.title}» будет удалён без возможности восстановления.
          </p>
          {blocksCount > 0 && (
            <p className="modal__text">
              Вместе с разделом удалятся {blocksLabel} и всё их содержимое: слайды, вопросы и
              термины.
            </p>
          )}
        </>
      }
      confirmLabel="Удалить раздел"
      loading={submitting}
      error={error}
      onConfirm={handleConfirm}
      onCancel={onClose}
    />
  );
}
