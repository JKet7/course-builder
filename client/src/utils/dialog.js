/**
 * Диалог (бывший тип контента «Реплика»).
 *
 * Один фрагмент — сцена из нескольких реплик. У каждой реплики свой персонаж,
 * аватар, положение на слайде и текст; оформление (размер аватара, цвета,
 * толщина рамки, радиус, хвостик, выравнивание текста) — общее на сцену.
 *
 * Тип в базе остался 'replica': так работают уже сохранённые курсы и обмен
 * архивами, а в интерфейсе он называется «Диалог». Старый формат
 * ({ character, side, text }) нормализуется в одну реплику массива lines.
 *
 * Примечания и ссылки остаются общими для фрагмента (data.notes / data.links):
 * у каждой реплики поле 'text', а ref — id реплики (как ref ячейки в таблице).
 * Поэтому нумерация примечаний слайда и подсказки работают без изменений.
 *
 * Аватар показывается в кружке, поэтому у реплики есть выбор области картинки:
 * avatarFocus — точка (x/y в процентах), которая остаётся в кружке, avatarZoom —
 * масштаб внутри кружка. Раньше картинка просто обрезалась по центру.
 *
 * Фон облачка реплики — общая «Заливка» (ТЗ «Заливка», п. 2, 6.2): цвет,
 * градиент и прозрачность лежат в line.fill. Раньше цвет облачков был общим на
 * сцену (data.bubbleColor) — такие записи читаются как заливка каждой реплики
 * (dialogLineFill, normalizeDialogData) и совпадают с server/src/utils/content.js.
 *
 * Рамка облачка — общая «Рамка» (ТЗ «Рамка», п. 3.2, 5.6): цвет, толщина 1–10,
 * скругление 8–12 и тип линии лежат в line.border, своей панели рамки у диалога
 * больше нет — хвостик и его направление остались в настройках сцены. Пока
 * автор не выбрал рамку реплики (line.border === null), облачко рисуется как
 * раньше: рамкой темы или старой рамкой сцены (data.borderColor, borderWidth,
 * radius) — эти поля остались в данных ради старых курсов (п. 6.1, 6.2 ТЗ).
 */
import { normalizeBorder } from './border.js';
import { FILL_DEFAULT, normalizeFill } from './fill.js';

/** Пределы полей диалога (совпадает с server/src/utils/content.js). */
export const DIALOG_LIMITS = {
  lines: 20,
  text: 4000,
  character: 120,
  avatar: 1000,
  avatarSize: [40, 240],
  avatarZoom: [1, 3],
  // Старые настройки рамки сцены (ТЗ «Рамка», п. 3.2, 6.1): толщина и
  // скругление остались в данных ради старых курсов. Пределы новой «Рамки» —
  // 1–10 px и 8–12 px (utils/border.js).
  borderWidth: [0, 8],
  radius: [0, 32],
};

/** Область аватара по умолчанию — центр картинки. */
export const DIALOG_FOCUS_DEFAULT = { x: 50, y: 50 };

/** Масштаб аватара по умолчанию и шаг ползунка. */
export const DIALOG_ZOOM_DEFAULT = 1;
export const DIALOG_ZOOM_STEP = 0.1;

/** Быстрый выбор области в кружке: 3 × 3 точки (x/y в процентах). */
export const DIALOG_FOCUS_POINTS = [
  { id: 'nw', x: 0, y: 0, label: 'Верхний левый угол' },
  { id: 'n', x: 50, y: 0, label: 'Сверху по центру' },
  { id: 'ne', x: 100, y: 0, label: 'Верхний правый угол' },
  { id: 'w', x: 0, y: 50, label: 'Слева по центру' },
  { id: 'c', x: 50, y: 50, label: 'По центру' },
  { id: 'e', x: 100, y: 50, label: 'Справа по центру' },
  { id: 'sw', x: 0, y: 100, label: 'Нижний левый угол' },
  { id: 's', x: 50, y: 100, label: 'Снизу по центру' },
  { id: 'se', x: 100, y: 100, label: 'Нижний правый угол' },
];

/** Точка фокуса аватара: 0–100 %, целые проценты. */
export function normalizeDialogFocus(value) {
  const source = value && typeof value === 'object' ? value : {};
  const point = (number, fallback) => {
    const parsed = Number(number);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.round(Math.min(100, Math.max(0, parsed)));
  };

  return { x: point(source.x, DIALOG_FOCUS_DEFAULT.x), y: point(source.y, DIALOG_FOCUS_DEFAULT.y) };
}

