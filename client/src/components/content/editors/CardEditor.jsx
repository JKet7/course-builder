import { useCallback, useMemo, useRef, useState } from 'react';
import ContentGrid from '../ContentGrid.jsx';
import TiptapEditor from '../../editor/TiptapEditor.jsx';
import ToolbarButton from '../../editor/toolbar/ToolbarButton.jsx';
import { useTitleFillTarget } from '../../editor/useTitleFillTarget.js';
import Icon from '../../ui/Icon.jsx';
import Menu from '../../ui/Menu.jsx';
import { useBorderDark } from '../../../store/borderStore.js';
import { dragOverGrid, dropOnGrid, useContentDragStore } from '../../../store/contentDragStore.js';
import { useFillDark } from '../../../store/fillStore.js';
import { borderProps, fragmentBorder, fragmentCardBorder } from '../../../utils/border.js';
import {
  CARD_ICON_OPTIONS,
  cardForSave,
  cardHasContent,
  cardHeaderFill,
  cardHeaderStyle,
  cardIconName,
  defaultFragmentData,
  withFreshOutlineTitles,
} from '../../../utils/card.js';
import { fillStyle, fragmentFill, hasFill } from '../../../utils/fill.js';
import {
  CARD_LIMITS,
  CARD_PADDING,
  CARD_TITLE_LIMIT,
  docToText,
  normalizeCardData,
} from '../../../utils/helpers.js';
import { collectNotes } from '../../../utils/notes.js';

/** Счётчик id вложенных фрагментов: латиница, цифры и «-» (CARD_FRAGMENT_ID). */
let fragmentSeq = 0;
const nextFragmentId = () => {
  fragmentSeq += 1;
  return `cf-${Date.now().toString(36)}-${fragmentSeq}`;
};

/**
 * Копия вложенного фрагмента для «Дублировать» из меню «⋮» (ТЗ «Дублирование
 * фрагментов и карточек», п. 2, 3, 5): data копируется как есть (оформление,
 * примечания, ссылки), а id новые — у копии и у всех её вложений.
 *
 * Подкарточка, как и копия с сервера, приходит раскрытой (collapsed: false), а
 * название сохраняет своё — без « (копия) »: приписку получает только внешняя
 * карточка (п. 4 ТЗ).
 */
const cloneFragment = (item) => {
  const copy = JSON.parse(JSON.stringify(item));
  copy.id = nextFragmentId();

  if (copy.type === 'card' && copy.data && typeof copy.data === 'object') {
    // Подкарточка всегда во всю ширину внешней (п. 2 ТЗ)
    copy.width = 100;
    copy.data.collapsed = false;
    copy.data.contents = (Array.isArray(copy.data.contents) ? copy.data.contents : [])
      .map((child) => cloneFragment(child));
  }

  return copy;
};

