import { create } from 'zustand';
import api, { getErrorMessage } from '../api/axios.js';

const EMPTY = {
  blockId: null,
  sections: [],
  terms: [],
  activeSectionId: null,
  activeTermId: null,
  lastTermBySection: {},
  loading: false,
  loaded: false,
  error: null,
};

/** Термин из ответа сервера: у старых записей related может отсутствовать. */
const toTerm = (term) => ({ ...term, related: Array.isArray(term.related) ? term.related : [] });

/** Термины одного раздела в порядке редактора (как их отдал сервер). */
export const sectionTerms = (terms = [], sectionId = null) =>
  sectionId ? terms.filter((term) => term.sectionId === sectionId) : [];

/** Термин по id среди всех разделов блока. */
export const findTerm = (terms = [], termId = null) =>
  (termId ? terms.find((term) => term.id === termId) : null) ?? null;

/**
 * Плоский список терминов, сгруппированный по разделам в их порядке и
 * отсортированный по `order` внутри раздела. Термины неизвестных разделов
 * остаются в конце, чтобы ничего не потерялось.
 */
const regroupTerms = (sections, terms) => {
  const known = new Set(sections.map((section) => section.id));
  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

  return [
    ...sections.flatMap((section) => [...sectionTerms(terms, section.id)].sort(byOrder)),
    ...terms.filter((term) => !known.has(term.sectionId)),
  ];
};

/** Счётчик терминов в «Содержании» считаем по локальному списку — он актуальнее. */
const withCounts = (sections, terms) =>
  sections.map((section) => ({ ...section, termsCount: sectionTerms(terms, section.id).length }));

/** Убирает удалённые термины из related у остальных — так же, как делает сервер. */
const stripRelated = (terms, removedIds) =>
  terms.map((term) =>
    term.related.some((id) => removedIds.has(id))
      ? { ...term, related: term.related.filter((id) => !removedIds.has(id)) }
      : term,
  );

/** Запоминает последний открытый термин раздела (возврат из «Содержания»). */
const rememberTerm = (lastTermBySection, term) =>
  term?.sectionId ? { ...lastTermBySection, [term.sectionId]: term.id } : lastTermBySection;

/** Активный раздел: сохранённый, если он ещё есть, иначе первый. */
const pickSectionId = (sections, preferredId) => {
  if (preferredId && sections.some((section) => section.id === preferredId)) return preferredId;
  return sections[0]?.id ?? null;
};

/** Термин, открытый в разделе: последний открытый, иначе первый, иначе null. */
const pickTermId = (terms, sectionId, preferredId) => {
  const list = sectionTerms(terms, sectionId);
  if (preferredId && list.some((term) => term.id === preferredId)) return preferredId;
  return list[0]?.id ?? null;
};

/**
 * Глоссарий блока «Глоссарий»: разделы (глоссарии) и термины внутри них.
 *
 * Раздел — отдельный «слайд» глоссария со своим названием, порядком и набором
 * терминов (как слайды памятки или теории). Термины блока приходят одним
 * списком и раскладываются по разделам через `sectionId`; порядок терминов —
 * авторский (`order`), сортировку по алфавиту включает компонент чекбоксом.
 */