/** Масштаб аватара в кружке: 1–3 с шагом 0.1. */
export function normalizeDialogZoom(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DIALOG_ZOOM_DEFAULT;

  const clamped = Math.min(DIALOG_LIMITS.avatarZoom[1], Math.max(DIALOG_LIMITS.avatarZoom[0], number));
  return Math.round(clamped * 10) / 10;
}

/**
 * Стили картинки в кружке аватара: выбранная область и масштаб.
 * Общие для просмотра, редактора и печати — кружок выглядит одинаково везде.
 */
export function dialogAvatarStyle(line) {
  const focus = normalizeDialogFocus(line?.avatarFocus);
  const zoom = normalizeDialogZoom(line?.avatarZoom);

  return {
    objectPosition: `${focus.x}% ${focus.y}%`,
    transform: zoom > 1 ? `scale(${zoom})` : undefined,
    transformOrigin: `${focus.x}% ${focus.y}%`,
  };
}

/** Положение реплики на слайде. */
export const DIALOG_SIDES = [
  { value: 'left', label: 'Слева', icon: 'alignLeft' },
  { value: 'center', label: 'По центру', icon: 'alignCenter' },
  { value: 'right', label: 'Справа', icon: 'alignRight' },
];

/** Положение персонажа относительно облака с текстом. */
export const DIALOG_POSITIONS = [
  { value: 'auto', label: 'Авто' },
  { value: 'left', label: 'Слева' },
  { value: 'right', label: 'Справа' },
  { value: 'top', label: 'Сверху' },
  { value: 'bottom', label: 'Снизу' },
];

/** Направление хвостика облака. */
export const DIALOG_TAILS = [
  { value: 'auto', label: 'Как у реплики' },
  { value: 'left', label: 'Слева' },
  { value: 'right', label: 'Справа' },
  { value: 'top', label: 'Сверху' },
  { value: 'bottom', label: 'Снизу' },
];

/** Выравнивание текста внутри облака. */
export const DIALOG_TEXT_ALIGNS = [
  { value: 'left', label: 'По левому краю' },
  { value: 'center', label: 'По центру' },
];

const SIDE_VALUES = DIALOG_SIDES.map((item) => item.value);
const POSITION_VALUES = DIALOG_POSITIONS.map((item) => item.value);
const TAIL_VALUES = DIALOG_TAILS.map((item) => item.value);
const TEXT_ALIGN_VALUES = DIALOG_TEXT_ALIGNS.map((item) => item.value);
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

let lineCounter = 0;

/** Идентификатор новой реплики. */
export function createDialogLineId() {
  lineCounter += 1;
  return `line-${Date.now().toString(36)}-${lineCounter.toString(36)}`;
}

/** Новая реплика диалога. */
export function createDialogLine(overrides = {}) {
  return {
    id: createDialogLineId(),
    character: '',
    side: 'left',
    position: 'auto',
    avatar: '',
    // Кружок аватара: какая часть картинки видна и насколько крупно
    avatarFocus: { ...DIALOG_FOCUS_DEFAULT },
    avatarZoom: DIALOG_ZOOM_DEFAULT,
    // Рамка облачка: null — как у сцены (рамка темы или старая рамка сцены)
    border: null,
    text: '',
    ...overrides,
  };
}

/** Число в диапазоне [min, max] из настроек сцены. */
function clampOption(value, [min, max], fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}

/** Цвет оформления: пусто — «как в теме», иначе #RRGGBB. */
export function normalizeDialogColor(value) {
  const text = String(value ?? '').trim();
  if (!HEX_COLOR.test(text)) return '';

  const hex = text.slice(1);
  const full = hex.length === 3 ? hex.split('').map((char) => char + char).join('') : hex;
  return `#${full.toUpperCase()}`;
}

/**
 * Одна реплика: { id, character, side, position, avatar, avatarFocus,
 * avatarZoom, text, fill, border }. fill — заливка облачка (ТЗ «Заливка»),
 * border — рамка облачка (ТЗ «Рамка»).
 */
