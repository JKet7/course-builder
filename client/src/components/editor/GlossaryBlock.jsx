import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Icon from '../ui/Icon.jsx';
import CsvImportModal from '../block/CsvImportModal.jsx';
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
import { useOptionalSearchParams } from '../../utils/router.js';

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
  const reorderTerms = useGlossaryStore((state) => state.reorderTerms);
  const importTerms = useGlossaryStore((state) => state.importTerms);

  // Поиск и сортировка левой панели: по умолчанию список по алфавиту
  const [query, setQuery] = useState('');
  const [alphabetical, setAlphabetical] = useState(true);
  const [newTerm, setNewTerm] = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [importOpen, setImportOpen] = useState(false);

  // Внутренняя ссылка (Правка 6): ?term=<id> открывает термин, в том числе из другого раздела
  const searchParams = useOptionalSearchParams();
  const onInternalLink = useInternalLink();
  const targetTermId = searchParams.get('term');
  const handledTerm = useRef(null);

  useEffect(() => {
    fetchGlossary(block.id);
  }, [block.id, fetchGlossary]);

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
    if (!targetTermId || handledTerm.current === targetTermId) return;
    if (!terms.some((term) => term.id === targetTermId)) return;

    handledTerm.current = targetTermId;
    openTerm(targetTermId);
  }, [targetTermId, terms, openTerm]);

  // Навигация «Пред. / След.» идёт по тому же списку, что видит пользователь;
  // если активный термин скрыт фильтром — по всему разделу.
  const navList = useMemo(() => {
    const found = visible.findIndex((term) => term.id === activeTermId);
    return found >= 0 ? visible : list;
  }, [visible, list, activeTermId]);

  const navIndex = navList.findIndex((term) => term.id === activeTermId);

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
    const result = await deleteTerm(pendingDelete.id);
    setDeleting(false);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }

    setPendingDelete(null);
  };

  const showSkeleton = terms.length === 0 && (loading || !sameBlock);
  const showEmpty =
    sameBlock && loaded && !loading && terms.length === 0 && sections.length === 0 && !error;

  return (
    <section className="glossary-block">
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
        <div className="glossary-layout">
          <TermList
            terms={visible}
            activeTermId={activeTermId}
            query={query}
            alphabetical={alphabetical}
            canEdit={canEdit}
            onSelect={setActiveTerm}
            onQueryChange={setQuery}
            onAlphabeticalChange={setAlphabetical}
            onReorder={handleReorder}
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
                  highlighted={activeTerm.id === targetTermId}
                  onLinkClick={onInternalLink}
                  onSave={updateTerm}
                  onDelete={() => setPendingDelete(activeTerm)}
                />

                {navList.length > 1 && navIndex >= 0 && (
                  <TermNavigation
                    index={navIndex}
                    total={navList.length}
                    onPrev={() => stepTerm(-1)}
                    onNext={() => stepTerm(1)}
                  />
                )}
              </>
            ) : (
              <div className="empty-state empty-state--center glossary-term-empty">
                <Icon name="book" size={32} />
                <p className="empty-state__title">Выберите термин из списка слева</p>
                <p>Термин откроется здесь — вместе с определением и связанными терминами.</p>
              </div>
            )}
          </div>

          <SectionsPanel
            sections={sections}
            activeSectionId={activeSectionId}
            onSelect={setActiveSection}
          />
        </div>
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Удалить термин?"
          message={
            <>
              <p className="modal__text">Термин «{pendingDelete.term}» будет удалён вместе с определением.</p>
              <p className="modal__text modal__text--muted">Действие нельзя отменить.</p>
            </>
          }
          loading={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {importOpen && (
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