/**
 * Редактор карточки-контейнера (ТЗ «Карточка», п. 4.1).
 *
 * Шапка: стрелка сворачивания, иконка и название (Tiptap-документ titleDoc).
 * Тело: своя рядовая сетка (ContentGrid) с «плюсиком» и перетаскиванием внутри
 * data.contents, отступы берутся из data.padding.
 *
 * Настройки шапки и тела (п. 2, 4.1 ТЗ): кнопка с шестерёнкой открывает
 * панель под шапкой — иконка из белого списка сервера, стрелка сворачивания и
 * внутренний отступ 8–32 px. Цветов в настройках нет (подзадача 1 ТЗ): заливку
 * шапки ставит общая кнопка «Заливка» — шапка её место, как заголовок слайда
 * или термина (useTitleFillTarget). Заливка шапки (цвет, градиент,
 * прозрачность) пишется в header.fill — тем же форматом, что data.fill
 * фрагмента; пустая заливка — цвет темы, текст всегда по контрасту к заливке
 * (header.color пуст). Заливка и рамка всей карточки — те же общие «Заливка» и
 * «Рамка» на теле фрагмента (data.fill / data.border / data.cardBorder).
 *
 * Сохранение: полный data карточки уходит через onSave (общий useAutoSave
 * ContentEditor, 700 мс) — у карточки нет отдельного эндпоинта, порядок и состав
 * вложений сохраняются вместе с ней (п. 3.2 ТЗ). Черновик аудио без ссылки
 * отбрасывается в cardForSave: normalizeAudio на сервере строгий и ответил бы
 * 400 на всю карточку, а в форме поле остаётся до загрузки файла.
 *
 * cardDepth — уровень карточки (1 у карточки слайда, 2 у подкарточки): внутри
 * подкарточки третий уровень запрещён (п. 2 ТЗ), поэтому сетка её тела не
 * предлагает «Карточку».
 *
 * cardSlots — сколько карточек ещё помещается на слайд (лимит 20, считая
 * вложенные, п. 2 ТЗ). Мест нет — «Добавить подкарточку» в меню карточки и
 * «Подкарточка» в меню её сетки не предлагаются. null — лимит не проверяем.
 *
 * Заливка (data.fill), рамка тела (data.border) и рамка карточки фрагмента
 * (data.cardBorder) — общие механизмы фрагментов (решение заказчика: своей
 * панели style у карточки нет). В черновике их нет: свежие значения приходят
 * из props в момент сохранения, иначе черновик затёр бы выбор общей панели.
 * Заливка шапки (header.fill) живёт в черновике: общая «Заливка» красит
 * шапку тем же сохранением карточки целиком.
 *
 * gridPath — путь сетки, в которой стоит карточка («slide» у карточки слайда,
 * «slide/c-card» у подкарточки). Вместе со своим id он даёт gridId сетки тела —
 * по нему сетка принимает фрагменты, перетащенные из других карточек.
 *
 * «Дублировать» (ТЗ «Дублирование фрагментов и карточек», подзадача 3): у
 * вложенных фрагментов и подкарточек то же меню «⋮», что и на слайде, — копия
 * встаёт сразу после оригинала в data.contents (cloneFragment даёт ей новые id),
 * а сохраняется карточка целиком, как обычно. При 50 фрагментах (п. 7 ТЗ) копия
 * не создаётся, а под телом показывается понятный отказ.
 */
