/**
 * Карточка-контейнер (ТЗ «Карточка»): помощники интерфейса.
 *
 * Нормализация данных живёт в utils/helpers.js (normalizeCardData) — она
 * повторяет серверную. Здесь только то, что нужно редактору и «Содержанию»:
 * подпись карточки, иконка шапки и черновик для автосохранения.
 */
import { isAudioSource } from './audio.js';
import { hasBorder, normalizeBorder } from './border.js';
import { FILL_DEFAULT, fillStyle, normalizeFill } from './fill.js';
import {
  CARD_LIMITS,
  docToText,
  normalizeCardData,
  normalizeCardOutlineTitle,
  normalizeContentData,
} from './helpers.js';
import { normalizeHex } from './themes.js';

/** Подпись карточки без названия (п. 4.3, 7 ТЗ). */
export const CARD_EMPTY_TITLE = 'Карточка без названия';

/** Скругление карточки по умолчанию (globals.css, .card-block). */
export const CARD_RADIUS = 12;

/**
 * Заливка шапки карточки по умолчанию (подзадача 1 ТЗ): цвет темы и его текст.
 * Пустая заливка шапки (header.fill без цвета) — это цвет темы
 * (--color-primary), пустой header.color — текст по контрасту (у темы он уже
 * посчитан в --color-primary-text).
 */
export const CARD_HEADER_THEME_BACKGROUND = 'var(--color-primary)';
export const CARD_HEADER_THEME_COLOR = 'var(--color-primary-text)';

/**
 * Заливка шапки карточки (подзадача 1 ТЗ).
 *
 * Шапка — такое же место общей кнопки «Заливка», как заголовок слайда или
 * памятки: цвет, градиент и прозрачность живут в header.fill — тот же формат,
 * что у data.fill фрагмента (utils/fill.js). Карточки, сохранённые до
 * появления градиента, хранили один цвет в header.background: пока fill
 * пустая, он и считается заливкой шапки — как старый фон «Важного» во
 * fragmentFill.
 */
export function cardHeaderFill(header) {
  const source = header && typeof header === 'object' ? header : {};
  const fill = normalizeFill(source.fill);
  if (fill.color !== '') return fill;

  const legacy = normalizeHex(source.background) ?? '';
  return legacy ? { ...FILL_DEFAULT, color: legacy } : fill;
}

/**
 * Фон и цвет текста шапки карточки (подзадача 1 ТЗ).
 *
 * Заливка шапки (header.fill, у старых карточек — header.background) может
 * быть сплошной, градиентом или полупрозрачной: фон и цвет текста считает тот
 * же fillStyle, что у фрагментов (в тёмной теме заливка затемняется, текст —
 * по контрасту к ней). Свой цвет текста (header.color) главнее контраста.
 * Без заливки шапка залита цветом темы (--color-primary) с текстом по
 * контрасту (--color-primary-text); theme — фон шапки взят из темы, в CSS он
 * остаётся переменной, чтобы следовать за сменой темы. Если автор залил всю
 * карточку (data.fill — «залита вся карточка»), шапка остаётся прозрачной и
 * наследует цвет текста заливки: иначе вид «залита вся карточка» перебивался
 * бы цветом темы.
 */
function resolveCardHeader(header, { cardFilled = false, dark = false } = {}) {
  const source = header && typeof header === 'object' ? header : {};
  const color = normalizeHex(source.color) ?? '';
  const filled = fillStyle(cardHeaderFill(source), { dark });

  if (filled.background) {
    return { background: filled.background, color: color || filled.color, theme: false };
  }

  if (cardFilled) return { background: '', color, theme: false };
  return { background: '', color, theme: true };
}

/**
 * Инлайн-стиль шапки карточки: фон, цвет текста и скругление её углов.
 *
 * Фон и цвет: заливка шапки (header.fill) или, пока её нет, цвет темы с
 * текстом по контрасту; dark — тёмная тема, в ней заливка затемняется, как у
 * фрагментов. Заливка всей карточки (data.fill) оставляет шапку прозрачной —
 * цвет текста тогда наследуется от заливки (header.color, если автор его
 * выбрал).
 *
 * Скругление: залитая шапка не должна вылезать за скруглённые углы карточки,
 * поэтому её радиус — радиус карточки минус толщина её рамки (рамка карточки
 * приходит из borderStyle: 8–12 px и 1–2 px; без рамки — CARD_RADIUS). У
 * свёрнутой карточки тела нет, и скругляются все четыре угла шапки.
 */
export function cardHeaderStyle(
  header,
  { cardFilled = false, border = null, collapsed = false, dark = false } = {},
) {
  const { background, color, theme } = resolveCardHeader(header, { cardFilled, dark });
  const cardBorder = normalizeBorder(border);
  const radius = hasBorder(cardBorder)
    ? Math.max(0, cardBorder.radius - cardBorder.width)
    : CARD_RADIUS;
  const style = {
    borderRadius: collapsed ? `${radius}px` : `${radius}px ${radius}px 0 0`,
  };

  if (theme) {
    return {
      ...style,
      background: CARD_HEADER_THEME_BACKGROUND,
      color: color || CARD_HEADER_THEME_COLOR,
    };
  }

  if (!background) return color ? { ...style, color } : style;

  return { ...style, background, color };
}

