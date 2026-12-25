import { useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import { Input } from '../ui/Input.jsx';
import RecentColors from '../ui/RecentColors.jsx';
import ColorField from './ColorField.jsx';
import ThemePreview from './ThemePreview.jsx';
import {
  PALETTE_SIZE,
  THEME_FIELDS,
  THEME_LIMITS,
  validateThemeDraft,
} from '../../utils/themes.js';

/**
 * Форма темы: название, 6 ролей цвета, палитра «Цвета темы» и живой предпросмотр.
 * Клиентская проверка повторяет правила сервера (utils/theme.js).
 *
 * В каждом цветовом поле есть пипетка, а блок «Последние» (общий список
 * приложения) показывается у того поля, которое правят сейчас, — в форме 16
 * цветовых полей, и 16 одинаковых списков на одном экране были бы нечитаемы.
 */
export default function ThemeEditor({
  mode = 'create',
  initial,
  canToggleGlobal = false,
  saving = false,
  serverErrors = null,
  onSubmit,
  onCancel,
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [colors, setColors] = useState(initial?.colors ?? {});
  const [isGlobal, setIsGlobal] = useState(Boolean(initial?.isGlobal) && canToggleGlobal);
  const [errors, setErrors] = useState({});
  // Цветовое поле, которое правят сейчас: по умолчанию — первая роль («Акцент»)
  const [activeField, setActiveField] = useState(THEME_FIELDS[0]?.key ?? '');

  const fieldErrors = { ...(serverErrors ?? {}), ...errors };
  const palette = Array.isArray(colors.themeColors) ? colors.themeColors : [];
  // Номер свотча палитры «Цвета темы», который правят сейчас (-1 — ни один):
  // к нему относится блок «Последние» под палитрой (п. 5 ТЗ, место 9)
  const activePaletteIndex = activeField.startsWith('palette-')
    ? Number(activeField.slice('palette-'.length)) - 1
    : -1;

  // Ошибки сервера, не привязанные к полю (например, лимит личных тем)
  const extraErrors = Object.entries(serverErrors ?? {})
    .filter(([key]) => key !== 'name' && !key.startsWith('colors'))
    .map(([, message]) => message);

  const setColor = (key, value) => setColors((prev) => ({ ...prev, [key]: value }));

  const setPaletteColor = (index, value) =>
    setColors((prev) => ({
      ...prev,
      themeColors: (prev.themeColors ?? []).map((hex, itemIndex) => (itemIndex === index ? value : hex)),
    }));

  const handleSubmit = (event) => {
    event.preventDefault();
    if (saving) return;

    const result = validateThemeDraft({ name, colors });
    setErrors(result.errors);
    if (!result.ok) return;

    onSubmit({
      name: result.name,
      colors: result.colors,
      isGlobal: canToggleGlobal ? isGlobal : false,
    });
  };

  return (
    <form className="theme-editor" onSubmit={handleSubmit} noValidate>
      <div className="theme-editor__head">
        <h2 className="theme-editor__title">
          {mode === 'create' ? 'Новая тема' : `Тема «${initial?.name ?? ''}»`}
        </h2>
        <Button variant="ghost" size="sm" type="button" onClick={onCancel} disabled={saving}>
          <Icon name="x" size={16} />
          Закрыть
        </Button>
      </div>

      <div className="theme-editor__body">
        <div className="theme-editor__fields">
          <Input
            label="Название темы"
            name="theme-name"
            value={name}
            maxLength={THEME_LIMITS.name}
            error={fieldErrors.name}
            hint={`До ${THEME_LIMITS.name} символов`}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />

          <div className="theme-editor__colors">
            {THEME_FIELDS.map((field) => (
              <ColorField
                key={field.key}
                name={field.key}
                label={field.label}
                hint={field.hint}
                value={colors[field.key] ?? ''}
                error={fieldErrors[`colors.${field.key}`]}
                active={activeField === field.key}
                onActivate={() => setActiveField(field.key)}
                onChange={(value) => setColor(field.key, value)}
              />
            ))}
          </div>

          {fieldErrors.colors && (
            <p className="form-error" role="alert">{fieldErrors.colors}</p>
          )}

          {extraErrors.length > 0 && (
            <p className="form-error" role="alert">{extraErrors.join(' ')}</p>
          )}

          <fieldset className="theme-editor__palette">
            <legend className="theme-editor__legend">Палитра «Цвета темы»</legend>
            <p className="theme-editor__hint">
              Эти цвета предлагает тулбар редактора: выделение и цвет текста. Нужно {PALETTE_SIZE} цветов.
            </p>

            <div className="theme-editor__swatches">
              {Array.from({ length: PALETTE_SIZE }, (_, index) => (
                <ColorField
                  key={index}
                  compact
                  name={`palette-${index + 1}`}
                  label={`Цвет ${index + 1}`}
                  value={palette[index] ?? ''}
                  error={fieldErrors[`colors.themeColors.${index}`]}
                  active={activePaletteIndex === index}
                  onActivate={() => setActiveField(`palette-${index + 1}`)}
                  onChange={(value) => setPaletteColor(index, value)}
                />
              ))}
            </div>

            {fieldErrors['colors.themeColors'] && (
              <span className="field__error">{fieldErrors['colors.themeColors']}</span>
            )}

            {/* «Последние» для свотча, который правят сейчас (п. 5 ТЗ, место 9):
                список общий с тулбаром и «Заливкой» */}
            {activePaletteIndex >= 0 && (
              <RecentColors
                className="theme-editor__recent"
                label={`Последние — Цвет ${activePaletteIndex + 1}`}
                ariaLabel={`Последние цвета для поля «Цвет ${activePaletteIndex + 1}»`}
                ariaPrefix={`Цвет ${activePaletteIndex + 1}`}
                activeColor={palette[activePaletteIndex] ?? ''}
                onPick={(hex) => setPaletteColor(activePaletteIndex, hex)}
              />
            )}
          </fieldset>

          {canToggleGlobal && mode === 'create' && (
            <label className="checkbox theme-editor__global">
              <input
                type="checkbox"
                checked={isGlobal}
                onChange={(event) => setIsGlobal(event.target.checked)}
              />
              <span>Глобальная тема — видна всем пользователям</span>
            </label>
          )}
        </div>

        <ThemePreview name={name} colors={colors} />
      </div>

      <div className="theme-editor__actions">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={saving}>
          Отмена
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Icon name="loader" size={16} className="icon--spin" /> : <Icon name="save" size={16} />}
          {mode === 'create' ? 'Создать тему' : 'Сохранить'}
        </Button>
      </div>
    </form>
  );
}
