import { create } from 'zustand';
import api, { getErrorMessage } from '../api/axios.js';

/**
 * Разделы активного курса (ТЗ «Разделы», п. 3).
 *
 * Сервер — источник истины: разделы приходят из GET /api/sections?courseId=
 * в порядке курса. Блоки разделов лежат в blockStore (у блока есть sectionId
 * и свой order внутри раздела), поэтому дерево «раздел → блоки» собирает
 * utils/sections.js. Стор помнит courseId, чтобы не смешивать списки при
 * переходе между курсами.
 *
 * Мутации возвращают { ok: true, ... } | { ok: false, message, fieldErrors }.
 */
export const useSectionStore = create((set, get) => ({
  sections: [],
  courseId: null,
  loading: false,
  loaded: false,
  error: null,

  /** GET /sections?courseId= — разделы курса по порядку */
  fetchSections: async (courseId) => {
    set({ loading: true, error: null });

    try {
      const { data } = await api.get('/sections', { params: { courseId } });
      set({ sections: data.sections, courseId, loading: false, loaded: true, error: null });
      return data.sections;
    } catch (error) {
      set({
        sections: [],
        courseId,
        loading: false,
        loaded: true,
        error: getErrorMessage(error, 'Не удалось загрузить разделы'),
      });
      return null;
    }
  },

  /** POST /sections → раздел встаёт в конец списка разделов курса */
  addSection: async (courseId, payload) => {
    try {
      const { data } = await api.post('/sections', { ...payload, courseId });
      set({ sections: [...get().sections, data.section] });
      return { ok: true, section: data.section };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось создать раздел'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /** PUT /sections/:id — название, описание и обложка раздела */
  updateSection: async (id, patch) => {
    try {
      const { data } = await api.put(`/sections/${id}`, patch);
      set({
        sections: get().sections.map((section) => (section.id === id ? data.section : section)),
      });
      return { ok: true, section: data.section };
    } catch (error) {
      return {
        ok: false,
        message: getErrorMessage(error, 'Не удалось сохранить раздел'),
        fieldErrors: error?.response?.data?.errors ?? null,
      };
    }
  },

  /**
   * DELETE /sections/:id — блоки раздела сервер удаляет каскадом, поэтому
   * страница курса после успеха перечитывает и блоки (см. SectionDeleteModal).
   */
  deleteSection: async (id) => {
    try {
      const { data } = await api.delete(`/sections/${id}`);
      set({ sections: get().sections.filter((section) => section.id !== id) });
      return { ok: true, id: data.id ?? id, blocksCount: data.blocksCount ?? 0 };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось удалить раздел') };
    }
  },

  /**
   * PUT /sections/reorder — новый порядок разделов курса после перетаскивания
   * в аккордеоне (подзадача 10). Список разделов возвращается с сервера: он же
   * проставляет order и порядок ответа. orderedIds — полный список разделов.
   */
  reorderSections: async (courseId, orderedIds) => {
    try {
      const { data } = await api.put('/sections/reorder', { courseId, orderedIds });
      set({ sections: data.sections });
      return { ok: true, sections: data.sections };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось изменить порядок разделов') };
    }
  },

  /**
   * POST /sections/:id/duplicate — копия со всеми блоками встаёт сразу после
   * оригинала, у остальных разделов сдвигается порядок. Поэтому список
   * разделов перечитываем с сервера, а блоки копии подтягивает страница курса.
   */
  duplicateSection: async (id) => {
    try {
      const { data } = await api.post(`/sections/${id}/duplicate`);
      const courseId = data.section?.courseId ?? get().courseId;
      if (courseId) await get().fetchSections(courseId);
      return { ok: true, section: data.section };
    } catch (error) {
      return { ok: false, message: getErrorMessage(error, 'Не удалось дублировать раздел') };
    }
  },
}));