export default function CardEditor({
  content,
  cardDepth = 1,
  cardSlots = null,
  gridPath = 'slide',
  noteOffset = 0,
  highlightContentId = null,
  onSave,
  onActivate,
}) {
  const [draft, setDraft] = useState(() => normalizeCardData(content.data, cardDepth));
  // Путь сетки тела карточки: по нему фрагмент находит эту карточку при
  // перетаскивании из другой (contentDragStore)
  const gridId = `${gridPath}/${content.id}`;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Настройки шапки и отступов (п. 4.1 ТЗ): иконка, стрелка сворачивания и
  // padding — панель под шапкой, открывается кнопкой с шестерёнкой
  const [settingsOpen, setSettingsOpen] = useState(false);
  // «Дублировать» при заполненной карточке: лимит 50 фрагментов (п. 7 ТЗ) —
  // копию не создаём, а объясняем почему (сообщение под телом карточки)
  const [duplicateError, setDuplicateError] = useState(null);

  const fillDark = useFillDark();
  const borderDark = useBorderDark();

  // Оформление фрагмента — из props: его меняет общая панель «Заливка»/«Рамка»
  // (ContentCard), а не черновик карточки
  const fill = fragmentFill(content.data);
  const border = fragmentBorder(content.data);
  const cardBorder = fragmentCardBorder(content.data);
  const styleRef = useRef(null);
  styleRef.current = { fill, border, cardBorder };

  // Свежие данные карточки из props: по ним сохранение подхватывает подписи
  // «Содержания слайда», переименованные в обход формы (withFreshOutlineTitles)
  const freshRef = useRef(content.data);
  freshRef.current = content.data;

  const commit = useCallback(
    (next) => {
      // Подпись пункта меняют в «Содержании», а черновик карточки собран
      // раньше: без сверки первое же сохранение вернуло бы старое название
      const data = withFreshOutlineTitles(next, freshRef.current);

      draftRef.current = data;
      setDraft(data);
      onSave?.(cardForSave({ ...data, ...styleRef.current }));
    },
    [onSave],
  );

  // Примечания названия занимают номера до первого фрагмента тела: номера
  // сквозные по слайду, как и у остальных фрагментов (utils/notes.js)
  const titleNotes = useMemo(() => collectNotes(draft.titleDoc).length, [draft.titleDoc]);
  const nestedNoteOffset = noteOffset + titleNotes;

  const iconName = cardIconName(draft.header.icon);
  const limitReached = draft.contents.length >= CARD_LIMITS.contents;
  // «Дублировать» при заполненной карточке: сообщение живёт, пока лимит не снят
  const duplicateLimit = limitReached ? duplicateError : null;
  // Лимит карточек на слайд (20, считая вложенные): мест нет — подкарточку
  // не предлагаем ни в меню, ни в сетке тела
  const slotsLeft = cardSlots === null || cardSlots > 0;
  const canAddSubcard = cardDepth < CARD_LIMITS.levels && !limitReached && slotsLeft;
  // Свёрнутая карточка раскрывается, если искать фрагмент внутри неё (п. 4.4
  // ТЗ): иначе прокручивать было бы не к чему. Сам data.collapsed не меняем —
  // это состояние вида, а не правка автора
  const collapsed = draft.collapsed && !cardHasContent(draft, highlightContentId);

  /** Настройки шапки: иконка и стрелка сворачивания (п. 2, 4.1 ТЗ); цвет шапки — общей «Заливкой». */
  const setHeader = (patch) => {
    const current = draftRef.current;
    commit({ ...current, header: { ...current.header, ...patch } });
  };

  /** Внутренний отступ тела карточки, 8–32 px (п. 2 ТЗ). */
  const setPadding = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return;

    const clamped = Math.min(Math.max(Math.round(number), CARD_PADDING.min), CARD_PADDING.max);
    commit({ ...draftRef.current, padding: clamped });
  };

  /** Название: Tiptap отдаёт документ, простой текст — дубль для поиска и «Содержания». */
  const handleTitleChange = (doc) => {
    const current = draftRef.current;
    commit({ ...current, titleDoc: doc, title: docToText(doc).slice(0, CARD_TITLE_LIMIT) });
  };

  const toggleCollapsed = () => {
    commit({ ...draftRef.current, collapsed: !draftRef.current.collapsed });
  };

  const handleAdd = (type, index = null) => {
    const current = draftRef.current;
    if (current.contents.length >= CARD_LIMITS.contents) return;

    const isCard = type === 'card';
    // Третий уровень вложенности запрещён (п. 2 ТЗ): подкарточка — только
    // внутри карточки слайда
    if (isCard && cardDepth >= CARD_LIMITS.levels) return;
    // Лимит карточек на слайд (20, считая вложенные)
    if (isCard && cardSlots !== null && cardSlots <= 0) return;

    const items = [...current.contents];
    const at = index === null || index === undefined || index < 0 || index > items.length
      ? items.length
      : index;

    items.splice(at, 0, {
      id: nextFragmentId(),
      type,
      // Вложенная карточка всегда во всю ширину внешней (п. 2 ТЗ)
      width: 100,
      data: defaultFragmentData(type, cardDepth + 1),
    });

    commit({ ...current, contents: items });
  };

  const handleSaveNested = (id, data) => {
    const current = draftRef.current;
    commit({
      ...current,
      contents: current.contents.map((item) => (item.id === id ? { ...item, data } : item)),
    });
  };

  const handleDeleteNested = (id) => {
    const current = draftRef.current;
    commit({ ...current, contents: current.contents.filter((item) => item.id !== id) });
  };

  const handleWidthNested = (id, width) => {
    const current = draftRef.current;
    commit({
      ...current,
      // Ширину подкарточки не меняем: она всегда во всю ширину внешней
      contents: current.contents.map((item) => (
        item.id === id && item.type !== 'card' ? { ...item, width } : item
      )),
    });
  };

  /**
   * «Дублировать» из меню «⋮» вложенного фрагмента или подкарточки (п. 2, 3, 5
   * ТЗ): копия встаёт сразу после оригинала в data.contents этой карточки и
   * уходит на сервер общим сохранением карточки.
   */
  const handleDuplicateNested = (item) => {
    const current = draftRef.current;

    // Лимит 50 фрагментов в карточке (п. 7 ТЗ): копию не создаём
    if (current.contents.length >= CARD_LIMITS.contents) {
      setDuplicateError(
        `В карточке уже ${CARD_LIMITS.contents} фрагментов — дублировать больше нельзя.`,
      );
      return;
    }

    const index = current.contents.findIndex((entry) => entry.id === item?.id);
    if (index < 0) return;

    const items = [...current.contents];
    items.splice(index + 1, 0, cloneFragment(item));

    setDuplicateError(null);
    commit({ ...current, contents: items });
  };

  const handleReorderNested = (orderedIds) => {
    const current = draftRef.current;
    const byId = new Map(current.contents.map((item) => [item.id, item]));
    const ordered = orderedIds.map((id) => byId.get(id)).filter(Boolean);
    const rest = current.contents.filter((item) => !orderedIds.includes(item.id));

    commit({ ...current, contents: [...ordered, ...rest] });
  };

  // Рамка карточки-контейнера (data.border): полная — инлайновым border,
  // частичная (ТЗ «Рамка по отдельным сторонам», п. 3.3) — классами
  // .border-partial--* и переменными --border-* (borderProps)
  const cardFrame = borderProps(border, { dark: borderDark });
  const cardStyle = {
    ...fillStyle(fill, { dark: fillDark }),
    ...cardFrame.style,
  };

  // Шапка (подзадача 1 ТЗ): по умолчанию залита цветом темы, текст — по
  // контрасту; свою заливку (цвет, градиент, прозрачность) ставит общая
  // «Заливка». Если залита вся карточка (data.fill), шапка остаётся прозрачной
  const cardFilled = hasFill(fill);
  const headStyle = cardHeaderStyle(draft.header, {
    cardFilled,
    border,
    collapsed,
    dark: fillDark,
  });

  // Шапка — место общей кнопки «Заливка», как заголовок слайда или термина:
  // клик по названию, иконке или стрелке делает её целью, а заливка пишется в
  // header.fill (пустая — цвет темы). Выделенные слова в названии красит
  // метка fill, без выделения поле возвращает цель шапке (onFillFallback).
  // Старый одиночный цвет (header.background) при выборе заливки гасим, чтобы
  // он не спорил с новой заливкой.
  const headerRef = useRef(null);
  const headerFillTarget = useTitleFillTarget({
    id: `card-head:${content.id}`,
    kind: 'card-header',
    fill: cardHeaderFill(draft.header),
    apply: (next) => setHeader({ fill: next, background: '', color: '' }),
    rootRef: headerRef,
  });

  /** Можно ли ещё принять фрагмент из другой карточки (лимит 50 вложений). */
  const canReceiveNested = (item) => {
    const items = draftRef.current.contents;
    return items.length < CARD_LIMITS.contents && !items.some((entry) => entry.id === item.id);
  };

  /**
   * Фрагмент перетащили из другой карточки: он встаёт перед фрагментом index
   * или в конец тела. Свёрнутую карточку раскрываем — иначе фрагмент пропал бы
   * из виду.
   */
  const handleReceiveNested = (item, index = null) => {
    if (!item?.type || !canReceiveNested(item)) return;

    const current = draftRef.current;
    const items = [...current.contents];
    const at = index === null || index === undefined || index < 0 || index > items.length
      ? items.length
      : index;

    items.splice(
      at,
      0,
      // Подкарточка всегда во всю ширину внешней (п. 2 ТЗ), а её данные
      // проверяются уже на новом уровне вложенности
      item.type === 'card'
        ? { id: item.id, type: 'card', width: 100, data: normalizeCardData(item.data, cardDepth + 1) }
        : { id: item.id, type: item.type, width: item.width, data: item.data },
    );

    commit({ ...current, contents: items, collapsed: false });
  };

  /**
   * Свободное место карточки (шапка, отступы тела) — тоже цель перетаскивания:
   * фрагмент из другой карточки встанет в конец её тела.
   */
  const handleCardDragOver = (event) => {
    const { drag } = useContentDragStore.getState();
    // Разбирается ближайшая карточка: отказ подкарточки не должна «подхватить»
    // внешняя карточка
    if (drag?.gridId && drag.gridId !== gridId) event.stopPropagation?.();
    dragOverGrid(event, gridId);
  };

  const handleCardDrop = (event) => {
    const { drag } = useContentDragStore.getState();
    if (drag?.gridId && drag.gridId !== gridId) event.stopPropagation?.();
    dropOnGrid(event, gridId);
  };

  const menuItems = [
    canAddSubcard && {
      key: 'subcard',
      label: 'Добавить подкарточку',
      icon: 'layers',
      onClick: () => handleAdd('card', null),
    },
    {
      key: 'collapse',
      label: collapsed ? 'Развернуть' : 'Свернуть',
      icon: collapsed ? 'chevronDown' : 'chevronUp',
      onClick: toggleCollapsed,
    },
  ];

  return (
    <div
      className={['card-block', collapsed ? 'card-block--collapsed' : '', cardFrame.className]
        .filter(Boolean)
        .join(' ')}
      style={cardStyle}
      onDragOver={handleCardDragOver}
      onDrop={handleCardDrop}
    >
      <header {...headerFillTarget.bind} className="card-block__head" style={headStyle}>
        {draft.header.showToggle && (
          <button
            type="button"
            className="card-block__toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Развернуть карточку' : 'Свернуть карточку'}
            title={collapsed ? 'Развернуть карточку' : 'Свернуть карточку'}
            onClick={toggleCollapsed}
          >
            <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={16} />
          </button>
        )}

        {iconName && (
          <span className="card-block__icon" aria-hidden="true">
            <Icon name={iconName} size={18} />
          </span>
        )}

        <div className="card-block__title">
          <TiptapEditor
            value={draft.titleDoc}
            placeholder="Название карточки…"
            noteOffset={noteOffset}
            onChange={handleTitleChange}
            onFillFallback={headerFillTarget.activate}
            onFocus={(editor) => onActivate?.(editor)}
          />
        </div>

        <ToolbarButton
          icon="settings"
          label="Настройки карточки"
          active={settingsOpen}
          onClick={() => setSettingsOpen((value) => !value)}
        />

        <Menu label="Действия с карточкой" items={menuItems} />
      </header>

      {settingsOpen && (
        <div className="card-block__settings">
          <label className="card-block__field">
            <span className="card-block__field-label">Иконка</span>
            <select
              className="tool-select tool-select--sm"
              value={draft.header.icon}
              onChange={(event) => setHeader({ icon: event.target.value })}
            >
              {CARD_ICON_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="card-block__field card-block__field--check">
            <input
              type="checkbox"
              checked={draft.header.showToggle}
              onChange={(event) => setHeader({ showToggle: event.target.checked })}
            />
            <span className="card-block__field-label">Стрелка сворачивания</span>
          </label>

          <label className="card-block__field">
            <span className="card-block__field-label">Внутренний отступ</span>
            <input
              className="card-block__range"
              type="range"
              min={CARD_PADDING.min}
              max={CARD_PADDING.max}
              step={2}
              value={draft.padding}
              aria-label="Внутренний отступ карточки, пикселей"
              onChange={(event) => setPadding(event.target.value)}
            />
            <span className="card-block__field-value">{draft.padding} px</span>
          </label>
        </div>
      )}

      {!collapsed && (
        <div className="card-block__body" style={{ padding: `${draft.padding}px` }}>
          <ContentGrid
            contents={draft.contents}
            canEdit
            gridId={gridId}
            cardDepth={cardDepth + 1}
            cardSlots={cardSlots}
            noteOffset={nestedNoteOffset}
            highlightContentId={highlightContentId}
            emptyTitle="Карточка пуста"
            emptyHint="Добавьте фрагмент — текст, картинку, видео, аудио, таблицу, чек-лист, код или диалог."
            onAddContent={handleAdd}
            onSaveContent={handleSaveNested}
            onDeleteContent={handleDeleteNested}
            onDuplicateContent={handleDuplicateNested}
            onReceiveContent={handleReceiveNested}
            canReceiveContent={canReceiveNested}
            onWidthChange={handleWidthNested}
            onReorder={handleReorderNested}
            onActivateEditor={onActivate}
          />

          {limitReached && (
            <p
              className={`card-block__limit${duplicateLimit ? ' card-block__limit--alert' : ''}`}
              role={duplicateLimit ? 'alert' : undefined}
            >
              {duplicateLimit ?? `В карточке уже ${CARD_LIMITS.contents} фрагментов — добавить больше нельзя.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
