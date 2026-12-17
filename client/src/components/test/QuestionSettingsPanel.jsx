import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import { getQuestionTypeLabel, QUESTION_TYPES } from '../../utils/helpers.js';
import {
  BRANCH_QUESTION_TYPES,
  optionTargetBadge,
  optionTargetValue,
  targetChoices,
} from '../../utils/testEditor.js';

/**
 * Правая панель настроек вопроса (Context Panel) режима редактора.
 * Выезжает поверх списка при выборе карточки: тип, группа (в линейном
 * режиме), переходы вариантов в режиме ветвления и действия
 * «Дублировать» / «Удалить».
 */
export default function QuestionSettingsPanel({
  question,
  draft,
  groups = [],
  blockQuestions = [],
  settings = {},
  onTypeChange,
  onGroupChange,
  onTargetChange,
  onDuplicate,
  onDelete,
  onClose,
}) {
  const branching = Boolean(settings.branching);
  const withOptions = draft.type === 'single' || draft.type === 'multiple';
  const options = withOptions ? draft.options : [];
  // В ветвлении маршрут задают только варианты ответа — остальные типы скрыты.
  const typeChoices = branching
    ? QUESTION_TYPES.filter((item) => BRANCH_QUESTION_TYPES.includes(item.type))
    : QUESTION_TYPES;
  const currentTypeHidden = !typeChoices.some((item) => item.type === draft.type);

  const choices = targetChoices(blockQuestions, question.id);
  const knownIds = new Set(choices.map((choice) => choice.id));

  // Вопрос могли удалить: такой переход показываем как «следующий по порядку».
  const targetValue = (option) => {
    const value = optionTargetValue(option);
    if (value.startsWith('question:') && !knownIds.has(value.slice('question:'.length))) return 'next';
    return value;
  };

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

      {branching ? (
        withOptions ? (
          <div className="question-settings__branch">
            <span className="content-field__label">Логика перехода</span>
            <p className="question-settings__hint">
              Куда ведёт читателя каждый вариант ответа.
              {draft.type === 'multiple' &&
                ' Если выбрано несколько вариантов, маршрут задаёт первый выбранный по порядку.'}
            </p>

            <ul className="branch-list">
              {options.map((option, index) => {
                const badge = optionTargetBadge(option, blockQuestions);

                return (
                  <li className="branch-row" key={index}>
                    <span className="branch-row__head">
                      <span className="branch-row__text" title={option.text}>
                        {option.text.trim() || `Вариант ${index + 1}`}
                      </span>
                      {badge && <span className="branch-row__badge">{badge}</span>}
                    </span>

                    <select
                      className="tool-select"
                      aria-label={`Переход для варианта ${index + 1}`}
                      value={targetValue(option)}
                      onChange={(event) => onTargetChange(index, event.target.value)}
                    >
                      <option value="next">Следующий по порядку</option>
                      <option value="finish">Завершить (итог)</option>
                      {choices.map((choice) => (
                        <option key={choice.id} value={`question:${choice.id}`}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                  </li>
                );
              })}
            </ul>

            {choices.length === 0 && (
              <p className="question-settings__hint">
                В блоке пока нет других вопросов — вариант может вести только к итогу.
              </p>
            )}
          </div>
        ) : (
          <p className="question-settings__hint">
            В режиме ветвления доступны только вопросы с вариантами ответа: {getQuestionTypeLabel(draft.type)} в
            схеме не участвует.
          </p>
        )
      ) : (
        <p className="question-settings__hint">
          Включите «Режим ветвления» в настройках теста, чтобы задать переходы.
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