export const useGlossaryStore = create((set, get) => ({
  ...EMPTY,

  /** GET /glossary-sections + GET /terms — разделы и термины блока одним заходом */
  fetchGlossary: async (blockId) => {
    set({ loading: true, error: null });

    try {
      const [sectionsResponse, termsResponse] = await Promise.all([
        api.get('/glossary-sections', { params: { blockId } }),
        api.get('/terms', { params: { blockId } }),
      ]);
      const sections = sectionsResponse.data.sections ?? [];
      const terms = regroupTerms(sections, (termsResponse.data.terms ?? []).map(toTerm));
      const activeSectionId = pickSectionId(sections, get().activeSectionId);
      const remembered = get().lastTermBySection[activeSectionId] ?? get().activeTermId;

      set({
        blockId,
        sections: withCounts(sections, terms),
        terms,
        activeSectionId,
        activeTermId: pickTermId(terms, activeSectionId, remembered),
        loading: false,
        loaded: true,
        error: null,
      });

      return terms;
    } catch (error) {
      set({
        ...EMPTY,
        blockId,
        loading: false,
        loaded: true,
        error: getErrorMessage(error, 'Не удалось загрузить глоссарий'),
      });
      return null;
    }
  },

  /** Прежнее имя загрузки: блок и проверки зовут `fetchTerms` */
  fetchTerms: (blockId) => get().fetchGlossary(blockId),

  /** GET /glossary-sections — только разделы (счётчики считаем по локальным терминам) */
  fetchSections: async (blockId) => {
    try {
      const { data } = await api.get('/glossary-sections', { params: { blockId } });
      const sections = data.sections ?? [];

      set({
        sections: withCounts(sections, get().terms),
        activeSectionId: pickSectionId(sections, get().activeSectionId),
      });
      return sections;
    } catch {
      return null;
    }
  },

  reset: () => set({ ...EMPTY }),

  /** Открыть раздел: в центре — последний открытый термин раздела или первый */
  setActiveSection: (sectionId) => {
    const { terms, lastTermBySection } = get();

    set({
      activeSectionId: sectionId,
      activeTermId: pickTermId(terms, sectionId, lastTermBySection[sectionId] ?? null),
    });
  },

  /** Открыть термин (клик в списке слева, переход по ссылке ?term=) */
  setActiveTerm: (termId) => {
    const term = findTerm(get().terms, termId);
    if (!term) return;

    set({
      activeTermId: term.id,
      activeSectionId: term.sectionId ?? get().activeSectionId,
      lastTermBySection: rememberTerm(get().lastTermBySection, term),
    });
  },

  /** Открыть термин по id из любого раздела — для «Связанных терминов» и ссылок */
  openTerm: (termId) => {
    const term = findTerm(get().terms, termId);
    if (!term) return null;

    get().setActiveTerm(term.id);
    return term;
  },

  /** POST /glossary-sections — новый пустой раздел («+ Новый глоссарий») */
  addSection: async (blockId, title) => {
    try {
      const { data } = await api.post('/glossary-sections', { blockId, title });

      set({
        sections: withCounts([...get().sections, data.section], get().terms),
        activeSectionId: data.section.id,
        activeTermId: null,
      });

      return { ok: true, section: data.section };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось добавить глоссарий'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** PUT /glossary-sections/:id — переименование раздела */
  renameSection: async (sectionId, title) => {
    try {
      const { data } = await api.put(`/glossary-sections/${sectionId}`, { title });
      const sections = get().sections.map((section) =>
        section.id === sectionId ? { ...section, ...data.section } : section,
      );

      set({ sections: withCounts(sections, get().terms) });
      return { ok: true, section: data.section };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось переименовать глоссарий'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** DELETE /glossary-sections/:id — термины раздела удаляются вместе с ним */
  deleteSection: async (sectionId) => {
    try {
      await api.delete(`/glossary-sections/${sectionId}`);

      const sections = get().sections.filter((section) => section.id !== sectionId);
      const removedIds = new Set(sectionTerms(get().terms, sectionId).map((term) => term.id));
      const terms = regroupTerms(
        sections,
        stripRelated(
          get().terms.filter((term) => !removedIds.has(term.id)),
          removedIds,
        ),
      );
      const activeSectionId = pickSectionId(
        sections,
        get().activeSectionId === sectionId ? null : get().activeSectionId,
      );
      const lastTermBySection = { ...get().lastTermBySection };
      delete lastTermBySection[sectionId];

      set({
        sections: withCounts(sections, terms),
        terms,
        activeSectionId,
        activeTermId: pickTermId(terms, activeSectionId, lastTermBySection[activeSectionId] ?? null),
        lastTermBySection,
      });

      return { ok: true };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось удалить глоссарий') };
    }
  },

  /** PUT /glossary-sections/reorder — порядок разделов в «Содержании» */
  reorderSections: async (blockId, orderedIds) => {
    try {
      const { data } = await api.put('/glossary-sections/reorder', { blockId, orderedIds });
      const sections = data.sections ?? [];

      set({
        sections: withCounts(sections, get().terms),
        terms: regroupTerms(sections, get().terms),
        activeSectionId: pickSectionId(sections, get().activeSectionId),
      });

      return { ok: true, sections };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось изменить порядок глоссариев') };
    }
  },

  /** POST /terms — термин встаёт в конец раздела (по умолчанию активного) */
  addTerm: async (blockId, term, definition, sectionId) => {
    const target = sectionId ?? get().activeSectionId ?? null;

    try {
      const { data } = await api.post('/terms', {
        blockId,
        term,
        definition,
        sectionId: target ?? undefined,
      });
      const created = toTerm(data.term);

      // Сервер сам создал раздел (блок был пуст) — перечитываем разделы.
      if (!get().sections.some((section) => section.id === created.sectionId)) {
        await get().fetchGlossary(blockId);
        return { ok: true, term: created };
      }

      const terms = regroupTerms(get().sections, [...get().terms, created]);

      set({
        terms,
        sections: withCounts(get().sections, terms),
        activeSectionId: created.sectionId,
        activeTermId: created.id,
        lastTermBySection: rememberTerm(get().lastTermBySection, created),
      });

      return { ok: true, term: created };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось добавить термин'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** PUT /terms/:id — правка, related и перенос в другой раздел (patch.sectionId) */
  updateTerm: async (termId, patch) => {
    try {
      const { data } = await api.put(`/terms/${termId}`, patch);
      const next = toTerm(data.term);
      const previous = get().terms.find((term) => term.id === termId) ?? null;
      const moved = Boolean(previous && next.sectionId && previous.sectionId !== next.sectionId);
      const terms = regroupTerms(
        get().sections,
        get().terms.map((term) => (term.id === termId ? next : term)),
      );

      set({
        terms,
        sections: withCounts(get().sections, terms),
        lastTermBySection: rememberTerm(get().lastTermBySection, next),
        // Перенесённый термин остаётся открытым — вместе с ним меняется активный раздел.
        ...(moved ? { activeSectionId: next.sectionId, activeTermId: next.id } : {}),
      });

      return { ok: true, term: next };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось сохранить термин'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** DELETE /terms/:id — сосед по разделу становится активным, related чистится */
  deleteTerm: async (termId) => {
    try {
      await api.delete(`/terms/${termId}`);

      const previous = get().terms.find((term) => term.id === termId) ?? null;
      const siblings = sectionTerms(get().terms, previous?.sectionId ?? get().activeSectionId);
      const index = siblings.findIndex((term) => term.id === termId);
      const neighbour = siblings[index + 1] ?? siblings[index - 1] ?? null;
      const terms = regroupTerms(
        get().sections,
        stripRelated(
          get().terms.filter((term) => term.id !== termId),
          new Set([termId]),
        ),
      );
      const activeTermId =
        get().activeTermId === termId ? neighbour?.id ?? null : get().activeTermId;
      const lastTermBySection = { ...get().lastTermBySection };

      if (previous && lastTermBySection[previous.sectionId] === termId) {
        if (neighbour) lastTermBySection[previous.sectionId] = neighbour.id;
        else delete lastTermBySection[previous.sectionId];
      }

      set({
        terms,
        sections: withCounts(get().sections, terms),
        activeTermId,
        lastTermBySection,
      });

      return { ok: true };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось удалить термин') };
    }
  },

  /** POST /terms/bulk — импорт CSV одной транзакцией в выбранный раздел */
  importTerms: async (blockId, items, sectionId) => {
    const target = sectionId ?? get().activeSectionId ?? null;

    try {
      const { data } = await api.post('/terms/bulk', {
        blockId,
        terms: items,
        sectionId: target ?? undefined,
      });
      const created = (data.terms ?? []).map(toTerm);

      // Сервер сам создал раздел (блок был пуст) — перечитываем разделы.
      if (created.some((term) => !get().sections.some((section) => section.id === term.sectionId))) {
        await get().fetchGlossary(blockId);
        return { ok: true, created: data.created ?? created.length, terms: created };
      }

      const terms = regroupTerms(get().sections, [...get().terms, ...created]);

      set({
        terms,
        sections: withCounts(get().sections, terms),
        activeTermId: get().activeTermId ?? created[0]?.id ?? null,
        lastTermBySection: created.reduce(rememberTerm, get().lastTermBySection),
      });

      return { ok: true, created: data.created ?? created.length, terms: created };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось импортировать термины'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** PUT /terms/reorder — авторский порядок терминов внутри раздела */
  reorderTerms: async (blockId, sectionId, orderedIds) => {
    try {
      const { data } = await api.put('/terms/reorder', { blockId, sectionId, orderedIds });
      const updated = (data.terms ?? []).map(toTerm);
      const byId = new Map(updated.map((term) => [term.id, term]));
      const terms = regroupTerms(
        get().sections,
        get().terms.map((term) => byId.get(term.id) ?? term),
      );

      set({ terms, sections: withCounts(get().sections, terms) });
      return { ok: true, terms: sectionTerms(terms, sectionId) };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось изменить порядок терминов') };
    }
  },

  /**
   * POST /terms/:id/duplicate — копия термина сразу после оригинала в его
   * разделе; стор вставляет копию следом и открывает её.
   */
  duplicateTerm: async (termId) => {
    try {
      const { data } = await api.post(`/terms/${termId}/duplicate`);
      const copy = toTerm(data.term);
      const terms = [...get().terms];
      const index = terms.findIndex((term) => term.id === termId);

      terms.splice(index < 0 ? terms.length : index + 1, 0, copy);

      const regrouped = regroupTerms(get().sections, terms);
      set({
        terms: regrouped,
        sections: withCounts(get().sections, regrouped),
        activeTermId: copy.id,
        activeSectionId: copy.sectionId ?? get().activeSectionId,
        lastTermBySection: rememberTerm(get().lastTermBySection, copy),
      });

      return { ok: true, term: copy };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось дублировать термин') };
    }
  },

  /** Перенос термина в другой раздел: на сервере он встаёт в конец нового раздела */
  moveTermToSection: (termId, sectionId) => get().updateTerm(termId, { sectionId }),
}));
