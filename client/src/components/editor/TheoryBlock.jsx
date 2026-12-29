import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';
import LiveStatus from '../ui/LiveStatus.jsx';
import Menu from '../ui/Menu.jsx';
import useListReorder from '../ui/useListReorder.js';
import { useInternalLink } from '../content/useInternalLink.js';
import useChainNext from '../block/useChainNext.js';
import DocumentSearch from './DocumentSearch.jsx';
import Navigation from './Navigation.jsx';
import SlideGrid from './SlideGrid.jsx';
import SlideOutline from './SlideOutline.jsx';
import Toolbar from './toolbar/Toolbar.jsx';
import { useActiveContent } from './useActiveContent.js';
import { mergeTargetBinds, useBoxBorderTarget } from './useBoxBorderTarget.js';
import { useTitleFillTarget } from './useTitleFillTarget.js';
import { useAuthStore } from '../../store/authStore.js';
import { useBorderDark } from '../../store/borderStore.js';
import { useContentStore } from '../../store/contentStore.js';
import { useFillDark } from '../../store/fillStore.js';
import { useUiStore } from '../../store/uiStore.js';
import { borderStyle } from '../../utils/border.js';
import { cardOutlineRename, countCards, withFreshOutlineTitles } from '../../utils/card.js';
import { fillStyle } from '../../utils/fill.js';
import { CARD_LIMITS, CARD_TYPE, CONTENT_TYPES, getBlockContentLabel } from '../../utils/helpers.js';
import { useOptionalSearchParams } from '../../utils/router.js';

const EMPTY_SLIDES = [];
const EMPTY_CONTENTS = [];

/**
 * Типы меню «Добавить контент» в «Теории» (ТЗ «Карточка», п. 4.1): «Карточка»
 * первой — с неё начинается пустой слайд, — а обычные фрагменты следом.
 * В глоссарии карточки запрещены, там меню остаётся CONTENT_TYPES.
 */
const THEORY_TYPES = [CARD_TYPE, ...CONTENT_TYPES];

/**
 * Блок «Теория»: тулбар, слайд с сеткой контента и боковое содержание.
 * В режиме просмотра (uiMode !== 'edit') редактор скрыт, контент только читается.
 *
 * Заголовок слайда — место заливки (ТЗ «Заливка», подзадача 9): в правке клик по
 * названию делает его целью кнопки «Заливка» (фон заголовка, titleFill слайда),
 * в чтении и печати тот же фон рисуется по данным слайда. Рамка заголовка
 * (ТЗ «Рамка», подзадача 9) — то же место для кнопки «Рамка»: цвет, толщина,
 * скругление и тип линии лежат в titleBorder слайда.
 */