/**
 * Иконка шапки из белого списка сервера: none — иконки нет.
 * Имена совпадают с ключами Icon.jsx, поэтому таблица нужна только для
 * явного списка и защиты от неизвестного значения.
 */
const CARD_ICON_NAMES = {
  book: 'book',
  scale: 'scale',
  doc: 'doc',
  graduation: 'graduation',
  chart: 'chart',
  archive: 'archive',
};

/** Имя иконки для Icon.jsx либо null, если иконка не выбрана. */
export function cardIconName(icon) {
  return CARD_ICON_NAMES[icon] ?? null;
}

/**
 * Иконки шапки для панели настроек карточки: те же имена, что в белом списке
 * сервера, плюс «none» — без иконки. Порядок как в п. 2 ТЗ.
 */
export const CARD_ICON_OPTIONS = [
  { value: 'none', label: 'Без иконки' },
  { value: 'book', label: 'Книга' },
  { value: 'scale', label: 'Весы' },
  { value: 'doc', label: 'Документ' },
  { value: 'graduation', label: 'Выпускник' },
  { value: 'chart', label: 'График' },
  { value: 'archive', label: 'Архив' },
];

/** Простое название карточки: текст документа шапки, иначе дубль title. */
export function cardTitle(data) {
  const fromDoc = docToText(data?.titleDoc);
  if (fromDoc) return fromDoc;

  return typeof data?.title === 'string' ? data.title.replace(/\s+/g, ' ').trim() : '';
}

/** Название карточки для «Содержания»: без названия — «Карточка без названия». */
export function cardDisplayTitle(data) {
  return cardTitle(data) || CARD_EMPTY_TITLE;
}

/**
 * Подпись карточки в «Содержании» и поиске (ТЗ «Переименование в
 * содержании», п. 5): приоритет — своё название пункта (data.outlineTitle),
 * затем название из шапки карточки (titleDoc). Пустая строка — подписи нет,
 * её заменяет «Карточка без названия» (contentLabel).
 *
 * Своё название пункта не меняет шапку карточки на слайде и наоборот —
 * поэтому cardTitle (шапка) и cardOutlineLabel (подпись пункта) различны.
 */
export function cardOutlineLabel(data) {
  return normalizeCardOutlineTitle(data?.outlineTitle) || cardTitle(data);
}

/**
 * «Переименовать» карточки или подкарточки в «Содержании» (п. 4, 8 ТЗ
 * «Переименование в содержании»): меняется только подпись пункта —
 * data.outlineTitle. Шапка (titleDoc, title) остаётся прежней, поэтому список,
 * порядок, вложенность и активный пункт не меняются (п. 7 ТЗ).
 *
 * Подкарточка живёт внутри data.contents внешней карточки, поэтому на сервер
 * уходит вся карточка слайда: { contentId, data } — что сохранять
 * (updateContent), либо null, если карточки с таким id на слайде нет.
 */
export function cardOutlineRename(contents, contentId, outlineTitle) {
  if (!contentId) return null;

  const title = normalizeCardOutlineTitle(outlineTitle);

  for (const item of Array.isArray(contents) ? contents : []) {
    if (!item || item.type !== 'card') continue;

    if (item.id === contentId) {
      return { contentId: item.id, data: { ...item.data, outlineTitle: title } };
    }

    const found = cardOutlineRename(item.data?.contents, contentId, title);
    if (!found) continue;

    const kids = Array.isArray(item.data?.contents) ? item.data.contents : [];
    return {
      contentId: item.id,
      data: {
        ...item.data,
        contents: kids.map((child) => (
          child.id === found.contentId ? { ...child, data: found.data } : child
        )),
      },
    };
  }

  return null;
}

/**
 * Свежие подписи «Содержания слайда» в данных карточки при сохранении.
 *
 * Подпись пункта (data.outlineTitle) меняется в «Содержании», а тело карточки
 * в форме редактора живёт своим черновиком: он собран раньше переименования и
 * хранит старое имя. Без сверки первое же автосохранение карточки вернуло бы
 * старое название и переименование пропало бы (ТЗ «Переименование в
 * содержании», п. 8). Сам редактор карточки outlineTitle не правит (такого
 * поля в форме нет), поэтому свежие данные из props — всегда главнее: у своей
 * карточки берём `fresh.outlineTitle`, у вложенных подкарточек — по их id.
 * Копия подкарточки («Дублировать») нового id в свежих данных не находит и
 * сохраняет своё название.
 */
