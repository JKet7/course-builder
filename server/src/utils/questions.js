import { normalizeDoc } from './tiptap.js';

/** Типы вопросов теста (совпадает с client/src/utils/helpers.js). */
export const QUESTION_TYPES = ['single', 'multiple', 'match', 'card'];

/** Подписи для сообщений об ошибках. */
export const QUESTION_TYPE_LABELS = {
  single: 'Один ответ',
  multiple: 'Несколько ответов',
  match: 'Сопоставление',
  card: 'Карточка',
};

/** Ограничения размеров вопроса. */
export const QUESTION_LIMITS = { options: 12, pairs: 12, text: 2000, cardSide: 4000, sections: 100, sectionTitle: 200 };

/** Допустимые действия перехода у варианта ответа (режим ветвления). */
export const BRANCH_ACTIONS = ['next', 'finish'];

/** Поля TestOption, которые отдаём клиенту. */
const OPTION_SELECT = {
  id: true,
  text: true,
  isCorrect: true,
  order: true,
  branchNextId: true,
  branchAction: true,
  finishComment: true,
};

/** Поля TestSection, которые отдаём клиенту. */
export const SECTION_SELECT = {
  id: true,
  blockId: true,
  title: true,
  result: true,
  order: true,
  _count: { select: { questions: true } },
};

/** Настройки теста по умолчанию (строка TestSettings может ещё не существовать). */
export const DEFAULT_TEST_SETTINGS = {
  shuffleQuestions: false,
  shuffleOptions: false,
  branching: false,
  result: null,
};

/** Поля TestQuestion, которые отдаём клиенту. */
export const QUESTION_SELECT = {
  id: true,
  blockId: true,
  groupId: true,
  sectionId: true,
  type: true,
  data: true,
  explanation: true,
  order: true,
  group: { select: { id: true, name: true } },
  section: { select: { id: true, title: true } },
  options: {
    select: OPTION_SELECT,
    orderBy: { order: 'asc' },
  },
  pairs: {
    select: { id: true, left: true, right: true, order: true },
    orderBy: { order: 'asc' },
  },
};

const trimText = (value) => String(value ?? '').trim();

/**
 * Варианты ответа: от 2 до 12 непустых, у single ровно один верный.
 * В режиме ветвления (`branching: true`) верных вариантов нет — варианты только
 * выбирают переход, поэтому «ровно один верный» / «хотя бы один верный» не
 * проверяется, а `isCorrect` сохраняется как пришёл.
 */
export function normalizeOptions(raw, type, { branching = false } = {}) {
  const list = Array.isArray(raw) ? raw.slice(0, QUESTION_LIMITS.options) : [];
  const options = [];

  for (const [index, item] of list.entries()) {
    const text = trimText(item?.text);
    if (text === '') continue;

    const branchAction = item?.branchAction === 'finish' ? 'finish' : 'next';
    const option = { text, isCorrect: Boolean(item?.isCorrect), branchAction };

    if (branchAction === 'next') {
      const nextId = trimText(item?.branchNextId);
      if (nextId) option.branchNextId = nextId;
      // Индекс вопроса — только для архива курса (см. utils/courseArchive.js).
      if (Number.isInteger(item?.branchNextIndex)) {
        option.branchNextIndex = item.branchNextIndex;
      }
    }

    // Итог варианта (ветвление, Tiptap JSON) храним всегда, даже если вариант
    // сейчас ведёт не в «Завершить»: при возврате итога текст не теряется.
    if (item?.finishComment !== undefined && item?.finishComment !== null && item?.finishComment !== '') {
      const parsed = normalizeDoc(item.finishComment);
      if (!parsed.ok) {
        return { ok: false, message: `Итог варианта ${index + 1}: ${parsed.message}` };
      }
      option.finishComment = parsed.doc;
    }

    options.push(option);
  }

  if (options.length < 2) {
    return { ok: false, message: 'Нужно минимум два непустых варианта ответа' };
  }

  // Ветвление: правильных вариантов нет — их наличие не требуется.
  if (branching) return { ok: true, options };

  const correct = options.filter((option) => option.isCorrect).length;

  if (type === 'single' && correct !== 1) {
    return { ok: false, message: 'Для типа «Один ответ» отметьте ровно один верный вариант' };
  }

  if (type === 'multiple' && correct < 1) {
    return { ok: false, message: 'Для типа «Несколько ответов» отметьте хотя бы один верный вариант' };
  }

  return { ok: true, options };
}

