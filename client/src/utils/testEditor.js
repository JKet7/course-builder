/**
 * Чистые помощники режима редактора теста: схема ветвления (переходы
 * вариантов на вопросы блока), перетаскивание и подписи переходов.
 *
 * Без React — их проверяет scripts/render-check.mjs.
 */

/**
 * Типы вопросов, доступные в режиме ветвления: маршрут задают варианты
 * ответа, поэтому «Сопоставление» и «Карточка» в ветвлении не участвуют.
 */
export const BRANCH_QUESTION_TYPES = ['single', 'multiple'];

/** Допустимые действия перехода (совпадает с BRANCH_ACTIONS сервера). */
export const TARGET_TYPES = ['next', 'finish'];

/** Вопросы в порядке показа: по order (как карточки редактора). */
const byOrder = (questions) => [...(questions ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/**
 * Значение для выпадающего списка «Куда ведёт вариант»:
 * 'next' | 'finish' | 'question:<id>'.
 */
export function optionTargetValue(option) {
  if (option?.branchAction === 'finish') return 'finish';
  if (option?.branchNextId) return `question:${option.branchNextId}`;
  return 'next';
}

/** Обратное преобразование значения списка в поля варианта. */
export function parseTargetValue(value) {
  if (value === 'finish') return { branchAction: 'finish', branchNextId: null };

  if (typeof value === 'string' && value.startsWith('question:')) {
    const questionId = value.slice('question:'.length);
    if (questionId) return { branchAction: 'next', branchNextId: questionId };
  }

  return { branchAction: 'next', branchNextId: null };
}

/** Новый набор вариантов, где у указанного варианта сменён переход. */
export function setOptionTarget(options, index, value) {
  const target = parseTargetValue(value);
  return (options ?? []).map((option, optionIndex) =>
    optionIndex === index ? { ...option, ...target } : option,
  );
}

/**
 * Итог варианта (ветвление): Tiptap JSON. Меняется отдельно от перехода,
 * чтобы текст не терялся при переключении варианта на «Следующий».
 */
export function setOptionFinishComment(options, index, doc) {
  return (options ?? []).map((option, optionIndex) =>
    optionIndex === index ? { ...option, finishComment: doc ?? null } : option,
  );
}

/**
 * Значение селектора перехода для списка: переход на удалённый вопрос
 * показываем как «следующий по порядку», чтобы список не врал.
 */
export function optionTargetChoice(option, questions = [], selfId = null) {
  const value = optionTargetValue(option);
  if (!value.startsWith('question:')) return value;

  const id = value.slice('question:'.length);
  const known = (questions ?? []).some((question) => question.id === id && question.id !== selfId);
  return known ? value : 'next';
}

/**
 * Переходы, ведущие на удалённый вопрос или на сам вопрос, становятся
 * «следующий по порядку». Иначе автосохранение упало бы с ошибкой валидации.
 * `questions` — вопросы этого блока, `selfId` — сам вопрос.
 */
export function sanitizeTargets(options, questions = [], selfId = null) {
  const known = new Set((questions ?? []).map((question) => question.id).filter((id) => id !== selfId));

  return (options ?? []).map((option) => {
    if (option?.branchAction === 'finish') {
      return { ...option, branchAction: 'finish', branchNextId: null };
    }

    if (option?.branchNextId && known.has(option.branchNextId)) {
      return { ...option, branchAction: 'next', branchNextId: option.branchNextId };
    }

    return { ...option, branchAction: 'next', branchNextId: null };
  });
}

/**
 * Новый порядок после перетаскивания: dragId встаёт на место targetId.
 * null — перетаскивать нечего (нет id или позиция не изменилась).
 */
export function dragReorder(ids, dragId, targetId) {
  const list = Array.isArray(ids) ? ids : [];
  const from = list.indexOf(dragId);
  const to = list.indexOf(targetId);

  if (from === -1 || to === -1 || from === to) return null;

  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, dragId);
  return next;
}

/**
 * Новый порядок элементов по списку id (варианты ответа, пары, вопросы):
 * копия списка, где элементы идут в порядке orderedIds.
 * null — наборы id не совпадают (элемент успели удалить или добавить в
 * другом окне), id повторяются или переставлять нечего: такую перестановку
 * отправлять нельзя.
 */
export function reorderById(items, orderedIds) {
  const list = items ?? [];
  const ids = orderedIds ?? [];

  if (!list.length || list.length !== ids.length || new Set(ids).size !== ids.length) return null;

  const byId = new Map(list.map((item) => [item.id, item]));
  const next = ids.map((id) => byId.get(id));

  return next.every(Boolean) ? next : null;
}

/**
 * Перестановка списка по индексам: элемент from встаёт на место to, остальные
 * сдвигаются, «дыр» не остаётся. Копия списка (исходный не меняется); null —
 * индексы вне списка или двигать некуда.
 */
export function moveItem(items, from, to) {
  const list = Array.isArray(items) ? items : [];

  if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return null;

  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

/**
 * Слот вставки по курсору: место между строками (0 — перед первой,
 * items.length — после последней). Курсор в верхней половине строки — слот
 * перед ней, в нижней — после: так индикатор не прыгает при движении.
 * null — координат нет.
 */
export function dropSlotAt(clientY, rect, index) {
  if (!Number.isFinite(clientY) || !rect || !Number.isFinite(rect.top)) return null;
  if (!Number.isInteger(index) || index < 0) return null;

  const height = Number.isFinite(rect.height) ? rect.height : 0;
  return clientY < rect.top + height / 2 ? index : index + 1;
}

/** Индекс строки после броска в слот slot (см. moveToSlot). */
export function slotToIndex(source, slot) {
  return slot > source ? slot - 1 : slot;
}

/**
 * Новый порядок строк, если строку source бросить в слот slot.
 * null — слот совпадает с текущим местом строки (переставлять нечего) или
 * индексы вне списка.
 */
export function moveToSlot(items, source, slot) {
  const count = Array.isArray(items) ? items.length : 0;
  if (!Number.isInteger(source) || !Number.isInteger(slot)) return null;
  if (slot < 0 || slot > count) return null;

  return moveItem(items, source, slotToIndex(source, slot));
}

/**
 * Где рисовать линию-индикатор вставки: строка и сторона ('before' | 'after').
 * null — индикатора нет: строку не тащим или слот совпадает с её текущим
 * местом (бросить некуда).
 */
export function dropIndicator(count, source, slot) {
  if (!Number.isInteger(count) || count <= 0) return null;
  if (!Number.isInteger(source) || !Number.isInteger(slot)) return null;
  if (source < 0 || source >= count || slot < 0 || slot > count) return null;
  if (slot === source || slot === source + 1) return null;

  return slot >= count ? { index: count - 1, place: 'after' } : { index: slot, place: 'before' };
}

/** Короткий текст вопроса для списка переходов и предупреждений. */
export function shortQuestionText(question, limit = 60) {
  const data = question?.data ?? {};
  const raw = question?.type === 'card' ? data.front || data.back : data.text;
  const line = String(raw ?? '').split(/\r?\n/)[0].trim();

  if (!line) return 'Вопрос без текста';
  return line.length > limit ? `${line.slice(0, limit)}…` : line;
}

/**
 * Пункты списка «Куда ведёт вариант»: вопросы этого блока, кроме самого
 * вопроса. Номер — позиция вопроса в блоке (как «Вопрос N» в редакторе).
 * Возвращает [{ id, number, label }].
 */
export function targetChoices(questions = [], selfId = null) {
  return byOrder(questions)
    .map((question, index) => ({ question, number: index + 1 }))
    .filter((item) => item.question.id !== selfId)
    .map((item) => ({
      id: item.question.id,
      number: item.number,
      label: `Вопрос ${item.number}: ${shortQuestionText(item.question)}`,
    }));
}

/**
 * Короткая подпись перехода рядом с вариантом: «→ Вопрос N» или «→ Итог».
 * null — у варианта обычный переход «следующий по порядку».
 */
export function optionTargetBadge(option, questions = []) {
  if (option?.branchAction === 'finish') return '→ Итог';
  if (!option?.branchNextId) return null;

  const index = byOrder(questions).findIndex((question) => question.id === option.branchNextId);
  return index >= 0 ? `→ Вопрос ${index + 1}` : null;
}

/**
 * Вопросы блока, несовместимые с ветвлением: у «Сопоставления» и «Карточки»
 * нет вариантов ответа, а значит и переходов. Возвращает [{ question, number }].
 */
export function incompatibleBranchQuestions(questions = []) {
  return byOrder(questions)
    .map((question, index) => ({ question, number: index + 1 }))
    .filter((item) => !BRANCH_QUESTION_TYPES.includes(item.question.type));
}