export default function TheoryBlock({ block }) {
  const isEditor = useAuthStore((state) => state.isEditor);
  const uiMode = useUiStore((state) => state.uiMode);
  const canEdit = isEditor && uiMode === 'edit';

  // Цепочка курса в чтении (ТЗ «Разделы», п. 4.2): на последнем слайде вместо
  // «Далее» — кнопка со следующим блоком. В правке цепочки нет.
  const chain = useChainNext(block, !canEdit);

  const storeBlockId = useContentStore((state) => state.blockId);
  const allSlides = useContentStore((state) => state.slides);
  const activeSlideId = useContentStore((state) => state.activeSlideId);
  const loading = useContentStore((state) => state.loading);
  const loaded = useContentStore((state) => state.loaded);
  const error = useContentStore((state) => state.error);
  const fetchSlides = useContentStore((state) => state.fetchSlides);
  const setActiveSlide = useContentStore((state) => state.setActiveSlide);
  const addSlide = useContentStore((state) => state.addSlide);
  const updateSlide = useContentStore((state) => state.updateSlide);
  const deleteSlide = useContentStore((state) => state.deleteSlide);
  const duplicateSlide = useContentStore((state) => state.duplicateSlide);
  const reorderSlides = useContentStore((state) => state.reorderSlides);
  const addContent = useContentStore((state) => state.addContent);
  const updateContent = useContentStore((state) => state.updateContent);
  const deleteContent = useContentStore((state) => state.deleteContent);
  const duplicateContent = useContentStore((state) => state.duplicateContent);
  const reorderContents = useContentStore((state) => state.reorderContents);

  const sameBlock = storeBlockId === block.id;
  const slides = sameBlock ? allSlides : EMPTY_SLIDES;
  const activeIndex = slides.findIndex((slide) => slide.id === activeSlideId);
  const activeSlide = activeIndex >= 0 ? slides[activeIndex] : slides[0] ?? null;
  const showSkeleton = slides.length === 0 && (loading || !sameBlock);
  const showEmpty = sameBlock && loaded && !loading && slides.length === 0 && !error;

  const [editorInstance, setEditorInstance] = useState(null);
  const fillDark = useFillDark();
  const borderDark = useBorderDark();
  const [titleDraft, setTitleDraft] = useState('');
  // «Переименовать» слайда в «Содержании» (ТЗ «Переименование в содержании»,
  // п. 1–3): поле ввода на месте названия строки списка слайдов
  const [renamingSlideId, setRenamingSlideId] = useState(null);
  const [slideRenameDraft, setSlideRenameDraft] = useState('');
  const renamingSlideRef = useRef(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);
  const titleTimer = useRef(null);

  // Шаг 17: поиск по документу — панель, подсветка найденного фрагмента
  // и отложенная прокрутка к нему после переключения слайда.
  const [searchOpen, setSearchOpen] = useState(false);
  const [foundContentId, setFoundContentId] = useState(null);
  const pendingScroll = useRef(null);
  // Слайд, к которому относится подсветка: при переключении слайда её надо
  // снять, а при переходе из поиска на другой слайд — оставить на новом.
  const foundSlide = useRef(null);

  // «Содержание слайда»: фрагменты активного слайда в порядке contents и
  // активный пункт — он меняется при прокрутке (IntersectionObserver) и по клику.
  const activeContents = activeSlide?.contents ?? EMPTY_CONTENTS;
  const { activeId: activeContentId, select: selectContent } = useActiveContent(activeContents);

  // Сколько карточек ещё помещается на слайд (п. 2 ТЗ): лимит 20, считая
  // вложенные. Мест нет — «Карточки» нет в меню добавления, а сервер всё равно
  // ответит 400, если в обход меню что-то попадёт на слайд
  const cardSlots = Math.max(0, CARD_LIMITS.perSlide - countCards(activeContents));

  // Внутренняя ссылка (Правка 6): переход по курсу и ?slide=<id> в адресе.
  // Параметр применяем один раз: иначе «Далее» будет возвращать на слайд-цель.
  const searchParams = useOptionalSearchParams();
  const onInternalLink = useInternalLink();
  const targetSlideId = searchParams.get('slide');
  const handledSlide = useRef(null);

  useEffect(() => {
    if (!targetSlideId || handledSlide.current === targetSlideId) return;
    if (!slides.some((slide) => slide.id === targetSlideId)) return;

    handledSlide.current = targetSlideId;
    setActiveSlide(targetSlideId);
  }, [targetSlideId, slides, setActiveSlide]);

  useEffect(() => {
    fetchSlides(block.id);
  }, [block.id, fetchSlides]);

  // Ctrl+F / Cmd+F открывают поиск, Esc закрывает панель (браузерный поиск
  // страницы здесь бесполезен: на экране только один слайд).
  useEffect(() => {
    const handler = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (event.key === 'Escape' && searchOpen) setSearchOpen(false);
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [searchOpen]);

  // Подсветка найденного фрагмента гаснет сама.
  useEffect(() => {
    if (!foundContentId) return undefined;

    const timer = setTimeout(() => setFoundContentId(null), 2400);
    return () => clearTimeout(timer);
  }, [foundContentId]);

  // Переключение слайда во время подсветки (ТЗ «Содержание слайда», п. 8):
  // подсветка снимается, её таймер гаснет вместе с ней. Исключение — переход
  // по результату поиска на другой слайд: подсветка уже поставлена для нового
  // слайда, и её нужно показать, когда карточки отрисуются.
  useEffect(() => {
    if (!foundContentId) return;
    if (foundSlide.current === activeSlide?.id) return;

    foundSlide.current = null;
    setFoundContentId(null);
  }, [activeSlide?.id, foundContentId]);

  // После переключения слайда прокручиваем к найденному фрагменту:
  // карточки нового слайда появляются только на следующем кадре.
  useEffect(() => {
    if (!pendingScroll.current) return undefined;

    const timer = setTimeout(() => {
      const contentId = pendingScroll.current;
      pendingScroll.current = null;
      document.querySelector(`[data-content-id="${contentId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);

    return () => clearTimeout(timer);
  }, [activeSlide?.id]);

  useEffect(() => {
    setTitleDraft(activeSlide?.title ?? '');
  }, [activeSlide?.id, activeSlide?.title]);

  // В режиме читателя переименование не продолжается: поле закрывается (п. 1 ТЗ)
  useEffect(() => {
    if (canEdit) return;
    renamingSlideRef.current = null;
    setRenamingSlideId(null);
  }, [canEdit]);

  useEffect(
    () => () => {
      if (titleTimer.current) clearTimeout(titleTimer.current);
    },
    [],
  );

  // Клик или Enter по результату поиска: открыть слайд и подсветить фрагмент.
  const handleSearchSelect = (result) => {
    const target = result.contentId ? document.querySelector(`[data-content-id="${result.contentId}"]`) : null;

    if (result.slideId === activeSlide?.id) {
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      pendingScroll.current = result.contentId;
      setActiveSlide(result.slideId);
    }

    foundSlide.current = result.slideId;
    setFoundContentId(result.contentId);
  };

  // Клик по пункту «Содержания слайда»: тот же механизм, что у поиска, —
  // карточка фрагмента подсвечивается content-card--found на 2,4 с. Прокрутка
  // идёт к её верхней кромке: отступ под шапкой и тулбаром задан
  // scroll-margin-top у [data-content-id], поэтому цель не прячется за ними.
  const handleOutlineSelect = (contentId) => {
    if (!contentId) return;

    selectContent(contentId);
    foundSlide.current = activeSlide?.id ?? null;
    setFoundContentId(contentId);

    document
      .querySelector(`[data-content-id="${contentId}"]`)
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  const handleTitleChange = (value) => {
    setTitleDraft(value);

    if (!activeSlide) return;
    if (titleTimer.current) clearTimeout(titleTimer.current);

    titleTimer.current = setTimeout(() => {
      titleTimer.current = null;
      updateSlide(activeSlide.id, value);
    }, 700);
  };

  /**
   * «Переименовать» из меню «⋮» слайда (ТЗ «Переименование в содержании»,
   * п. 1–3): поле ввода встаёт на место названия строки «Содержания», в нём —
   * текущее название слайда. Как и в списке глоссария, поле одно: начать
   * переименование другого слайда или уйти в чтение — прежнее закрывается.
   */
  const startSlideRename = (slide) => {
    renamingSlideRef.current = slide.id;
    setRenamingSlideId(slide.id);
    setSlideRenameDraft(slide.title ?? '');
  };

  const stopSlideRename = () => {
    renamingSlideRef.current = null;
    setRenamingSlideId(null);
  };

  // Enter и уход фокуса сохраняют, Esc отменяет (п. 2, 6 ТЗ). Меняется
  // Slide.title — то же поле, что у названия в шапке слайда (п. 3 ТЗ), поэтому
  // список слайдов, шапка и печать показывают одно и то же. Пустое название
  // допустимо: в списке оно станет «Слайд N».
  const commitSlideRename = async () => {
    const slideId = renamingSlideRef.current;
    if (!slideId) return;

    const value = slideRenameDraft.replace(/\s+/g, ' ').trim();
    const slide = slides.find((item) => item.id === slideId);

    if (value === (slide?.title ?? '')) {
      stopSlideRename();
      return;
    }

    // У активного слайда в шапке может ждать автосохранение названия: гасим
    // таймер и кладём новое имя в черновик, иначе старое ушло бы позже нового
    if (slideId === activeSlide?.id) {
      if (titleTimer.current) {
        clearTimeout(titleTimer.current);
        titleTimer.current = null;
      }
      setTitleDraft(value);
    }

    setActionError(null);
    const result = await updateSlide(slideId, value);
    // Ошибку уже показал setActionError — поле остаётся открытым, чтобы поправить
    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    stopSlideRename();
  };

  const handleAddSlide = async () => {
    const result = await addSlide(block.id);
    if (!result.ok) setActionError(result.message);
  };

  const handleDeleteSlide = async () => {
    if (!pendingDelete) return;

    setDeleting(true);
    const result = await deleteSlide(pendingDelete.id);
    setDeleting(false);
    setPendingDelete(null);
    if (!result.ok) setActionError(result.message);
  };

  // Название слайда сохраняется с задержкой 700 мс (как автосохранение):
  // перед дублированием дожидаемся записи, чтобы копия получила актуальный текст.
  const flushTitle = async () => {
    if (!titleTimer.current || !activeSlide) return true;

    clearTimeout(titleTimer.current);
    titleTimer.current = null;

    const result = await updateSlide(activeSlide.id, titleDraft);
    if (!result.ok) {
      setActionError(result.message);
      return false;
    }

    return true;
  };

  /** «Дублировать» из меню «⋮»: копия встаёт следом за оригиналом и открывается. */
  const handleDuplicateSlide = async (slide) => {
    if (!slide) return;

    setActionError(null);
    if (slide.id === activeSlide?.id && !(await flushTitle())) return;

    const result = await duplicateSlide(slide.id);
    if (!result.ok) setActionError(result.message);
  };

  // Порядок слайдов: строка «Содержания» перетаскивается целиком (нативный drag)
  const slideIds = useMemo(() => slides.map((slide) => slide.id), [slides]);
  const handleReorderSlides = useCallback(
    async (orderedIds) => {
      const result = await reorderSlides(block.id, orderedIds);
      if (!result.ok) setActionError(result.message);
    },
    [block.id, reorderSlides],
  );
  const slideReorder = useListReorder(slideIds, handleReorderSlides);

  const handleAddContent = async (type, index) => {
    if (!activeSlide) return;

    const result = await addContent(activeSlide.id, type);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    const slide = useContentStore.getState().slides.find((item) => item.id === activeSlide.id);
    const ids = (slide?.contents ?? []).map((content) => content.id);
    const currentIndex = ids.indexOf(result.content.id);

    if (index !== null && index !== undefined && currentIndex !== index && index < ids.length - 1) {
      ids.splice(currentIndex, 1);
      ids.splice(index, 0, result.content.id);
      await reorderContents(activeSlide.id, ids);
    }
  };

  /**
   * Сохранение фрагмента слайда из его редактора (автосохранение 700 мс).
   *
   * Подпись пункта «Содержания слайда» (data.outlineTitle) правит сам список, а
   * не форма фрагмента, поэтому подписи сверяются со стором в момент отправки:
   * автосохранение могло встать в очередь ещё до переименования (правка текста
   * или шапки карточки, загрузка блока) и без сверки вернуло бы старое название
   * поверх нового (ТЗ «Переименование в содержании», п. 4, 8). Тот же приём,
   * что у черновика карточки в CardEditor (withFreshOutlineTitles).
   */
  const handleSaveContent = useCallback(
    (contentId, data) => {
      if (!activeSlide) return null;

      const current = useContentStore
        .getState()
        .slides.find((slide) => slide.id === activeSlide.id)
        ?.contents?.find((item) => item.id === contentId);
      // Сверяем только карточки: своего названия пункта у остальных типов нет
      const fresh = current?.type === 'card' ? current.data : null;

      return updateContent(activeSlide.id, contentId, {
        data: fresh ? withFreshOutlineTitles(data, fresh) : data,
      });
    },
    [activeSlide, updateContent],
  );

  const handleDeleteContent = (contentId) => {
    if (!activeSlide) return;
    deleteContent(activeSlide.id, contentId).then((result) => {
      if (!result.ok) setActionError(result.message);
    });
  };

  const handleWidthChange = (contentId, width) => {
    if (!activeSlide) return;
    updateContent(activeSlide.id, contentId, { width }).then((result) => {
      if (!result.ok) setActionError(result.message);
    });
  };

  const handleReorder = (orderedIds) => {
    if (!activeSlide) return;
    reorderContents(activeSlide.id, orderedIds).then((result) => {
      if (!result.ok) setActionError(result.message);
    });
  };

  /**
   * «Дублировать» из меню «⋮» фрагмента (ТЗ «Дублирование фрагментов и
   * карточек», п. 1–2, 7–8): копию делает сервер, порядок фрагментов приходит
   * в ответе и сразу ложится в стор. Несохранённые правки фрагмента уже
   * отправлены самой карточкой фрагмента — до этого вызова.
   */
  const handleDuplicateContent = async (content) => {
    if (!activeSlide || !content) return;

    setActionError(null);
    const result = await duplicateContent(activeSlide.id, content.id);
    if (!result.ok) setActionError(result.message);
  };

  /**
   * «Переименовать» карточки или подкарточки в «Содержании слайда» (ТЗ
   * «Переименование в содержании», п. 4, 7, 8): меняется только подпись пункта
   * — data.outlineTitle. Подкарточка лежит внутри внешней карточки, поэтому
   * сохраняется вся карточка слайда (`cardOutlineRename`), а порядок,
   * вложенность и активный пункт остаются прежними: id фрагментов не меняются,
   * список перестраивается только по новой подписи.
   */
  const handleRenameContent = async (contentId, outlineTitle) => {
    if (!activeSlide) return { ok: false };

    const target = cardOutlineRename(activeContents, contentId, outlineTitle);
    if (!target) return { ok: false };

    setActionError(null);
    const result = await updateContent(activeSlide.id, target.contentId, { data: target.data });
    if (!result.ok) setActionError(result.message);
    return result;
  };

  const toolbarEditor = useMemo(
    () => (editorInstance && !editorInstance.isDestroyed ? editorInstance : null),
    [editorInstance],
  );

  // Заливка заголовка активного слайда (ТЗ «Заливка», подзадача 9): фон
  // названия. Цель называется по слайду — при переключении слайда это другое
  // место, и кнопка снова неактивна, пока не выбран новый заголовок.
  const slideTitleFill = activeSlide?.titleFill ?? null;
  const slideTitleBorder = activeSlide?.titleBorder ?? null;
  // Заголовок — одно место для двух кнопок: у заливки и рамки общий ref, чтобы
  // клик мимо снимал обе цели (п. 1.4 ТЗ)
  const titleRef = useRef(null);
  const titleFillTarget = useTitleFillTarget({
    id: `slide-title:${activeSlide?.id ?? 'none'}`,
    fill: slideTitleFill,
    apply: (next) => {
      if (!activeSlide) return;
      updateSlide(activeSlide.id, { titleFill: next }).then((result) => {
        if (!result.ok) setActionError(result.message);
      });
    },
    enabled: canEdit && Boolean(activeSlide),
    rootRef: titleRef,
  });
  // Рамка заголовка слайда (ТЗ «Рамка», подзадача 9): цвет, толщина,
  // скругление и тип линии — titleBorder слайда
  const titleBorderTarget = useBoxBorderTarget({
    id: `slide-title:${activeSlide?.id ?? 'none'}`,
    border: slideTitleBorder,
    apply: (next) => {
      if (!activeSlide) return;
      updateSlide(activeSlide.id, { titleBorder: next }).then((result) => {
        if (!result.ok) setActionError(result.message);
      });
    },
    enabled: canEdit && Boolean(activeSlide),
    rootRef: titleRef,
  });
  const titleStyle = {
    ...fillStyle(slideTitleFill, { dark: fillDark }),
    ...borderStyle(slideTitleBorder, { dark: borderDark }),
  };

  return (
    <section className="theory">
      {canEdit && (
        <Toolbar
          editor={toolbarEditor}
          types={THEORY_TYPES}
          onAddContent={(type) => handleAddContent(type, null)}
        />
      )}

      {slides.length > 0 &&
        (searchOpen ? (
          <DocumentSearch
            slides={slides}
            activeSlideId={activeSlide?.id ?? null}
            onSelect={handleSearchSelect}
            onClose={() => setSearchOpen(false)}
          />
        ) : (
          <div className="theory__search-row">
            <Button variant="ghost" size="sm" onClick={() => setSearchOpen(true)}>
              <Icon name="search" size={16} />
              Поиск по документу
            </Button>
            <span className="theory__search-hint">Ctrl + F</span>
          </div>
        ))}

      {actionError && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} />
          <span className="alert__text">{actionError}</span>
          <Button variant="ghost" size="sm" onClick={() => setActionError(null)}>
            Скрыть
          </Button>
        </div>
      )}

      <div className="theory__layout">
        <div className="theory__main">
          {error && (
            <div className="alert alert--error" role="alert">
              <Icon name="alert" size={18} />
              <span className="alert__text">{error}</span>
              <Button variant="ghost" size="sm" onClick={() => fetchSlides(block.id)}>
                Повторить
              </Button>
            </div>
          )}

          {showSkeleton && (
            <div className="slide-skeleton" aria-hidden="true">
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--line" />
              <span className="skeleton skeleton--line" />
            </div>
          )}

          {showEmpty && (
            <div className="empty-state empty-state--center">
              <Icon name="file" size={32} />
              <p className="empty-state__title">В блоке пока нет слайдов</p>
              {canEdit ? (
                <>
                  <p>Слайд — это страница теории: текст, картинки, видео и таблицы.</p>
                  <Button size="sm" onClick={handleAddSlide}>
                    <Icon name="plus" size={16} />
                    Добавить слайд
                  </Button>
                </>
              ) : (
                <p>Как только редактор добавит слайды, они появятся здесь.</p>
              )}
            </div>
          )}

          {activeSlide && (
            <>
              <div className="slide-head">
                <span className="slide-head__index">Слайд {activeIndex + 1}</span>

                {canEdit ? (
                  <input
                    className="input slide-head__title"
                    value={titleDraft}
                    placeholder="Название слайда"
                    aria-label="Название слайда"
                    style={titleStyle}
                    {...mergeTargetBinds(titleFillTarget.bind, titleBorderTarget.bind)}
                    onChange={(event) => handleTitleChange(event.target.value)}
                  />
                ) : (
                  <h2 className="slide-head__title" style={titleStyle}>
                    {activeSlide.title || `Слайд ${activeIndex + 1}`}
                  </h2>
                )}
              </div>

              <SlideGrid
                slide={activeSlide}
                canEdit={canEdit}
                allowCard
                cardSlots={cardSlots}
                checklistBlockId={canEdit ? null : block.id}
                highlightContentId={foundContentId}
                onAddContent={handleAddContent}
                onSaveContent={handleSaveContent}
                onDeleteContent={handleDeleteContent}
                onDuplicateContent={handleDuplicateContent}
                onWidthChange={handleWidthChange}
                onReorder={handleReorder}
                onActivateEditor={setEditorInstance}
                onLinkClick={onInternalLink}
              />

              <Navigation
                index={activeIndex}
                total={slides.length}
                reading={!canEdit}
                chain={chain}
                onPrev={() => setActiveSlide(slides[activeIndex - 1].id)}
                onNext={() => setActiveSlide(slides[activeIndex + 1].id)}
              />
            </>
          )}
        </div>

        <aside className="theory__side" aria-label="Содержание">
          <div className="theory__side-head">
            <h2 className="theory__side-title">Содержание</h2>
            {canEdit && (
              <Button variant="ghost" size="sm" onClick={handleAddSlide} title="Добавить слайд">
                <Icon name="plus" size={16} />
              </Button>
            )}
          </div>

          {slides.length === 0 ? (
            <p className="theory__side-empty">Слайдов пока нет</p>
          ) : (
            <ol className="slide-list">
              {slides.map((slide, index) => {
                const title = slide.title || `Слайд ${index + 1}`;
                const editing = canEdit && renamingSlideId === slide.id;
                // Пока в строке поле ввода, строку не тянем: иначе drag
                // перехватывал бы выделение текста в поле (как в глоссарии)
                const canDrag = canEdit && slides.length > 1 && !editing;
                const classes = ['slide-list__item'];

                if (slide.id === activeSlide?.id) classes.push('is-active');
                if (canEdit && !editing) classes.push('is-draggable');
                if (slideReorder.dragId === slide.id) classes.push('is-dragging');
                if (slideReorder.overId === slide.id && slideReorder.dragId !== slide.id) classes.push('is-drop-target');

                return (
                  <li
                    key={slide.id}
                    data-reorder-id={slide.id}
                    className={classes.join(' ')}
                    {...(canDrag ? slideReorder.rowProps(slide.id) : {})}
                    {...(canDrag ? slideReorder.handleProps(slide.id) : {})}
                  >
                    {editing ? (
                      <span className="slide-list__btn slide-list__btn--edit">
                        <span className="slide-list__index">{index + 1}</span>
                        <input
                          className="input input--sm slide-list__input"
                          value={slideRenameDraft}
                          autoFocus
                          placeholder="Название слайда"
                          aria-label="Название слайда в «Содержании»"
                          onChange={(event) => setSlideRenameDraft(event.target.value)}
                          onBlur={commitSlideRename}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              event.currentTarget.blur();
                            }
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              stopSlideRename();
                            }
                          }}
                        />
                        <span className="slide-list__count">
                          {slide.contentCount ?? slide.contents?.length ?? 0}
                        </span>
                      </span>
                    ) : (
                      <button type="button" className="slide-list__btn" onClick={() => setActiveSlide(slide.id)}>
                        <span className="slide-list__index">{index + 1}</span>
                        <span className="slide-list__title">{title}</span>
                        <span className="slide-list__count">{slide.contentCount ?? slide.contents?.length ?? 0}</span>
                      </button>
                    )}

                    {canEdit && !editing && (
                      <span className="slide-list__actions">
                        <Menu
                          label={`Действия со слайдом «${title}»`}
                          items={[
                            {
                              key: 'rename',
                              label: 'Переименовать',
                              icon: 'pencil',
                              onClick: () => startSlideRename(slide),
                            },
                            {
                              key: 'duplicate',
                              label: 'Дублировать',
                              icon: 'copy',
                              onClick: () => handleDuplicateSlide(slide),
                            },
                            {
                              key: 'delete',
                              label: 'Удалить',
                              icon: 'trash',
                              variant: 'danger',
                              onClick: () => setPendingDelete(slide),
                            },
                          ]}
                        />
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <LiveStatus text={slideReorder.notice} />

          {activeSlide && (
            <SlideOutline
              contents={activeContents}
              activeId={activeContentId}
              canRename={canEdit}
              onSelect={handleOutlineSelect}
              onRename={handleRenameContent}
            />
          )}

          <p className="theory__side-hint">{getBlockContentLabel('theory', slides.length)}</p>
        </aside>
      </div>

      {pendingDelete && (
        <ConfirmModal
          title="Удалить слайд?"
          message={
            <>
              <p className="modal__text">
                Слайд «{pendingDelete.title || 'Без названия'}» будет удалён вместе с контентом.
              </p>
              <p className="modal__text modal__text--muted">Действие нельзя отменить.</p>
            </>
          }
          loading={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleDeleteSlide}
        />
      )}
    </section>
  );
}