/** Пары для сопоставления: от 2 до 12, обе стороны заполнены. */
export function normalizePairs(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, QUESTION_LIMITS.pairs) : [];
  const pairs = [];

  for (const item of list) {
    const left = trimText(item?.left);
    const right = trimText(item?.right);

    if (!left && !right) continue;
    if (!left || !right) {
      return { ok: false, message: 'В каждой паре должны быть заполнены обе стороны' };
    }

    pairs.push({ left, right });
  }

  if (pairs.length < 2) {
    return { ok: false, message: 'Нужно минимум две пары для сопоставления' };
  }

  return { ok: true, pairs };
}

/**
 * Проверка и нормализация вопроса.
 * payload: { data: { text } | { front, back }, options?, pairs?, explanation? }
 * `branching` — вопрос сохраняется в ветвящемся тесте (правильных вариантов нет).
 * Возвращает { ok: true, type, data, options, pairs, explanation } | { ok: false, message }.
 */
export function normalizeQuestion(type, payload = {}, { branching = false } = {}) {
  if (!QUESTION_TYPES.includes(type)) {
    return { ok: false, message: `Тип вопроса: допустимые значения — ${QUESTION_TYPES.join(', ')}` };
  }

  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) ? payload.data : {};

  let explanation = null;
  if (payload.explanation !== undefined && payload.explanation !== null) {
    const result = normalizeDoc(payload.explanation);
    if (!result.ok) return { ok: false, message: `Пояснение: ${result.message}` };
    explanation = result.doc;
  }

  if (type === 'card') {
    const front = trimText(data.front).slice(0, QUESTION_LIMITS.cardSide);
    const back = trimText(data.back).slice(0, QUESTION_LIMITS.cardSide);
    const frontImage = trimText(data.frontImage).slice(0, 500);
    const backImage = trimText(data.backImage).slice(0, 500);

    if (!front && !back && !frontImage && !backImage) {
      return { ok: false, message: 'Заполните лицевую или обратную сторону карточки' };
    }

    const side = { front, back };
    if (frontImage) side.frontImage = frontImage;
    if (backImage) side.backImage = backImage;

    return { ok: true, type, data: side, options: [], pairs: [], explanation };
  }

  const text = trimText(data.text).slice(0, QUESTION_LIMITS.text);

  if (!text) {
    return { ok: false, message: 'Введите текст вопроса' };
  }

  if (type === 'match') {
    const pairs = normalizePairs(payload.pairs);
    if (!pairs.ok) return pairs;
    return { ok: true, type, data: { text }, options: [], pairs: pairs.pairs, explanation };
  }

  const options = normalizeOptions(payload.options, type, { branching });
  if (!options.ok) return options;

  return { ok: true, type, data: { text }, options: options.options, pairs: [], explanation };
}

/**
 * Нормализация и проверка перехода у вариантов ответа (режим ветвления).
 * `knownIds` — вопросы этого блока, `selfId` — сам вопрос (переход на себя
 * запрещён). Вопрос из чужого блока или удалённый превращается в «следующий
 * по порядку» — битая ссылка не должна ломать схему.
 * Возвращает { ok: true, options } | { ok: false, message }.
 */
export function resolveOptionTargets(options, { knownIds = new Set(), selfId = null } = {}) {
  // Итог варианта переезжает вместе с ним: меняется только цель перехода.
  const withComment = (option, target) => {
    const resolved = { text: option.text, isCorrect: option.isCorrect, ...target };
    if (option.finishComment) resolved.finishComment = option.finishComment;
    return resolved;
  };

  const resolved = [];

  for (const option of options) {
    if (option.branchAction === 'finish') {
      resolved.push(withComment(option, { branchAction: 'finish', branchNextId: null }));
      continue;
    }

    const target = trimText(option.branchNextId);

    if (!target) {
      resolved.push(withComment(option, { branchAction: 'next', branchNextId: null }));
      continue;
    }

    if (selfId && target === selfId) {
      return { ok: false, message: 'Логика перехода: вариант не может вести на этот же вопрос' };
    }

    if (!knownIds.has(target)) {
      resolved.push(withComment(option, { branchAction: 'next', branchNextId: null }));
      continue;
    }

    resolved.push(withComment(option, { branchAction: 'next', branchNextId: target }));
  }

  return { ok: true, options: resolved };
}