function normalizeLine(line, index) {
  const source = line && typeof line === 'object' ? line : {};

  return {
    id: String(source.id ?? '').slice(0, 60) || `line-${index + 1}`,
    character: String(source.character ?? '')
      .replace(/\s+/g, ' ')
      .trimStart()
      .slice(0, DIALOG_LIMITS.character),
    side: SIDE_VALUES.includes(source.side) ? source.side : 'left',
    position: POSITION_VALUES.includes(source.position) ? source.position : 'auto',
    avatar: String(source.avatar ?? '').trim().slice(0, DIALOG_LIMITS.avatar),
    // Старые реплики без этих полей показывают картинку по центру (как раньше)
    avatarFocus: normalizeDialogFocus(source.avatarFocus),
    avatarZoom: normalizeDialogZoom(source.avatarZoom),
    text: String(source.text ?? '').slice(0, DIALOG_LIMITS.text),
    fill: normalizeFill(source.fill),
    // null — автор ещё не выбирал рамку реплики: облачко рисуется рамкой темы
    // или старой рамкой сцены (см. dialogLineBorder). Пустая рамка — это явное
    // «Без рамки» (п. 2.3 ТЗ), поэтому «не выбрано» и «без рамки» различаются.
    border: source.border == null ? null : normalizeBorder(source.border),
  };
}

/** Данные диалога по умолчанию: одна пустая реплика. */
export function defaultDialogData() {
  return {
    lines: [normalizeLine({ id: 'line-1' }, 0)],
    avatarSize: 72,
    bubbleColor: '',
    borderColor: '',
    borderWidth: 2,
    radius: 16,
    showTail: true,
    tail: 'auto',
    textAlign: 'left',
    notes: [],
    links: [],
  };
}

/**
 * data диалога с заполненными полями по умолчанию.
 * Старая «Реплика» ({ character, side, text }) становится одной репликой.
 *
 * Старый общий цвет облачков сцены (data.bubbleColor) становится заливкой
 * реплик без своей заливки — цвет сразу виден в кнопке «Заливка» (п. 6.2 ТЗ),
 * как это делает сервер (server/src/utils/content.js).
 */
export function normalizeDialogData(data) {
  const source = data && typeof data === 'object' ? data : {};
  const defaults = defaultDialogData();
  const rawLines = Array.isArray(source.lines) ? source.lines : [];

  let lines = rawLines
    .slice(0, DIALOG_LIMITS.lines)
    .filter((line) => line && typeof line === 'object')
    .map(normalizeLine);

  if (lines.length === 0) {
    lines = [
      normalizeLine({ id: 'line-1', character: source.character, side: source.side, text: source.text }, 0),
    ];
  }

  const bubbleColor = normalizeDialogColor(source.bubbleColor);
  if (bubbleColor) {
    lines = lines.map((line) =>
      line.fill.color === '' ? { ...line, fill: { ...FILL_DEFAULT, color: bubbleColor } } : line,
    );
  }

  return {
    lines,
    avatarSize: clampOption(source.avatarSize, DIALOG_LIMITS.avatarSize, defaults.avatarSize),
    // Старый цвет облачков храним как есть: пока реплику не красили заново,
    // он читается как её заливка, а первая же заливка его стирает
    bubbleColor,
    borderColor: normalizeDialogColor(source.borderColor),
    borderWidth: clampOption(source.borderWidth, DIALOG_LIMITS.borderWidth, defaults.borderWidth),
    radius: clampOption(source.radius, DIALOG_LIMITS.radius, defaults.radius),
    showTail: source.showTail !== false,
    tail: TAIL_VALUES.includes(source.tail) ? source.tail : defaults.tail,
    textAlign: TEXT_ALIGN_VALUES.includes(source.textAlign) ? source.textAlign : defaults.textAlign,
    // Рамка карточки фрагмента на слайде (подзадача 10 ТЗ): у диалога она тоже
    // своя — вокруг всей карточки, а не облачка реплики
    cardBorder: normalizeBorder(source.cardBorder),
    notes: Array.isArray(source.notes) ? source.notes : [],
    links: Array.isArray(source.links) ? source.links : [],
  };
}

/**
 * Заливка облачка реплики (п. 2, 6.2 ТЗ).
 * Пока у реплики своей заливки нет, текущей считается старый общий цвет
 * облачков сцены (data.bubbleColor) — кнопка «Заливка» показывает его сразу.
 */
export function dialogLineFill(dialog, line) {
  const fill = normalizeFill(line?.fill);
  if (fill.color !== '') return fill;

  const legacy = normalizeDialogColor(dialog?.bubbleColor);
  return legacy ? { ...FILL_DEFAULT, color: legacy } : fill;
}

