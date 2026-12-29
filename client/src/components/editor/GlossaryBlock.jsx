import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';
import CsvImportModal from '../block/CsvImportModal.jsx';
import useChainNext from '../block/useChainNext.js';
import TermCard from '../glossary/TermCard.jsx';
import TermList from '../glossary/TermList.jsx';
import TermNavigation from '../glossary/TermNavigation.jsx';
import SectionsPanel from '../glossary/SectionsPanel.jsx';
import { useInternalLink } from '../content/useInternalLink.js';
import Toolbar from './toolbar/Toolbar.jsx';
import { useAuthStore } from '../../store/authStore.js';
import { useEditorStore } from '../../store/editorStore.js';
import { useUiStore } from '../../store/uiStore.js';
import { findTerm, sectionTerms, useGlossaryStore } from '../../store/glossaryStore.js';
import { csvToTerms, parseCsv } from '../../utils/csv.js';
import { contentBodyToText } from '../../utils/contentBody.js';
import { getBlockContentLabel, sortTerms } from '../../utils/helpers.js';
import { useOptionalLocation, useOptionalSearchParams } from '../../utils/router.js';

const EMPTY_SECTIONS = [];
const EMPTY_TERMS = [];

/**
 * Блок «Глоссарий»: несколько глоссариев (разделов) со своими терминами.
 *
 * Раскладка в три колонки: слева список терминов активного раздела, в центре
 * контент выбранного термина, справа «Содержание» со списком глоссариев.
 */
