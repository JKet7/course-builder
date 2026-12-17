import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import { getQuestionTypeLabel, QUESTION_TYPES } from '../../utils/helpers.js';
import { BRANCH_QUESTION_TYPES } from '../../utils/testEditor.js';

/**
 * Правая панель настроек вопроса (Context Panel) режима редактора.
 * Выезжает поверх списка при выборе карточки: тип, группа (в линейном
 * режиме) и действия «Дублировать» / «Удалить». Переходы вариантов в
 * ветвлении живут в строках вариантов — дублировать их здесь не нужно.
 */
export default function QuestionSettingsPanel({
  draft,
  groups = [],
  settings = {},
  onTypeChange,
  onGroupChange,
  onDuplicate,
  onDelete,
  onClose,
}) {
  const branching = Boolean(settings.branching);
  const withOptions = draft.type === 'single' || draft.type === 'multiple';
  // В ветвлении маршрут задают только варианты ответа — остальные типы скрыты.
  const typeChoices = branching
    ? QUESTION_TYPES.filter((item) => BRANCH_QUESTION_TYPES.includes(item.type))
    : QUESTION_TYPES;
  const currentTypeHidden = !typeChoices.some((item) => item.type === draft.type);

  return (
    <aside
      className="question-settings"
      aria-label="Настройки вопроса"
      onClick={(event) => event.stopPropagation()}
    >
      <header className="question-settings__head">
        <h2 className="question-settings__title">Настройки вопроса</h2>
        <button type="button" className="icon-btn" aria-label="Закрыть настройки вопроса" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
      </header>

      <label className="content-field">
        <span className="content-field__label">Тип вопроса</span>
        <select className="tool-select" value={draft.type} onChange={(event) => onTypeChange(event.target.value)}>
          {currentTypeHidden && (
            <option value={draft.type} disabled>
              {getQuestionTypeLabel(draft.type)} — недоступно в ветвлении
            </option>
          )}
          {typeChoices.map((item) => (
            <option key={item.type} value={item.type}>
              {item.label}
            </option>
          ))}
        </select>
      </label>

      {!branching && (
        <label className="content-field">
          <span className="content-field__label">Группа</span>
          <select
            className="tool-select"
            value={draft.groupId ?? ''}
            onChange={(event) => onGroupChange(event.target.value || null)}
          >
            <option value="">Без группы</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {branching && !withOptions && (
        <p className="question-settings__hint">
          В режиме ветвления доступны только вопросы с вариантами ответа: {getQuestionTypeLabel(draft.type)} в
          схеме не участвует.
        </p>
      )}

      <div className="question-settings__actions">
        <Button variant="secondary" size="sm" onClick={onDuplicate}>
          <Icon name="copy" size={15} />
          Дублировать
        </Button>
        <Button variant="ghost" size="sm" onClick={onDelete}>
          <Icon name="trash" size={15} />
          Удалить
        </Button>
      </div>
    </aside>
  );
}