/**
 * Data диалога с новой заливкой реплики.
 *
 * Старый общий цвет облачков (data.bubbleColor) стираем: иначе «Без заливки»
 * возвращал бы прежний цвет сцены, а не фон темы (п. 4.3, 6.2 ТЗ). Заливки
 * остальных реплик при этом сохраняются — они уже переехали в lines[i].fill.
 */
export function applyDialogLineFill(dialog, lineId, fill) {
  const source = dialog && typeof dialog === 'object' ? dialog : {};
  const next = normalizeFill(fill);
  const legacy = Boolean(source.bubbleColor);
  const lines = (Array.isArray(source.lines) ? source.lines : []).map((line) =>
    line?.id === lineId ? { ...line, fill: next } : line,
  );

  if (!legacy) return { ...source, lines };

  return { ...source, lines, bubbleColor: '' };
}

/**
 * Рамка облачка реплики (ТЗ «Рамка», п. 3.2, 6.1, 6.2).
 *
 * Своя рамка реплики — line.border, если автор уже выбирал её общей кнопкой
 * «Рамка». Пустая рамка там — явное «Без рамки» (п. 2.3 ТЗ), поэтому она тоже
 * возвращается как есть. Пока выбора нет (line.border === null), облачко рисуется
 * как раньше: старой рамкой сцены (data.borderColor, borderWidth, radius), а без
 * неё — рамкой темы. Толщина 0–8 и скругление 0–32 старых настроек сцены
 * сохраняются как были (п. 6.1 ТЗ): пределы 1–10 и 8–12 — у выбора в «Рамке».
 *
 * Те же правила — в DialogView (рисует облачко) и server/src/utils/content.js
 * (хранит lines[].border и старые поля сцены).
 */
export function dialogLineBorder(dialog, line) {
  if (line?.border != null) return normalizeBorder(line.border);

  const legacy = normalizeDialogColor(dialog?.borderColor);
  if (!legacy) return normalizeBorder(line?.border);

  return {
    color: legacy,
    width: clampOption(dialog?.borderWidth, DIALOG_LIMITS.borderWidth, 2),
    radius: clampOption(dialog?.radius, DIALOG_LIMITS.radius, 16),
    style: 'solid',
  };
}

/**
 * Data диалога с новой рамкой реплики (общая кнопка «Рамка»).
 *
 * Старые настройки рамки сцены не стираем: реплики, которых автор ещё не
 * касался, продолжают выглядеть как раньше (п. 6.1 ТЗ), а у выбранной реплики
 * появляется своя рамка — «Без рамки» снимает обводку её облачка (п. 2.3 ТЗ).
 */
export function applyDialogLineBorder(dialog, lineId, border) {
  const source = dialog && typeof dialog === 'object' ? dialog : {};
  const next = normalizeBorder(border);
  const lines = (Array.isArray(source.lines) ? source.lines : []).map((line) =>
    line?.id === lineId ? { ...line, border: next } : line,
  );

  return { ...source, lines };
}

/**
 * Раскладка реплики: сторона слайда, место персонажа и куда смотрит хвостик.
 * «Авто» повторяет прежнюю «Реплику»: персонаж со стороны реплики,
 * у центральной реплики — сверху, хвостик смотрит на персонажа.
 */
export function getDialogLineLayout(line) {
  const side = SIDE_VALUES.includes(line?.side) ? line.side : 'left';
  const requested = POSITION_VALUES.includes(line?.position) ? line.position : 'auto';
  const position =
    requested !== 'auto' ? requested : side === 'right' ? 'right' : side === 'center' ? 'top' : 'left';

  return {
    side,
    position,
    tail: position === 'top' || position === 'bottom' ? position : position === 'right' ? 'right' : 'left',
  };
}

/** Направление хвостика: 'none' — без хвостика. */
export function getDialogTail(dialog, line) {
  if (dialog?.showTail === false) return 'none';

  const tail = TAIL_VALUES.includes(dialog?.tail) ? dialog.tail : 'auto';
  return tail === 'auto' ? getDialogLineLayout(line).tail : tail;
}

/** Первая буква имени для аватара без картинки. */
export function getDialogInitial(character) {
  const text = String(character ?? '').trim();
  return text ? [...text][0].toUpperCase() : '•';
}