export default function GlossaryBlock({ block }) {
  const isEditor = useAuthStore((state) => state.isEditor);
  const uiMode = useUiStore((state) => state.uiMode);
  const canEdit = isEditor && uiMode === 'edit';

  // Панель инструментов применяет команды к определению термина в фокусе
  const activeEditor = useEditorStore((state) => state.activeEditor);

  const storeBlockId = useGlossaryStore((state) => state.blockId);
  const allSections = useGlossaryStore((state) => state.sections);
  const allTerms = useGlossaryStore((state) => state.terms);
  const activeSectionId = useGlossaryStore((state) => state.activeSectionId);
  const activeTermId = useGlossaryStore((state) => state.activeTermId);
  const loading = useGlossaryStore((state) => state.loading);
  const loaded = useGlossaryStore((state) => state.loaded);
  const error = useGlossaryStore((state) => state.error);
  const fetchGlossary = useGlossaryStore((state) => state.fetchGlossary);
  const setActiveSection = useGlossaryStore((state) => state.setActiveSection);
  const setActiveTerm = useGlossaryStore((state) => state.setActiveTerm);
  const openTerm = useGlossaryStore((state) => state.openTerm);
  const addTerm = useGlossaryStore((state) => state.addTerm);
  const updateTerm = useGlossaryStore((state) => state.updateTerm);
  const deleteTerm = useGlossaryStore((state) => state.deleteTerm);
  const duplicateTerm = useGlossaryStore((state) => state.duplicateTerm);
  const reorderTerms = useGlossaryStore((state) => state.reorderTerms);
  const addSection = useGlossaryStore((state) => state.addSection);
  const renameSection = useGlossaryStore((state) => state.renameSection);
  const deleteSection = useGlossaryStore((state) => state.deleteSection);
  const reorderSections = useGlossaryStore((state) => state.reorderSections);
  const importTerms = useGlossaryStore((state) => state.importTerms);

  // Поиск и сортировка левой панели: по умолчанию список по алфавиту
  const [query, setQuery] = useState('');
  const [alphabetical, setAlphabetical] = useState(true);
  const [newTerm, setNewTerm] = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  // Узкие экраны: список терминов скрыт и открывается кнопкой «Список терминов»
  const [termsOpen, setTermsOpen] = useState(false);

  // Внутренняя ссылка (Правка 6): ?term=<id> открывает термин, в том числе из другого раздела
  const searchParams = useOptionalSearchParams();
  const location = useOptionalLocation();
  const locationKey = location?.key ?? '';
  const onInternalLink = useInternalLink();
  const targetTermId = searchParams.get('term');
  // Метка «адрес перехода + термин»: повторный клик по той же ссылке — новый key
  // истории, и термин открывается снова, даже если адрес не изменился.
  const handledTerm = useRef(null);

  useEffect(() => {
    fetchGlossary(block.id);
  }, [block.id, fetchGlossary]);

  // Режим «Читатель»: поля и диалоги редактора закрываем, чтобы в просмотре
  // нельзя было продолжить правку, импорт или подтвердить удаление.
  useEffect(() => {
    if (canEdit) return;

    setNewTerm('');
    setPendingDelete(null);
    setActionError(null);
    setImportOpen(false);
  }, [canEdit]);

  const sameBlock = storeBlockId === block.id;
  const sections = sameBlock ? allSections : EMPTY_SECTIONS;
  const terms = sameBlock ? allTerms : EMPTY_TERMS;
  // Слева — только термины активного раздела, в центре — выбранный термин
  const list = sectionTerms(terms, activeSectionId);
  const activeTerm = findTerm(terms, activeTermId);

  const search = query.trim().toLowerCase();

  // Поиск идёт по названию и тексту определения; сортировка — только для показа,
  // в сторе порядок терминов остаётся авторским.
  const visible = useMemo(() => {
    const filtered = search
      ? list.filter(
          (term) =>
            term.term.toLowerCase().includes(search) ||
            contentBodyToText(term.definition, term.id).toLowerCase().includes(search),
        )
      : list;

    return alphabetical ? sortTerms(filtered) : filtered;
  }, [list, search, alphabetical]);

  useEffect(() => {
    if (!targetTermId) {
      handledTerm.current = null;
      return;
    }

    const marker = `${locationKey}:${targetTermId}`;
    if (handledTerm.current === marker) return;
    if (!terms.some((term) => term.id === targetTermId)) return;

    handledTerm.current = marker;
    setQuery('');
    openTerm(targetTermId);
  }, [targetTermId, locationKey, terms, openTerm]);

  // Смена глоссария из «Содержания»: список слева показываем целиком, без старого поиска
  const handleSelectSection = (sectionId) => {
    setQuery('');
    setActiveSection(sectionId);
  };

  // «Связанные термины»: открыть термин из любого раздела; фильтр слева сбрасываем,
  // чтобы термин был виден в списке своего раздела.
  const handleRelatedSelect = (termId) => {
    setQuery('');
    openTerm(termId);
  };

  // На узких экранах выбор термина прячет список — контент сразу на виду
  const handleSelectTerm = (termId) => {
    setActiveTerm(termId);
    setTermsOpen(false);
  };

  // Навигация «Пред. / След.» идёт по тому же списку, что видит пользователь;
  // если активный термин скрыт фильтром — по всему разделу.
  const navList = useMemo(() => {
    const found = visible.findIndex((term) => term.id === activeTermId);
    return found >= 0 ? visible : list;
  }, [visible, list, activeTermId]);

  const navIndex = navList.findIndex((term) => term.id === activeTermId);

  // Цепочка курса в чтении (ТЗ «Разделы», п. 4.2): на последнем термине вместо
  // «След.» — кнопка со следующим блоком. В правке цепочки нет.
  const chain = useChainNext(block, !canEdit);

  const relatedTerms = useMemo(
    () => (activeTerm?.related ?? []).map((id) => findTerm(terms, id)).filter(Boolean),
    [activeTerm, terms],
  );

  const stepTerm = (delta) => {
    const next = navList[navIndex + delta];
    if (navIndex >= 0 && next) setActiveTerm(next.id);
  };

  // Горячие клавиши ← / → — как в iSpring; в полях ввода и редактора не мешаем
  useEffect(() => {
    const handler = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (navIndex < 0 || navList.length < 2) return;

      event.preventDefault();
      stepTerm(event.key === 'ArrowLeft' ? -1 : 1);
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const handleAdd = async (event) => {
    event.preventDefault();
    const value = newTerm.trim();

    if (!value) {
      setActionError('Введите термин');
      return;
    }

    const result = await addTerm(block.id, value);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    setActionError(null);
    setNewTerm('');
  };

  // Новый порядок терминов после drag-and-drop (когда «В алфавитном порядке» выключено)
  const handleReorder = async (orderedIds) => {
    const result = await reorderTerms(block.id, activeSectionId, orderedIds);
    if (!result.ok) setActionError(result.message);
  };

  // Автосохранение открытого термина: перед дублированием дожидаемся его
  const termFlush = useRef(null);

  /**
   * «Дублировать» из меню «⋮»: сначала дожидаемся автосохранения определения
   * активного термина (700 мс), иначе копия получила бы старый текст.
   */
  const handleDuplicateTerm = async (term) => {
    if (!term) return;

    setActionError(null);

    if (term.id === activeTerm?.id) {
      const saved = await termFlush.current?.();
      if (saved && saved.ok === false) {
        setActionError('Термин не сохранён — копия не создана');
        return;
      }
    }

    const result = await duplicateTerm(term.id);
    if (!result.ok) setActionError(result.message);
  };

  // «+ Новый глоссарий»: сервер сам даёт имя «Раздел N» и ставит раздел в конец
  const handleAddSection = async () => {
    const result = await addSection(block.id);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    setActionError(null);
    setQuery('');
  };

  // Переименование из «Содержания»: панель ждёт результат, чтобы не закрыть поле при ошибке
  const handleRenameSection = async (sectionId, title) => {
    const result = await renameSection(sectionId, title);

    if (!result.ok) {
      setActionError(result.fieldErrors?.section ?? result.message);
      return result;
    }

    setActionError(null);
    return result;
  };

  // Порядок разделов после drag-and-drop в «Содержании»
  const handleReorderSections = async (orderedIds) => {
    const result = await reorderSections(block.id, orderedIds);
    if (!result.ok) setActionError(result.message);
  };

  const handleImport = async (items) => {
    const result = await importTerms(block.id, items);

    if (!result.ok) {
      return { ok: false, message: result.fieldErrors?.terms ?? result.message };
    }

    return { ok: true, created: result.created, message: `Добавлено терминов: ${result.created}` };
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;

    setDeleting(true);
    const result =
      pendingDelete.kind === 'section'
        ? await deleteSection(pendingDelete.item.id)
        : await deleteTerm(pendingDelete.item.id);
    setDeleting(false);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    setActionError(null);
    setPendingDelete(null);
  };

  const showSkeleton = terms.length === 0 && (loading || !sameBlock);
  const showEmpty =
    sameBlock && loaded && !loading && terms.length === 0 && sections.length === 0 && !error;

  return (
    <section
      className={canEdit ? 'glossary-block' : 'glossary-block glossary-block--read'}
      data-mode={canEdit ? 'edit' : 'read'}
    >
      {canEdit && <Toolbar editor={activeEditor} />}

      <div className="test-block__bar">
        <div className="test-block__stats">
          <span className="badge badge--purple">
            <Icon name="book" size={14} />
            {getBlockContentLabel('glossary', terms.length)}
          </span>
        </div>

        <div className="content-actions">
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
              <Icon name="upload" size={16} />
              Импорт CSV
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} />
          <span className="alert__text">{actionError}</span>
          <Button variant="ghost" size="sm" onClick={() => setActionError(null)}>
            Закрыть
          </Button>
        </div>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          <Icon name="alert" size={18} />
          <span className="alert__text">{error}</span>
          <Button variant="ghost" size="sm" onClick={() => fetchGlossary(block.id)}>
            Повторить
          </Button>
        </div>
      )}

      {canEdit && (
        <form className="glossary-new" onSubmit={handleAdd}>
          <input
            className="input"
            value={newTerm}
            placeholder="Новый термин"
            aria-label="Новый термин"
            onChange={(event) => setNewTerm(event.target.value)}
          />
          <Button type="submit" size="sm">
            <Icon name="plus" size={16} />
            Добавить термин
          </Button>
        </form>
      )}

      {showSkeleton && (
        <div className="slide-skeleton" aria-hidden="true">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--line" />
        </div>
      )}

      {showEmpty && (
        <div className="empty-state empty-state--center">
          <Icon name="book" size={32} />
          <p className="empty-state__title">Глоссарий пуст</p>
          <p>
            {canEdit
              ? 'Добавьте первый термин или импортируйте список из CSV.'
              : 'Преподаватель ещё не добавил термины.'}
          </p>
        </div>
      )}

      {(terms.length > 0 || sections.length > 0) && (
        <Button
          variant="secondary"
          size="sm"
          className="glossary-toggle"
          aria-expanded={termsOpen}
          aria-controls="glossary-terms"
          onClick={() => setTermsOpen((value) => !value)}
        >
          <Icon name="list" size={16} />
          Список терминов
        </Button>
      )}

      {(terms.length > 0 || sections.length > 0) && (
        <div className="glossary-layout">
          <TermList
            terms={visible}
            activeTermId={activeTermId}
            query={query}
            alphabetical={alphabetical}
            canEdit={canEdit}
            open={termsOpen}
            onSelect={handleSelectTerm}
            onQueryChange={setQuery}
            onAlphabeticalChange={setAlphabetical}
            onReorder={handleReorder}
            onDuplicate={canEdit ? handleDuplicateTerm : undefined}
            onDelete={canEdit ? (term) => setPendingDelete({ kind: 'term', item: term }) : undefined}
          />

          <div className="glossary__main">
            {activeTerm ? (
              <>
                <TermCard
                  key={activeTerm.id}
                  term={activeTerm}
                  canEdit={canEdit}
                  checklistBlockId={block.id}
                  related={relatedTerms}
                  sections={sections}
                  onSelectRelated={handleRelatedSelect}
                  flushRef={termFlush}
                  highlighted={activeTerm.id === targetTermId}
                  onLinkClick={onInternalLink}
                  onSave={updateTerm}
                  onDelete={() => setPendingDelete({ kind: 'term', item: activeTerm })}
                />

                {navIndex >= 0 &&
                  (navList.length > 1 || (chain && navIndex === navList.length - 1)) && (
                    <TermNavigation
                      index={navIndex}
                      total={navList.length}
                      chain={chain}
                      onPrev={() => stepTerm(-1)}
                      onNext={() => stepTerm(1)}
                    />
                  )}
              </>
            ) : (
              <div className="empty-state empty-state--center glossary-term-empty">
                <Icon name="book" size={32} />
                <p className="empty-state__title">
                  {list.length === 0 ? 'В этом глоссарии пока нет терминов' : 'Выберите термин из списка слева'}
                </p>
                <p>
                  {list.length === 0
                    ? canEdit
                      ? 'Добавьте первый термин в поле выше или откройте другой глоссарий в «Содержании».'
                      : 'Откройте другой глоссарий в «Содержании» справа.'
                    : 'Термин откроется здесь — вместе с определением и связанными терминами.'}
                </p>
              </div>
            )}
          </div>

          <SectionsPanel
            sections={sections}
            activeSectionId={activeSectionId}
            canEdit={canEdit}
            onSelect={handleSelectSection}
            onAdd={handleAddSection}
            onRename={handleRenameSection}
            onReorder={handleReorderSections}
            onDelete={(section) => setPendingDelete({ kind: 'section', item: section })}
          />
        </div>
      )}

      {canEdit && pendingDelete && (
        <ConfirmModal
          title={pendingDelete.kind === 'section' ? 'Удалить глоссарий?' : 'Удалить термин?'}
          message={
            <>
              <p className="modal__text">
                {pendingDelete.kind === 'section'
                  ? `Глоссарий «${pendingDelete.item.title || 'Без названия'}» будет удалён вместе со всеми терминами (${pendingDelete.item.termsCount ?? 0}).`
                  : `Термин «${pendingDelete.item.term}» будет удалён вместе с определением.`}
              </p>
              <p className="modal__text modal__text--muted">Действие нельзя отменить.</p>
            </>
          }
          loading={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {canEdit && importOpen && (
        <CsvImportModal
          title="Импорт терминов из CSV"
          hint="Один термин — одна строка. Файл читается локально, в браузере."
          columns="термин; определение"
          parse={(text) => csvToTerms(parseCsv(text).rows)}
          onImport={handleImport}
          onClose={() => setImportOpen(false)}
        />
      )}
    </section>
  );
}

