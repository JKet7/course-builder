import { useEffect, useId, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import Menu from '../ui/Menu.jsx';
import TiptapEditor from '../editor/TiptapEditor.jsx';
import QuestionSettingsPanel from './QuestionSettingsPanel.jsx';
import useAutoSave, { SAVE_STATUS_LABELS } from '../content/useAutoSave.js';
import { uploadImage } from '../../api/files.js';
import { getQuestionType, getQuestionTypeLabel, QUESTION_LIMITS } from '../../utils/helpers.js';
import { toDraft, toPayload, validateDraft } from '../../utils/testDraft.js';
import {
  dropIndicator,
  dropSlotAt,
  moveItem,
  moveToSlot,
  optionTargetBadge,
  optionTargetChoice,
  sanitizeTargets,
  setOptionFinishComment,
  setOptionTarget,
  slotToIndex,
  targetChoices,
} from '../../utils/testEditor.js';

const emptyOption = (isCorrect = false) => ({
  text: '',
  isCorrect,
  branchAction: 'next',
  branchNextId: null,
  finishComment: null,
});
const emptyPair = () => ({ left: '', right: '' });

/*
 * Карточка перетаскивается целиком, как фрагменты в «Теории» и карточки
 * в «Памятке»: отдельной ручки нет. Но поля ввода, кнопки и Tiptap —
 * не место для перетаскивания: dragstart из них отменяем, иначе нельзя
 * ни выделить текст, ни перетащить пару внутри вопроса. Строки вариантов
 * и пар (`.option-row`, `.pair-row`) и сами списки (`.option-list`,
 * `.pair-list`) — свой жест указателем, поэтому с них карточка не тянется
 * никогда: иначе промах мимо строки (например, в промежуток между ними)
 * тащил бы весь вопрос и срывал перестановку.
 */
const DRAG_BLOCKERS =
  'input, textarea, select, button, a, [contenteditable="true"], .question-settings, .option-row, .pair-row, .option-list, .pair-list';

/*
 * Зона строк: строка и список, в котором она лежит. Родной drag карточки
 * отсюда не начинается никогда — даже если браузер всё же решит его начать
 * (например, из выделенного в поле текста), перехватываем dragstart на
 * документе: призрак карточки не мелькнёт, а жест строки не умрёт от
 * pointercancel.
 */
const ROW_ZONE = '.option-row, .pair-row, .option-list, .pair-list';

/*
 * Строку варианта или пары тянут указателем за любое место строки, включая
 * поля ввода, отметку верного и корзину: ручки-грипа нет. Жест не начинают
 * только элементы, которым клик нужен целиком — селект перехода, меню «⋮»,
 * поле итога (Tiptap) и ссылки. Короткий клик без сдвига по отметке и корзине
 * по-прежнему делает своё: переключает верный вариант и удаляет строку.
 */
const ROW_DRAG_BLOCKERS = 'select, a, .menu, .option-row__finish, [contenteditable="true"]';

/*
 * Текстовые поля строки: в них движение вбок — это выделение текста, а не
 * перестановка, поэтому из них строку тянут только вверх или вниз.
 */
const ROW_TEXT_FIELDS = 'input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), textarea';

/** Сдвиг указателя (px), после которого нажатие на строку становится перетаскиванием. */
const DRAG_START_PX = 5;

/** Тач: сколько держать палец, чтобы строка «взялась» (до этого палец листает список). */
const LONG_PRESS_MS = 350;

/** Тач: сдвиг пальца до «взятия» — это уже прокрутка, жест отменяется. */
const LONG_PRESS_MOVE = 10;

/** Насколько выше первой и ниже последней строки список ещё ловит слот 0 / count. */
const ROW_DROP_EDGE = 28;

/** Клик, которым закончилось перетаскивание, гасим не дольше этого (мс). */
const CLICK_SUPPRESS_MS = 300;

/** Сторона карточки «Карточка»: текст и картинка (передняя или задняя). */
function CardSide({ label, text, image, placeholder, onChange, onError }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const pickFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploading(true);
    const result = await uploadImage(file);
    setUploading(false);

    if (!result.ok) {
      onError?.(result.message);
      return;
    }

    onError?.(null);
    onChange({ image: result.file.url });
  };

  return (
    <div className="card-side">
      <div className="card-side__head">
        <span className="card-side__label">{label}</span>

        <span className="card-side__actions">
          <input ref={fileRef} type="file" accept="image/*" className="visually-hidden" onChange={pickFile} />

          <Button variant="ghost" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
            <Icon name="image" size={14} />
            {uploading ? 'Загружаем…' : image ? 'Заменить картинку' : 'Картинка'}
          </Button>

          {image && (
            <Button variant="ghost" size="sm" onClick={() => onChange({ image: '' })}>
              <Icon name="x" size={14} />
              Убрать
            </Button>
          )}
        </span>
      </div>

      <textarea
        className="input"
        rows={2}
        value={text}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => onChange({ text: event.target.value })}
      />

      {image && <img className="card-side__image" src={image} alt={label} />}
    </div>
  );
}