export function withFreshOutlineTitles(draft, fresh) {
  if (!draft || typeof draft !== 'object' || !fresh || typeof fresh !== 'object') return draft;

  const freshCards = new Map();
  for (const item of Array.isArray(fresh.contents) ? fresh.contents : []) {
    if (item && item.type === 'card' && item.id) freshCards.set(item.id, item.data);
  }

  let next = draft;

  if (typeof fresh.outlineTitle === 'string' && draft.outlineTitle !== fresh.outlineTitle) {
    next = { ...next, outlineTitle: fresh.outlineTitle };
  }

  const items = Array.isArray(next.contents) ? next.contents : null;
  if (!items) return next;

  let changed = false;
  const contents = items.map((item) => {
    if (!item || item.type !== 'card') return item;

    const freshData = freshCards.get(item.id);
    if (!freshData) return item;

    const data = withFreshOutlineTitles(item.data, freshData);
    if (data === item.data) return item;

    changed = true;
    return { ...item, data };
  });

  return changed ? { ...next, contents } : next;
}

/** Сколько фрагментов внутри карточки (подкарточка — один элемент). */
export function cardContentCount(data) {
  return Array.isArray(data?.contents) ? data.contents.length : 0;
}

/** Сколько карточек в списке фрагментов, считая вложенные (лимит слайда — 20). */
export function countCards(contents) {
  if (!Array.isArray(contents)) return 0;

  return contents.reduce(
    (total, item) => (item?.type === 'card' ? total + 1 + countCards(item.data?.contents) : total),
    0,
  );
}

/**
 * Данные нового фрагмента для тела карточки.
 *
 * Сервер создаёт фрагменты слайда сам (defaultContentData при POST /contents),
 * а вложенные фрагменты приходят только внутри data.contents карточки — их
 * заготовки собираем на клиенте по тем же правилам: normalizeContentData
 * заполняет поля по умолчанию своего типа (utils/helpers.js).
 */
export function defaultFragmentData(type, depth = 2) {
  if (type === 'card') return normalizeCardData({}, depth);
  return normalizeContentData(type, undefined);
}

/**
 * Данные карточки для отправки на сервер.
 *
 * Черновик аудио без годной ссылки отбрасывается — как у тела памятки
 * (utils/contentBody.js, contentBodyForSave): normalizeAudio на сервере строгий
 * и на пустой url отвечает 400 на всю карточку. В форме редактора фрагмент
 * остаётся, иначе поле исчезало бы с первым же автосохранением (п. 6.5 ТЗ).
 * Вложенная подкарточка чистится теми же правилами.
 */
export function cardForSave(data) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const items = Array.isArray(source.contents) ? source.contents : [];

  const contents = items
    .filter((item) => item && typeof item === 'object' && typeof item.type === 'string')
    .map((item) => (item.type === 'card' ? { ...item, data: cardForSave(item.data) } : item))
    .filter((item) => item.type !== 'audio' || isAudioSource(item.data?.url))
    .slice(0, CARD_LIMITS.contents);

  return { ...source, contents };
}

/**
 * Есть ли фрагмент с таким id внутри карточки (с учётом подкарточек).
 *
 * Нужно поиску и «Содержанию»: переход к фрагменту внутри свёрнутой карточки
 * должен её раскрыть, иначе прокручивать не к чему (п. 4.3, 4.4 ТЗ).
 */
export function cardHasContent(data, contentId) {
  if (!contentId) return false;

  for (const item of Array.isArray(data?.contents) ? data.contents : []) {
    if (!item) continue;
    if (item.id === contentId) return true;
    if (item.type === 'card' && cardHasContent(item.data, contentId)) return true;
  }

  return false;
}

/**
 * Свёрнутость карточки в режиме чтения (п. 4.2 ТЗ): состояние вида хранится в
 * localStorage отдельно для каждой карточки, как отметки чек-листа
 * (utils/checklistProgress.js):
 *   course-builder:card:<contentId> → true (свёрнута)
 * Ключ пишется только для свёрнутых карточек; data.collapsed — состояние
 * редактора, в чтении главнее localStorage.
 */
const CARD_COLLAPSE_PREFIX = 'course-builder:card:';

/** Ключ localStorage для состояния карточки в чтении. */
export function cardCollapseKey(contentId) {
  return `${CARD_COLLAPSE_PREFIX}${String(contentId ?? '').trim()}`;
}

function cardStorage() {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** Свёрнута ли карточка в чтении (по localStorage). */
export function readCardCollapsed(contentId) {
  const key = cardCollapseKey(contentId);
  if (key === CARD_COLLAPSE_PREFIX) return false;

  const storage = cardStorage();
  if (!storage) return false;

  try {
    return storage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

/** Запоминает состояние карточки в чтении; развёрнутая карточка ключ удаляет. */
export function writeCardCollapsed(contentId, collapsed) {
  const key = cardCollapseKey(contentId);
  if (key === CARD_COLLAPSE_PREFIX) return;

  const storage = cardStorage();
  if (!storage) return;

  try {
    if (collapsed) storage.setItem(key, 'true');
    else storage.removeItem(key);
  } catch {
    // Переполненное или запрещённое хранилище не должно ломать чтение
  }
}