/**
 * Строка варианта ответа: ручки-грипа нет, строка тянется указателем за любое
 * место — вверх или вниз (движение вбок в поле ввода остаётся выделением
 * текста). В линейном тесте слева отметка верного (радио — один, чекбокс —
 * несколько) и текст, в режиме ветвления отметки верного нет, зато справа от
 * текста стоит селектор перехода (перед корзиной). Если вариант ведёт в «Итог»,
 * под строкой раскрывается поле итога, который увидит читатель (тот же Tiptap
 * блока, панель инструментов общая). Линия-индикатор (is-drop-before /
 * is-drop-after) показывает, куда строка встанет. С клавиатуры строка в фокусе
 * (Tab) берётся пробелом или Enter, стрелки её двигают, Esc отменяет.
 */
function OptionRow({
  option,
  index,
  type,
  branching = false,
  choices = [],
  blockQuestions = [],
  selfId = null,
  isDragging = false,
  isGrabbed = false,
  dropBefore = false,
  dropAfter = false,
  hintId,
  rowRef,
  onRowPointerDown,
  onRowKeyDown,
  onChange,
  onTargetChange,
  onFinishCommentChange,
  onRemove,
}) {
  const badge = branching ? optionTargetBadge(option, blockQuestions) : null;
  const finishing = branching && option.branchAction === 'finish';

  return (
    <li
      className={[
        'option-row',
        isDragging ? 'is-dragging' : '',
        isGrabbed ? 'is-grabbed' : '',
        dropBefore ? 'is-drop-before' : '',
        dropAfter ? 'is-drop-after' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={rowRef}
      tabIndex={0}
      aria-describedby={hintId}
      onPointerDown={onRowPointerDown}
      onKeyDown={onRowKeyDown}
    >
      <div className="option-row__line">
        {/* В ветвлении верных вариантов нет: отметка правильности скрыта. */}
        {!branching && (
          <label className="option-row__mark">
            <input
              type={type === 'single' ? 'radio' : 'checkbox'}
              checked={option.isCorrect}
              aria-label={`Вариант ${index + 1} верный`}
              onChange={(event) => onChange({ ...option, isCorrect: event.target.checked })}
            />
          </label>
        )}

        <input
          className="input input--sm option-row__text"
          value={option.text}
          placeholder={`Вариант ${index + 1}`}
          onChange={(event) => onChange({ ...option, text: event.target.value })}
        />

        {branching && (
          <>
            <select
              className="tool-select option-row__target"
              aria-label={`Переход для варианта ${index + 1}`}
              value={optionTargetChoice(option, blockQuestions, selfId)}
              onChange={(event) => onTargetChange(event.target.value)}
            >
              <option value="next">Следующий по порядку</option>
              <option value="finish">Итог</option>
              {choices.map((choice) => (
                <option key={choice.id} value={`question:${choice.id}`}>
                  {choice.label}
                </option>
              ))}
            </select>

            {badge && <span className="option-row__badge">{badge}</span>}
          </>
        )}

        <button
          type="button"
          className="icon-btn icon-btn--danger"
          aria-label={`Удалить вариант ${index + 1}`}
          onClick={onRemove}
        >
          <Icon name="trash" size={14} />
        </button>
      </div>

      {finishing && (
        <div className="option-row__finish">
          <span className="option-row__finish-label">Итог, который увидит читатель</span>
          <div className="option-row__finish-editor">
            <TiptapEditor
              value={option.finishComment ?? null}
              placeholder="Что увидит читатель, когда путь закончится на этом варианте…"
              onChange={(doc) => onFinishCommentChange(doc)}
            />
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Пара сопоставления: перетаскивается указателем, как строка варианта, — ручки
 * нет; вверх или вниз строку тянут из любого её места, вбок в поле — выделение
 * текста. Обе части пары едут вместе — строка одна; короткий клик по корзине
 * удаляет пару, а со сдвигом строка едет. Место вставки показывает
 * линия-индикатор. С клавиатуры строка в фокусе (Tab) берётся пробелом или
 * Enter, стрелки её двигают, Esc отменяет.
 */
function PairRow({
  pair,
  index,
  isDragging = false,
  isGrabbed = false,
  dropBefore = false,
  dropAfter = false,
  hintId,
  rowRef,
  onRowPointerDown,
  onRowKeyDown,
  onChange,
  onRemove,
}) {
  return (
    <li
      className={[
        'pair-row',
        isDragging ? 'is-dragging' : '',
        isGrabbed ? 'is-grabbed' : '',
        dropBefore ? 'is-drop-before' : '',
        dropAfter ? 'is-drop-after' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={rowRef}
      tabIndex={0}
      aria-describedby={hintId}
      onPointerDown={onRowPointerDown}
      onKeyDown={onRowKeyDown}
    >
      <input
        className="input input--sm"
        value={pair.left}
        placeholder="Понятие"
        aria-label={`Левая часть пары ${index + 1}`}
        onChange={(event) => onChange({ ...pair, left: event.target.value })}
      />

      <Icon name="chevronRight" size={14} className="pair-row__arrow" />

      <input
        className="input input--sm"
        value={pair.right}
        placeholder="Значение"
        aria-label={`Правая часть пары ${index + 1}`}
        onChange={(event) => onChange({ ...pair, right: event.target.value })}
      />

      <button
        type="button"
        className="icon-btn icon-btn--danger"
        aria-label={`Удалить пару ${index + 1}`}
        onClick={onRemove}
      >
        <Icon name="x" size={14} />
      </button>
    </li>
  );
}

/**
 * Карточка вопроса в стиле Google Forms: всегда развёрнута, без слайдов.
 * Тип и группа меняются в правой панели, здесь — текст, варианты, пары,
 * стороны карточки и пояснение на розовом фоне. Изменения уходят
 * автосохранением (700 мс), только если черновик валиден.
 * В режиме ветвления переход варианта выбирается прямо в его строке (справа
 * от текста), а у варианта «Итог» под строкой раскрывается поле итога пути.
 * Там же нет и выбора правильного ответа: варианты только выбирают ветку.
 * `blockQuestions` — вопросы этого блока: по ним строятся пункты перехода.
 *
 * Порядок вариантов и пар меняется перетаскиванием строки указателем (ручки нет:
 * строку тянут за любое место вверх или вниз, вбок в поле ввода — выделение
 * текста) и с клавиатуры: строка в фокусе (Tab) берётся пробелом или Enter, ↑↓
 * двигают, Enter фиксирует, Esc отменяет. В интерфейсе порядок меняется сразу,
 * а сохраняется одним запросом `…/options/reorder` или `…/pairs/reorder`
 * (onReorderOptions / onReorderPairs); при ошибке порядок откатывается.
 */
export default function QuestionCard({
  question,
  index,
  groups = [],
  blockQuestions = [],
  settings = {},
  active = false,
  linked = false,
  dragging = false,
  dropTarget = false,
  onActivate,
  onDeactivate,
  onSave,
  onReorderOptions,
  onReorderPairs,
  onDuplicate,
  onDelete,
  onDragStart,
  onDragEnd,
  onStep,
}) {
  const [draft, setDraft] = useState(() => toDraft(question));
  const [error, setError] = useState(null);
  // Перетаскивание строки: kind — 'options' | 'pairs', source — её индекс,
  // slot — слот вставки между строками (см. dropIndicator) или null.
  const [rowDrag, setRowDrag] = useState(null);
  // Клавиатурное перемещение: строка взята с клавиатуры, origin — где взяли.
  const [rowGrab, setRowGrab] = useState(null);
  const [rowNotice, setRowNotice] = useState('');
  const branching = Boolean(settings.branching);

  // Подсказка о клавиатурном перемещении — одна на список; строки ссылаются на
  // неё через aria-describedby.
  const hintBase = useId();
  const optionsHintId = `${hintBase}-options`;
  const pairsHintId = `${hintBase}-pairs`;

  // Последнее автосохранение: перестановка ждёт его, чтобы не спорить с ним
  // за порядок и за id вариантов (полное сохранение пересоздаёт их).
  const savingRef = useRef(null);
  const { status, queue, flushNow } = useAutoSave((payload) => {
    const task = onSave(question.id, payload);
    savingRef.current = task;
    return task;
  });

  // Панель настроек открывается только шестерёнкой, поэтому клик по карточке
  // больше ничего не делает. Закрываем панель кликом вне её и по Esc — как модалки.
  const deactivateRef = useRef(onDeactivate);
  useEffect(() => {
    deactivateRef.current = onDeactivate;
  });

  useEffect(() => {
    if (!active) return undefined;

    const handlePointerDown = (event) => {
      if (event.target.closest?.('.question-settings, [data-settings-toggle]')) return;
      deactivateRef.current?.();
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') deactivateRef.current?.();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [active]);

  // Тянем карточку за любое свободное место; поля ввода, кнопки и Tiptap
  // перетаскивание не начинают (см. DRAG_BLOCKERS). dragstart приходит на саму
  // карточку (её и тащат), поэтому смотрим, где нажали, а не event.target.
  const handleCardPointerDown = (event) => {
    cardDownRef.current = event.target;
  };

  const startCardDrag = (event) => {
    const down = cardDownRef.current;
    cardDownRef.current = null;

    if (down?.closest?.(DRAG_BLOCKERS)) {
      event.preventDefault();
      return;
    }

    onDragStart?.(event);
  };

  // Группу могли изменить на сервере (например, саму группу удалили).
  const prevGroup = useRef(question.groupId ?? null);
  useEffect(() => {
    const server = question.groupId ?? null;
    if (prevGroup.current === server) return;

    prevGroup.current = server;
    setDraft((current) => ({ ...current, groupId: server }));
  }, [question.groupId]);

  const apply = (patch) => {
    const next = { ...draft, ...patch };
    setDraft(next);

    const check = validateDraft(next, { branching });
    if (!check.ok) {
      setError(check.message);
      return;
    }

    setError(null);
    queue(toPayload({ ...next, options: sanitizeTargets(next.options, blockQuestions, question.id) }));
  };

  const changeType = (type) => {
    if (type === draft.type) return;

    const patch = { type };

    if (type === 'card' && draft.type !== 'card') patch.front = draft.text;
    if (type !== 'card' && draft.type === 'card') patch.text = draft.front;

    if ((type === 'single' || type === 'multiple') && draft.options.length < 2) {
      // В ветвлении верного варианта нет — по умолчанию отметку не ставим.
      patch.options = [emptyOption(!branching), emptyOption()];
    }

    if (type === 'match' && draft.pairs.every((pair) => !pair.left && !pair.right)) {
      patch.pairs = [emptyPair(), emptyPair()];
    }

    // «Один ответ»: ровно одна отметка верного. В ветвлении отметок нет.
    if (type === 'single' && !branching) {
      const options = patch.options ?? draft.options;
      const correctIndex = Math.max(0, options.findIndex((option) => option.isCorrect));
      patch.options = options.map((option, optionIndex) => ({ ...option, isCorrect: optionIndex === correctIndex }));
    }

    apply(patch);
  };

  const addOption = () => {
    if (draft.options.length >= QUESTION_LIMITS.options) return;
    apply({ options: [...draft.options, emptyOption()] });
  };

  const removeOption = (optionIndex) => {
    if (draft.options.length <= 2) return;
    apply({ options: draft.options.filter((_, index) => index !== optionIndex) });
  };

  const changeOption = (optionIndex, value) => {
    const options = draft.options.map((item, index) => (index === optionIndex ? value : item));

    apply({
      options:
        draft.type === 'single' && !branching && value.isCorrect
          ? options.map((item, index) => ({ ...item, isCorrect: index === optionIndex }))
          : options,
    });
  };

  const addPair = () => {
    if (draft.pairs.length >= QUESTION_LIMITS.pairs) return;
    apply({ pairs: [...draft.pairs, emptyPair()] });
  };

  const removePair = (pairIndex) => {
    if (draft.pairs.length <= 2) return;
    apply({ pairs: draft.pairs.filter((_, index) => index !== pairIndex) });
  };

  // Порядок строк вариантов ('options') и пар ('pairs') — общий механизм:
  // перетаскивание и клавиатура меняют черновик сразу, а сохраняется порядок
  // одним запросом …/reorder (не полным автосохранением карточки).
  const rowsOf = (kind) => (kind === 'options' ? draft.options : draft.pairs);
  const setRows = (kind, items) => setDraft((current) => ({ ...current, [kind]: items }));

  /**
   * Сохранение нового порядка. Сначала дожидаемся автосохранения: полное
   * сохранение отправляет прежний порядок и пересоздаёт варианты и пары
   * с новыми id, поэтому перестановка должна уйти после него. Ошибка — строки
   * возвращаются на прежние места и под карточкой появляется сообщение.
   */
  const commitOrder = async (kind, from, to) => {
    try {
      await flushNow();
      await savingRef.current;
    } catch {
      // Ошибку сохранения текста показывает статус карточки.
    }

    const result =
      kind === 'options'
        ? await onReorderOptions?.(question.id, from, to)
        : await onReorderPairs?.(question.id, from, to);

    if (!result || result.ok !== false) return;

    setDraft((current) => ({ ...current, [kind]: moveItem(current[kind], to, from) ?? current[kind] }));
    setError('Не удалось сохранить порядок. Попробуйте ещё раз');
  };

  // Строки вопроса — по индексам: по ним жест ищет место вставки, а клавиатура
  // возвращает фокус на взятую строку.
  const rowRefs = useRef({ options: [], pairs: [] });

  // Перетаскивание карточки — родное (HTML5 drag & drop), а строки тянутся
  // жестом указателем. Пока кнопка нажата на строке, родной drag карточки
  // выключен: иначе Chromium на первом же сдвиге мыши начинает тащить карточку
  // (dragstart приходит на неё, а не на строку), шлёт pointercancel — и жест
  // строки умирает, не начавшись. Заодно карточка не «уезжает» вместо
  // выделения текста, когда в поле ведут мышь вбок.
  const cardRef = useRef(null);
  // Где именно нажали на карточку: dragstart приходит на саму карточку, поэтому
  // по event.target поле ввода или кнопку не узнать — запоминаем нажатие.
  const cardDownRef = useRef(null);

  // Перетаскивание указателем: drag — что тянем (kind, source — индекс строки)
  // и слот вставки между строками (линия-индикатор) или null. Строка тянется
  // за любое место, ручки-грипа нет.
  const dragRef = useRef(null);
  const setDrag = (value) => {
    dragRef.current = value;
    setRowDrag(value);
  };

  // Нажатие на строку ещё не перетаскивание: запоминаем точку и ждём сдвига
  // (мышь — 5 px, тач — долгое нажатие). Взятие из долгого нажатия ставит
  // эффект жеста ниже, поэтому begin лежит в ref.
  const gestureRef = useRef(null);
  const beginRef = useRef(null);
  // Клик, которым закончилось перетаскивание, не должен отмечать верный
  // вариант и ставить курсор в поле, которое строка только что «отпустила».
  const suppressClickRef = useRef(false);
  // Свежие функции и черновик для слушателей документа (ставятся один раз).
  const dragApiRef = useRef({});
  useEffect(() => {
    dragApiRef.current = { rowsOf, setRows, commitOrder, setDrag, setError, setRowGrab, setRowNotice };
  });
  // Жест строки: слушатели на документе, потому что во время перетаскивания
  // указатель уходит и за пределы строки, и за список.
  useEffect(() => {
    /** Родной drag карточки: выключен, пока кнопка нажата на строке. */
    const setCardDrag = (enabled) => {
      if (cardRef.current) cardRef.current.draggable = enabled;
    };

    /**
     * Слот вставки под курсором: строку под курсором делят пополам (верх —
     * «до», низ — «после»), промежуток между строками — «перед следующей».
     * Выше списка и ниже него (например, над другим вопросом) места для
     * вставки нет: индикатор не показываем, бросок ничего не делает.
     */
    const slotAt = (kind, y) => {
      const rows = (rowRefs.current[kind] ?? []).filter(Boolean);
      const rects = rows.map((row) => row.getBoundingClientRect?.());
      if (!rects.length || rects.some((rect) => !rect)) return null;

      const first = rects[0];
      const last = rects[rects.length - 1];
      if (y < first.top - ROW_DROP_EDGE || y > last.bottom + ROW_DROP_EDGE) return null;

      for (let index = 0; index < rects.length; index += 1) {
        if (y <= rects[index].bottom) return dropSlotAt(y, rects[index], index);
      }

      return rects.length;
    };

    // Призрак строки: пока строку ведут, за указателем едет её копия — видно,
    // что именно переставляется. Сама строка остаётся на месте и подсвечена
    // акцентом (is-dragging), а призрак живёт в body и событий не ловит.
    let ghost = null;

    const removeGhost = () => {
      ghost?.remove?.();
      ghost = null;
    };

    const placeGhost = (x, y) => {
      if (!ghost) return;
      ghost.style.left = `${x}px`;
      ghost.style.top = `${y}px`;
    };

    /** Текст призрака: у варианта — его текст, у пары — обе части через стрелку. */
    const makeGhost = (kind, index) => {
      const item = dragApiRef.current.rowsOf(kind)?.[index];
      const text =
        kind === 'options'
          ? item?.text || `Вариант ${index + 1}`
          : `${item?.left || 'Понятие'} → ${item?.right || 'Значение'}`;

      const node = document.createElement('div');
      node.className = 'row-drag-ghost';
      node.setAttribute('aria-hidden', 'true');
      node.textContent = text;
      document.body.appendChild(node);
      return node;
    };

    /** Строка «взялась»: гасим выделение в поле и показываем перетаскивание. */
    const begin = (gesture) => {
      const api = dragApiRef.current;
      gesture.active = true;
      if (gesture.timer) {
        clearTimeout(gesture.timer);
        gesture.timer = null;
      }

      // Выделение, начатое этим же нажатием, на время перетаскивания гасим:
      // иначе текст строки «поедет» выделенным вместе с указателем.
      window.getSelection?.()?.removeAllRanges?.();

      const field = gesture.field;
      if (field) {
        // Из поля строку тянут вверх или вниз: выделение текста, начатое этим
        // же нажатием, больше не нужно — иначе оно «поедет» вместе со строкой.
        try {
          const caret = field.selectionEnd ?? 0;
          field.setSelectionRange?.(caret, caret);
        } catch {
          // Поля без выделения (file и подобные) — не наше дело.
        }
        field.blur?.();
      }

      // Ввод текста на время перетаскивания заблокирован: фокус снимаем с
      // любого поля карточки, даже если строку взяли за пустое место, а
      // каретка осталась в другом варианте.
      const activeElement = document.activeElement;
      if (
        activeElement &&
        activeElement !== document.body &&
        cardRef.current?.contains?.(activeElement)
      ) {
        activeElement.blur?.();
      }

      api.setRowGrab(null);
      api.setDrag({ kind: gesture.kind, source: gesture.index, slot: null });

      // Призрак строки встаёт под указатель сразу, ещё до первого движения.
      removeGhost();
      ghost = makeGhost(gesture.kind, gesture.index);
      placeGhost(gesture.lastX, gesture.lastY);
    };

    /** Отпустили (или отменили) строку: перетаскивание фиксирует новый порядок. */
    const finish = (commit) => {
      const gesture = gestureRef.current;
      if (!gesture) return;
      if (gesture.timer) clearTimeout(gesture.timer);
      gestureRef.current = null;

      const api = dragApiRef.current;
      const drag = dragRef.current;
      removeGhost();
      api.setDrag(null);
      if (!gesture.active) return;

      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, CLICK_SUPPRESS_MS);

      if (!commit || !drag || drag.kind !== gesture.kind || drag.slot == null) return;

      const next = moveToSlot(api.rowsOf(drag.kind), drag.source, drag.slot);
      if (!next) return;

      const to = slotToIndex(drag.source, drag.slot);
      api.setRows(drag.kind, next);
      api.setError(null);
      api.setRowNotice(`Перемещено на позицию ${to + 1}`);
      api.commitOrder(drag.kind, drag.source, to);
    };

    const handleMove = (event) => {
      const gesture = gestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;

      // Где указатель сейчас: призрак встаёт туда же, даже когда место вставки
      // не изменилось.
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;

      const dx = Math.abs(event.clientX - gesture.startX);
      const dy = Math.abs(event.clientY - gesture.startY);

      if (!gesture.active) {
        if (gesture.touch) {
          // До долгого нажатия палец листает список — не перехватываем.
          if (dx > LONG_PRESS_MOVE || dy > LONG_PRESS_MOVE) finish(false);
          return;
        }

        if (gesture.field) {
          // Поле ввода: вбок — выделение текста, вверх или вниз — строка.
          // Жест не бросаем насовсем: рука часто уходит наискосок, и если
          // вертикаль пересилила (или сравнялась), строка всё равно поедет —
          // выделение, начатое этим нажатием, погасит begin. Чистое движение
          // вбок остаётся выделением текста.
          if (dy >= DRAG_START_PX && dy >= dx) begin(gesture);
          return;
        }

        if (dx < DRAG_START_PX && dy < DRAG_START_PX) return;
        begin(gesture);
        return;
      }

      // Строку ведут: гасим прокрутку и выделение, ищем место вставки.
      event.preventDefault();
      placeGhost(event.clientX, event.clientY);
      const slot = slotAt(gesture.kind, event.clientY);
      const drag = dragRef.current;
      if (!drag || drag.slot === slot) return;

      dragApiRef.current.setDrag({ ...drag, slot });
    };

    const handleUp = (event) => {
      // Кнопку отпустили — карточку снова можно таскать за свободные места.
      // Возвращаем drag сразу, даже если жест уже отменён (Esc, сдвиг вбок в
      // поле): до отпускания кнопки карточка не должна уезжать.
      setCardDrag(true);

      const gesture = gestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;

      // pointercancel — жест прерван (например, телефон начал прокрутку).
      finish(event.type !== 'pointercancel');
    };

    const handleKey = (event) => {
      if (event.key === 'Escape' && gestureRef.current?.active) finish(false);
    };

    // Окно потеряло фокус (указатель ушёл из браузера) — бросок отменяем.
    const handleBlur = () => {
      setCardDrag(true);
      finish(false);
    };

    // Тач: пока строка «взята», палец не листает страницу. До взятия
    // (долгое нажатие) и после отпускания прокрутка остаётся обычной.
    const handleTouchMove = (event) => {
      if (gestureRef.current?.active && event.cancelable) event.preventDefault();
    };

    /**
     * Родной drag из строки (или её поля) гасим на перехвате: даже если
     * браузер всё же начнёт тащить карточку, её призрак не мелькнёт и жест
     * строки не умрёт от pointercancel. За шапку и свободные места карточка
     * тянется как обычно — там event.target вне ROW_ZONE.
     */
    const handleDragStart = (event) => {
      if (event.target?.closest?.(ROW_ZONE)) event.preventDefault();
    };

    beginRef.current = begin;

    document.addEventListener('dragstart', handleDragStart, true);
    document.addEventListener('pointermove', handleMove, { passive: false });
    document.addEventListener('pointerup', handleUp);
    document.addEventListener('pointercancel', handleUp);
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    document.addEventListener('keydown', handleKey);
    window.addEventListener('blur', handleBlur);

    return () => {
      document.removeEventListener('dragstart', handleDragStart, true);
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.removeEventListener('pointercancel', handleUp);
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('blur', handleBlur);
      if (gestureRef.current?.timer) clearTimeout(gestureRef.current.timer);
      gestureRef.current = null;
      beginRef.current = null;
      removeGhost();
      setCardDrag(true);
    };
  }, []);

  // Клик, которым закончилось перетаскивание, гасим на перехвате: строка
  // получает его первой, и без этого нажатие на отметку переключило бы
  // верный вариант, а нажатие на текст — поставило курсор в поле.
  useEffect(() => {
    const handleClick = (event) => {
      if (!suppressClickRef.current) return;

      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    };

    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, []);

  // Пока строку ведут, курсор на всё время перетаскивания — grabbing (класс на
  // body перебивает курсоры полей ввода и кнопок внутри строки), а текст в
  // интерфейсе не выделяется.
  const rowDragging = Boolean(rowDrag);
  useEffect(() => {
    if (!rowDragging) return undefined;

    const { body } = document;
    body.classList.add('row-dragging');

    return () => body.classList.remove('row-dragging');
  }, [rowDragging]);

  /**
   * Нажатие на строку: запоминаем точку и ждём сдвига (см. жест выше). Жест
   * не начинается из селекта перехода, меню «⋮» и поля итога — им клик нужен
   * целиком (ROW_DRAG_BLOCKERS). Поля ввода, отметка верного и корзина жест
   * начинают: без сдвига клик по ним делает своё (каретка, отметка, удаление),
   * со сдвигом — строка едет.
   */
  const rowPointerDown = (kind, index) => (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target?.closest?.(ROW_DRAG_BLOCKERS)) return;

    // Новое нажатие на строку значит, что прежнее уже отпущено (иначе его
    // pointerup давно бы всё закрыл): таймер долгого нажатия прежнего жеста
    // гасим, чтобы он не «взял» строку задним числом.
    if (gestureRef.current?.timer) clearTimeout(gestureRef.current.timer);

    const touch = event.pointerType !== 'mouse';
    const gesture = {
      kind,
      index,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      touch,
      field: event.target?.closest?.(ROW_TEXT_FIELDS) ?? null,
      active: false,
      timer: null,
    };

    // Тач: строку берут долгим нажатием, до него палец прокручивает список.
    if (touch) {
      gesture.timer = setTimeout(() => {
        if (gestureRef.current === gesture) beginRef.current?.(gesture);
      }, LONG_PRESS_MS);
    }

    gestureRef.current = gesture;
    // Пока кнопка нажата на строке, карточка не тянется сама (см. cardRef).
    if (cardRef.current) cardRef.current.draggable = false;
    setDrag(null);
    setRowGrab(null);
  };

  // Строки нарисованы по индексам, поэтому после шага фокус возвращаем на взятую
  // строку по её новому месту — иначе он остался бы на прежней позиции.
  useEffect(() => {
    if (!rowGrab) return;

    const row = rowRefs.current[rowGrab.kind]?.[rowGrab.index];
    if (row && document.activeElement !== row) row.focus();
  }, [rowGrab]);

  const takeRow = (kind, index) => {
    setDrag(null);
    setRowGrab({ kind, index, origin: index });
    setRowNotice('Строка взята: стрелки вверх и вниз — переместить, Enter — зафиксировать, Esc — отменить');
  };

  /** Фиксация (commit) или отмена строки, взятой с клавиатуры. */
  const finishGrab = (kind, index, commit) => {
    const grab = rowGrab;
    if (!grab || grab.kind !== kind) return;

    setRowGrab(null);
    setRowNotice('');

    if (!commit) {
      if (grab.origin !== index) {
        setDraft((current) => ({
          ...current,
          [kind]: moveItem(current[kind], index, grab.origin) ?? current[kind],
        }));
      }
      return;
    }

    if (grab.origin === index) return;

    setRowNotice(`Перемещено на позицию ${index + 1}`);
    commitOrder(kind, grab.origin, index);
  };

  const rowKeys = (kind, index) => (event) => {
    // Клавиши в полях, селекте и кнопке удаления — не про порядок строк.
    if (event.target !== event.currentTarget) return;

    const grabbed = rowGrab?.kind === kind && rowGrab.index === index;

    if (!grabbed) {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      takeRow(kind, index);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishGrab(kind, index, false);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      finishGrab(kind, index, true);
      return;
    }

    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;

    event.preventDefault();
    event.stopPropagation();

    const items = rowsOf(kind);
    const next = moveItem(items, rowGrab.index, rowGrab.index + step);
    if (!next) return;

    setRows(kind, next);
    setError(null);
    setRowNotice(`Позиция ${rowGrab.index + step + 1} из ${items.length}`);
    setRowGrab({ ...rowGrab, index: rowGrab.index + step });
  };

  /**
   * «Дублировать» из меню «⋮»: сначала дожидаемся автосохранения (700 мс),
   * иначе копия получила бы старый текст. Ошибка сохранения — не дублируем.
   */
  const handleDuplicate = async () => {
    const saved = await flushNow();

    if (saved && saved.ok === false) {
      setError('Не удалось сохранить вопрос — копия не создана');
      return;
    }

    setError(null);
    onDuplicate?.();
  };

  const meta = getQuestionType(draft.type);
  // Пункты селектора перехода: вопросы этого блока, кроме самого вопроса.
  const choices = branching ? targetChoices(blockQuestions, question.id) : [];
  const cardClass = [
    'question-card',
    active ? 'is-active' : '',
    dragging ? 'is-dragging' : '',
    dropTarget ? 'is-drop-target' : '',
    linked ? 'is-link-target' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      className={cardClass}
      data-question-id={question.id}
      aria-label={`Вопрос ${index + 1}`}
      ref={cardRef}
      draggable
      onPointerDown={handleCardPointerDown}
      onDragStart={startCardDrag}
      onDragEnd={onDragEnd}
    >
      <header className="question-card__head">
        <span className="question-card__index">{index + 1}</span>

        <span className="question-card__badge">
          <Icon name={meta.icon} size={14} />
          {getQuestionTypeLabel(draft.type)}
        </span>

        {question.group && <span className="question-card__group">{question.group.name}</span>}

        <span className="question-card__spacer" />

        <span className={`content-editor__status content-editor__status--${status}`} role="status">
          {SAVE_STATUS_LABELS[status]}
        </span>

        <button
          type="button"
          className={`icon-btn question-card__settings${active ? ' is-active' : ''}`}
          data-settings-toggle
          aria-label={`Настройки вопроса ${index + 1}`}
          aria-expanded={active}
          title="Настройки вопроса"
          onClick={(event) => {
            event.stopPropagation();
            if (active) onDeactivate?.();
            else onActivate?.();
          }}
        >
          <Icon name="settings" size={15} />
        </button>

        <Menu
          label={`Действия с вопросом ${index + 1}`}
          items={[
            onDuplicate && {
              key: 'duplicate',
              label: 'Дублировать',
              icon: 'copy',
              onClick: handleDuplicate,
            },
            onDelete && {
              key: 'delete',
              label: 'Удалить',
              icon: 'trash',
              variant: 'danger',
              onClick: () => onDelete?.(),
            },
          ]}
        />
      </header>

      <div className="question-card__body">
        {draft.type === 'card' ? (
          <div className="question-card__sides">
            <CardSide
              label="Передняя сторона"
              text={draft.front}
              image={draft.frontImage}
              placeholder="Понятие или вопрос"
              onError={setError}
              onChange={(patch) =>
                apply(patch.image !== undefined ? { frontImage: patch.image } : { front: patch.text })
              }
            />

            <CardSide
              label="Задняя сторона"
              text={draft.back}
              image={draft.backImage}
              placeholder="Ответ"
              onError={setError}
              onChange={(patch) =>
                apply(patch.image !== undefined ? { backImage: patch.image } : { back: patch.text })
              }
            />
          </div>
        ) : (
          <label className="content-field">
            <span className="content-field__label">Вопрос</span>
            <textarea
              className="input question-card__question"
              rows={2}
              value={draft.text}
              placeholder="Сформулируйте вопрос"
              onChange={(event) => apply({ text: event.target.value })}
            />
          </label>
        )}

        {(draft.type === 'single' || draft.type === 'multiple') && (
          <div className="content-field">
            <span className="content-field__label">
              {/* В ветвлении верного варианта нет — подписи «(один верный)» тоже. */}
              {branching
                ? 'Варианты ответа'
                : `Варианты ответа ${draft.type === 'single' ? '(один верный)' : '(несколько верных)'}`}
            </span>

            <ul className="option-list">
              {draft.options.map((option, optionIndex) => {
                const indicator =
                  rowDrag?.kind === 'options'
                    ? dropIndicator(draft.options.length, rowDrag.source, rowDrag.slot)
                    : null;

                return (
                  <OptionRow
                    key={optionIndex}
                    option={option}
                    index={optionIndex}
                    type={draft.type}
                    branching={branching}
                    choices={choices}
                    blockQuestions={blockQuestions}
                    selfId={question.id}
                    isDragging={rowDrag?.kind === 'options' && rowDrag.source === optionIndex}
                    isGrabbed={rowGrab?.kind === 'options' && rowGrab.index === optionIndex}
                    dropBefore={indicator?.index === optionIndex && indicator.place === 'before'}
                    dropAfter={indicator?.index === optionIndex && indicator.place === 'after'}
                    hintId={optionsHintId}
                    rowRef={(node) => {
                      rowRefs.current.options[optionIndex] = node;
                    }}
                    onRowPointerDown={rowPointerDown('options', optionIndex)}
                    onRowKeyDown={rowKeys('options', optionIndex)}
                    onChange={(value) => changeOption(optionIndex, value)}
                    onTargetChange={(value) =>
                      apply({ options: setOptionTarget(draft.options, optionIndex, value) })
                    }
                    onFinishCommentChange={(doc) =>
                      apply({ options: setOptionFinishComment(draft.options, optionIndex, doc) })
                    }
                    onRemove={() => removeOption(optionIndex)}
                  />
                );
              })}
            </ul>

            {/* Как двигать строку с клавиатуры — для программ чтения с экрана. */}
            <p id={optionsHintId} className="visually-hidden">
              Строка в фокусе: пробел или Enter — взять её, стрелки вверх и вниз — двигать, Enter — зафиксировать, Esc — отменить.
            </p>

            {branching && draft.type === 'multiple' && (
              <p className="option-hint">При нескольких ответах переход берётся по первому выбранному варианту.</p>
            )}

            {branching && choices.length === 0 && (
              <p className="option-hint">В блоке пока нет других вопросов — вариант может вести только к итогу.</p>
            )}

            <div className="option-controls">
              <Button
                variant="ghost"
                size="sm"
                onClick={addOption}
                disabled={draft.options.length >= QUESTION_LIMITS.options}
              >
                <Icon name="plus" size={14} />
                Добавить вариант
              </Button>

              <span className="option-controls__count">
                {draft.options.length} из {QUESTION_LIMITS.options}
              </span>
            </div>
          </div>
        )}

        {draft.type === 'match' && (
          <div className="content-field">
            <span className="content-field__label">Пары для сопоставления — порядок задаёт правильный ответ</span>

            <ul className="pair-list">
              {draft.pairs.map((pair, pairIndex) => {
                const indicator =
                  rowDrag?.kind === 'pairs'
                    ? dropIndicator(draft.pairs.length, rowDrag.source, rowDrag.slot)
                    : null;

                return (
                  <PairRow
                    key={pairIndex}
                    pair={pair}
                    index={pairIndex}
                    isDragging={rowDrag?.kind === 'pairs' && rowDrag.source === pairIndex}
                    isGrabbed={rowGrab?.kind === 'pairs' && rowGrab.index === pairIndex}
                    dropBefore={indicator?.index === pairIndex && indicator.place === 'before'}
                    dropAfter={indicator?.index === pairIndex && indicator.place === 'after'}
                    hintId={pairsHintId}
                    rowRef={(node) => {
                      rowRefs.current.pairs[pairIndex] = node;
                    }}
                    onRowPointerDown={rowPointerDown('pairs', pairIndex)}
                    onRowKeyDown={rowKeys('pairs', pairIndex)}
                    onChange={(value) =>
                      apply({ pairs: draft.pairs.map((item, index) => (index === pairIndex ? value : item)) })
                    }
                    onRemove={() => removePair(pairIndex)}
                  />
                );
              })}
            </ul>

            {/* Как двигать строку с клавиатуры — для программ чтения с экрана. */}
            <p id={pairsHintId} className="visually-hidden">
              Строка в фокусе: пробел или Enter — взять её, стрелки вверх и вниз — двигать, Enter — зафиксировать, Esc — отменить.
            </p>

            <div className="option-controls">
              <Button
                variant="ghost"
                size="sm"
                onClick={addPair}
                disabled={draft.pairs.length >= QUESTION_LIMITS.pairs}
              >
                <Icon name="plus" size={14} />
                Добавить пару
              </Button>

              <span className="option-controls__count">
                {draft.pairs.length} из {QUESTION_LIMITS.pairs}
              </span>
            </div>
          </div>
        )}

        {draft.type !== 'card' && (
          <div className="question-card__explanation">
            <span className="question-card__label">Объяснение</span>
            <div className="question-card__tiptap">
              <TiptapEditor
                value={draft.explanation}
                placeholder="Пояснение к ответу…"
                onChange={(doc) => apply({ explanation: doc })}
              />
            </div>
          </div>
        )}

        {error && (
          <p className="content-field__error" role="alert">
            {error}
          </p>
        )}

        {/* Что произошло с порядком строк — для программ чтения с экрана. */}
        <span className="visually-hidden" role="status" aria-live="polite">
          {rowNotice}
        </span>
      </div>

      {active && (
        <QuestionSettingsPanel
          draft={draft}
          groups={groups}
          settings={settings}
          onTypeChange={changeType}
          onGroupChange={(groupId) => apply({ groupId })}
          onClose={onDeactivate}
        />
      )}
    </article>
  );
}


