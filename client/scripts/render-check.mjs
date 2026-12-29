/**
 * Проверка рендера клиента без браузера: поднимает Vite в middleware-режиме,
 * грузит модули через SSR и рендерит страницы в строку. Ловит падения JSX,
 * неверные пропсы и импорты (сборка такие ошибки иногда пропускает).
 *
 * Запуск: node scripts/render-check.mjs
 */
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';

// Сторы читают localStorage на этапе импорта — подставляем заглушку до загрузки модулей.
const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
  key: (index) => [...memory.keys()][index] ?? null,
  get length() {
    return memory.size;
  },
};

const root = fileURLToPath(new URL('..', import.meta.url));
const results = [];

const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
};

const vite = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
});

try {
  const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
  const { default: CourseGrid } = await vite.ssrLoadModule('/src/components/course/CourseGrid.jsx');
  const { useAuthStore } = await vite.ssrLoadModule('/src/store/authStore.js');
  const { useCourseStore } = await vite.ssrLoadModule('/src/store/courseStore.js');
  const {
    checklistStorageKey,
    hasChecklistProgress,
    readChecklistProgress,
    resetChecklistProgress,
    setChecklistItemChecked,
  } = await vite.ssrLoadModule('/src/utils/checklistProgress.js');

  // В SSR zustand отдаёт snapshot из getInitialState(), поэтому «сидируем»
  // исходное состояние объекта (setState создаёт новый — его SSR не увидит).
  const seed = (store, patch) => {
    Object.assign(store.getInitialState(), patch);
  };

  const render = (Component, location = '/', props = {}) =>
    renderToStaticMarkup(
      React.createElement(StaticRouter, { location }, React.createElement(Component, props)),
    );

  const sampleCourses = [
    {
      id: 'course-1',
      title: 'Охрана труда',
      description: 'Базовый курс для новых сотрудников: теория и тесты.',
      blocksCount: 3,
      updatedAt: '2026-11-10T12:00:00.000Z',
    },
    {
      id: 'course-2',
      title: 'Пожарная безопасность',
      description: '',
      blocksCount: 1,
      updatedAt: '2026-11-11T09:30:00.000Z',
    },
  ];

  // 1. Страница входа
  const loginHtml = render(App, '/login');
  check('login: форма отрисована', loginHtml.includes('auth-card'));
  check('login: два поля', (loginHtml.match(/class="input"/g) ?? []).length === 2);
  check('login: кнопки редактора и читателя', loginHtml.includes('>Войти<') && loginHtml.includes('Войти, как читатель'));
  check('login: нет демо-логина и пароля', !loginHtml.includes('admin') && !loginHtml.includes('Демо-доступ'));
  check('login: боковая панель', loginHtml.includes('auth-hero'));

  // 2. Дашборд редактора со списком курсов
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useCourseStore, { courses: sampleCourses, loading: false, loaded: true, error: null });
  const editorHtml = render(App, '/');

  check('dashboard: заголовок', editorHtml.includes('>Курсы<'));
  check('dashboard: счётчик курсов', editorHtml.includes('page__counter">2<'));
  check('dashboard: карточки отрисованы', (editorHtml.match(/class="course-card"/g) ?? []).length === 2);
  check('dashboard: плитка добавления', editorHtml.includes('course-card--add'));
  check('dashboard: меню карточки', editorHtml.includes('Редактировать') && editorHtml.includes('Удалить'));
  check('dashboard: счётчик блоков', editorHtml.includes('3 блока') && editorHtml.includes('1 блок'));
  check('dashboard: дата отформатирована', editorHtml.includes('10.11.2026'));

  // 3. Дашборд читателя: без плитки добавления и без меню
  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  const readerHtml = render(App, '/');
  check('reader: нет плитки добавления', !readerHtml.includes('course-card--add'));
  check('reader: нет меню действий', !readerHtml.includes('menu__trigger'));
  check('reader: карточки на месте', readerHtml.includes('Охрана труда'));

  // 4. Пустой дашборд читателя
  seed(useCourseStore, { courses: [], loaded: true, loading: false });
  const emptyHtml = render(App, '/');
  check('empty: пустое состояние', emptyHtml.includes('Курсов пока нет'));

  // 5. Ошибка загрузки
  seed(useCourseStore, { courses: [], loaded: true, loading: false, error: 'Сервер недоступен' });
  const errorHtml = render(App, '/');
  check('error: алерт и кнопка повтора', errorHtml.includes('alert--error') && errorHtml.includes('Повторить'));

  // 5b. Скелетоны при первой загрузке
  seed(useCourseStore, { courses: [], loaded: false, loading: true, error: null });
  const loadingHtml = render(App, '/');
  check('loading: скелетоны карточек', (loadingHtml.match(/class="course-card skeleton-card"/g) ?? []).length === 4);

  // 6. CourseGrid напрямую (без стора) — проверка пропсов/ссылок
  const gridHtml = render(CourseGrid, '/', {
    courses: sampleCourses,
    onAdd: () => {},
    onEdit: () => {},
    onDelete: () => {},
  });
  check('grid: ссылки на курсы', gridHtml.includes('href="/course/course-1"'));
  check('grid: плитка добавления', gridHtml.includes('Добавить курс'));

  // 7. Модалки: создание, редактирование, удаление курса
  const { useUiStore } = await vite.ssrLoadModule('/src/store/uiStore.js');
  seed(useUiStore, { modal: { name: 'course-create', payload: null } });
  const createHtml = render(App, '/');
  check('modal: окно создания курса', createHtml.includes('modal-overlay') && createHtml.includes('Новый курс'));
  check('modal: поля формы', createHtml.includes('Название') && createHtml.includes('Описание'));
  check('modal: кнопка создания', createHtml.includes('Создать курс'));

  seed(useUiStore, { modal: { name: 'course-edit', payload: sampleCourses[0] } });
  const editHtml = render(App, '/');
  check(
    'modal: редактирование с данными',
    editHtml.includes('Редактировать курс') && editHtml.includes('Охрана труда'),
  );
  check('modal: описание подставлено', editHtml.includes('Базовый курс для новых сотрудников'));

  seed(useUiStore, { modal: { name: 'course-delete', payload: sampleCourses[0] } });
  const deleteHtml = render(App, '/');
  check(
    'modal: подтверждение удаления',
    deleteHtml.includes('Удалить курс?') && deleteHtml.includes('без возможности восстановления'),
  );
  check('modal: предупреждение о блоках', deleteHtml.includes('3 блока'));

  // Режим редактора: роль редактора и переключатель «Редактор» (uiMode = edit),
  // иначе карточки блоков рисуются как в чтении — цветной рамкой без бейджа.
  seed(useUiStore, { modal: null, uiMode: 'edit' });

  // 8. Страница курса: блоки, счётчики, действия редактора
  const { useBlockStore } = await vite.ssrLoadModule('/src/store/blockStore.js');

  const sampleCourse = {
    id: 'course-1',
    title: 'Охрана труда',
    description: 'Базовый курс для новых сотрудников.',
    blocksCount: 3,
    updatedAt: '2026-11-10T12:00:00.000Z',
  };

  const sampleBlocks = [
    {
      id: 'block-1',
      courseId: 'course-1',
      type: 'theory',
      title: 'Введение',
      description: 'Основные понятия и нормативная база',
      coverImage: null,
      contentCount: 3,
      order: 0,
      updatedAt: '2026-11-09T10:00:00.000Z',
    },
    {
      id: 'block-2',
      courseId: 'course-1',
      type: 'test',
      title: 'Итоговый тест',
      description: '',
      coverImage: null,
      contentCount: 5,
      order: 1,
      updatedAt: '2026-11-10T09:00:00.000Z',
    },
    {
      id: 'block-3',
      courseId: 'course-1',
      type: 'glossary',
      title: 'Термины',
      description: 'Словарь курса',
      coverImage: '/uploads/cover.png',
      contentCount: 12,
      order: 2,
      updatedAt: '2026-11-11T08:00:00.000Z',
    },
  ];

  seed(useCourseStore, { currentCourse: sampleCourse, courseLoading: false, courseError: null, courseNotFound: false });
  seed(useBlockStore, { courseId: 'course-1', blocks: sampleBlocks, loading: false, loaded: true, error: null });
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });

  const courseHtml = render(App, '/course/course-1');

  // Превью рендерим напрямую. Своей обложки у блока нет (ТЗ «Разделы», п. 2.2):
  // она переехала на раздел, и в превью её передаёт CoursePage пропом coverImage,
  // поэтому coverImage самого блока в разметку не попадает.
  // canEdit — вид редактора (бейдж и счётчик); превью в чтении проверяется ниже,
  // там оно рендерится внутри роутера, потому что содержит кнопку перехода.
  const { default: BlockPreview } = await vite.ssrLoadModule('/src/components/block/BlockPreview.jsx');
  const previewHtml = renderToStaticMarkup(
    React.createElement(BlockPreview, {
      block: sampleBlocks[2],
      canEdit: true,
      coverImage: '/uploads/section-cover.png',
    }),
  );
  check(
    'preview: обложка раздела, бейдж и описание блока',
    previewHtml.includes('src="/uploads/section-cover.png"') &&
      previewHtml.includes('Глоссарий') &&
      previewHtml.includes('Словарь курса'),
  );
  check(
    'preview: своя обложка блока (coverImage) больше не используется',
    !previewHtml.includes('/uploads/cover.png'),
  );
  const previewStubHtml = renderToStaticMarkup(
    React.createElement(BlockPreview, {
      block: { ...sampleBlocks[2], coverImage: '/uploads/cover.png' },
      canEdit: true,
    }),
  );
  check(
    'preview: без обложки раздела — заглушка с иконкой, даже если у блока остался coverImage',
    previewStubHtml.includes('block-preview__stub') && !previewStubHtml.includes('/uploads/cover.png'),
  );
  check('course: заголовок курса', courseHtml.includes('Охрана труда'));
  check('course: хлебные крошки', courseHtml.includes('breadcrumbs') && courseHtml.includes('href="/"'));
  check('course: описание курса', courseHtml.includes('Базовый курс для новых сотрудников.'));
  check('course: три карточки блоков', (courseHtml.match(/class="block-item[ "]/g) ?? []).length === 3);
  check('course: бейджи типов', ['Теория', 'Тест', 'Глоссарий'].every((label) => courseHtml.includes(label)));
  check(
    'course: счётчики содержимого',
    courseHtml.includes('3 слайда') && courseHtml.includes('5 вопросов') && courseHtml.includes('12 терминов'),
  );
  check('course: ссылки на блоки', courseHtml.includes('href="/block/block-1"') && courseHtml.includes('href="/block/block-3"'));
  check('course: карточка-кнопка «Добавить блок»', courseHtml.includes('course-blocks__add'));
  check('course: поиск блока в левой панели', courseHtml.includes('course-search') && courseHtml.includes('Поиск блока...'));
  check('course: превью блока без обложки', courseHtml.includes('block-preview__stub'));
  check(
    'course: краткое описание блока видно в списке и у редактора (п. 2.2 ТЗ)',
    (courseHtml.match(/class="block-item__description"/g) ?? []).length === 2 &&
      courseHtml.includes('Основные понятия и нормативная база') &&
      courseHtml.includes('Словарь курса'),
  );
  check(
    'course: превью выбранного блока',
    courseHtml.includes('block-preview__overlay') && courseHtml.includes('block-preview__title'),
  );
  check(
    'course: кнопка действия «Начать» у каждого блока',
    (courseHtml.match(/class="block-item__action"/g) ?? []).length === 3 && courseHtml.includes('>Начать'),
  );
  check(
    'course: меню настроек курса из пяти пунктов',
    ['Добавить блок', 'Загрузить блок', 'Редактировать курс', 'Скачать курс', 'Создать тему'].every((label) =>
      courseHtml.includes(label),
    ),
  );
  // Menu выводит подпись дважды на меню (кнопка «⋮» и список role="menu"),
  // поэтому считаем по title — он только у кнопки-триггера.
  check(
    'course: меню блока ⋮ у редактора',
    (courseHtml.match(/title="Действия с блоком"/g) ?? []).length === 3,
  );
  check(
    'course: рамка карточек в редакторе нейтральная',
    !courseHtml.includes('block-item--view') && !courseHtml.includes('block-preview--view'),
  );
  check(
    'course: в превью редактора бейдж и счётчик',
    courseHtml.includes('block-preview__badge') && courseHtml.includes('block-preview__count'),
  );
  check('course: счётчик блоков', courseHtml.includes('page__counter">3<'));
  check(
    'course: кнопка «Печать / PDF» ведёт на страницу печати',
    courseHtml.includes('Печать / PDF') && courseHtml.includes('href="/course/course-1/print"'),
  );

  // 8a. Блоки для читателя: без плитки добавления и меню действий
  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  const readerCourseHtml = render(App, '/course/course-1');
  check('course (reader): нет карточки добавления', !readerCourseHtml.includes('course-blocks__add'));
  check('course (reader): нет меню действий', !readerCourseHtml.includes('Действия с блоком'));
  check('course (reader): нет меню настроек курса', !readerCourseHtml.includes('Создать тему'));
  check('course (reader): кнопки «Начать» на месте', readerCourseHtml.includes('block-item__action'));
  check('course (reader): печать доступна', readerCourseHtml.includes('Печать / PDF'));

  // Чтение: тип блока показывает цветная рамка, а бейджа, счётчика и меню ⋮
  // в разметке нет (условный рендер, а не visibility:hidden).
  check(
    'course (reader): рамка карточки по типу блока',
    ['blue', 'green', 'purple'].every((color) =>
      readerCourseHtml.includes(`block-item--view block-item--${color}`),
    ),
  );
  check(
    'course (reader): название и описание блока в карточке',
    readerCourseHtml.includes('Введение') && readerCourseHtml.includes('block-item__description'),
  );
  check(
    'course (reader): aria-label с типом блока',
    ['теория', 'тест', 'глоссарий'].every((label) => readerCourseHtml.includes(`aria-label="Блок: ${label}"`)),
  );
  check(
    'course (reader): нет бейджа типа, счётчика и меню ⋮',
    !readerCourseHtml.includes('badge badge--') &&
      !readerCourseHtml.includes('block-item__count') &&
      !readerCourseHtml.includes('title="Действия с блоком"'),
  );
  check(
    'course (reader): превью с цветной рамкой, без бейджа и счётчика',
    readerCourseHtml.includes('block-preview--view') &&
      readerCourseHtml.includes('block-preview__action') &&
      !readerCourseHtml.includes('block-preview__badge') &&
      !readerCourseHtml.includes('block-preview__count'),
  );

  // Правка 10: сохранённые отметки чек-листа меняют действие блока
  // и добавляют кнопку «Сначала» для сброса прогресса.
  setChecklistItemChecked('block-1', 'content-3', '1', true);
  const progressCourseHtml = render(App, '/course/course-1');
  check(
    'course: при прогрессе — «Продолжить» и «Сначала»',
    progressCourseHtml.includes('>Продолжить') &&
      (progressCourseHtml.match(/block-item__reset/g) ?? []).length === 1 &&
      progressCourseHtml.includes('Сбросить все отметки в чек-листах блока'),
  );
  // Превью берёт ту же карточку блока, поэтому кнопка перехода в нём
  // тоже знает о сохранённой позиции читателя.
  check(
    'course (reader): кнопка превью следует прогрессу — «Продолжить»',
    /block-preview__action[^>]*>Продолжить/.test(progressCourseHtml),
  );

  resetChecklistProgress('block-1');
  const resetCourseHtml = render(App, '/course/course-1');
  check(
    'course: «Сначала» сбрасывает прогресс блока',
    !resetCourseHtml.includes('block-item__reset') &&
      !resetCourseHtml.includes('>Продолжить') &&
      resetCourseHtml.includes('>Начать') &&
      !hasChecklistProgress('block-1'),
  );

  setChecklistItemChecked('block-progress', 'content-1', '1', true);
  const stored = readChecklistProgress('block-progress');
  setChecklistItemChecked('block-progress', 'content-1', '1', false);
  check(
    'checklist (storage): отметка сохраняется и снимается',
    stored['content-1:1'] === true &&
      hasChecklistProgress('block-progress') === false &&
      Object.keys(readChecklistProgress('block-progress')).length === 0,
  );
  check(
    'checklist (storage): ключ блока привязан к blockId',
    checklistStorageKey('block-progress') === 'course-builder:checklist:block-progress',
  );
  resetChecklistProgress('block-progress');

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });

  // 8b. Курс не найден
  seed(useCourseStore, { currentCourse: null, courseNotFound: true });
  seed(useBlockStore, { courseId: 'course-1', blocks: [], loading: false, loaded: true, error: null });
  const missingCourseHtml = render(App, '/course/unknown');
  check('course: пустое состояние «не найден»', missingCourseHtml.includes('Курс не найден'));
  check('course: ссылка назад к курсам', missingCourseHtml.includes('К списку курсов'));

  // 8c. Ошибка загрузки блоков с кнопкой повтора
  seed(useCourseStore, { currentCourse: sampleCourse, courseNotFound: false });
  seed(useBlockStore, {
    courseId: 'course-1',
    blocks: [],
    loading: false,
    loaded: true,
    error: 'Сервер недоступен',
  });
  const blocksErrorHtml = render(App, '/course/course-1');
  check(
    'course: алерт ошибки блоков',
    blocksErrorHtml.includes('alert--error') && blocksErrorHtml.includes('Сервер недоступен'),
  );

  // 8d. Модалки блока
  seed(useBlockStore, { courseId: 'course-1', blocks: sampleBlocks, loading: false, loaded: true, error: null });

  seed(useUiStore, { modal: { name: 'block-create', payload: { courseId: 'course-1' } } });
  const blockCreateHtml = render(App, '/course/course-1');
  check('modal: окно создания блока', blockCreateHtml.includes('Новый блок'));
  check(
    'modal: три типа блока',
    ['Теория', 'Тест', 'Глоссарий'].every((label) => blockCreateHtml.includes(label)) &&
      !blockCreateHtml.includes('Памятка'),
  );
  check('modal: кнопка создания блока', blockCreateHtml.includes('Создать блок'));
  check(
    'modal: у блока нет поля обложки — только название и краткое описание',
    !blockCreateHtml.includes('cover-field') &&
      !blockCreateHtml.includes('Ссылка на обложку') &&
      blockCreateHtml.includes('Блок появится в конце курса'),
  );

  seed(useUiStore, { modal: { name: 'block-edit', payload: sampleBlocks[2] } });
  const blockEditHtml = render(App, '/course/course-1');
  check(
    'modal: настройки блока с данными',
    blockEditHtml.includes('Настройки блока') && blockEditHtml.includes('Термины'),
  );
  check('modal: тип заблокирован при контенте', blockEditHtml.includes('Тип нельзя изменить'));
  check(
    'modal: правка блока без обложки — coverImage старого блока в форму не попадает',
    !blockEditHtml.includes('cover-field') &&
      !blockEditHtml.includes('/uploads/cover.png') &&
      blockEditHtml.includes('Название и описание можно менять в любой момент'),
  );

  seed(useUiStore, { modal: { name: 'block-delete', payload: sampleBlocks[1] } });
  const blockDeleteHtml = render(App, '/course/course-1');
  check(
    'modal: удаление блока',
    blockDeleteHtml.includes('Удалить блок?') && blockDeleteHtml.includes('Итоговый тест'),
  );

  seed(useUiStore, { modal: null });

  // 8e. Все четыре типа блока: карточка и превью в чтении и в редакторе.
  // В чтении тип показывает цветная рамка (.block-item--view.block-item--<цвет>,
  // .block-preview--view.block-preview--<цвет>), а бейджа, счётчика и меню ⋮ нет.
  // В редакторе — бейдж, счётчик и ⋮ на месте, а рамка нейтральная.
  const typeBlocks = [
    {
      id: 'tb-1',
      courseId: 'course-1',
      type: 'theory',
      title: 'Первый блок',
      description: 'Описание первого блока',
      coverImage: null,
      contentCount: 2,
      order: 0,
    },
    {
      id: 'tb-2',
      courseId: 'course-1',
      type: 'test',
      title: 'Второй блок',
      description: 'Описание второго блока',
      coverImage: null,
      contentCount: 4,
      order: 1,
    },
    {
      id: 'tb-4',
      courseId: 'course-1',
      type: 'glossary',
      title: 'Третий блок',
      description: 'Описание третьего блока',
      coverImage: null,
      contentCount: 7,
      order: 2,
    },
  ];

  seed(useCourseStore, {
    currentCourse: { ...sampleCourse, blocksCount: 3 },
    courseLoading: false,
    courseError: null,
    courseNotFound: false,
  });
  seed(useBlockStore, { courseId: 'course-1', blocks: typeBlocks, loading: false, loaded: true, error: null });
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });

  // Редактор в режиме чтения (uiMode = view): роль есть, а вид — читательский.
  seed(useUiStore, { uiMode: 'view', modal: null });
  const viewTypesHtml = render(App, '/course/course-1');

  check(
    'course (view): цветная рамка по типу у всех трёх типов',
    ['blue', 'green', 'purple'].every((color) =>
      viewTypesHtml.includes(`block-item--view block-item--${color}`),
    ),
  );
  check(
    'course (view): aria-label с типом у каждого блока',
    ['теория', 'тест', 'глоссарий'].every((label) =>
      viewTypesHtml.includes(`aria-label="Блок: ${label}"`),
    ),
  );
  check(
    'course (view): название и описание',
    ['Первый блок', 'Второй блок', 'Третий блок'].every((title) => viewTypesHtml.includes(title)) &&
      viewTypesHtml.includes('Описание первого блока') &&
      (viewTypesHtml.match(/class="block-item__description"/g) ?? []).length === 3,
  );
  check(
    'course (view): кнопка перехода у каждого блока',
    (viewTypesHtml.match(/class="block-item__action"/g) ?? []).length === 3 && viewTypesHtml.includes('>Начать'),
  );
  check(
    'course (view): нет бейджа типа, счётчика и меню ⋮',
    ['Теория', 'Тест', 'Глоссарий'].every((label) => !viewTypesHtml.includes(label)) &&
      !viewTypesHtml.includes('badge badge--') &&
      !viewTypesHtml.includes('block-item__count') &&
      !viewTypesHtml.includes('title="Действия с блоком"'),
  );
  check(
    'course (view): превью с цветной рамкой по типу, без бейджа и счётчика',
    viewTypesHtml.includes('block-preview--view block-preview--blue') &&
      viewTypesHtml.includes('block-preview__action') &&
      !viewTypesHtml.includes('block-preview__badge') &&
      !viewTypesHtml.includes('block-preview__count'),
  );
  check('course (view): плитки «Добавить блок» нет', !viewTypesHtml.includes('course-blocks__add'));

  // Редактор в режиме редактора (uiMode = edit): всё как раньше.
  seed(useUiStore, { uiMode: 'edit', modal: null });
  const editTypesHtml = render(App, '/course/course-1');

  check(
    'course (edit): бейджи типов у всех трёх типов',
    ['blue', 'green', 'purple'].every((color) => editTypesHtml.includes(`badge badge--${color}`)) &&
      ['Теория', 'Тест', 'Глоссарий'].every((label) => editTypesHtml.includes(label)),
  );
  check(
    'course (edit): счётчики содержимого у всех трёх типов',
    editTypesHtml.includes('2 слайда') &&
      editTypesHtml.includes('4 вопроса') &&
      editTypesHtml.includes('7 терминов'),
  );
  check(
    'course (edit): рамка карточек нейтральная',
    !editTypesHtml.includes('block-item--view') && !editTypesHtml.includes('block-preview--view'),
  );
  check(
    'course (edit): меню ⋮ у каждого блока',
    (editTypesHtml.match(/title="Действия с блоком"/g) ?? []).length === 3,
  );
  check(
    'course (edit): в превью бейдж и счётчик',
    editTypesHtml.includes('block-preview__badge') && editTypesHtml.includes('block-preview__count'),
  );
  check('course (edit): плитка «Добавить блок» на месте', editTypesHtml.includes('course-blocks__add'));

  // Возвращаем исходные данные для следующих разделов
  seed(useCourseStore, { currentCourse: sampleCourse });
  seed(useBlockStore, { courseId: 'course-1', blocks: sampleBlocks, loading: false, loaded: true, error: null });

  // 9. Страница блока «Теория» (Шаг 9)
  const { useContentStore } = await vite.ssrLoadModule('/src/store/contentStore.js');
  const { default: TheoryBlock } = await vite.ssrLoadModule('/src/components/editor/TheoryBlock.jsx');
  const { default: BlockPlaceholder } = await vite.ssrLoadModule('/src/components/block/BlockPlaceholder.jsx');

  const docWith = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

  const sampleContents = [
    { id: 'content-1', slideId: 'slide-1', type: 'text', data: docWith('Текст теории'), dataVersion: 1, width: 100, order: 0 },
    {
      id: 'content-2',
      slideId: 'slide-1',
      type: 'text',
      data: docWith('Второй текст'),
      dataVersion: 1,
      width: 50,
      order: 1,
    },
    {
      id: 'content-3',
      slideId: 'slide-1',
      type: 'checklist',
      data: { title: 'Чек-лист', columns: 1, items: [{ id: '1', text: 'Пункт', checked: false }] },
      dataVersion: 1,
      width: 50,
      order: 2,
    },
  ];

  const sampleSlides = [
    { id: 'slide-1', blockId: 'block-1', title: 'Введение', order: 0, contents: sampleContents, contentCount: 3 },
    { id: 'slide-2', blockId: 'block-1', title: 'Основы', order: 1, contents: [], contentCount: 0 },
  ];

  const theoryBlock = {
    id: 'block-1',
    courseId: 'course-1',
    course: { id: 'course-1', title: 'Охрана труда' },
    type: 'theory',
    title: 'Введение',
    description: 'Основные понятия и нормативная база',
    contentCount: 3,
  };

  seed(useBlockStore, { currentBlock: theoryBlock, blockLoading: false, blockError: null, blockNotFound: false });
  seed(useContentStore, {
    blockId: 'block-1',
    slides: sampleSlides,
    activeSlideId: 'slide-1',
    loading: false,
    loaded: true,
    error: null,
  });
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });

  const blockHtml = render(App, '/block/block-1');
  check('block: заголовок и хлебные крошки', blockHtml.includes('Введение') && blockHtml.includes('/course/course-1'));
  check('block: бейдж типа и счётчик', blockHtml.includes('Теория') && blockHtml.includes('3 слайда'));
  check('block: кнопки редактора', blockHtml.includes('К курсу') && blockHtml.includes('Настройки') && blockHtml.includes('Удалить'));

  // Режим чтения: в шапке страницы блока остаётся только название — бейджа
  // типа и счётчика нет, как и в карточке блока на странице курса.
  seed(useUiStore, { uiMode: 'view', modal: null });
  const blockViewHtml = render(App, '/block/block-1');
  check(
    'block (view): в шапке только название — без бейджа типа и счётчика',
    blockViewHtml.includes('Введение') &&
      !blockViewHtml.includes('block-page__meta') &&
      !blockViewHtml.includes('block-page__count') &&
      !blockViewHtml.includes('3 слайда'),
  );
  check(
    'block (view): хлебные крошки и кнопка «К курсу» на месте',
    blockViewHtml.includes('/course/course-1') && blockViewHtml.includes('К курсу'),
  );
  // Читатель без переключателя режимов видит то же самое: только название
  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });
  const blockReaderHtml = render(App, '/block/block-1');
  check(
    'block (reader): в шапке нет бейджа типа и счётчика',
    blockReaderHtml.includes('Введение') && !blockReaderHtml.includes('block-page__meta'),
  );
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });

  const theoryHtml = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check('theory: панель инструментов', theoryHtml.includes('toolbar') && theoryHtml.includes('Добавить контент'));
  check('theory: кнопки форматирования', theoryHtml.includes('Жирный') && theoryHtml.includes('Курсив') && theoryHtml.includes('Ссылка'));

  // Кнопка «Цвет текста»: буква A, под ней полоска текущего цвета, справа ▾.
  // Раньше значок был «T + A» и не читался как «цвет букв».
  const colorButtonHtml =
    theoryHtml.match(/<button[^>]*class="[^"]*toolbar-color-text[^"]*"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
  check(
    'тулбар: кнопка «Цвет текста» — A с полоской и ▾ (без T рядом с A)',
    colorButtonHtml.includes('aria-label="Цвет текста"') &&
      colorButtonHtml.includes('aria-haspopup="menu"') &&
      colorButtonHtml.includes('toolbar-color-text__letter') &&
      colorButtonHtml.includes('toolbar-color-text__bar') &&
      !colorButtonHtml.includes('lucide-type'),
    colorButtonHtml.slice(0, 180),
  );
  check(
    'тулбар: кнопка выделения — своя иконка и свой класс, не «Цвет текста»',
    theoryHtml.includes('toolbar-color-highlight') &&
      theoryHtml.includes('aria-label="Выделение цветом"') &&
      !colorButtonHtml.includes('aria-label="Выделение цветом"'),
  );

  const formatGroupSource = await readFile(
    new URL('../src/components/editor/toolbar/FormatGroup.jsx', import.meta.url),
    'utf8',
  );
  check(
    'тулбар: палитра «Цвет текста» с заголовком и «Цветами системы»',
    formatGroupSource.includes('<span className="tool-colors__title">Цвет текста</span>') &&
      formatGroupSource.includes('<span className="tool-colors__title">Цвета системы</span>') &&
      formatGroupSource.includes('Цвет по умолчанию'),
  );
  check(
    'тулбар: выделение и цвет текста — разные кнопки (класс и иконка)',
    formatGroupSource.includes('buttonClassName="toolbar-color-highlight"') &&
      formatGroupSource.includes('icon="highlight"') &&
      formatGroupSource.includes('buttonClassName="toolbar-color-text"') &&
      formatGroupSource.includes('toolbar-color-text__glyph'),
  );

  const toolbarDropdownSource = await readFile(
    new URL('../src/components/editor/toolbar/ToolbarDropdown.jsx', import.meta.url),
    'utf8',
  );
  check(
    'тулбар: палитра ходит по стрелкам, закрывается по Esc, aria-label не пустой',
    toolbarDropdownSource.includes("event.key === 'ArrowDown'") &&
      toolbarDropdownSource.includes("event.key === 'ArrowUp'") &&
      toolbarDropdownSource.includes("event.key === 'Escape'") &&
      toolbarDropdownSource.includes('aria-label={ariaLabel ?? (label || title || undefined)}'),
  );
  check(
    'theory: группа списков',
    theoryHtml.includes('Многоуровневый список') &&
      theoryHtml.includes('Понизить уровень') &&
      theoryHtml.includes('Повысить уровень'),
  );
  check('theory: содержание с слайдами', theoryHtml.includes('Содержание') && theoryHtml.includes('Основы'));
  check('theory: навигация по слайдам', theoryHtml.includes('slide-nav') && theoryHtml.includes('1 / 2'));
  check('theory: поле названия слайда', theoryHtml.includes('Название слайда'));
  check('theory: карточки контента', (theoryHtml.match(/content-card__head/g) ?? []).length === 3);
  check('theory: подписи типов в правке', (theoryHtml.match(/content-card__type/g) ?? []).length === 3);
  check('theory: «плюсики» добавления', theoryHtml.includes('content-plus'));

  // 9a. «Содержание слайда» (ТЗ, п. 3.1): второй список правой панели — под
  // списком слайдов, по одному пункту на фрагмент активного слайда.
  const outlineAt = theoryHtml.indexOf('class="slide-outline"');
  const slideListAt = theoryHtml.indexOf('class="slide-list"');
  const sideEndAt = theoryHtml.indexOf('</aside>', slideListAt);

  check(
    'содержание слайда: блок под списком слайдов в панели теории',
    slideListAt > -1 && outlineAt > slideListAt && outlineAt < sideEndAt,
    `slide-list@${slideListAt}, slide-outline@${outlineAt}, /aside@${sideEndAt}`,
  );
  check(
    'содержание слайда: заголовок, счётчик и три пункта активного слайда',
    theoryHtml.includes('Содержание слайда') &&
      theoryHtml.includes('slide-outline__count">3<') &&
      (theoryHtml.match(/class="slide-outline__btn/g) ?? []).length === 3,
  );
  check(
    'содержание слайда: первый пункт активен и помечен aria-current',
    theoryHtml.includes('slide-outline__btn is-active') &&
      (theoryHtml.match(/aria-current="true"/g) ?? []).length === 1,
  );
  check(
    'содержание слайда: у пунктов тип, точка-маркер и подпись',
    ['text', 'checklist'].every((type) => theoryHtml.includes(`data-content-type="${type}"`)) &&
      (theoryHtml.match(/class="slide-outline__dot"/g) ?? []).length === 3 &&
      theoryHtml.includes('slide-outline__label">Текст теории<') &&
      theoryHtml.includes('slide-outline__label">Второй текст<') &&
      theoryHtml.includes('slide-outline__label">Чек-лист<'),
  );

  // Кнопка-переключатель списка (ТЗ, п. 3.3): в разметке есть всегда, на
  // десктопе скрыта стилями (см. responsive-check), на ≤900px открывает список.
  const outlineToggleHtml = theoryHtml.match(/<button[^>]*class="[^"]*outline-toggle[^"]*"[^>]*>/)?.[0] ?? '';
  check(
    'содержание слайда: кнопка «Показать содержание слайда» с aria-expanded и aria-controls',
    outlineToggleHtml.includes('aria-expanded="false"') &&
      outlineToggleHtml.includes('aria-controls="slide-outline-list"') &&
      theoryHtml.includes('Показать содержание слайда') &&
      theoryHtml.includes('id="slide-outline-list"') &&
      theoryHtml.includes('aria-label="Фрагменты слайда"'),
    outlineToggleHtml,
  );

  // Подписи всех восьми типов фрагментов (ТЗ, п. 3.2): та же таблица, что у
  // поиска и справки, — общий хелпер contentLabel.
  const { default: SlideOutline } = await vite.ssrLoadModule('/src/components/editor/SlideOutline.jsx');
  const outlineContents = [
    { id: 'outline-text', type: 'text', data: docWith('Правила охраны труда') },
    { id: 'outline-image', type: 'image', data: { alt: 'Схема эвакуации', url: '/uploads/a.png' } },
    { id: 'outline-video', type: 'video', data: { url: 'https://youtu.be/abc', caption: 'Инструктаж по ёмкостям' } },
    {
      id: 'outline-table',
      type: 'table',
      data: {
        columns: 2,
        rows: 2,
        cells: [
          ['Срок', 'Значение'],
          ['Проверка', 'Раз в год'],
        ],
        headerRow: true,
      },
    },
    {
      id: 'outline-checklist',
      type: 'checklist',
      data: { title: 'Чек-лист по ёмкостям', columns: 1, items: [{ id: '1', text: 'Слить', checked: false }] },
    },
    { id: 'outline-code', type: 'code', data: { language: 'javascript', filename: 'rules.js', code: 'const a = 1;' } },
    { id: 'outline-replica', type: 'replica', data: { character: 'Инспектор', side: 'left', text: 'Проверьте срок' } },
    {
      id: 'outline-audio',
      type: 'audio',
      data: { url: '/uploads/voice%20note.mp3', title: 'Озвучка инструктажа', duration: 65 },
    },
  ];
  const outlineLabels = [
    'Правила охраны труда',
    'Схема эвакуации',
    'Инструктаж по ёмкостям',
    'Срок',
    'Чек-лист по ёмкостям',
    'rules.js',
    'Инспектор',
    'Озвучка инструктажа',
  ];
  const outlineAll = render(SlideOutline, '/', { contents: outlineContents, activeId: 'outline-image' });
  const missingLabels = outlineLabels.filter((label) => !outlineAll.includes(`slide-outline__label">${label}<`));

  check(
    'содержание слайда: подписи всех восьми типов фрагментов',
    missingLabels.length === 0 &&
      outlineContents.every((content) => outlineAll.includes(`data-content-type="${content.type}"`)) &&
      (outlineAll.match(/class="slide-outline__btn/g) ?? []).length === 8,
    missingLabels.join(', ') || 'все на месте',
  );
  check('содержание слайда: счётчик совпадает с числом фрагментов', outlineAll.includes('slide-outline__count">8<'));
  check(
    'содержание слайда: активный пункт — по activeId, у пункта подсказка типа',
    (outlineAll.match(/aria-current="true"/g) ?? []).length === 1 &&
      /class="slide-outline__btn is-active"[^>]*data-content-type="image"/.test(outlineAll) &&
      outlineAll.includes('title="Картинка"'),
  );

  const outlineSingle = render(SlideOutline, '/', {
    contents: [outlineContents[2]],
    activeId: 'outline-video',
  });
  check(
    'содержание слайда: один фрагмент — один пункт, активен сразу',
    (outlineSingle.match(/class="slide-outline__btn/g) ?? []).length === 1 &&
      outlineSingle.includes('slide-outline__count">1<') &&
      outlineSingle.includes('aria-current="true"'),
  );

  const outlineEmpty = render(SlideOutline, '/', { contents: [], activeId: null });
  check(
    'содержание слайда: пустое состояние и счётчик 0',
    outlineEmpty.includes('На слайде пока нет фрагментов') &&
      outlineEmpty.includes('slide-outline__count">0<') &&
      !outlineEmpty.includes('slide-outline__btn') &&
      !outlineEmpty.includes('outline-toggle'),
  );

  // Слайд без фрагментов в самом блоке: пустое состояние вместо списка.
  seed(useContentStore, { activeSlideId: 'slide-2' });
  const emptySlideTheory = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check(
    'содержание слайда: слайд без фрагментов — пустое состояние',
    emptySlideTheory.includes('На слайде пока нет фрагментов') &&
      emptySlideTheory.includes('slide-outline__count">0<'),
  );
  seed(useContentStore, { activeSlideId: 'slide-1' });

  // Подсветка найденного фрагмента (общий механизм с DocumentSearch):
  // content-card--found получает только целевая карточка, data-content-id
  // остаётся на месте — по нему и прокручивает «Содержание слайда».
  const { default: ContentGrid } = await vite.ssrLoadModule('/src/components/content/ContentGrid.jsx');
  const foundGrid = render(ContentGrid, '/', {
    contents: sampleContents,
    canEdit: true,
    highlightContentId: 'content-2',
  });
  check(
    'содержание слайда: content-card--found только у целевой карточки',
    (foundGrid.match(/content-card--found/g) ?? []).length === 1 &&
      /class="content-card[^"]*content-card--found"[^>]*data-content-id="content-2"/.test(foundGrid),
    foundGrid.match(/<article[^>]*content-card--found[^>]*>/)?.[0] ?? 'карточка не найдена',
  );

  // «Плюсик» последнего ряда вставлял фрагмент туда же, куда нижний (в конец),
  // и в глоссарии они стояли друг под другом. Теперь «плюсик» есть
  // только у ряда, за которым идёт продолжение: 100 + (50 + 50) — один рядный.
  check(
    'grid: последний ряд без «плюсика» (нет дубля с нижним)',
    (theoryHtml.match(/Добавить фрагмент в этот ряд/g) ?? []).length === 1 &&
      (theoryHtml.match(/Добавить фрагмент в новый ряд/g) ?? []).length === 1 &&
      (theoryHtml.match(/slide-row slide-row--edit/g) ?? []).length === 2 &&
      (theoryHtml.match(/slide-row--add/g) ?? []).length === 1,
  );

  // Меню «плюсика» держим в состоянии React: у нативного <details> открытое
  // состояние оставалось в DOM, и после выбора типа меню «залипало».
  const gridSource = await readFile(new URL('../src/components/content/ContentGrid.jsx', import.meta.url), 'utf8');
  check(
    'grid: меню «плюсика» закрывается после выбора типа',
    !gridSource.includes('</details>') &&
      !gridSource.includes('<summary') &&
      gridSource.includes('aria-expanded={open}') &&
      /onSelect=\{\(type\) => \{[\s\S]{0,400}?setOpen\(false\);[\s\S]{0,120}?onPick\(type\);/.test(gridSource) &&
      gridSource.includes("event.key === 'Escape'") &&
      theoryHtml.includes('aria-expanded="false"'),
  );

  // Правка 3: одна панель инструментов на блок работает с полем в фокусе
  const { useEditorStore } = await vite.ssrLoadModule('/src/store/editorStore.js');
  const fakeEditor = { isDestroyed: false };

  useEditorStore.getState().setActiveEditor(fakeEditor);
  const editorRegistered = useEditorStore.getState().activeEditor === fakeEditor;

  useEditorStore.getState().releaseEditor(fakeEditor);
  check(
    'toolbar: активное поле запоминается и освобождается',
    editorRegistered && useEditorStore.getState().activeEditor === null,
  );
  // 9a. Шаг 17: поиск по документу
  const { default: DocumentSearch } = await vite.ssrLoadModule('/src/components/editor/DocumentSearch.jsx');

  check(
    'theory: кнопка поиска по документу',
    theoryHtml.includes('Поиск по документу') && theoryHtml.includes('Ctrl + F'),
  );

  const searchPanel = render(DocumentSearch, '/block/block-1', {
    slides: sampleSlides,
    activeSlideId: 'slide-1',
    initialQuery: 'второй',
    onSelect: () => {},
    onClose: () => {},
  });
  check(
    'search: результат с подсветкой',
    searchPanel.includes('doc-search__item') && searchPanel.includes('doc-search__match'),
  );
  check('search: слайд и фрагмент', searchPanel.includes('Слайд 1') && searchPanel.includes('Второй текст'));

  const emptySearch = render(DocumentSearch, '/block/block-1', {
    slides: sampleSlides,
    initialQuery: 'вертолёт',
    onSelect: () => {},
    onClose: () => {},
  });
  check('search: пустая выдача', emptySearch.includes('Ничего не найдено') && !emptySearch.includes('doc-search__item'));



  // 9a. Режим просмотра: без тулбара и действий над контентом
  seed(useUiStore, { uiMode: 'view' });
  const readerTheory = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check('theory (view): тулбар скрыт', !readerTheory.includes('Добавить контент'));
  check('theory (view): текст', readerTheory.includes('Текст теории') && readerTheory.includes('Второй текст'));
  check('theory (view): чек-лист отрисован', readerTheory.includes('content-checklist') && readerTheory.includes('Пункт'));
  check(
    'theory (view): «Содержание слайда» на месте, тулбара нет',
    readerTheory.includes('slide-outline') &&
      readerTheory.includes('Содержание слайда') &&
      readerTheory.includes('slide-outline__btn') &&
      !readerTheory.includes('Добавить контент'),
  );
  check('theory (view): нет удаления контента', !readerTheory.includes('Удалить фрагмент'));
  check(
    'theory (view): карточки без шапок и типов',
    !readerTheory.includes('content-card__head') && !readerTheory.includes('content-card__type'),
  );
  check(
    'theory (view): бесшовные карточки',
    (readerTheory.match(/content-card--view/g) ?? []).length === 3,
  );
  // Правка 10: чек-лист читателя интерактивен, сохранённая отметка
  // восстанавливается при повторном открытии блока.
  check(
    'theory (view): чек-лист с чекбоксами',
    readerTheory.includes('content-checklist--interactive') &&
      readerTheory.includes('class="content-checklist__check"') &&
      readerTheory.includes('type="checkbox"'),
  );
  setChecklistItemChecked('block-1', 'content-3', '1', true);
  const readerCheckedTheory = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check(
    'theory (view): сохранённая отметка восстановлена',
    readerCheckedTheory.includes('content-checklist--interactive') &&
      readerCheckedTheory.includes('class="is-checked"') &&
      readerCheckedTheory.includes('✓') &&
      readerCheckedTheory.includes('aria-label="Отметить пункт 1"'),
  );
  resetChecklistProgress('block-1');
  check(
    'theory (edit): авторский чек-лист без интерактивных чекбоксов',
    !theoryHtml.includes('content-checklist--interactive'),
  );

  // 9a2. Многоуровневый список в просмотре и печати (Правка 4)
  const { TiptapContent, default: ContentRenderer } = await vite.ssrLoadModule('/src/components/content/ContentRenderer.jsx');
  const listDoc = {
    type: 'doc',
    content: [
      {
        type: 'orderedList',
        attrs: { listId: 'list-view' },
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Первый' }] }],
          },
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Второй' }] },
              {
                type: 'bulletList',
                content: [
                  { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Маркер' }] }] },
                ],
              },
              {
                type: 'orderedList',
                content: [
                  {
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Вложенный' }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const listHtml = renderToStaticMarkup(React.createElement(TiptapContent, { doc: listDoc }));
  check('lists (view): номер первого уровня', listHtml.includes('data-list-label="1."'));
  check('lists (view): вложенный номер', listHtml.includes('data-list-label="2.1."'));
  check('lists (view): маркированный уровень', listHtml.includes('data-list-label="–"'));
  check('lists (view): висячий отступ уровня', listHtml.includes('--list-indent:1.9em'));
  check(
    'lists (view): номера не попали в текст',
    listHtml.includes('>Первый<') && !listHtml.includes('>1.<') && !listHtml.includes('1. Первый'),
  );

  // CSS маркера: номер прижат к тексту справа и растёт влево, в отступ уровня,
  // иначе длинный номер («1.2.1.») наезжает на текст пункта.
  const globalsCss = await readFile(new URL('../src/styles/globals.css', import.meta.url), 'utf8');
  const markerAt = globalsCss.indexOf('li[data-list-label]::before');
  const markerBlock = globalsCss.slice(markerAt, globalsCss.indexOf('}', markerAt));
  check('lists (css): маркер прижат к тексту справа', markerBlock.includes('right: calc(100% + 0.5em)'));
  check('lists (css): маркер не растёт вправо от отступа', !markerBlock.includes('left:'));

  // Правка 9: в просмотре карточка без рамки и фона, тело без отступов.
  const viewCardAt = globalsCss.indexOf('.content-card--view {');
  const viewCardBlock =
    viewCardAt === -1 ? '' : globalsCss.slice(viewCardAt, globalsCss.indexOf('}', viewCardAt));
  check(
    'view (css): карточка без рамки и фона',
    viewCardBlock.includes('border: 0') && viewCardBlock.includes('background: transparent'),
  );
  check('view (css): тело карточки без отступов', globalsCss.includes('.content-card--view .content-card__body {'));

  // Видео: ширина колонки работает и без соседей по ряду, выравнивание — внутри
  // колонки: карточка остаётся на своём месте в ряду, а не «улетает» в центр.
  const { contentRowSpans, docToText } = await vite.ssrLoadModule('/src/utils/helpers.js');
  const spansOf = (items) => JSON.stringify(contentRowSpans(items));

  check(
    'video (grid): видео держит авторскую ширину',
    spansOf([{ type: 'video', width: 33 }]) === '[4]',
    spansOf([{ type: 'video', width: 33 }]),
  );
  check(
    'video (css): карточку не центрируют авто-отступы',
    !globalsCss.includes(".slide-row > .content-card--video[data-align='center']"),
  );
  check(
    'video (css): выравнивание внутри колонки',
    globalsCss.includes(".content-card--video[data-align='center'] .content-video") &&
      globalsCss.includes(".content-card--video[data-align='right'] .content-video"),
  );
  check(
    'video (css): плеер не схлопывается при выравнивании',
    globalsCss.includes('.content-card--video .video-embed') &&
      globalsCss.includes('.content-card--video .video-player'),
  );

  // Ряд слайда — сетка из 12 колонок: 33 % = 4 колонки, поэтому 4 + 4 + 4 = 12
  // стоят в одной строке. Проценты flexBasis не учитывали gap (99 % + 24px), и
  // третий блок переносился вниз; «плюсик» ряда живёт в отступе справа.
  const rowAt = globalsCss.indexOf('\n.slide-row {');
  const rowBlock = rowAt === -1 ? '' : globalsCss.slice(rowAt, globalsCss.indexOf('}', rowAt));
  check('layout (css): ряд — сетка из 12 колонок', rowBlock.includes('grid-template-columns: repeat(12'), rowBlock);
  check(
    'layout (css): плюсик ряда не отнимает место у блоков',
    globalsCss.includes('.slide-row--add {') &&
      globalsCss.includes('.slide-row > .content-plus {') &&
      globalsCss.includes('padding-right: 32px'),
  );
  check(
    'layout (css): открытое меню «плюсика» подсвечивает кнопку',
    globalsCss.includes('.content-plus--open .content-plus__trigger') && !globalsCss.includes('.content-plus[open]'),
  );
  check(
    'layout (grid): три блока по 33 % — в одной строке',
    spansOf([{ width: 33 }, { width: 33 }, { width: 33 }]) === '[4,4,4]',
    spansOf([{ width: 33 }, { width: 33 }, { width: 33 }]),
  );
  check('layout (grid): 66 + 33 заполняют ряд', spansOf([{ width: 66 }, { width: 33 }]) === '[8,4]');
  check('layout (grid): два блока по 33 % — половины', spansOf([{ width: 33 }, { width: 33 }]) === '[6,6]');
  check('layout (grid): блок 33 % без соседей — весь ряд', spansOf([{ width: 33 }]) === '[12]');
  check(
    'layout (grid): одиночный блок не шире ряда',
    contentRowSpans([{ width: 66 }, { width: 66 }, { width: 66 }]).every((span) => span <= 12),
  );

  // Ряд слайда: три колонки по 33 % должны оставаться в одной строке. Жёсткий
  // минимум карточки (180px) переносил третий блок вниз ещё до 640px.
  const cardAt = globalsCss.indexOf('\n.content-card {');
  const cardBlock = cardAt === -1 ? '' : globalsCss.slice(cardAt, globalsCss.indexOf('}', cardAt));
  check('layout (css): карточка сжимается до ширины колонки', cardBlock.includes('min-width: 0'));
  check('layout (css): у карточки нет минимума 180px', !cardBlock.includes('min-width: 180px'));

  // Правка 10: состояния пункта чек-листа в режиме читателя.
  const checkedItemAt = globalsCss.indexOf('.content-checklist--interactive .content-checklist__list li.is-checked {');
  const checkedItemBlock =
    checkedItemAt === -1 ? '' : globalsCss.slice(checkedItemAt, globalsCss.indexOf('}', checkedItemAt));
  check(
    'checklist (css): выполненный пункт — светло-зелёный фон',
    checkedItemBlock.includes('background: #e8f5e9') && checkedItemBlock.includes('color: #4b5563'),
  );

  const checkedBoxAt = globalsCss.indexOf(
    '.content-checklist--interactive .content-checklist__check input:checked + .content-checklist__box {',
  );
  const checkedBoxBlock =
    checkedBoxAt === -1 ? '' : globalsCss.slice(checkedBoxAt, globalsCss.indexOf('}', checkedBoxAt));
  check(
    'checklist (css): отмеченный чекбокс — зелёный с галочкой',
    checkedBoxBlock.includes('background: #2e7d32') && checkedBoxBlock.includes('color: #ffffff'),
  );
  check(
    'checklist (css): текст выполненного пункта зачёркнут',
    globalsCss.includes('.content-checklist--interactive .content-checklist__list li.is-checked .content-checklist__text') &&
      globalsCss.includes('text-decoration: line-through'),
  );

  // Заливка чек-листа (ТЗ «Заливка», п. 2, 3.5): пункты в чтении и поля
  // заголовка/пунктов в редакторе не остаются белыми плашками — прозрачные и
  // с контрастным цветом текста плашки, как текст в печати
  const checklistFillItemAt = globalsCss.indexOf(
    '.content-fill .content-checklist--interactive .content-checklist__list li:not(.is-checked) {',
  );
  const checklistFillItemBlock =
    checklistFillItemAt === -1 ? '' : globalsCss.slice(checklistFillItemAt, globalsCss.indexOf('}', checklistFillItemAt));
  check(
    'checklist (fill css): пункт на заливке прозрачный, текст — цвет плашки',
    checklistFillItemBlock.includes('color: inherit') && checklistFillItemBlock.includes('background: transparent'),
    checklistFillItemBlock,
  );

  const checklistFillInputAt = globalsCss.indexOf('.content-fill .checklist-editor-form .input,');
  const checklistFillInputBlock =
    checklistFillInputAt === -1 ? '' : globalsCss.slice(checklistFillInputAt, globalsCss.indexOf('}', checklistFillInputAt));
  check(
    'checklist (fill css): поле в редакторе на заливке прозрачное',
    checklistFillInputBlock.includes('color: inherit') &&
      checklistFillInputBlock.includes('background: transparent') &&
      checklistFillInputBlock.includes('.content-fill .checklist-editor-form .tool-select'),
    checklistFillInputBlock,
  );

  const checklistFillBoxAt = globalsCss.indexOf('.content-fill .content-checklist__box {');
  const checklistFillBoxBlock =
    checklistFillBoxAt === -1 ? '' : globalsCss.slice(checklistFillBoxAt, globalsCss.indexOf('}', checklistFillBoxAt));
  check(
    'checklist (fill css): рамка отметки на заливке — цветом текста плашки',
    checklistFillBoxBlock.includes('color: inherit') && checklistFillBoxBlock.includes('currentColor'),
    checklistFillBoxBlock,
  );

  // Примечания к тексту (Правка 5): метка на слове, номер после него и подсказка
  const noteDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Пожарная',
            marks: [{ type: 'inlineNote', attrs: { noteId: 'note-a', text: 'Термин из ГОСТ' } }],
          },
          { type: 'text', text: ' безопасность ' },
          {
            type: 'text',
            text: 'важна',
            marks: [{ type: 'inlineNote', attrs: { noteId: 'note-b', text: 'Не путать с охраной труда' } }],
          },
        ],
      },
    ],
  };

  const noteHtml = renderToStaticMarkup(React.createElement(TiptapContent, { doc: noteDoc }));
  check(
    'notes (view): слово размечено меткой',
    noteHtml.includes('class="inline-note"') && noteHtml.includes('data-note-id="note-a"'),
  );
  check('notes (view): текст примечания в разметке', noteHtml.includes('data-note-text="Термин из ГОСТ"'));
  check(
    'notes (view): номер-индекс после слова',
    noteHtml.includes('class="inline-note__mark"') && noteHtml.includes('data-note-number="1"'),
  );
  check('notes (view): второе примечание нумеруется 2', noteHtml.includes('data-note-number="2"'));
  check(
    'notes (view): номер не попал в текст слова',
    noteHtml.includes('>Пожарная</span>') && !noteHtml.includes('>Пожарная1<'),
  );

  // Примечания заголовка термина идут первыми, тело продолжает нумерацию
  const { collectSlideNotes } = await vite.ssrLoadModule('/src/utils/notes.js');
  const offsetNotes = collectSlideNotes([{ id: 'offset-content', type: 'text', data: noteDoc }], 2);
  check(
    'notes: смещение продолжает нумерацию после заголовка',
    offsetNotes.offsetById.get('offset-content') === 2 &&
      offsetNotes.numberById.get('note-a') === 3 &&
      offsetNotes.numberById.get('note-b') === 4 &&
      offsetNotes.total === 4,
  );

  const noteMarkAt = globalsCss.indexOf('.inline-note__mark {');
  const noteMarkBlock = globalsCss.slice(noteMarkAt, globalsCss.indexOf('}', noteMarkAt));
  check('notes (css): номер примечания — верхний индекс', noteMarkBlock.includes('vertical-align: super'));
  check('notes (css): цвет номера — акцент темы', noteMarkBlock.includes('var(--color-primary)'));
  check('notes (css): подсказка примечания объявлена', globalsCss.includes('.note-tip {'));

  // Поле примечания: текстовое поле, счётчик и удаление в режиме правки
  const { default: NotePopover } = await vite.ssrLoadModule('/src/components/editor/toolbar/NotePopover.jsx');
  const popoverHtml = renderToStaticMarkup(
    React.createElement(NotePopover, {
      mode: 'edit',
      initialText: 'Текст примечания',
      onSave: () => {},
      onDelete: () => {},
      onClose: () => {},
    }),
  );
  check(
    'notes (view): поле примечания с удалением',
    popoverHtml.includes('note-popover__text') &&
      popoverHtml.includes('Текст примечания') &&
      popoverHtml.includes('Удалить'),
  );

  // Примечания в остальных типах контента (Правка 5): таблица, чек-лист, реплика.
  // Номера сквозные по слайду: noteOffset — примечания предыдущих фрагментов.
  const tableNoteContent = {
    id: 'content-table-notes',
    type: 'table',
    data: {
      columns: 2,
      rows: 1,
      headerRow: false,
      cells: [['Пожарная безопасность', 'Вторая ячейка']],
      notes: [
        { id: 'note-t1', text: 'Определение из ГОСТ', field: 'cell', ref: '0-0', from: 0, to: 8, word: 'Пожарная' },
      ],
    },
  };
  const tableNoteHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, { content: tableNoteContent, noteOffset: 2 }),
  );
  check(
    'notes (view): примечание в ячейке таблицы',
    tableNoteHtml.includes('class="inline-note"') && tableNoteHtml.includes('data-note-id="note-t1"'),
  );
  check(
    'notes (view): номер в ячейке сквозной по слайду',
    tableNoteHtml.includes('data-note-number="3"'),
    tableNoteHtml.slice(0, 200),
  );
  check(
    'notes (view): номер не попал в текст ячейки',
    tableNoteHtml.includes('>Пожарная</span>') && !tableNoteHtml.includes('Пожарная3'),
  );

  const checklistNoteContent = {
    id: 'content-checklist-notes',
    type: 'checklist',
    data: {
      title: 'Чек-лист',
      columns: 1,
      items: [{ id: '1', text: 'Проверить огнетушитель', checked: false }],
      notes: [
        { id: 'note-c1', text: 'Пункт инструкции 4.2', field: 'item', ref: '1', from: 9, to: 21, word: 'огнетушитель' },
      ],
    },
  };
  const checklistNoteHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, { content: checklistNoteContent, noteOffset: 0 }),
  );
  check(
    'notes (view): примечание в пункте чек-листа',
    checklistNoteHtml.includes('class="inline-note"') && checklistNoteHtml.includes('>огнетушитель</span>'),
  );
  check('notes (view): номер примечания в чек-листе', checklistNoteHtml.includes('data-note-number="1"'));

  const { default: NoteTip } = await vite.ssrLoadModule('/src/components/content/NoteTip.jsx');
  const tipHtml = renderToStaticMarkup(
    React.createElement(NoteTip, { tip: { text: 'Текст примечания', top: 10, left: 10, width: 280 }, onClose: () => {} }),
  );
  check(
    'notes (view): в подсказке только текст примечания',
    tipHtml.includes('note-tip__text') && !tipHtml.includes('Примечание 1') && !tipHtml.includes('note-tip__head'),
    tipHtml,
  );
  check(
    'notes (view): подсказку можно закрыть',
    tipHtml.includes('note-tip__close') && tipHtml.includes('Закрыть примечание'),
  );

  check('notes (css): поле с примечанием объявлено', globalsCss.includes('.note-field__badge {'));
  check('notes (css): кнопка примечания у поля', globalsCss.includes('.note-field__add {'));

  // ===== Внутренние ссылки (Правка 6) =====
  const linkDoc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Открыть ' },
          {
            type: 'text',
            text: 'тест',
            marks: [
              {
                type: 'link',
                attrs: {
                  href: '/block/b1?question=q1',
                  linkKind: 'internal',
                  targetType: 'question',
                  targetId: 'q1',
                  targetBlockId: 'b1',
                  targetLabel: 'Тест → Вопрос 2',
                  targetBadge: 'Вопрос',
                },
              },
            ],
          },
          { type: 'text', text: ' и ' },
          {
            type: 'text',
            text: 'сайт',
            marks: [{ type: 'link', attrs: { href: 'https://example.com', linkKind: 'external', newTab: true } }],
          },
        ],
      },
    ],
  };

  const linkHtml = renderToStaticMarkup(React.createElement(TiptapContent, { doc: linkDoc }));
  check(
    'links (view): внутренняя ссылка — span с подсказкой',
    linkHtml.includes('content-link content-link--internal') &&
      linkHtml.includes('title="Ведёт на: Тест → Вопрос 2"') &&
      !linkHtml.includes('href="/block/b1?question=q1"'),
    linkHtml,
  );
  check(
    'links (view): ссылка — только подчёркнутое слово, без плашки типа',
    !linkHtml.includes('content-link__type') && !linkHtml.includes('Показывать тип цели'),
    linkHtml,
  );
  check(
    'links (view): внешняя ссылка открывается в новой вкладке',
    linkHtml.includes('href="https://example.com"') &&
      linkHtml.includes('target="_blank"') &&
      linkHtml.includes('rel="noopener noreferrer"'),
  );

  const linkedHtml = renderToStaticMarkup(
    React.createElement(TiptapContent, { doc: linkDoc, onLinkClick: () => {} }),
  );
  check(
    'links (view): с обработчиком внутренняя ссылка кликабельна',
    linkedHtml.includes('<a href="/block/b1?question=q1"') && linkedHtml.includes('content-link--internal'),
    linkedHtml.slice(0, 240),
  );

  const tableLinkContent = {
    id: 'content-table-links',
    type: 'table',
    data: {
      columns: 1,
      rows: 1,
      headerRow: false,
      cells: [['Пожарная безопасность']],
      notes: [{ id: 'note-l1', text: 'Определение из ГОСТ', field: 'cell', ref: '0-0', from: 0, to: 8, word: 'Пожарная' }],
      links: [
        {
          id: 'link-l1',
          field: 'cell',
          ref: '0-0',
          from: 0,
          to: 8,
          word: 'Пожарная',
          kind: 'internal',
          href: '/block/b1?slide=s1',
          targetType: 'slide',
          targetId: 's1',
          targetBlockId: 'b1',
          targetLabel: 'Теория → Слайд 1',
          targetBadge: 'Слайд',
        },
      ],
    },
  };
  const tableLinkHtml = renderToStaticMarkup(React.createElement(ContentRenderer, { content: tableLinkContent }));
  check(
    'links (view): ссылка и примечание в одной ячейке',
    tableLinkHtml.includes('content-link content-link--internal') &&
      !tableLinkHtml.includes('content-link__type') &&
      tableLinkHtml.includes('class="inline-note"') &&
      tableLinkHtml.includes('data-note-id="note-l1"'),
    tableLinkHtml,
  );

  check('links (css): стиль ссылки объявлен', globalsCss.includes('.content-link {'));
  check('links (css): стиля плашки типа цели нет', !globalsCss.includes('.content-link__type'));
  check('links (css): дерево курса в диалоге', globalsCss.includes('.link-tree__block-btn {'));
  check('links (css): кнопка «Назад» в шапке', globalsCss.includes('.app-header__back {'));

  // Диалог ссылки: дерево курса, выбранная цель и настройки отображения
  const { default: LinkDialog } = await vite.ssrLoadModule('/src/components/editor/toolbar/LinkDialog.jsx');
  const { useLinkStore } = await vite.ssrLoadModule('/src/store/linkStore.js');

  seed(useLinkStore, {
    courseId: 'course-1',
    map: {
      id: 'course-1',
      title: 'Восточный Экспресс',
      blocks: [
        {
          id: 'b1',
          type: 'theory',
          title: 'Настройка системы',
          items: [
            { id: 's1', index: 0, title: 'Введение' },
            { id: 's2', index: 1, title: '' },
          ],
        },
        {
          id: 'b2',
          type: 'test',
          title: 'Тест по модулю 1',
          items: [{ id: 'q1', index: 0, title: 'Кто такой клиент' }],
        },
      ],
    },
    mapLoading: false,
    mapError: null,
    dialog: {
      mode: 'create',
      initial: {
        kind: 'internal',
        href: '',
        newTab: true,
        text: 'перейти',
        hasLink: false,
        target: {
          targetType: 'slide',
          targetId: 's1',
          targetBlockId: 'b1',
          targetLabel: 'Настройка системы → Слайд 1',
          targetBadge: 'Слайд',
        },
      },
      apply: () => true,
      remove: () => true,
    },
  });

  const linkDialogHtml = renderToStaticMarkup(React.createElement(LinkDialog));
  check(
    'links (dialog): вкладки типов ссылок',
    linkDialogHtml.includes('Внешняя ссылка') && linkDialogHtml.includes('Внутренняя ссылка'),
  );
  check(
    'links (dialog): дерево курса с элементами',
    linkDialogHtml.includes('Настройка системы') &&
      linkDialogHtml.includes('Слайд 1: Введение') &&
      linkDialogHtml.includes('Вопрос 1: Кто такой клиент'),
    linkDialogHtml.slice(0, 300),
  );
  check(
    'links (dialog): выбранная цель без галочки «тип цели»',
    linkDialogHtml.includes('Настройка системы → Слайд 1') && !linkDialogHtml.includes('Показывать тип цели'),
  );
  check(
    'links (dialog): текст ссылки и кнопки',
    linkDialogHtml.includes('Текст ссылки') &&
      linkDialogHtml.includes('value="перейти"') &&
      linkDialogHtml.includes('Сохранить'),
  );

  // Кнопка «← Назад» после перехода по внутренней ссылке
  const { default: BackLink } = await vite.ssrLoadModule('/src/components/layout/BackLink.jsx');

  seed(useLinkStore, { history: [] });
  const backEmptyHtml = render(BackLink, '/block/b1');
  check('links (back): без переходов кнопки нет', !backEmptyHtml.includes('app-header__back'));

  seed(useLinkStore, {
    history: [
      { pathname: '/block/b1', search: '?slide=s1' },
      { pathname: '/block/b2', search: '' },
    ],
  });
  const backHtml = render(BackLink, '/block/b3');
  const popped = useLinkStore.getState().popHistory();
  check(
    'links (back): кнопка и последний переход в истории',
    backHtml.includes('app-header__back') &&
      backHtml.includes('Назад') &&
      popped?.pathname === '/block/b2' &&
      useLinkStore.getState().history.length === 1,
    JSON.stringify(popped),
  );

  for (let index = 0; index < 25; index += 1) {
    useLinkStore.getState().pushHistory({ pathname: `/block/step-${index}`, search: '' });
  }
  check(
    'links (back): история переходов не растёт бесконечно',
    useLinkStore.getState().history.length === 20 &&
      useLinkStore.getState().history[19].pathname === '/block/step-24',
    String(useLinkStore.getState().history.length),
  );

  seed(useLinkStore, { history: [] });

  // Диалог открывается только по запросу: остальным проверкам он не мешает
  seed(useLinkStore, { dialog: null });

  // ===== Справка о блоке (Правка 7) =====
  const { useHelpStore } = await vite.ssrLoadModule('/src/store/helpStore.js');

  check('help (css): инструменты шапки', globalsCss.includes('.app-header__tools {'));
  check('help (css): модалка справки', globalsCss.includes('.help-modal {') && globalsCss.includes('.help-note--link {'));

  // Шапка закреплена, панели содержания отступают на её высоту
  check(
    'header (css): шапка закреплена вверху окна',
    /\.app-header \{[^}]*position: sticky/.test(globalsCss) && globalsCss.includes('--app-header-h'),
  );
  check(
    'header (css): содержание и инструменты отступают на высоту шапки',
    /\.theory__side[^{]*\{[^}]*top: calc\(var\(--app-header-h\) \+ var\(--toolbar-h\) \+ 16px\)/.test(globalsCss) &&
      /\.toolbar \{[^}]*top: calc\(var\(--app-header-h\) \+ 8px\)/.test(globalsCss),
  );
  check(
    'header (css): панель инструментов не наезжает на содержание',
    globalsCss.includes('--toolbar-h: 0px') &&
      /\.test-side \{[^}]*var\(--toolbar-h\)/.test(globalsCss) &&
      /\.glossary-panel \{[^}]*var\(--toolbar-h\)/.test(globalsCss),
  );

  seed(useBlockStore, {
    currentBlock: theoryBlock,
    blocks: sampleBlocks,
    blockLoading: false,
    blockError: null,
    blockNotFound: false,
  });
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });

  // Кнопки справки и настроек живут в шапке и появляются только на странице блока
  const blockPageHtml = render(App, '/block/block-1');
  check(
    'help (header): темы, настройки и справка на странице блока',
    blockPageHtml.includes('app-header__tools') &&
      blockPageHtml.includes('Темы оформления') &&
      blockPageHtml.includes('Настройки блока') &&
      blockPageHtml.includes('Справка о блоке'),
  );
  const dashboardHeaderHtml = render(App, '/');
  check('help (header): на дашборде кнопки блока скрыты', !dashboardHeaderHtml.includes('Справка о блоке'));

  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'view', modal: null });
  const readerBlockHtml = render(App, '/block/block-1');
  check(
    'help (header): читателю доступна справка, но не настройки',
    readerBlockHtml.includes('Справка о блоке') && !readerBlockHtml.includes('Настройки блока'),
  );

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });

  const sampleHelp = {
    block: { id: 'block-1', title: 'Введение', type: 'theory' },
    updatedAt: '2026-11-12T14:30:00.000Z',
    notes: [
      { noteId: 'n1', number: 1, text: 'Первое примечание', place: 'слайд 1', href: '/block/block-1?slide=slide-1' },
      { noteId: 'n2', number: 2, text: 'Второе примечание', place: 'слайд 2', href: '/block/block-1?slide=slide-2' },
    ],
    mentions: [
      {
        blockId: 'block-2',
        blockTitle: 'Настройка системы',
        blockType: 'theory',
        place: 'слайд 2',
        href: '/block/block-2?slide=s-2',
      },
      {
        blockId: 'block-3',
        blockTitle: 'Ключевые термины',
        blockType: 'glossary',
        place: 'термин «Охрана труда»',
        href: '/block/block-3?term=t-3',
      },
    ],
    totals: { notes: 2, mentions: 2 },
  };

  seed(useHelpStore, { blockId: 'block-1', help: sampleHelp, loading: false, error: null });
  seed(useUiStore, { modal: { name: 'block-help', payload: theoryBlock } });

  const helpHtml = render(App, '/block/block-1');
  check('help: заголовок с названием блока', helpHtml.includes('Справка: Введение'));
  check(
    'help: дата последнего изменения',
    helpHtml.includes('Дата последнего изменения:') && helpHtml.includes('12.11.2026'),
  );
  check('help: два раздела', helpHtml.includes('Сноски (примечания)') && helpHtml.includes('Упоминается в'));
  check(
    'help: нумерованный список сносок',
    helpHtml.includes('>1.<') && helpHtml.includes('Первое примечание') && helpHtml.includes('>2.<'),
  );
  check(
    'help (edit): сноски ведут к месту примечания',
    (helpHtml.match(/help-note--link/g) ?? []).length === 2 && helpHtml.includes('слайд 2'),
  );
  check(
    'help: упоминания с типом блока и местом',
    helpHtml.includes('Блок «Настройка системы» (слайд 2)') &&
      helpHtml.includes('Глоссарий «Ключевые термины» (термин «Охрана труда»)'),
  );

  seed(useUiStore, { uiMode: 'view' });
  const helpViewHtml = render(App, '/block/block-1');
  check(
    'help (view): сноски без перехода, упоминания остаются кнопками',
    !helpViewHtml.includes('help-note--link') && (helpViewHtml.match(/help-mention/g) ?? []).length >= 2,
  );

  seed(useUiStore, { uiMode: 'edit' });
  seed(useHelpStore, {
    blockId: 'block-1',
    help: { ...sampleHelp, notes: [], mentions: [], totals: { notes: 0, mentions: 0 } },
    loading: false,
    error: null,
  });
  const helpEmptyHtml = render(App, '/block/block-1');
  check(
    'help: пустые состояния',
    helpEmptyHtml.includes('Примечаний нет') && helpEmptyHtml.includes('Нет упоминаний'),
  );

  seed(useHelpStore, { blockId: 'block-1', help: null, loading: true, error: null });
  const helpLoadingHtml = render(App, '/block/block-1');
  check('help: состояние загрузки', helpLoadingHtml.includes('Загружаем справку') && helpLoadingHtml.includes('help-status'));

  seed(useHelpStore, { blockId: 'block-1', help: null, loading: false, error: 'Сервер недоступен' });
  const helpErrorHtml = render(App, '/block/block-1');
  check(
    'help: ошибка загрузки с повтором',
    helpErrorHtml.includes('alert--error') && helpErrorHtml.includes('Сервер недоступен') && helpErrorHtml.includes('Повторить'),
  );

  // Стор не держит данные закрытой модалки
  useHelpStore.getState().reset();
  check(
    'help (store): reset очищает справку',
    useHelpStore.getState().help === null && useHelpStore.getState().blockId === null,
  );

  seed(useHelpStore, { blockId: null, help: null, loading: false, error: null });
  seed(useUiStore, { modal: null, uiMode: 'edit' });

  // 9b. Читатель без слайдов
  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  seed(useContentStore, { slides: [], activeSlideId: null, loading: false, loaded: true, error: null });
  const emptyTheory = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check(
    'theory: пустое состояние без кнопки добавления',
    emptyTheory.includes('В блоке пока нет слайдов') && !emptyTheory.includes('Добавить слайд'),
  );

  // 9c. Ошибка загрузки слайдов
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useContentStore, { slides: [], activeSlideId: null, loading: false, loaded: true, error: 'Сервер недоступен' });
  const slidesError = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check('theory: алерт ошибки слайдов', slidesError.includes('Сервер недоступен') && slidesError.includes('Повторить'));

  // 9d. Заглушка для блока неизвестного типа
  const placeholderHtml = render(BlockPlaceholder, '/block/block-2', { block: { type: 'webinar' } });
  check('block (unknown): заглушка без редактора', placeholderHtml.includes('нет редактора'));

  // 9e. Блок не найден
  seed(useBlockStore, { currentBlock: null, blockLoading: false, blockError: null, blockNotFound: true });
  seed(useContentStore, { slides: sampleSlides, activeSlideId: 'slide-1', loaded: true, error: null });
  const missingBlockHtml = render(App, '/block/unknown');
  check(
    'block: пустое состояние «не найден»',
    missingBlockHtml.includes('Блок не найден') && missingBlockHtml.includes('К списку курсов'),
  );

  // 9f. Шаг 10: полноценные редакторы не-текстовых типов
  const { getVideoEmbed } = await vite.ssrLoadModule('/src/utils/helpers.js');

  check(
    'video helper: youtu.be',
    getVideoEmbed('https://youtu.be/abc123')?.embedUrl === 'https://www.youtube.com/embed/abc123',
  );
  check(
    'video helper: shorts',
    getVideoEmbed('https://www.youtube.com/shorts/xyz789')?.embedUrl === 'https://www.youtube.com/embed/xyz789',
  );
  check('video helper: vimeo', getVideoEmbed('https://vimeo.com/98765')?.provider === 'vimeo');
  check('video helper: прямой файл', getVideoEmbed('https://cdn.test/clip.mp4')?.provider === 'file');
  check('video helper: мусор отклонён', getVideoEmbed('просто текст') === null);

  const step10Contents = [
    {
      id: 'content-image',
      slideId: 'slide-10',
      type: 'image',
      data: { fileId: 'file-1', url: '/uploads/pixel.png', alt: 'Схема', caption: 'Схема процесса', width: 50, align: 'left' },
      dataVersion: 1,
      width: 50,
      order: 0,
    },
    {
      id: 'content-video',
      slideId: 'slide-10',
      type: 'video',
      data: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', caption: 'Инструктаж', align: 'right' },
      dataVersion: 1,
      width: 50,
      order: 1,
    },
    {
      id: 'content-table',
      slideId: 'slide-10',
      type: 'table',
      data: { columns: 2, rows: 2, cells: [['Шаг', 'Срок'], ['Первый', '1 день']], headerRow: true },
      dataVersion: 1,
      width: 100,
      order: 2,
    },
    {
      id: 'content-checklist',
      slideId: 'slide-10',
      type: 'checklist',
      data: {
        title: 'Перед стартом',
        columns: 2,
        items: [
          { id: '1', text: 'Каска', checked: true },
          { id: '2', text: 'Перчатки', checked: false },
        ],
      },
      dataVersion: 1,
      width: 100,
      order: 3,
    },
    {
      id: 'content-code',
      slideId: 'slide-10',
      type: 'code',
      data: { language: 'javascript', filename: 'index.js', code: 'const a = 1;' },
      dataVersion: 1,
      width: 50,
      order: 4,
    },
    {
      id: 'content-replica',
      slideId: 'slide-10',
      type: 'replica',
      data: {
        lines: [
          {
            id: 'line-1',
            character: 'Инспектор',
            side: 'right',
            position: 'auto',
            avatar: '',
            text: 'Соблюдайте правила.',
          },
        ],
        avatarSize: 72,
        bubbleColor: '',
        borderColor: '',
        borderWidth: 2,
        radius: 16,
        showTail: true,
        tail: 'auto',
        textAlign: 'left',
      },
      dataVersion: 1,
      width: 50,
      order: 5,
    },
  ];

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit' });
  seed(useContentStore, {
    blockId: 'block-1',
    slides: [
      { id: 'slide-10', blockId: 'block-1', title: 'Шаг 10', order: 0, contents: step10Contents, contentCount: 6 },
    ],
    activeSlideId: 'slide-10',
    loading: false,
    loaded: true,
    error: null,
  });

  const step10Edit = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check('step10: редактор картинки', step10Edit.includes('Описание для скринридера') && step10Edit.includes('Заменить'));
  check(
    'step10: редактор видео с плеером',
    step10Edit.includes('Ссылка на видео') && step10Edit.includes('youtube.com/embed/dQw4w9WgXcQ'),
  );
  check(
    'step10: выравнивание видео внутри колонки',
    step10Edit.includes('Выравнивание в колонке') &&
      step10Edit.includes('value="right"') &&
      step10Edit.includes('>Справа<'),
  );
  check(
    'step10: редактор таблицы с ячейками',
    step10Edit.includes('Первая строка — заголовок') &&
      (step10Edit.match(/class="table-editor__cell(?=[ "])/g) ?? []).length === 4,
    (step10Edit.match(/class="table-editor__cell[^"]*"/g) ?? []).slice(0, 6),
  );

  // ТЗ «Добавление строки выше выделения + перетаскивание строк и столбцов»:
  // у сетки редактора появились заголовки — номера строк (1…N) и буквы столбцов
  // (A, B, C…), они же ручки перестановки: в фокусе, с подсказкой о перестановке
  // и с подписью для программ чтения с экрана
  check(
    'step10: у таблицы есть заголовки строк (1, 2) и столбцов (A, B), угол пустой',
    (step10Edit.match(/table-editor__head--row/g) ?? []).length === 2 &&
      (step10Edit.match(/table-editor__head--col/g) ?? []).length === 2 &&
      (step10Edit.match(/table-editor__head--corner/g) ?? []).length === 1 &&
      /class="table-editor__head table-editor__head--row"[^>]*>1</.test(step10Edit) &&
      /class="table-editor__head table-editor__head--col"[^>]*>A</.test(step10Edit) &&
      step10Edit.includes('aria-label="Строка 1"') &&
      step10Edit.includes('aria-label="Столбец B"'),
    (step10Edit.match(/class="table-editor__head[^"]*"/g) ?? []).join(' | '),
  );
  check(
    'step10: заголовки — ручки перестановки: tabindex, подсказка и title',
    /class="table-editor__head table-editor__head--row"[^>]*tabindex="0"[^>]*aria-describedby="[^"]+"/.test(step10Edit) &&
      /class="table-editor__head table-editor__head--col"[^>]*tabindex="0"[^>]*aria-describedby="[^"]+"/.test(step10Edit) &&
      step10Edit.includes('Заголовок строки или столбца в фокусе') &&
      step10Edit.includes('Перетащите или возьмите с клавиатуры (пробел), чтобы переставить строку') &&
      step10Edit.includes('Перетащите или возьмите с клавиатуры (пробел), чтобы переставить столбец'),
    step10Edit.slice(step10Edit.indexOf('Заголовок строки или столбца'), step10Edit.indexOf('Заголовок строки или столбца') + 80),
  );
  check(
    'step10: сетка таблицы — группа с подписью «Таблица 2×2» и областью status',
    step10Edit.includes('role="group"') &&
      step10Edit.includes('aria-label="Таблица 2×2"') &&
      step10Edit.includes('aria-live="polite"'),
    step10Edit.slice(step10Edit.indexOf('role="group"'), step10Edit.indexOf('role="group"') + 90),
  );
  check(
    'step10: кнопки объединения и буфера обмена',
    step10Edit.includes('Объединить') &&
      step10Edit.includes('Разделить') &&
      step10Edit.includes('Скопировать') &&
      step10Edit.includes('Вставить из буфера'),
  );
  check('step10: чек-лист', step10Edit.includes('Добавить пункт') && step10Edit.includes('Перед стартом'));
  check('step10: редактор кода', step10Edit.includes('Имя файла') && step10Edit.includes('const a = 1;'));
  check('step10: реплика', step10Edit.includes('Текст реплики') && step10Edit.includes('Инспектор'));
  check('step10: заглушек Шага 10 нет', !step10Edit.includes('Шаге 10') && !step10Edit.includes('content-hint'));

  // Правка «Изображение», часть 1: ручки размера, обрезка, пропорции, маркеры
  check(
    'image (edit): восемь ручек размера',
    (step10Edit.match(/image-editor__handle--/g) ?? []).length === 8,
    (step10Edit.match(/image-editor__handle--[a-z]+/g) ?? []).join(','),
  );
  check(
    'image (edit): обрезка и сохранение пропорций',
    step10Edit.includes('Обрезать') && step10Edit.includes('Сохранять пропорции'),
  );
  check(
    'image (edit): панель маркеров и подсказка',
    step10Edit.includes('Маркеры') &&
      step10Edit.includes('Добавить маркер') &&
      step10Edit.includes('Клик по картинке — новый маркер'),
  );
  check(
    'image (edit): кнопки выравнивания',
    step10Edit.includes('aria-label="Выравнивание картинки"') &&
      (step10Edit.match(/aria-pressed=/g) ?? []).length >= 3,
  );
  check('image (edit): SVG среди форматов загрузки', step10Edit.includes('image/svg+xml'));
  check(
    'image (edit): панель рамок выделения',
    step10Edit.includes('Рамки выделения') &&
      step10Edit.includes('Добавить рамку') &&
      step10Edit.includes('image-shapes__add') &&
      step10Edit.includes('Пока пусто: выберите фигуру'),
  );
  check(
    'image (edit): слой рамок над картинкой',
    step10Edit.includes('image-editor__shapes') && step10Edit.includes('Рамки выделения'),
  );

  seed(useUiStore, { uiMode: 'view' });
  const step10View = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check('step10 (view): iframe плеера', step10View.includes('https://www.youtube.com/embed/dQw4w9WgXcQ'));
  check(
    'step10 (view): карточка видео с выравниванием',
    step10View.includes('content-card--video') && step10View.includes('data-align="right"'),
  );
  check(
    'step10 (view): картинка с alt и шириной',
    step10View.includes('alt="Схема"') && step10View.includes('width:50%'),
  );
  check(
    'step10 (view): таблица с шапкой',
    step10View.includes('<th') && step10View.includes('>Шаг<'),
    step10View.slice(step10View.indexOf('<th'), step10View.indexOf('<th') + 120),
  );
  check(
    'step10 (view): чек-лист в два столбца с чекбоксами',
    step10View.includes('content-checklist--two') &&
      step10View.includes('content-checklist--interactive') &&
      step10View.includes('type="checkbox"'),
  );
  check('step10 (view): код с языком и файлом', step10View.includes('JavaScript') && step10View.includes('index.js'));
  check(
    'step10 (view): диалог справа',
    step10View.includes('content-dialog__item--right') &&
      step10View.includes('Соблюдайте правила.') &&
      step10View.includes('Инспектор'),
  );
  check(
    'step10 (view): диалог — облако с хвостиком и аватар-заглушка',
    step10View.includes('content-dialog__bubble') &&
      // Реплика справа: персонаж стоит справа от облака, хвостик смотрит на него.
      step10View.includes('data-tail="right"') &&
      step10View.includes('content-dialog__avatar-letter'),
  );

  // Аватар в кружке: автор выбирает, какая часть картинки видна (avatarFocus)
  // и насколько крупно (avatarZoom) — кружок не режет картинку по центру.
  const { default: DialogView } = await vite.ssrLoadModule('/src/components/content/DialogView.jsx');
  const avatarHtml = (line) =>
    renderToStaticMarkup(
      React.createElement(DialogView, {
        data: { lines: [{ id: 'line-1', character: 'Клиент', avatar: 'data:image/png;base64,AAAA', ...line }] },
      }),
    );

  const focusHtml = avatarHtml({ avatarFocus: { x: 20, y: 80 }, avatarZoom: 2 });
  check('dialog (avatar): выбранная область картинки', focusHtml.includes('object-position:20% 80%'), focusHtml);
  check('dialog (avatar): масштаб внутри кружка', focusHtml.includes('scale(2)'));
  check('dialog (avatar): без выбора области — центр картинки', avatarHtml({}).includes('object-position:50% 50%'));
  check(
    'dialog (avatar): кривые значения приводятся к пределам',
    avatarHtml({ avatarFocus: { x: 300, y: -40 }, avatarZoom: 9 }).includes('object-position:100% 0%'),
  );
  check(
    'dialog (css): кружок обрезает картинку',
    globalsCss.includes('.content-dialog__avatar-img') && globalsCss.includes('object-fit: cover'),
  );

  // Заливка облачка реплики (подзадача 7 ТЗ «Заливка»): фон и контрастный цвет
  // текста приходят инлайном в --dialog-bubble-bg — её же красит хвостик
  const filledBubbleHtml = renderToStaticMarkup(
    React.createElement(DialogView, {
      data: { lines: [{ id: 'line-1', character: 'Клиент', text: 'Привет', fill: { color: '#8B2332' } }] },
    }),
  );
  check(
    'dialog (fill): фон облачка реплики и контрастный текст',
    filledBubbleHtml.includes('content-dialog__bubble--fill') &&
      filledBubbleHtml.includes('--dialog-bubble-bg:rgba(139, 35, 50, 1)') &&
      filledBubbleHtml.includes('color:#FFFFFF'),
    filledBubbleHtml,
  );
  const legacyBubbleHtml = renderToStaticMarkup(
    React.createElement(DialogView, {
      data: { bubbleColor: '#DBEAFE', lines: [{ id: 'line-1', character: 'Клиент' }] },
    }),
  );
  check(
    'dialog (fill): старый цвет облачков читается как заливка реплики',
    legacyBubbleHtml.includes('--dialog-bubble-bg:rgba(219, 234, 254, 1)') &&
      legacyBubbleHtml.includes('color:#1B1B16'),
    legacyBubbleHtml.slice(0, 500),
  );
  check(
    'dialog (css): фон залитого облачка, подсказка и подложка под медиа',
    globalsCss.includes('.content-dialog__bubble--fill .content-dialog__placeholder') &&
      globalsCss.includes('background: var(--dialog-bubble-bg, var(--color-surface))') &&
      globalsCss.includes('.content-fill--media'),
  );

  // Рамка облачка реплики (подзадача 8 ТЗ «Рамка»): своя у реплики
  // (lines[].border) из общей кнопки «Рамка»; старая рамка сцены (data.borderColor,
  // borderWidth, radius) читается как текущая, пока своей рамки у реплики нет
  // (п. 3.2, 6.1, 6.2 ТЗ). Пустая рамка у реплики — явное «Без рамки»: толщина 0
  // гасит обводку облачка и хвостика (п. 2.3 ТЗ).
  const dialogUtils = await vite.ssrLoadModule('/src/utils/dialog.js');
  const dialogBorderData = dialogUtils.normalizeDialogData({
    lines: [
      { id: 'line-1', text: 'Привет', border: { color: '#e03131', width: 99, radius: 40, style: 'dotted' } },
      { id: 'line-2', text: 'Здравствуйте' },
    ],
  });
  check(
    'dialog (border): своя рамка реплики нормализуется, без выбора — null',
    dialogBorderData.lines[0].border.color === '#E03131' &&
      dialogBorderData.lines[0].border.width === 10 &&
      dialogBorderData.lines[0].border.radius === 12 &&
      dialogBorderData.lines[0].border.style === 'dotted' &&
      dialogBorderData.lines[1].border === null,
    JSON.stringify(dialogBorderData.lines.map((line) => line.border)),
  );
  // Рамка карточки фрагмента (подзадача 10 ТЗ) не теряется при нормализации
  // диалога: она вокруг всей карточки, а не облачка реплики
  const dialogCardBorderData = dialogUtils.normalizeDialogData({
    lines: [{ id: 'line-1', text: 'Привет' }],
    cardBorder: { color: '#0ca678', width: 1, radius: 8, style: 'dotted' },
  });
  check(
    'dialog (border): рамка карточки диалога сохраняется',
    dialogCardBorderData.cardBorder.color === '#0CA678' &&
      dialogCardBorderData.cardBorder.style === 'dotted' &&
      dialogUtils.normalizeDialogData({ lines: [{ id: 'line-1', text: 'Привет' }] }).cardBorder.color === '',
    JSON.stringify(dialogCardBorderData.cardBorder),
  );

  const legacyDialogBorder = dialogUtils.dialogLineBorder(
    { borderColor: '#2563EB', borderWidth: 4, radius: 20 },
    { border: null },
  );
  check(
    'dialog (border): старая рамка сцены — текущая, пока своей нет (п. 6.1, 6.2 ТЗ)',
    legacyDialogBorder.color === '#2563EB' &&
      legacyDialogBorder.width === 4 &&
      legacyDialogBorder.radius === 20 &&
      legacyDialogBorder.style === 'solid',
    JSON.stringify(legacyDialogBorder),
  );
  check(
    'dialog (border): «Без рамки» у реплики не возвращает старую рамку сцены',
    dialogUtils.dialogLineBorder({ borderColor: '#2563EB', borderWidth: 4, radius: 20 }, { border: { color: '' } })
      .color === '',
  );

  const dialogBorderLine = { color: '#E03131', width: 2, radius: 12, style: 'dashed' };
  const dialogBorderHtml = renderToStaticMarkup(
    React.createElement(DialogView, {
      data: {
        lines: [
          { id: 'line-1', character: 'Клиент', text: 'Привет', border: dialogBorderLine },
          { id: 'line-2', character: 'Менеджер', text: 'Без рамки', border: { color: '' } },
          { id: 'line-3', character: 'Инспектор', text: 'Как у сцены' },
        ],
        borderColor: '#2563EB',
        borderWidth: 4,
        radius: 20,
      },
    }),
  );
  const dialogBorderBubbles = dialogBorderHtml.match(/<p class="content-dialog__bubble[^"]*"[^>]*>/g) ?? [];
  const dialogRootStyle = String(dialogBorderHtml.match(/<div class="content-dialog" style="([^"]*)"/)?.[1] ?? '');
  check(
    'dialog (border): рамка реплики приходит в облачко и хвостик',
    dialogBorderBubbles.length === 3 &&
      dialogBorderBubbles[0].includes('--dialog-bubble-border:#E03131') &&
      dialogBorderBubbles[0].includes('--dialog-border-width:2px') &&
      dialogBorderBubbles[0].includes('--dialog-radius:12px') &&
      dialogBorderBubbles[0].includes('--dialog-border-style:dashed'),
    dialogBorderBubbles[0] ?? dialogBorderHtml.slice(0, 320),
  );
  check(
    'dialog (border): «Без рамки» гасит обводку облачка и хвостика',
    dialogBorderBubbles[1]?.includes('--dialog-border-width:0px') &&
      !dialogBorderBubbles[1]?.includes('--dialog-bubble-border'),
    dialogBorderBubbles[1] ?? 'облачка нет',
  );
  check(
    'dialog (border): реплика без своей рамки — старая рамка сцены из .content-dialog',
    dialogRootStyle.includes('--dialog-border-width:4px') &&
      dialogRootStyle.includes('--dialog-radius:20px') &&
      dialogRootStyle.includes('--dialog-bubble-border:#2563EB') &&
      !dialogBorderBubbles[2]?.includes('--dialog-bubble-border'),
    `${dialogRootStyle} | ${dialogBorderBubbles[2] ?? 'облачка нет'}`,
  );
  check(
    'dialog (css): тип линии рамки облачка — из «Рамки»',
    globalsCss.includes(
      'border: var(--dialog-border-width, 2px) var(--dialog-border-style, solid) var(--dialog-bubble-border, var(--color-primary))',
    ) &&
      globalsCss.includes('border: var(--dialog-border-style, solid) var(--dialog-bubble-border, var(--color-primary))'),
  );

  // Правка «Работа с таблицей»: ячейка — Tiptap-документ, объединения — data.merges.
  // В просмотре видно форматирование внутри ячейки и объединённую ячейку.
  const richTableContent = {
    id: 'content-table-rich',
    type: 'table',
    data: {
      columns: 2,
      rows: 2,
      headerRow: false,
      cells: [
        [
          {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Итог', marks: [{ type: 'bold' }] }] },
            ],
          },
          { type: 'doc', content: [{ type: 'paragraph' }] },
        ],
        [
          { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Год' }] }] },
          { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Сумма' }] }] },
        ],
      ],
      merges: [{ row: 0, col: 0, rowSpan: 1, colSpan: 2 }],
    },
  };
  const richTableHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, { content: richTableContent }),
  );
  check(
    'table (view): объединённая ячейка на две колонки',
    // React отдаёт разметку с colSpan в camelCase — в HTML регистр атрибутов не важен
    /colspan="2"/i.test(richTableHtml) && (richTableHtml.match(/<td/gi) ?? []).length === 3,
    richTableHtml.slice(0, 240),
  );
  check(
    'table (view): форматирование внутри ячейки',
    richTableHtml.includes('<strong>Итог</strong>'),
    richTableHtml.slice(0, 240),
  );

  // Заливка ячеек (ТЗ «Заливка», п. 2, 5.1): data.cellFills — фон и контрастный
  // цвет текста ячейки, как в редакторе и чтении; у градиента — linear-gradient,
  // ячейка без заливки остаётся без стиля.
  const fillUtils = await vite.ssrLoadModule('/src/utils/fill.js');
  const filledTableHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-table-fill',
        type: 'table',
        data: {
          columns: 2,
          rows: 2,
          headerRow: true,
          cells: [
            [
              { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Шаг' }] }] },
              { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Срок' }] }] },
            ],
            [
              { type: 'doc', content: [{ type: 'paragraph' }] },
              { type: 'doc', content: [{ type: 'paragraph' }] },
            ],
          ],
          cellFills: [
            [{ color: '#8B2332' }, null],
            [null, { color: '#FEF3C7', color2: '#FFFFFF', direction: 'right' }],
          ],
        },
      },
    }),
  );
  const solidFill = fillUtils.fillStyle({ color: '#8B2332' });
  const gradientFill = fillUtils.fillStyle({ color: '#FEF3C7', color2: '#FFFFFF', direction: 'right' });
  check(
    'table (view): заливка ячейки — фон и контрастный цвет текста',
    filledTableHtml.includes(`background:${solidFill.background}`) &&
      filledTableHtml.includes(`color:${solidFill.color}`) &&
      (filledTableHtml.match(/content-table__cell--fill/g) ?? []).length === 2,
    filledTableHtml.slice(0, 420),
  );
  check(
    'table (view): градиент ячейки и ячейка без заливки',
    filledTableHtml.includes(`background:${gradientFill.background}`) &&
      filledTableHtml.includes(`color:${gradientFill.color}`) &&
      /<td><div class="content-table__cell"/.test(filledTableHtml),
    filledTableHtml.slice(filledTableHtml.indexOf('<td>')),
  );

  const tablePrintCss = await readFile(new URL('../src/styles/print.css', import.meta.url), 'utf8');
  check(
    'table (print css): заливка ячеек печатается своим фоном',
    /\.print-doc \.content-table \.content-table__cell--fill\s*\{[^}]*print-color-adjust:\s*exact/s.test(tablePrintCss),
    '',
  );

  // Рамка фрагментов «Таблица», «Чек-лист», «Код» и медиа (ТЗ «Рамка», п. 3.1,
  // 4.2, 5.3): data.border рисует плашку .content-fill по краю тела фрагмента —
  // в чтении и печати так же, как в редакторе. У таблицы заливка своя у каждой
  // ячейки (cellFills), поэтому плашка таблицы появляется только с рамкой и
  // обводит всю таблицу целиком: ни ячейка, ни диапазон ячеек рамкой не
  // обводятся. У медиа рамка идёт по краю подложки (content-fill--media)
  // вместе с подписью — как заливка.
  const borderUtils = await vite.ssrLoadModule('/src/utils/border.js');
  check(
    'border: рамка доступна у «Текста», «Чек-листа», «Кода», таблицы и медиа',
    ['text', 'checklist', 'code', 'table', 'image', 'video', 'audio'].every((type) =>
      borderUtils.BORDER_FRAGMENT_TYPES.includes(type),
    ) &&
      !borderUtils.BORDER_FRAGMENT_TYPES.includes('replica'),
    borderUtils.BORDER_FRAGMENT_TYPES.join(', '),
  );

  const frameBorder = { color: '#E03131', width: 2, radius: 12, style: 'dashed' };
  const frameStyleCss = 'border:2px dashed #E03131';

  const plainTableHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: step10Contents.find((content) => content.id === 'content-table'),
    }),
  );
  const framedTableHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-table-border',
        type: 'table',
        data: {
          columns: 2,
          rows: 2,
          headerRow: true,
          cells: [['Шаг', 'Срок'], ['Первый', '1 день']],
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'table (view): рамка из data.border обводит всю таблицу',
    framedTableHtml.includes('class="content-fill"') &&
      framedTableHtml.includes(frameStyleCss) &&
      framedTableHtml.includes('border-radius:12px') &&
      framedTableHtml.indexOf('class="content-fill"') < framedTableHtml.indexOf('content-table-wrap'),
    framedTableHtml.slice(0, 320),
  );
  check(
    'table (view): без рамки плашки вокруг таблицы нет',
    plainTableHtml.includes('content-table-wrap') && !plainTableHtml.includes('content-fill'),
    plainTableHtml.slice(0, 320),
  );

  // ТЗ «Удалить строку», п. 3.4, 4: TableView по пересчитанным cells/merges после
  // удаления строк, а пустая таблица (rows: 0) — без тела: подсказка «Таблица
  // пуста», как у медиа без источника. Рамка фрагмента остаётся на месте.
  const tableUtils = await vite.ssrLoadModule('/src/utils/table.js');
  const cellDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  });
  const plainGrid = {
    columns: 3,
    rows: 3,
    headerRow: true,
    cells: [
      [cellDoc('Шаг'), cellDoc('Срок'), cellDoc('Кто')],
      [cellDoc('Первый'), cellDoc('1 день'), cellDoc('Инженер')],
      [cellDoc('Второй'), cellDoc('2 дня'), cellDoc('Мастер')],
    ],
    merges: [],
  };
  const renderTable = (id, data) =>
    renderToStaticMarkup(React.createElement(ContentRenderer, { content: { id, type: 'table', data } }));

  const afterTopRows = renderTable('content-table-cut', tableUtils.deleteTableRows(plainGrid, [0, 1]));
  check(
    'table (view): после удаления строк остаются только оставшиеся cells',
    afterTopRows.includes('Второй') &&
      afterTopRows.includes('Мастер') &&
      !afterTopRows.includes('Шаг') &&
      !afterTopRows.includes('Первый') &&
      // Строка заголовка переехала наверх, поэтому ячейки — <th>
      (afterTopRows.match(/<t[hd]/g) ?? []).length === 3,
    afterTopRows.slice(0, 320),
  );
  check(
    'table (view): заголовок переехал на первую оставшуюся строку',
    (afterTopRows.match(/<th/g) ?? []).length === 3 && afterTopRows.includes('<th><div class="content-table__cell"><p>Второй'),
    afterTopRows.slice(0, 200),
  );

  const mergedGrid = {
    columns: 2,
    rows: 3,
    headerRow: false,
    cells: [
      [cellDoc('Объединено'), cellDoc('')],
      [cellDoc(''), cellDoc('')],
      [cellDoc('Низ'), cellDoc('Справа')],
    ],
    merges: [{ row: 0, col: 0, rowSpan: 2, colSpan: 2 }],
  };
  const mergedCut = renderTable('content-table-merge-cut', tableUtils.deleteTableRows(mergedGrid, [0]));
  check(
    'table (view): объединение после удаления строки сжалось — colSpan остался',
    /colspan="2"/i.test(mergedCut) &&
      !/rowspan/i.test(mergedCut) &&
      mergedCut.includes('Объединено') &&
      mergedCut.includes('Низ') &&
      (mergedCut.match(/<td/g) ?? []).length === 3,
    mergedCut.slice(0, 320),
  );

  const emptyTableHtml = renderTable('content-table-empty', {
    columns: 3,
    rows: 0,
    headerRow: true,
    cells: [],
    merges: [],
  });
  check(
    'table (view): пустая таблица — без тела, подсказка «Таблица пуста»',
    emptyTableHtml.includes('content-table-wrap') &&
      emptyTableHtml.includes('content-empty') &&
      emptyTableHtml.includes('Таблица пуста') &&
      !emptyTableHtml.includes('<table') &&
      !emptyTableHtml.includes('<tbody') &&
      !emptyTableHtml.includes('<td'),
    emptyTableHtml.slice(0, 320),
  );
  const emptyFramedHtml = renderTable('content-table-empty-border', {
    columns: 3,
    rows: 0,
    headerRow: true,
    cells: [],
    merges: [],
    border: frameBorder,
  });
  check(
    'table (view): у пустой таблицы рамка фрагмента остаётся',
    emptyFramedHtml.includes('class="content-fill"') &&
      emptyFramedHtml.includes(frameStyleCss) &&
      emptyFramedHtml.includes('Таблица пуста'),
    emptyFramedHtml.slice(0, 320),
  );

  const framedChecklistHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-checklist-border',
        type: 'checklist',
        data: {
          title: 'Перед стартом',
          columns: 1,
          items: [{ id: '1', text: 'Каска', checked: false }],
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'checklist (view): рамка из data.border обводит чек-лист',
    framedChecklistHtml.includes('class="content-fill"') &&
      framedChecklistHtml.includes(frameStyleCss) &&
      framedChecklistHtml.includes('border-radius:12px') &&
      framedChecklistHtml.indexOf('class="content-fill"') < framedChecklistHtml.indexOf('content-checklist'),
    framedChecklistHtml.slice(0, 320),
  );

  const framedCodeHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-code-border',
        type: 'code',
        data: { language: 'javascript', filename: 'app.js', code: 'const a = 1;', border: frameBorder },
      },
    }),
  );
  check(
    'code (view): рамка из data.border обводит плашку кода',
    framedCodeHtml.includes('class="content-fill content-fill--code"') &&
      framedCodeHtml.includes(frameStyleCss) &&
      framedCodeHtml.includes('border-radius:12px') &&
      framedCodeHtml.indexOf('class="content-fill') < framedCodeHtml.indexOf('content-code-wrap'),
    framedCodeHtml.slice(0, 320),
  );

  // Медиа (ТЗ «Рамка», п. 3.1, подзадача 7): рамка идёт по краю подложки
  // .content-fill--media вместе с подписью — так же, как заливка. Без рамки и
  // заливки обёртки нет: разметка медиа остаётся прежней.
  const framedImageHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-image-border',
        type: 'image',
        data: {
          url: '/uploads/photo.png',
          caption: 'Схема эвакуации',
          width: 100,
          align: 'center',
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'image (view): рамка из data.border обводит подложку вместе с подписью',
    framedImageHtml.includes('class="content-fill content-fill--media"') &&
      framedImageHtml.includes(frameStyleCss) &&
      framedImageHtml.includes('border-radius:12px') &&
      framedImageHtml.indexOf('class="content-fill') < framedImageHtml.indexOf('content-image') &&
      framedImageHtml.includes('<figcaption>') &&
      framedImageHtml.indexOf('class="content-fill') < framedImageHtml.indexOf('<figcaption>'),
    framedImageHtml.slice(0, 360),
  );

  const plainImageHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-image-plain',
        type: 'image',
        data: { url: '/uploads/photo.png', caption: 'Схема эвакуации', width: 100, align: 'center' },
      },
    }),
  );
  check(
    'image (view): без рамки и заливки подложки вокруг картинки нет',
    plainImageHtml.includes('content-image') && !plainImageHtml.includes('content-fill'),
    plainImageHtml.slice(0, 240),
  );

  const framedMediaFillHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-image-fill-border',
        type: 'image',
        data: {
          url: '/uploads/photo.png',
          caption: 'Схема эвакуации',
          width: 100,
          align: 'center',
          fill: { color: '#FEF3C7' },
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'image (view): заливка и рамка на одной подложке независимы',
    framedMediaFillHtml.includes('class="content-fill content-fill--media"') &&
      framedMediaFillHtml.includes('background:rgba(254, 243, 199, 1)') &&
      framedMediaFillHtml.includes(frameStyleCss),
    framedMediaFillHtml.slice(0, 360),
  );

  const framedVideoHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-video-border',
        type: 'video',
        data: {
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          caption: 'Ролик о безопасности',
          align: 'center',
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'video (view): рамка из data.border обводит подложку вместе с подписью',
    framedVideoHtml.includes('class="content-fill content-fill--media"') &&
      framedVideoHtml.includes(frameStyleCss) &&
      framedVideoHtml.includes('border-radius:12px') &&
      framedVideoHtml.indexOf('class="content-fill') < framedVideoHtml.indexOf('content-video') &&
      framedVideoHtml.indexOf('class="content-fill') < framedVideoHtml.indexOf('content-video__caption'),
    framedVideoHtml.slice(0, 360),
  );

  const framedAudioHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-audio-border',
        type: 'audio',
        data: {
          url: '/uploads/voice.mp3',
          title: 'Вводный инструктаж',
          duration: 125.4,
          mimeType: 'audio/mpeg',
          align: 'center',
          border: frameBorder,
        },
      },
    }),
  );
  check(
    'audio (view): рамка из data.border обводит подложку записи',
    framedAudioHtml.includes('class="content-fill content-fill--media"') &&
      framedAudioHtml.includes(frameStyleCss) &&
      framedAudioHtml.includes('border-radius:12px') &&
      framedAudioHtml.indexOf('class="content-fill') < framedAudioHtml.indexOf('content-audio'),
    framedAudioHtml.slice(0, 360),
  );

  const { normalizeTableData } = await vite.ssrLoadModule('/src/utils/table.js');
  check(
    'table (utils): normalizeTableData сохраняет рамку таблицы',
    normalizeTableData({ columns: 1, rows: 1, cells: [['']], border: frameBorder }).border.style === 'dashed' &&
      normalizeTableData({ columns: 1, rows: 1, cells: [['']] }).border.color === '',
  );
  check(
    'table (utils): normalizeTableData сохраняет рамку карточки фрагмента',
    normalizeTableData({
      columns: 1,
      rows: 1,
      cells: [['']],
      cardBorder: { color: '#0ca678', width: 1, radius: 8, style: 'dotted' },
    }).cardBorder.color === '#0CA678' &&
      normalizeTableData({ columns: 1, rows: 1, cells: [['']] }).cardBorder.color === '',
    JSON.stringify(normalizeTableData({ columns: 1, rows: 1, cells: [['']] }).cardBorder),
  );

  // ТЗ «Рамка по отдельным сторонам», п. 3.3: частичная рамка — те же плашки
  // (.content-fill), но вместо инлайнового border классы .border-partial--*
  // и переменные --border-* (borderProps): полосы со скруглёнными концами
  // рисуют псевдоэлементы globals.css. Заливка при этом остаётся целой.
  const sideBorder = { color: '#E03131', width: 2, radius: 12, style: 'dashed', sides: ['left'] };
  const sideBorderCss = '--border-color:#E03131;--border-width:2px;--border-radius:12px;--border-style:dashed';

  const sideChecklistHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-checklist-side-border',
        type: 'checklist',
        data: {
          title: 'Перед стартом',
          columns: 1,
          items: [{ id: '1', text: 'Каска', checked: false }],
          border: sideBorder,
        },
      },
    }),
  );
  check(
    'checklist (view): частичная рамка — класс стороны и переменные --border-*',
    sideChecklistHtml.includes('class="content-fill border-partial border-partial--left"') &&
      sideChecklistHtml.includes(`style="${sideBorderCss}"`) &&
      !sideChecklistHtml.includes('border:2px dashed'),
    sideChecklistHtml.slice(0, 320),
  );

  const sideTableHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-table-side-border',
        type: 'table',
        data: {
          columns: 1,
          rows: 1,
          cells: [['Ячейка']],
          border: { ...sideBorder, sides: ['left', 'top'] },
        },
      },
    }),
  );
  check(
    'table (view): две стороны — классы в каноническом порядке (сверху, справа, снизу, слева)',
    sideTableHtml.includes('class="content-fill border-partial border-partial--top border-partial--left"') &&
      sideTableHtml.includes(`style="${sideBorderCss}"`),
    sideTableHtml.slice(0, 240),
  );

  // Заливка и частичная рамка вместе: фон остаётся на плашке, полосы — на
  // псевдоэлементе, поэтому заливка не обрезается и отступы не меняются
  const sideFilledHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: {
        id: 'content-code-side-border',
        type: 'code',
        data: {
          language: 'javascript',
          filename: 'app.js',
          code: 'const a = 1;',
          fill: { color: '#2F71C8', color2: '', direction: 'down', opacity: 100 },
          border: sideBorder,
        },
      },
    }),
  );
  const sideFilledTag = sideFilledHtml.match(/<div class="content-fill[^>]*>/)?.[0] ?? '';
  check(
    'code (view): заливка и частичная рамка — фон на плашке, полосы переменными --border-*',
    sideFilledTag.includes('content-fill content-fill--code border-partial border-partial--left') &&
      sideFilledTag.includes('background:rgba(47, 113, 200, 1)') &&
      sideFilledTag.includes(sideBorderCss) &&
      !sideFilledTag.includes('border:2px dashed'),
    sideFilledTag.slice(0, 360),
  );

  // Правка «Изображение», часть 1: маркеры — примечания с координатами,
  // номер общий со слайдом, подсказка та же, что у примечаний текста.
  const imageContent = {
    id: 'content-image-markers',
    type: 'image',
    data: {
      url: '/uploads/scheme.png',
      alt: 'Схема этажа',
      caption: 'План этажа',
      width: 60,
      align: 'left',
      notes: [
        { id: 'marker-1', text: 'Серверная комната', field: 'marker', x: 25, y: 40 },
        { id: 'marker-2', text: 'Панель управления', field: 'marker', x: 75.5, y: 60 },
      ],
      shapes: [
        { id: 'shape-1', type: 'rect', x: 10, y: 20, w: 30, h: 15, rotation: 0, color: '#E03131', fill: 20, stroke: 2 },
        { id: 'shape-2', type: 'triangle', x: 55, y: 55, w: 20, h: 20, rotation: 45, color: '#2F71C8', fill: 0, stroke: 3 },
      ],
    },
  };
  const imageHtml = renderToStaticMarkup(React.createElement(ContentRenderer, { content: imageContent }));

  check(
    'image (view): маркеры — только кружки с номерами',
    (imageHtml.match(/content-image__marker-number/g) ?? []).length === 2 &&
      !imageHtml.includes('content-image__marker-dot'),
    imageHtml.slice(0, 240),
  );
  check(
    'image (view): номера и координаты маркеров',
    imageHtml.includes('data-note-number="1"') &&
      imageHtml.includes('left:25%') &&
      imageHtml.includes('left:75.5%') &&
      imageHtml.includes('top:60%'),
  );
  check(
    'image (view): текст маркера для подсказки',
    imageHtml.includes('data-note-text="Серверная комната"') && imageHtml.includes('data-note-id="marker-2"'),
  );
  check(
    'image (view): лупа для полного размера',
    imageHtml.includes('aria-label="Открыть в полном размере"'),
  );
  check('image (view): ширина картинки из data', imageHtml.includes('width:60%'), imageHtml.slice(0, 200));
  check('image (view): подпись осталась', imageHtml.includes('План этажа'));
  check(
    'image (view): рамки выделения на картинке',
    (imageHtml.match(/image-shape__svg/g) ?? []).length === 2,
    (imageHtml.match(/data-shape-type="[a-z]+"/g) ?? []).join(','),
  );
  check(
    'image (view): фигура, цвет и поворот рамки',
    imageHtml.includes('data-shape-type="triangle"') &&
      imageHtml.includes('#2F71C8') &&
      imageHtml.includes('rotate(45deg)'),
  );
  check(
    'image (view): заливка и контур рамки',
    imageHtml.includes('fill-opacity="0.2"') && imageHtml.includes('stroke-width="3"'),
    imageHtml.slice(imageHtml.indexOf('image-shape'), imageHtml.indexOf('image-shape') + 400),
  );
  check(
    'image (view): рамки лежат под маркерами',
    imageHtml.indexOf('content-image__shapes') < imageHtml.indexOf('content-image__marker-number'),
  );

  // Обрезка в редакторе: картинка сдвигается абсолютно и не задаёт высоту рамки,
  // поэтому высоту держит сама рамка (aspect-ratio), иначе превью схлопывается
  // и вместо фотографии виден серый фон пунктирной рамки.
  const { default: ImageEditor } = await vite.ssrLoadModule(
    '/src/components/content/editors/ImageEditor.jsx',
  );
  const croppedEditorHtml = renderToStaticMarkup(
    React.createElement(ImageEditor, {
      content: {
        id: 'content-image-cropped',
        type: 'image',
        data: {
          url: '/uploads/scheme.png',
          alt: 'Схема этажа',
          width: 80,
          align: 'center',
          crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 },
          aspect: 0.5,
        },
      },
      onChange: () => {},
    }),
  );
  const editorFrameAt = croppedEditorHtml.indexOf('image-editor__frame');
  const editorFrameTag =
    editorFrameAt === -1
      ? ''
      : croppedEditorHtml.slice(editorFrameAt, croppedEditorHtml.indexOf('>', editorFrameAt));
  check(
    'image (edit): рамка превью держит высоту при обрезке',
    editorFrameTag.includes('aspect-ratio:2'),
    croppedEditorHtml.slice(0, 240),
  );
  check(
    'image (edit): картинка обрезана внутри рамки превью',
    croppedEditorHtml.includes('image-editor__image') &&
      croppedEditorHtml.includes('width:200%') &&
      croppedEditorHtml.includes('left:-20%'),
  );

  // Чистые функции картинки: обрезка, пропорции, маркеры
  const imageUtils = await vite.ssrLoadModule('/src/utils/image.js');
  check(
    'image helper: обрезка сохраняется долями',
    JSON.stringify(imageUtils.normalizeCrop({ x: 0.2, y: 0.1, w: 0.5, h: 0.4 })) ===
      JSON.stringify({ x: 0.2, y: 0.1, w: 0.5, h: 0.4 }),
  );
  check('image helper: обрезка во всю картинку — без обрезки', imageUtils.normalizeCrop({ x: 0, y: 0, w: 1, h: 1 }) === null);
  check(
    'image helper: обрезка не выходит за границы',
    imageUtils.normalizeCrop({ x: 0.8, y: 0, w: 0.9, h: 1 })?.w === 0.2,
  );
  check(
    'image helper: картинка сдвигается при обрезке',
    imageUtils.cropImageStyle({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 })?.left === '-50%',
    JSON.stringify(imageUtils.cropImageStyle({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 })),
  );
  check(
    'image helper: рамка учитывает обрезку',
    imageUtils.imageFrameRatio({ crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }, 0.5) === 2,
  );
  check('image helper: свободные пропорции важнее натуральных', imageUtils.imageFrameRatio({ aspect: 0.5 }, 1) === 2);
  check('image helper: ширина ограничена 10–100 %', imageUtils.clampImageWidth(4) === 10 && imageUtils.clampImageWidth(150) === 100);

  const marker = imageUtils.createImageMarker({ x: 120, y: -10, text: '  Серверная  ' });
  check(
    'image helper: маркер с координатами и текстом',
    marker.x === 100 && marker.y === 0 && marker.text === 'Серверная' && marker.field === 'marker',
    JSON.stringify(marker),
  );
  const withMarker = imageUtils.addImageMarker([], marker);
  check(
    'image helper: маркер добавляется и удаляется',
    withMarker.length === 1 && imageUtils.removeImageMarker(withMarker, marker.id).length === 0,
  );
  check('image helper: пустой текст удаляет маркер', imageUtils.setImageMarkerText(withMarker, marker.id, '   ').length === 0);
  check(
    'image helper: маркеры берутся из data.notes',
    imageUtils.collectImageMarkers({
      notes: [...withMarker, { id: 'caption-note', text: 'Подпись', field: 'caption' }],
    }).length === 1,
  );

  // Рамки выделения: фигуры, оформление и список
  const shape = imageUtils.createImageShape({ type: 'ellipse', x: 10, y: 15, w: 20, h: 30 });
  check(
    'image helper: новая рамка с фигурой и цветом',
    shape.type === 'ellipse' && shape.color === '#E03131' && shape.w === 20 && shape.fill === 0 && shape.stroke === 2,
    JSON.stringify(shape),
  );
  check('image helper: неизвестная фигура — прямоугольник', imageUtils.normalizeShape({ type: 'star' }).type === 'rect');
  check(
    'image helper: заливка 0–100 %, контур 0–4 px',
    imageUtils.normalizeShape({ fill: 150, stroke: 9 }).fill === 100 &&
      imageUtils.normalizeShape({ fill: 150, stroke: 9 }).stroke === 4 &&
      imageUtils.normalizeShape({ fill: -5, stroke: -1 }).fill === 0 &&
      imageUtils.normalizeShape({ fill: -5, stroke: -1 }).stroke === 0,
  );
  check(
    'image helper: поворот ограничен ±180°',
    imageUtils.normalizeShape({ rotation: -400 }).rotation === -180 &&
      imageUtils.normalizeShape({ rotation: 400 }).rotation === 180,
    String(imageUtils.normalizeShape({ rotation: 400 }).rotation),
  );
  check(
    'image helper: рамка не выходит за картинку',
    imageUtils.normalizeShape({ x: 90, y: 90, w: 30, h: 30 }).x === 70 &&
      imageUtils.normalizeShape({ x: 90, y: 90, w: 30, h: 30 }).y === 70,
  );
  const withShapes = imageUtils.addImageShape([], shape);
  check(
    'image helper: рамка добавляется, меняется и удаляется',
    withShapes.length === 1 &&
      imageUtils.updateImageShape(withShapes, shape.id, { color: '#2F71C8' })[0].color === '#2F71C8' &&
      imageUtils.removeImageShape(withShapes, shape.id).length === 0,
  );
  check(
    'image helper: название рамки — фигура и цвет',
    imageUtils.shapeTitle({ type: 'rect', color: '#E03131' }) === 'Прямоугольник (красный)',
    imageUtils.shapeTitle({ type: 'rect', color: '#E03131' }),
  );
  check(
    'image helper: цвет темы в названии рамки',
    imageUtils.shapeTitle({ type: 'arrow', color: '#8B2332' }, { themeColors: ['#8B2332'] }) ===
      'Стрелка (цвет темы 1)',
    imageUtils.shapeTitle({ type: 'arrow', color: '#8B2332' }, { themeColors: ['#8B2332'] }),
  );
  check(
    'image helper: рамка по двум точкам',
    JSON.stringify(imageUtils.rectFromPoints({ x: 80, y: 70 }, { x: 20, y: 10 })) ===
      JSON.stringify({ x: 20, y: 10, w: 60, h: 60 }),
    JSON.stringify(imageUtils.rectFromPoints({ x: 80, y: 70 }, { x: 20, y: 10 })),
  );
  check('image helper: без рамок список пустой', imageUtils.collectImageShapes({}).length === 0);
  check(
    'image helper: четыре фигуры и лимит 20',
    imageUtils.IMAGE_SHAPE_TYPES.join(',') === 'rect,ellipse,triangle,arrow' &&
      imageUtils.IMAGE_SHAPES_LIMIT === 20,
  );

  // Правка 10: без blockId (печать и статический просмотр) чек-лист
  // остаётся неинтерактивным и показывает авторскую отметку.
  const staticChecklistHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: step10Contents.find((content) => content.id === 'content-checklist'),
    }),
  );
  check(
    'checklist (print): авторская отметка без чекбоксов',
    staticChecklistHtml.includes('✓') &&
      !staticChecklistHtml.includes('content-checklist--interactive') &&
      !staticChecklistHtml.includes('type="checkbox"'),
  );

  // Правка 8: код как в VS Code — тёмный фон, номера строк, безопасный вывод
  const { countCodeLines, codeGutter, safeCodeText } = await vite.ssrLoadModule('/src/utils/code.js');
  check('code (utils): пустой код — одна строка', countCodeLines('') === 1);
  check('code (utils): строки считаются по переводам', countCodeLines('a\nb\nc') === 3);
  check('code (utils): перевод в конце — ещё одна строка', countCodeLines('a\n') === 2);
  check('code (utils): жёлоб с номерами строк', codeGutter('a\nb\nc') === '1\n2\n3');
  check('code (utils): NUL заменён без сдвига позиций', safeCodeText('a\u0000b').length === 3 && safeCodeText('a\u0000b') === 'a b');
  check('code (utils): не-строка становится пустой', safeCodeText(null) === '' && safeCodeText(42) === '42');

  const codeLines = 'const a = 1;\nconst b = 2;\n';
  const codeContent = {
    id: 'content-code-lines',
    type: 'code',
    width: 100,
    data: {
      language: 'javascript',
      filename: 'app.js',
      code: codeLines,
      notes: [{ id: 'note-c1', text: 'Первая строка', field: 'code', from: 0, to: 5, word: 'const' }],
      links: [
        { id: 'link-c1', kind: 'external', field: 'code', from: 6, to: 7, word: 'a', href: 'https://example.com', newTab: true },
      ],
    },
  };
  const codeViewHtml = renderToStaticMarkup(React.createElement(ContentRenderer, { content: codeContent, noteOffset: 0 }));
  check(
    'code (view): тёмная панель и номера строк',
    codeViewHtml.includes('code-surface--view') &&
      codeViewHtml.includes('code-surface__gutter') &&
      codeViewHtml.includes('>1\n2\n3<'),
  );
  check('code (view): жёлоб скрыт от скринридера', codeViewHtml.includes('aria-hidden="true"'));
  check('code (view): код без подложки общей плашки', codeViewHtml.includes('content-code-wrap'));
  check(
    'code (view): примечание и ссылка внутри кода',
    codeViewHtml.includes('data-note-id="note-c1"') && codeViewHtml.includes('content-link--external'),
  );

  const evilCode = '<script>alert("x")</script>\n</code><img src=x onerror=alert(1)>';
  const evilHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, {
      content: { id: 'content-code-evil', type: 'code', data: { language: 'html', code: evilCode } },
    }),
  );
  check('code (safety): <script> остался текстом', evilHtml.includes('&lt;script&gt;alert') && !evilHtml.includes('<script>'));
  check('code (safety): </code> не обрывает разметку', evilHtml.includes('&lt;/code&gt;&lt;img') && !evilHtml.includes('</code><img'));
  check('code (safety): кавычки экранированы', evilHtml.includes('&quot;x&quot;'));
  check('code (safety): тег img из кода не создан', !evilHtml.includes('<img'));

  const emptyCodeHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, { content: { id: 'content-code-empty', type: 'code', data: { code: '' } } }),
  );
  check('code (view): пустой код — подсказка и одна строка', emptyCodeHtml.includes('// код пока не добавлен') && emptyCodeHtml.includes('>1<'));

  const { default: CodeEditor } = await vite.ssrLoadModule('/src/components/content/editors/CodeEditor.jsx');
  const codeEditorHtml = renderToStaticMarkup(
    React.createElement(CodeEditor, {
      content: { id: 'content-code-editor', type: 'code', data: { language: 'javascript', filename: 'app.js', code: codeLines } },
      onChange: () => {},
    }),
  );
  check(
    'code (edit): тёмная панель с номерами строк',
    codeEditorHtml.includes('code-surface--editor') && codeEditorHtml.includes('>1\n2\n3<'),
  );
  check('code (edit): перенос строк отключён, Tab не уводит фокус', codeEditorHtml.includes('wrap="off"'));
  check('code (edit): подсказка о числе строк', codeEditorHtml.includes('Строк: 3'));

  const codeSecuritySources = await Promise.all(
    ['CodeSurface.jsx', 'ContentRenderer.jsx', 'editors/CodeEditor.jsx'].map((file) =>
      readFile(fileURLToPath(new URL(`../src/components/content/${file}`, import.meta.url)), 'utf8'),
    ),
  );
  check(
    'code (safety): нет dangerouslySetInnerHTML',
    codeSecuritySources.every((source) => !source.includes('dangerouslySetInnerHTML')),
  );
  check(
    'code (safety): код не исполняется через eval',
    codeSecuritySources.every((source) => !/\beval\s*\(/.test(source) && !source.includes('new Function')),
  );

  const printCss = await readFile(fileURLToPath(new URL('../src/styles/print.css', import.meta.url)), 'utf8');
  check(
    'code (css): тёмный фон VS Code',
    globalsCss.includes('.code-surface {') &&
      globalsCss.includes('--code-bg: #1e1e1e;') &&
      globalsCss.includes('--code-bg-gutter: #252526;'),
  );
  check(
    'code (css): жёлоб и полотно объявлены',
    globalsCss.includes('.code-surface__gutter') && globalsCss.includes('.code-surface .code-editor'),
  );
  check(
    'code (css): печать — светлый фон без номеров',
    printCss.includes('.print-doc .code-surface__gutter') && printCss.includes('background: #fff;'),
  );

  // Диалог в PDF: реплика не рвётся между страницами, облако печатается со своим
  // фоном и рамкой, аватар ужимается (на экране размер задаёт автор).
  const dialogPrintAt = printCss.indexOf('.print-doc .content-dialog__item');
  const dialogPrintBlock =
    dialogPrintAt === -1 ? '' : printCss.slice(dialogPrintAt, printCss.indexOf('}', dialogPrintAt));
  check(
    'dialog (css): печать — реплика не рвётся между страницами',
    dialogPrintBlock.includes('break-inside: avoid'),
  );
  check(
    'dialog (css): печать — облако с фоном и аватаром',
    printCss.includes('.print-doc .content-dialog__avatar') &&
      printCss.includes('.print-doc .content-dialog__bubble') &&
      printCss.includes('print-color-adjust: exact;'),
  );
  const { default: TestBlock } = await vite.ssrLoadModule('/src/components/editor/TestBlock.jsx');
  const { default: GlossaryBlock } = await vite.ssrLoadModule('/src/components/editor/GlossaryBlock.jsx');
  const { useTestStore } = await vite.ssrLoadModule('/src/store/testStore.js');
  const { useGlossaryStore } = await vite.ssrLoadModule('/src/store/glossaryStore.js');
  const { parseCsv, csvToQuestions, csvToTerms } = await vite.ssrLoadModule('/src/utils/csv.js');
  const { toDraft, toPayload, validateDraft, createQuestionPayload } = await vite.ssrLoadModule(
    '/src/utils/testDraft.js',
  );
  const {
    optionTargetValue,
    optionTargetChoice,
    parseTargetValue,
    setOptionTarget,
    setOptionFinishComment,
    dragReorder,
    sanitizeTargets,
    targetChoices,
    optionTargetBadge,
    incompatibleBranchQuestions,
  } = await vite.ssrLoadModule('/src/utils/testEditor.js');
  const { sortTerms, CONTENT_TYPES } = await vite.ssrLoadModule('/src/utils/helpers.js');
  const { contentBodyContents, contentBodyToText, normalizeContentBody } = await vite.ssrLoadModule(
    '/src/utils/contentBody.js',
  );

  const csvSample = parseCsv('вопрос;вариант 1;вариант 2;номер\n"Что такое СИЗ?";"Средства; защиты";Шарф;1');
  check(
    'csv: кавычки, точка с запятой и заголовок',
    csvSample.delimiter === ';' && csvSample.rows.length === 2 && csvSample.rows[1][1] === 'Средства; защиты',
  );

  const csvQuestions = csvToQuestions(csvSample.rows);
  check(
    'csv: вопрос с одним верным',
    csvQuestions.items.length === 1 &&
      csvQuestions.items[0].type === 'single' &&
      csvQuestions.items[0].options[0].isCorrect &&
      csvQuestions.items[0].line === 2,
  );

  const csvMultiple = csvToQuestions(parseCsv('Какой ответ?;А;Б;В;1,3;Пояснение').rows);
  check(
    'csv: несколько верных и пояснение',
    csvMultiple.items[0]?.type === 'multiple' &&
      csvMultiple.items[0].options.filter((option) => option.isCorrect).length === 2 &&
      csvMultiple.items[0].explanation?.type === 'doc',
  );

  const csvBroken = csvToQuestions(parseCsv('Какой ответ?;Один;2').rows);
  check('csv: строка с ошибкой', csvBroken.items.length === 0 && csvBroken.errors.length === 1, csvBroken.errors);

  const csvTermRows = csvToTerms(parseCsv('Термин;Определение\nСИЗ;Средства защиты').rows);
  check('csv: термины с заголовком', csvTermRows.items.length === 1 && csvTermRows.items[0].term === 'СИЗ');

  const draftWithoutCorrect = toDraft({
    type: 'single',
    data: { text: 'Вопрос' },
    options: [
      { text: 'А', isCorrect: false },
      { text: 'Б', isCorrect: false },
    ],
  });
  check('draft: single без верного невалиден', validateDraft(draftWithoutCorrect).ok === false);
  check(
    'draft: в ветвлении вопрос без верного варианта валиден',
    validateDraft(draftWithoutCorrect, { branching: true }).ok === true &&
      validateDraft({ ...draftWithoutCorrect, type: 'multiple' }, { branching: true }).ok === true &&
      validateDraft({ ...draftWithoutCorrect, type: 'multiple' }, { branching: false }).ok === false,
  );

  const draftValid = toDraft({
    type: 'multiple',
    data: { text: 'Вопрос' },
    options: [
      { text: 'А', isCorrect: true },
      { text: 'Б', isCorrect: false },
    ],
  });
  check('draft: multiple с верным валиден', validateDraft(draftValid).ok === true);
  check(
    'draft: новый вопрос получает валидные заглушки',
    validateDraft(toDraft(createQuestionPayload('single', 'Текст', null))).ok === true,
  );

  check(
    'terms: сортировка по алфавиту',
    sortTerms([{ term: 'Яблоко' }, { term: 'арбуз' }, { term: 'Ёж' }])
      .map((term) => term.term)
      .join(',') === 'арбуз,Ёж,Яблоко',
  );

  const testBlockData = {
    id: 'block-test',
    courseId: 'course-1',
    course: { id: 'course-1', title: 'Охрана труда' },
    type: 'test',
    title: 'Итоговый тест',
    description: '',
    contentCount: 4,
  };

  const sampleQuestions = [
    {
      id: 'q-1',
      blockId: 'block-test',
      groupId: 'g-1',
      type: 'single',
      data: { text: 'Что такое СИЗ?' },
      explanation: null,
      order: 0,
      group: { id: 'g-1', name: 'Основы' },
      options: [
        {
          id: 'o-1',
          text: 'Средства защиты',
          isCorrect: true,
          order: 0,
          branchAction: 'next',
          branchNextId: null,
        },
        {
          id: 'o-2',
          text: 'Служба знаний',
          isCorrect: false,
          order: 1,
          branchAction: 'next',
          branchNextId: 'q-2',
        },
        {
          id: 'o-6',
          text: 'К итогу',
          isCorrect: false,
          order: 2,
          branchAction: 'finish',
          branchNextId: null,
          finishComment: docWith('Итог варианта: базовый комплект.'),
        },
      ],
      pairs: [],
    },
    {
      id: 'q-2',
      blockId: 'block-test',
      groupId: null,
      type: 'multiple',
      data: { text: 'Какие СИЗ обязательны?' },
      explanation: docWith('Смотри инструкцию.'),
      order: 1,
      group: null,
      options: [
        { id: 'o-3', text: 'Каска', isCorrect: true, order: 0 },
        { id: 'o-4', text: 'Перчатки', isCorrect: true, order: 1 },
        { id: 'o-5', text: 'Шарф', isCorrect: false, order: 2 },
      ],
      pairs: [],
    },
    {
      id: 'q-3',
      blockId: 'block-test',
      groupId: 'g-1',
      type: 'match',
      data: { text: 'Сопоставьте понятия' },
      explanation: null,
      order: 2,
      group: { id: 'g-1', name: 'Основы' },
      options: [],
      pairs: [
        { id: 'p-1', left: 'Каска', right: 'Головной убор', order: 0 },
        { id: 'p-2', left: 'Респиратор', right: 'Защита дыхания', order: 1 },
      ],
    },
    {
      id: 'q-4',
      blockId: 'block-test',
      groupId: null,
      type: 'card',
      data: { front: 'СИЗ', back: 'Средства индивидуальной защиты' },
      explanation: null,
      order: 3,
      group: null,
      options: [],
      pairs: [],
    },
  ];

  seed(useTestStore, {
    blockId: 'block-test',
    groups: [{ id: 'g-1', name: 'Основы', order: 0 }],
    settings: { shuffleQuestions: true, shuffleOptions: false, branching: true, result: null },
    questions: sampleQuestions,
    loading: false,
    loaded: true,
    error: null,
  });
  seed(useUiStore, { uiMode: 'edit', modal: null });

  // Редактор помнит последний вопрос (память нужна только для прокрутки к
  // карточке): подставляем её и проверяем, что панель настроек при входе
  // в редактор закрыта — её открывает только шестерёнка карточки.
  memory.set('course-builder:test-editor:block-test', JSON.stringify({ activeId: 'q-1' }));

  const testEdit = render(TestBlock, '/block/block-test', { block: testBlockData });
  memory.delete('course-builder:test-editor:block-test');
  const testEditorSource = await readFile(
    new URL('../src/components/test/TestEditor.jsx', import.meta.url),
    'utf8',
  );

  check(
    'test (edit): панель базовых настроек с тумблерами',
    testEdit.includes('test-settings') &&
      testEdit.includes('Перемешивать вопросы') &&
      testEdit.includes('Перемешивать варианты') &&
      testEdit.includes('Режим ветвления'),
  );
  check(
    'test (edit): в ветвлении группы и общий итог теста скрыты',
    !testEdit.includes('test-groups') &&
      !testEdit.includes('Новая группа') &&
      !testEdit.includes('test-settings__result') &&
      !testEdit.includes('Итог теста') &&
      !testEdit.includes('Что увидит читатель, когда путь закончится'),
  );
  check(
    'test (edit): в ветвлении перемешивание заблокировано',
    testEdit.includes('switch is-disabled') && testEdit.includes('В ветвлении порядок задаёт схема'),
  );
  check('test (edit): четыре карточки вопросов', (testEdit.match(/class="question-card[ "]/g) ?? []).length === 4);
  check(
    'test (edit): при входе панель настроек вопроса закрыта',
    !testEdit.includes('question-card is-active') &&
      !testEdit.includes('class="question-settings"') &&
      !testEdit.includes('question-settings__title') &&
      !testEdit.includes('Закрыть настройки вопроса') &&
      // «Дублировать» и «Удалить» лежат в меню «⋮», а Menu рендерит пункты
      // скрытыми (hidden), пока меню не открыто: при входе действий не видно.
      (testEdit.match(/role="menu"[\s\S]{0,120}?\shidden=""/g) ?? []).length ===
        (testEdit.match(/role="menu"/g) ?? []).length &&
      testEdit.includes('Дублировать') &&
      !testEdit.includes('question-card__settings is-active'),
  );
  check(
    'test (edit): память подсвечивает вопрос, но не открывает панель',
    // В SSR эффекты не выполняются: из памяти не приходит ни подсветка, ни панель.
    !testEdit.includes('is-link-target') &&
      !testEdit.includes('question-card is-active') &&
      // Подсветку ставит эффект памяти на слоте вопроса и снимает через 2,4 с;
      // activeId (панель настроек) из памяти не восстанавливается.
      testEditorSource.includes("question-slot${linkedId === question.id ? ' is-link-target' : ''}") &&
      testEditorSource.includes('setLinkedId(state.activeId)') &&
      /setTimeout\(\(\) => setLinkedId\(null\), 2400\)/.test(testEditorSource) &&
      !/readEditorState\(block\.id\)[\s\S]{0,400}setActiveId\(state/.test(testEditorSource),
  );
  check(
    'test (edit): карточка перетаскивается целиком, без ручки',
    !testEdit.includes('question-card__grip') &&
      /data-question-id="[^"]+"[^>]*draggable="true"/.test(testEdit),
  );
  check(
    'test (edit): плашки «Карточки можно перетаскивать» нет',
    !testEdit.includes('Карточки можно перетаскивать') && !testEdit.includes('test-editor__hint'),
  );
  check(
    'test (edit): настройки вопроса открывает шестерёнка — при входе все закрыты',
    (testEdit.match(/data-settings-toggle/g) ?? []).length === 4 &&
      !/data-settings-toggle[^>]*aria-expanded="true"/.test(testEdit) &&
      // aria-expanded у остальных кнопок (меню тулбара, «Настройки теста») не считаем
      (testEdit.match(/data-settings-toggle="true"[^>]*aria-expanded="false"/g) ?? []).length === 4,
  );
  check(
    'test (edit): селектор перехода — прямо в строке варианта',
    testEdit.includes('option-row__line') &&
      // У q-1 три варианта и у q-2 три — селектор у каждого
      (testEdit.match(/class="tool-select option-row__target"/g) ?? []).length === 6 &&
      testEdit.includes('Следующий по порядку') &&
      testEdit.includes('>Итог<') &&
      /value="question:q-2"[^>]*selected/.test(testEdit) &&
      testEdit.includes('Вопрос 2: Какие СИЗ обязательны?') &&
      testEdit.includes('→ Вопрос 2') &&
      testEdit.includes('→ Итог'),
  );
  check(
    'test (edit): в боковой панели нет дублирующего селектора перехода',
    !testEdit.includes('Логика перехода') &&
      !testEdit.includes('branch-list') &&
      !testEdit.includes('branch-row') &&
      !testEdit.includes('question-settings__branch') &&
      // Селектор перехода ровно один на вариант — всего шесть, все в строках
      (testEdit.match(/aria-label="Переход для варианта \d+"/g) ?? []).length === 6,
  );
  check(
    'test (edit): у варианта «Итог» под строкой — поле итога',
    testEdit.includes('option-row__finish') &&
      testEdit.includes('Итог, который увидит читатель') &&
      testEdit.includes('option-row__finish-editor') &&
      // Поле только у одного из трёх вариантов q-1
      (testEdit.match(/class="option-row__finish"/g) ?? []).length === 1,
  );
  check(
    'test (edit): подсказка о нескольких ответах и переходе',
    testEdit.includes('При нескольких ответах переход берётся по первому выбранному варианту.'),
  );
  check(
    'test (edit): разделов ветвления больше нет',
    !testEdit.includes('test-section-card') &&
      !testEdit.includes('Добавить раздел') &&
      testEdit.includes('Ветвление'),
  );
  check(
    'test (edit): в ветвлении отметок верного нет, заголовок без «(один верный)»',
    testEdit.includes('Варианты ответа') &&
      !testEdit.includes('option-row__mark') &&
      !testEdit.includes('type="radio"') &&
      !testEdit.includes('Вариант 1 верный') &&
      !testEdit.includes('(один верный)') &&
      !testEdit.includes('(несколько верных)'),
  );
  check('test (edit): лимит вариантов и счётчик', testEdit.includes('Добавить вариант') && testEdit.includes('из 12'));
  const questionCardSource = await readFile(
    new URL('../src/components/test/QuestionCard.jsx', import.meta.url),
    'utf8',
  );
  check(
    'test (edit): строки вариантов и пар перетаскиваются целиком, без ручки',
    !testEdit.includes('__grip') &&
      // Строки не native-draggable: их тянет жест указателем из QuestionCard,
      // поэтому строка не мешает тянуть саму карточку.
      !/class="option-row"[^>]*draggable/.test(testEdit) &&
      !/class="pair-row"[^>]*draggable/.test(testEdit) &&
      // 6 строк вариантов (по 3 в q-1 и q-2) и 2 пары: строку тянут целиком,
      // а с клавиатуры она берётся в фокусе (Tab), о чём говорит подсказка.
      (testEdit.match(/class="option-row" tabindex="0"/g) ?? []).length === 6 &&
      (testEdit.match(/class="pair-row" tabindex="0"/g) ?? []).length === 2 &&
      testEdit.includes('aria-describedby="') &&
      testEdit.includes('Строка в фокусе: пробел или Enter') &&
      testEdit.includes('Головной убор') &&
      testEdit.includes('Добавить пару'),
  );
  check(
    'test (edit): строка тянется за любое место, включая поля ввода',
    // Поля ввода, отметка верного и корзина — не блокеры жеста: вбок в поле
    // выделяют текст, вверх и вниз тянут строку, а короткий клик по отметке и
    // корзине делает своё (верный вариант, удаление). Жест не начинают только
    // селект перехода, меню «⋮», поле итога (Tiptap) и ссылки.
    questionCardSource.includes(
      'const ROW_DRAG_BLOCKERS = \'select, a, .menu, .option-row__finish, [contenteditable="true"]\';',
    ) &&
      !/const ROW_DRAG_BLOCKERS = '[^']*input/.test(questionCardSource) &&
      questionCardSource.includes(
        'const ROW_TEXT_FIELDS = \'input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), textarea\';',
      ) &&
      (questionCardSource.match(/onPointerDown=\{onRowPointerDown\}/g) ?? []).length === 2 &&
      questionCardSource.includes("onRowPointerDown={rowPointerDown('options', optionIndex)}") &&
      questionCardSource.includes("onRowPointerDown={rowPointerDown('pairs', pairIndex)}") &&
      // Строка — не цель перетаскивания карточки: иначе она «уезжала» бы
      // вместе с вопросом.
      /const DRAG_BLOCKERS =\s*'[^']*\.option-row, \.pair-row, \.option-list, \.pair-list'/.test(
        questionCardSource,
      ) &&
      // Список строк — тоже: промах мимо строки (промежуток между ними) не
      // должен тащить весь вопрос и срывать перестановку.
      questionCardSource.includes('.option-row, .pair-row, .option-list, .pair-list') &&
      questionCardSource.includes("const ROW_ZONE = '.option-row, .pair-row, .option-list, .pair-list';") &&
      questionCardSource.includes('if (event.target?.closest?.(ROW_ZONE)) event.preventDefault();') &&
      questionCardSource.includes("document.addEventListener('dragstart', handleDragStart, true);") &&
      // В поле ввода вниз тянет строка, даже если рука ушла наискосок: жест
      // не бросаем насовсем, вбок без вертикали — выделение текста.
      questionCardSource.includes('if (dy >= DRAG_START_PX && dy >= dx) begin(gesture);') &&
      !questionCardSource.includes('if (dy >= DRAG_START_PX && dy > dx) begin(gesture);') &&
      // Пока кнопка нажата на строке, родной drag карточки выключен: иначе
      // Chromium тащит карточку, шлёт pointercancel — и жест строки умирает,
      // не начавшись (проверено в Chrome, см. «Строки вопроса» в README).
      questionCardSource.includes('if (cardRef.current) cardRef.current.draggable = false;') &&
      questionCardSource.includes('const setCardDrag = (enabled) => {') &&
      questionCardSource.includes('      setCardDrag(true);') &&
      // dragstart приходит на саму карточку, поэтому блокировку смотрим по
      // месту нажатия, а не по event.target.
      questionCardSource.includes('if (down?.closest?.(DRAG_BLOCKERS)) {') &&
      questionCardSource.includes('onPointerDown={handleCardPointerDown}') &&
      // Призрак строки едет за указателем, курсор на всей странице — grabbing
      // (класс row-dragging у body), фокус с полей карточки снимается, чтобы
      // во время перестановки нельзя было печатать.
      questionCardSource.includes("node.className = 'row-drag-ghost';") &&
      questionCardSource.includes('placeGhost(event.clientX, event.clientY);') &&
      questionCardSource.includes('placeGhost(gesture.lastX, gesture.lastY);') &&
      questionCardSource.includes('removeGhost();') &&
      questionCardSource.includes("body.classList.add('row-dragging');") &&
      questionCardSource.includes('cardRef.current?.contains?.(activeElement)'),
  );
  check(
    'test (edit): обе стороны карточки с картинками',
    testEdit.includes('Передняя сторона') &&
      testEdit.includes('Задняя сторона') &&
      testEdit.includes('Средства индивидуальной защиты') &&
      (testEdit.match(/type="file"/g) ?? []).length >= 2,
  );
  check(
    'test (edit): пояснение на розовом фоне',
    testEdit.includes('question-card__explanation') && testEdit.includes('Объяснение'),
  );
  check(
    'test (edit): форма нового вопроса в конце списка',
    testEdit.includes('question-new') && testEdit.includes('Добавить вопрос'),
  );
  check('test (edit): импорт и экспорт CSV', testEdit.includes('Импорт CSV') && testEdit.includes('Экспорт CSV'));
  check(
    'test (edit): панель инструментов у пояснений',
    testEdit.includes('role="toolbar"') && testEdit.includes('Жирный') && !testEdit.includes('Добавить контент'),
  );
  check(
    'test (edit): нет фильтра групп читателя',
    !testEdit.includes('group-item__count') && !testEdit.includes('Все вопросы') && !testEdit.includes('test-layout'),
  );

  // Панель настроек вопроса открывает шестерёнка карточки: рендерим карточку
  // активной и проверяем саму панель.
  const { default: QuestionCard } = await vite.ssrLoadModule('/src/components/test/QuestionCard.jsx');
  const cardNoop = () => {};

  const activeCardHtml = render(QuestionCard, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    groups: [{ id: 'g-1', name: 'Основы', order: 0 }],
    blockQuestions: sampleQuestions,
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: true, result: null },
    active: true,
    onActivate: cardNoop,
    onDeactivate: cardNoop,
    onSave: cardNoop,
    onDuplicate: cardNoop,
    onDelete: cardNoop,
    onDragStart: cardNoop,
    onDragEnd: cardNoop,
  });
  check(
    'test (edit): шестерёнка открывает правую панель настроек вопроса',
    activeCardHtml.includes('question-card is-active') &&
      activeCardHtml.includes('question-card__settings is-active') &&
      /data-settings-toggle[^>]*aria-expanded="true"/.test(activeCardHtml),
  );
  check(
    'test (edit): правая панель настроек вопроса без дублирующего селектора перехода',
    activeCardHtml.includes('question-settings') &&
      activeCardHtml.includes('Настройки вопроса') &&
      activeCardHtml.includes('Дублировать') &&
      activeCardHtml.includes('Удалить') &&
      !activeCardHtml.includes('Логика перехода') &&
      !activeCardHtml.includes('question-settings__branch') &&
      !activeCardHtml.includes('branch-row'),
  );

  // Линейный тест: селектора перехода и поля итога варианта в строках нет.
  seed(useTestStore, {
    settings: { shuffleQuestions: true, shuffleOptions: false, branching: false, result: null },
  });
  const linearEdit = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (edit): в линейном тесте селектора перехода нет',
    linearEdit.includes('option-row__line') &&
      !linearEdit.includes('option-row__target') &&
      !linearEdit.includes('Следующий по порядку') &&
      !linearEdit.includes('Переход для варианта') &&
      !linearEdit.includes('option-row__finish') &&
      !linearEdit.includes('Итог, который увидит читатель'),
  );
  check(
    'test (edit): в линейном тесте отметка верного и заголовок «(один верный)»',
    linearEdit.includes('option-row__mark') &&
      linearEdit.includes('type="radio"') &&
      linearEdit.includes('Вариант 1 верный') &&
      linearEdit.includes('Средства защиты') &&
      linearEdit.includes('(один верный)') &&
      linearEdit.includes('(несколько верных)') &&
      !linearEdit.includes('Карточки можно перетаскивать'),
  );

  seed(useUiStore, { uiMode: 'view' });
  // Читатель с оценкой: сетка навигации, прогресс и кнопка «Готово».
  seed(useTestStore, {
    settings: { shuffleQuestions: true, shuffleOptions: false, branching: false, result: null },
  });
  const testView = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (view): один вопрос, шапка с таймером и прогрессом',
    (testView.match(/class="test-question[ "]/g) ?? []).length === 1 &&
      testView.includes('test-run__head') &&
      testView.includes('test-run__timer') &&
      testView.includes('00:00') &&
      testView.includes('Вопрос 1 из 4') &&
      testView.includes('Отвечено 0 из 4'),
  );
  check(
    'test (view): полоса прогресса и кнопка паузы',
    testView.includes('test-run__progress') &&
      testView.includes('role="progressbar"') &&
      testView.includes('aria-valuenow="0"') &&
      testView.includes('>Пауза<'),
  );
  check(
    'test (view): сетка навигации из четырёх вопросов',
    (testView.match(/class="test-nav__btn/g) ?? []).length === 4 &&
      testView.includes('test-nav__btn is-empty is-current') &&
      testView.includes('aria-current="step"'),
  );
  check(
    'test (view): флажок «Вернуться позже» у вопроса, легенды без меток нет',
    testView.includes('data-flag-toggle') &&
      testView.includes('Отметить для возврата') &&
      !testView.includes('test-run__flags') &&
      !testView.includes('test-nav__flag'),
  );
  check(
    'test (view): подвал и завершение теста, легенды нет',
    testView.includes('test-run__footer') &&
      testView.includes('>Назад<') &&
      // Порядок вопросов в попытке перемешан, поэтому подсказка зависит от типа.
      (/Выберите вариант и нажмите «Готово»|Нажмите «Знаю» или «Не знаю»/.test(testView)) &&
      /disabled[^>]*>\s*Дальше/.test(testView) &&
      testView.includes('Завершить тест') &&
      !testView.includes('test-run__legend') &&
      !testView.includes('test-run__dot'),
  );
  check('test (view): редакторов нет', !testView.includes('question-new') && !testView.includes('Добавить вопрос'));
  check(
    'test (view): старого списка вопросов нет',
    !testView.includes('question-view__option') && !testView.includes('question-view__pairs'),
  );
  check('test (view): панели инструментов нет', !testView.includes('role="toolbar"'));
  check(
    'test (view): нет панелей и карточек редактора',
    !testView.includes('test-settings') &&
      !testView.includes('question-card') &&
      !testView.includes('question-settings') &&
      !testView.includes('Добавить раздел'),
  );

  // Читатель без перемешивания: варианты первого вопроса идут в сохранённом
  // порядке — так порядок строк из редактора виден читателю.
  seed(useTestStore, {
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: false, result: null },
  });
  const orderedView = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (view): читатель показывает варианты в сохранённом порядке',
    orderedView.includes('Что такое СИЗ?') &&
      orderedView.includes('Средства защиты') &&
      orderedView.includes('Служба знаний') &&
      orderedView.includes('К итогу') &&
      orderedView.indexOf('Средства защиты') < orderedView.indexOf('Служба знаний') &&
      orderedView.indexOf('Служба знаний') < orderedView.indexOf('К итогу'),
  );

  // Ветвление: пользователь не может перепрыгнуть вопрос — панели навигации нет,
  // в шапке только номер вопроса, а ответ фиксирует «Дальше».
  seed(useTestStore, {
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: true, result: null },
  });
  const branchView = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (view): при ветвлении панели навигации нет',
    !branchView.includes('test-nav') &&
      !branchView.includes('test-run__side') &&
      !branchView.includes('Навигация по вопросам') &&
      !branchView.includes('Завершить тест') &&
      branchView.includes('test-run__layout--single'),
  );
  check(
    'test (view): при ветвлении только номер вопроса без полосы прогресса',
    branchView.includes('test-run__step') &&
      branchView.includes('Вопрос 1') &&
      !branchView.includes('Вопрос 1 из') &&
      !branchView.includes('role="progressbar"') &&
      !branchView.includes('test-question__submit'),
  );
  check(
    'test (view): при ветвлении таймера и паузы нет, в линейном — есть',
    !branchView.includes('test-run__timer') &&
      !branchView.includes('test-run__heading') &&
      !branchView.includes('>Пауза<') &&
      !branchView.includes('test-run__paused') &&
      !branchView.includes('Время') &&
      branchView.includes('test-run__head') &&
      testView.includes('test-run__timer') &&
      testView.includes('Время') &&
      testView.includes('>Пауза<'),
  );
  check(
    'test (view): при ветвлении «Дальше» ждёт ответа, флажка нет',
    /disabled=""[^>]*>\s*Дальше/.test(branchView) &&
      branchView.includes('Выберите вариант и нажмите «Дальше»') &&
      !branchView.includes('data-flag-toggle') &&
      !branchView.includes('>Готово<'),
  );

  // Режим читателя: типы вопросов, экран итогов и сверка сохранённой попытки.
  const { default: ReaderQuestion } = await vite.ssrLoadModule('/src/components/test/ReaderQuestion.jsx');
  const { default: ReaderResults } = await vite.ssrLoadModule('/src/components/test/ReaderResults.jsx');
  const testRunUtils = await vite.ssrLoadModule('/src/utils/testRun.js');
  const testNoop = () => {};

  const singleHtml = render(ReaderQuestion, '/block/block-test', {
    // Два варианта из трёх: проверяются радио-отметка и порядок из попытки.
    question: { ...sampleQuestions[0], options: sampleQuestions[0].options.slice(0, 2) },
    index: 0,
    total: 2,
    answer: null,
    draft: null,
    optionOrder: ['o-2', 'o-1'],
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): один ответ — радио, порядок из попытки и неактивное «Готово»',
    singleHtml.indexOf('Служба знаний') < singleHtml.indexOf('Средства защиты') &&
      singleHtml.includes('test-option__mark--radio') &&
      (singleHtml.match(/class="test-option[ "]/g) ?? []).length === 2 &&
      singleHtml.includes('test-question__submit') &&
      /disabled=""[^>]*>\s*Готово/.test(singleHtml) &&
      !singleHtml.includes('test-feedback'),
  );

  // Без «Перемешивать варианты» порядок в читателе — сохранённый: тот, который
  // автор задал перетаскиванием строк в редакторе.
  const savedOrderHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 1,
    answer: null,
    draft: null,
    optionOrder: null,
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): без перемешивания варианты идут в сохранённом порядке',
    savedOrderHtml.includes('Средства защиты') &&
      savedOrderHtml.includes('Служба знаний') &&
      savedOrderHtml.includes('К итогу') &&
      savedOrderHtml.indexOf('Средства защиты') < savedOrderHtml.indexOf('Служба знаний') &&
      savedOrderHtml.indexOf('Служба знаний') < savedOrderHtml.indexOf('К итогу'),
    savedOrderHtml.match(/test-option__text[^>]*>[^<]*/g),
  );

  // Выбор до «Готово» — черновик: ни подсветки верного, ни плашки с вердиктом,
  // ни блокировки вариантов. Кнопка «Готово» при этом активна.
  const pickedHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 2,
    answer: null,
    draft: { selected: ['o-1'] },
    optionOrder: ['o-1', 'o-2'],
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): выбор не проверяется и меняется до «Готово»',
    pickedHtml.includes('test-option is-picked') &&
      !pickedHtml.includes('is-correct') &&
      !pickedHtml.includes('is-wrong') &&
      !pickedHtml.includes('test-feedback') &&
      !pickedHtml.includes('test-question__verdict') &&
      pickedHtml.includes('Выбор можно менять до нажатия «Готово»') &&
      !/disabled=""[^>]*>\s*Готово/.test(pickedHtml),
  );

  const resolvedHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 2,
    answer: { selected: ['o-1'], verdict: 'correct' },
    optionOrder: ['o-1', 'o-2'],
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): после «Готово» верный вариант подсвечен, кнопки нет',
    resolvedHtml.includes('test-option is-picked is-correct') &&
      resolvedHtml.includes('test-feedback is-correct') &&
      resolvedHtml.includes('Верно!') &&
      !resolvedHtml.includes('test-question__submit'),
  );

  const multipleHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[1],
    index: 1,
    total: 2,
    answer: null,
    draft: { selected: ['o-3'] },
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): несколько ответов — чекбоксы и «Готово» вместо «Ответить»',
    multipleHtml.includes('test-option__mark--checkbox') &&
      multipleHtml.includes('test-question__submit') &&
      multipleHtml.includes('Готово') &&
      !multipleHtml.includes('Ответить') &&
      !multipleHtml.includes('is-correct'),
  );

  const matchHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[2],
    index: 2,
    total: 2,
    answer: null,
    draft: null,
    pairOrder: ['p-2', 'p-1'],
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): сопоставление — счётчик, подсказка и неактивное «Готово»',
    matchHtml.includes('test-match') &&
      matchHtml.includes('Соединено 0 из 2') &&
      matchHtml.includes('Нажмите понятие слева') &&
      matchHtml.includes('Соедините все пары и нажмите «Готово»') &&
      /disabled=""[^>]*>\s*Готово/.test(matchHtml),
  );

  // Все пары соединены, но ответа ещё нет: оценка не выносится, пары можно менять.
  const matchDraftHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[2],
    index: 2,
    total: 2,
    answer: null,
    draft: { matches: { 'p-1': 'p-2', 'p-2': 'p-1' } },
    pairOrder: ['p-2', 'p-1'],
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): сопоставление не проверяется до «Готово»',
    matchDraftHtml.includes('Соединено 2 из 2') &&
      matchDraftHtml.includes('Пары можно менять до нажатия «Готово»') &&
      !matchDraftHtml.includes('test-feedback') &&
      !matchDraftHtml.includes('is-wrong') &&
      !/disabled=""[^>]*>\s*Готово/.test(matchDraftHtml),
  );

  const cardHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[3],
    index: 3,
    total: 4,
    answer: null,
    onSubmit: testNoop,
  });
  check(
    'test (reader): карточка — две стороны, «Знаю / Не знаю» без «Готово»',
    cardHtml.includes('test-flashcard__face--back') &&
      cardHtml.includes('Средства индивидуальной защиты') &&
      cardHtml.includes('Не знаю') &&
      cardHtml.includes('Знаю') &&
      !cardHtml.includes('test-question__submit'),
  );

  // Карточка с изображением: картинка в медиа-слое, подпись под ней, без подписей
  // у кнопок. Панель вопроса прозрачная — рамку несёт сам блок карточки.
  const cardImageHtml = render(ReaderQuestion, '/block/block-test', {
    question: {
      ...sampleQuestions[3],
      data: { front: 'nature', frontImage: '/uploads/nature.jpg', back: 'природа' },
    },
    index: 0,
    total: 1,
    answer: null,
    onSubmit: testNoop,
  });
  check(
    'test (reader): карточка — изображение в рамке, подпись под ним',
    cardImageHtml.includes('test-question test-question--card') &&
      cardImageHtml.includes('src="/uploads/nature.jpg"') &&
      cardImageHtml.includes('test-flashcard__media') &&
      cardImageHtml.indexOf('test-flashcard__media') < cardImageHtml.indexOf('test-flashcard__text') &&
      !cardImageHtml.includes('test-flashcard__action-label') &&
      cardImageHtml.includes('aria-label="Не знаю"') &&
      cardImageHtml.includes('aria-label="Знаю"'),
  );

  // Флажок «Вернуться позже»: отметка в попытке, ответ и вердикт не меняются.
  const flagHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 2,
    answer: null,
    draft: null,
    onSubmit: testNoop,
    onDraft: testNoop,
    onToggleFlag: testNoop,
  });
  check(
    'test (reader): флажок «Вернуться позже» в углу вопроса',
    flagHtml.includes('class="test-flag"') &&
      flagHtml.includes('data-flag-toggle') &&
      flagHtml.includes('Отметить для возврата') &&
      flagHtml.includes('aria-pressed="false"') &&
      !flagHtml.includes('is-flagged'),
  );

  const flaggedHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 2,
    answer: { selected: ['o-1'], verdict: 'correct' },
    optionOrder: ['o-1', 'o-2'],
    graded: true,
    flagged: true,
    onSubmit: testNoop,
    onDraft: testNoop,
    onToggleFlag: testNoop,
  });
  check(
    'test (reader): отмеченный флажок закрашен и доступен после ответа',
    flaggedHtml.includes('test-flag is-flagged') &&
      flaggedHtml.includes('aria-pressed="true"') &&
      flaggedHtml.includes('Снять отметку') &&
      flaggedHtml.includes('test-feedback is-correct'),
  );

  // Режим ветвления: верных и неверных ответов нет, оценки тоже.
  const { default: ReaderNavigation } = await vite.ssrLoadModule('/src/components/test/ReaderNavigation.jsx');

  const branchNavHtml = render(ReaderNavigation, '/block/block-test', {
    questions: sampleQuestions,
    currentId: 'q-2',
    answers: { 'q-1': { selected: ['o-2'], verdict: 'answered' } },
    graded: false,
    onSelect: testNoop,
  });
  check(
    'test (reader): при ветвлении навигация красит только отвеченные',
    branchNavHtml.includes('test-nav__btn is-answered') &&
      !branchNavHtml.includes('is-correct') &&
      !branchNavHtml.includes('is-wrong') &&
      branchNavHtml.includes('Вопрос 1: отвечен') &&
      branchNavHtml.includes('Вопрос 2: без ответа'),
  );

  // Отметка «Вернуться позже» видна в сетке навигации и не мешает переходу.
  const flaggedNavHtml = render(ReaderNavigation, '/block/block-test', {
    questions: sampleQuestions,
    currentId: 'q-1',
    answers: {},
    flags: { 'q-2': true },
    onSelect: testNoop,
  });
  check(
    'test (reader): помеченный вопрос с красным треугольником в навигации',
    flaggedNavHtml.includes('test-nav__btn is-empty is-flagged') &&
      (flaggedNavHtml.match(/class="test-nav__flag"/g) ?? []).length === 1 &&
      flaggedNavHtml.includes('Вопрос 2: без ответа, отмечен для возврата'),
  );

  const unflagNavHtml = render(ReaderNavigation, '/block/block-test', {
    questions: sampleQuestions,
    currentId: 'q-2',
    answers: {},
    flags: {},
    onSelect: testNoop,
  });
  check(
    'test (reader): без отметки треугольника нет',
    !unflagNavHtml.includes('test-nav__flag') &&
      !unflagNavHtml.includes('is-flagged') &&
      unflagNavHtml.includes('test-nav__btn is-empty is-current'),
  );

  const branchSingleHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[0],
    index: 0,
    total: 2,
    answer: { selected: ['o-2'], verdict: 'answered' },
    optionOrder: ['o-2', 'o-1'],
    graded: false,
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): при ветвлении нет вердикта, подсветки верного и блокировки',
    branchSingleHtml.includes('test-option is-picked') &&
      !branchSingleHtml.includes('test-option is-correct') &&
      !branchSingleHtml.includes('test-option is-wrong') &&
      !branchSingleHtml.includes('test-question__verdict') &&
      !branchSingleHtml.includes('test-feedback') &&
      !branchSingleHtml.includes('test-question__submit') &&
      !branchSingleHtml.includes('disabled=""') &&
      !branchSingleHtml.includes('Верно'),
  );

  const branchMultipleHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[1],
    index: 1,
    total: null,
    answer: null,
    draft: { selected: ['o-3'] },
    graded: false,
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): при ветвлении «Готово» нет, ответ фиксирует «Дальше»',
    !branchMultipleHtml.includes('test-question__submit') &&
      !branchMultipleHtml.includes('Готово') &&
      branchMultipleHtml.includes('test-option is-picked') &&
      !branchMultipleHtml.includes('disabled=""') &&
      branchMultipleHtml.includes('Вопрос 2') &&
      !branchMultipleHtml.includes('из 2'),
  );

  const branchFeedbackHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[1],
    index: 1,
    total: 2,
    answer: { selected: ['o-3'], verdict: 'answered' },
    graded: false,
    onSubmit: testNoop,
    onDraft: testNoop,
  });
  check(
    'test (reader): при ветвлении остаётся только пояснение автора',
    branchFeedbackHtml.includes('test-feedback is-plain') &&
      branchFeedbackHtml.includes('Смотри инструкцию.') &&
      !branchFeedbackHtml.includes('test-feedback is-correct') &&
      !branchFeedbackHtml.includes('Правильный ответ'),
  );

  const branchCardHtml = render(ReaderQuestion, '/block/block-test', {
    question: sampleQuestions[3],
    index: 3,
    total: 4,
    answer: { know: true, verdict: 'answered' },
    graded: false,
    onSubmit: testNoop,
  });
  check(
    'test (reader): при ветвлении карточка не выносит вердикт и меняется',
    branchCardHtml.includes('test-flashcard is-flipped') &&
      branchCardHtml.includes('is-yes is-active') &&
      !branchCardHtml.includes('test-flashcard__verdict') &&
      !branchCardHtml.includes('disabled=""'),
  );

  const resultsRun = {
    blockId: 'block-test',
    sequence: ['q-1', 'q-2', 'q-3', 'q-4'],
    answers: {
      'q-1': { selected: ['o-1'], verdict: 'correct' },
      'q-2': { selected: ['o-3'], verdict: 'wrong' },
    },
    picks: {},
    optionOrder: {},
    pairOrder: {},
    elapsed: 75,
    running: false,
    runningSince: null,
    finished: true,
    finishedAt: Date.now(),
  };
  const resultsData = testRunUtils.computeResults({
    questions: sampleQuestions,
    run: resultsRun,
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: false, result: docWith('Общий итог') },
  });
  const resultsHtml = render(ReaderResults, '/block/block-test', {
    block: testBlockData,
    results: resultsData,
    nextBlock: null,
    onRestart: testNoop,
  });
  check(
    'test (results): процент по отвеченным и время',
    resultsData.graded === true &&
      resultsData.percent === 50 &&
      resultsData.answered === 2 &&
      resultsData.total === 4 &&
      resultsHtml.includes('test-results__score is-mid') &&
      resultsHtml.includes('50%') &&
      resultsHtml.includes('01:15'),
  );
  check(
    'test (results): разбор ответов и итоговый комментарий',
    resultsHtml.includes('test-results__details') &&
      resultsHtml.includes('Разбор ответов') &&
      resultsHtml.includes('Без ответа') &&
      resultsHtml.includes('test-results__comment') &&
      resultsHtml.includes('Общий итог'),
  );

  // Итоги режима ветвления: оценки нет, правильные ответы не раскрываются.
  const branchResults = testRunUtils.computeResults({
    questions: sampleQuestions,
    run: {
      ...resultsRun,
      path: ['q-1', 'q-2', 'q-3'],
      answers: {
        'q-1': { selected: ['o-2'], verdict: 'answered' },
        'q-2': { selected: ['o-3'], verdict: 'answered' },
        'q-3': { matches: { 'p-1': 'p-2', 'p-2': 'p-1' }, verdict: 'answered' },
      },
    },
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: true, result: docWith('Итог пути') },
  });
  const branchResultsHtml = render(ReaderResults, '/block/block-test', {
    block: testBlockData,
    results: branchResults,
    nextBlock: null,
    onRestart: testNoop,
  });
  check(
    'test (results): при ветвлении считаются только вопросы пути',
    branchResults.graded === false &&
      branchResults.percent === null &&
      branchResults.correct === null &&
      branchResults.wrong === null &&
      branchResults.total === 3 &&
      branchResults.answered === 3 &&
      branchResults.details.length === 3 &&
      branchResults.details[0].verdict === 'answered' &&
      branchResults.details[0].correct === null &&
      branchResults.groups[0].percent === null,
  );
  check(
    'test (results): при ветвлении нет процента, правильных ответов и групп',
    branchResultsHtml.includes('test-results__score is-neutral') &&
      branchResultsHtml.includes('3/3') &&
      branchResultsHtml.includes('Оценка не выставляется') &&
      branchResultsHtml.includes('Отвечено 3 из 3') &&
      !branchResultsHtml.includes('Правильный ответ') &&
      !branchResultsHtml.includes('test-results__bar') &&
      !branchResultsHtml.includes('По группам') &&
      !branchResultsHtml.includes('%'),
  );
  check(
    'test (results): при ветвлении время не показывается',
    branchResults.elapsed === 0 &&
      !branchResultsHtml.includes('время') &&
      !branchResultsHtml.includes('01:15') &&
      resultsHtml.includes('время 01:15'),
  );
  check(
    'test (results): общий итог настроек в ветвлении не показывается',
    branchResults.result === null &&
      branchResults.resultSource === null &&
      !branchResultsHtml.includes('test-results__comment') &&
      !branchResultsHtml.includes('Итог пути'),
  );

  // Итог ветвления один на весь тест: показывается итог варианта, которым
  // закончился путь, сразу под шапкой и до разбора ответов. Общий итог из
  // настроек теста в ветвлении не читается.
  const branchCommentResults = testRunUtils.computeResults({
    questions: sampleQuestions,
    run: {
      ...resultsRun,
      path: ['q-1'],
      answers: {
        'q-1': { selected: ['o-6'], verdict: 'answered' },
      },
    },
    settings: {
      shuffleQuestions: false,
      shuffleOptions: false,
      branching: true,
      result: docWith('Вам подходит базовый комплект.'),
    },
  });
  const branchCommentHtml = render(ReaderResults, '/block/block-test', {
    block: testBlockData,
    results: branchCommentResults,
    nextBlock: null,
    onRestart: testNoop,
  });
  check(
    'test (results): итог варианта «Завершить» идёт до разбора ответов',
    branchCommentResults.resultSource === 'option' &&
      branchCommentResults.result !== null &&
      branchCommentResults.resultTitle === undefined &&
      branchCommentHtml.includes('Ваш результат') &&
      branchCommentHtml.includes('Итог варианта: базовый комплект.') &&
      branchCommentHtml.indexOf('Итог варианта: базовый комплект.') <
        branchCommentHtml.indexOf('Разбор ответов') &&
      !branchCommentHtml.includes('Вам подходит базовый комплект.'),
  );

  // Итог зависит от последнего ответа: текст варианта «Завершить» важнее
  // общего итога настроек, пустой итог варианта уступает общему итогу.
  const finishCommentDoc = docWith('Вам подходит базовый комплект.');
  const finishQuestions = [
    {
      ...sampleQuestions[0],
      options: [
        {
          id: 'o-1',
          text: 'К итогу',
          isCorrect: true,
          branchAction: 'finish',
          branchNextId: null,
          finishComment: finishCommentDoc,
        },
        { id: 'o-2', text: 'Следующий вопрос', isCorrect: false, branchAction: 'next', branchNextId: null },
        { id: 'o-3', text: 'К итогу без текста', isCorrect: false, branchAction: 'finish', branchNextId: null },
      ],
    },
    sampleQuestions[1],
  ];
  const finishRun = {
    ...resultsRun,
    sequence: ['q-1', 'q-2'],
    path: ['q-1'],
    answers: { 'q-1': { selected: ['o-1'], verdict: 'answered' } },
  };
  const finishResults = testRunUtils.computeResults({
    questions: finishQuestions,
    run: finishRun,
    settings: { branching: true, result: docWith('Общий итог настроек') },
  });
  const finishHtml = render(ReaderResults, '/block/block-test', {
    block: testBlockData,
    results: finishResults,
    nextBlock: null,
    onRestart: testNoop,
  });
  check(
    'test (results): итог варианта важнее общего итога теста',
    finishResults.resultSource === 'option' &&
      finishResults.result === finishCommentDoc &&
      finishHtml.includes('test-results__comment is-option') &&
      finishHtml.includes('Вам подходит базовый комплект.') &&
      !finishHtml.includes('Общий итог настроек') &&
      finishHtml.indexOf('Вам подходит базовый комплект.') < finishHtml.indexOf('Разбор ответов') &&
      finishHtml.includes('Пройти заново'),
  );

  const bareRun = { ...finishRun, answers: { 'q-1': { selected: ['o-3'], verdict: 'answered' } } };
  const fallbackResults = testRunUtils.computeResults({
    questions: finishQuestions,
    run: bareRun,
    settings: { branching: true, result: docWith('Общий итог настроек') },
  });
  check(
    'test (results): пустой итог варианта не подменяется общим итогом',
    fallbackResults.result === null &&
      fallbackResults.resultSource === null &&
      !JSON.stringify(fallbackResults.result ?? {}).includes('Общий итог настроек'),
  );

  const bareFinishResults = testRunUtils.computeResults({
    questions: finishQuestions,
    run: bareRun,
    settings: { branching: true, result: null },
  });
  const bareFinishHtml = render(ReaderResults, '/block/block-test', {
    block: testBlockData,
    results: bareFinishResults,
    nextBlock: null,
    onRestart: testNoop,
  });
  check(
    'test (results): без итога варианта и настроек — «Тест завершён»',
    bareFinishResults.result === null &&
      bareFinishResults.resultSource === null &&
      !bareFinishHtml.includes('test-results__comment') &&
      bareFinishHtml.includes('Тест завершён') &&
      bareFinishHtml.includes('Разбор ответов') &&
      !bareFinishHtml.includes('Ваш результат'),
  );

  const multiQuestion = {
    ...sampleQuestions[1],
    type: 'multiple',
    options: [
      { id: 'm-1', text: 'К вопросу', isCorrect: false, branchAction: 'next', branchNextId: 'q-2' },
      {
        id: 'm-2',
        text: 'Итог первый',
        isCorrect: false,
        branchAction: 'finish',
        branchNextId: null,
        finishComment: docWith('Итог первого'),
      },
      {
        id: 'm-3',
        text: 'Итог второй',
        isCorrect: true,
        branchAction: 'finish',
        branchNextId: null,
        finishComment: docWith('Итог второго'),
      },
    ],
  };
  const multiRun = {
    ...resultsRun,
    sequence: ['q-2', 'q-1'],
    path: ['q-2'],
    answers: { 'q-2': { selected: ['m-3', 'm-2'], verdict: 'answered' } },
  };
  const multiResults = testRunUtils.computeResults({
    questions: [sampleQuestions[0], multiQuestion],
    run: multiRun,
    settings: { branching: true, result: null },
  });
  const multiNextOption = testRunUtils.finishOption({
    run: { ...multiRun, answers: { 'q-2': { selected: ['m-1', 'm-3'], verdict: 'answered' } } },
    questions: [sampleQuestions[0], multiQuestion],
    settings: { branching: true },
  });
  check(
    'test (results): при нескольких ответах итог берёт первый выбранный вариант',
    multiResults.resultSource === 'option' &&
      JSON.stringify(multiResults.result).includes('Итог первого') &&
      !JSON.stringify(multiResults.result).includes('Итог второго') &&
      multiNextOption === null,
  );

  const reconciled = testRunUtils.reconcileRun(
    {
      blockId: 'block-test',
      sequence: ['q-gone', 'q-2'],
      currentId: 'q-gone',
      path: ['q-gone', 'q-2'],
      answers: { 'q-gone': { verdict: 'correct' }, 'q-2': { verdict: 'wrong' } },
      picks: { 'q-gone': { selected: [] } },
      flags: { 'q-gone': true, 'q-2': true },
      optionOrder: { 'q-1': ['o-2'], 'q-gone': ['x'] },
      pairOrder: { 'q-3': ['p-2'] },
    },
    sampleQuestions,
    { shuffleQuestions: true, shuffleOptions: true },
  );
  check(
    'test (utils): сверка попытки убирает удалённый вопрос и дополняет порядок',
    reconciled.sequence.join(',') === 'q-2,q-1,q-3,q-4' &&
      reconciled.currentId === 'q-2' &&
      reconciled.path.join(',') === 'q-2' &&
      reconciled.answers['q-gone'] === undefined &&
      reconciled.picks['q-gone'] === undefined &&
      reconciled.flags['q-gone'] === undefined &&
      reconciled.flags['q-2'] === true &&
      reconciled.optionOrder['q-1'].join(',') === 'o-2,o-1,o-6' &&
      reconciled.optionOrder['q-gone'] === undefined &&
      reconciled.pairOrder['q-3'].join(',') === 'p-2,p-1',
  );

  // «Перемешивать варианты» работает поверх сохранённого порядка: без тумблера
  // последовательность равна порядку строк из редактора, с тумблером — это
  // перемешивание того же списка id.
  const savedSequence = testRunUtils.optionSequence(sampleQuestions[0], { shuffleOptions: false });
  const mixedSequence = testRunUtils.optionSequence(sampleQuestions[0], { shuffleOptions: true, random: () => 0.42 });
  check(
    'test (utils): перемешивание вариантов идёт поверх сохранённого порядка',
    savedSequence.join(',') === 'o-1,o-2,o-6' &&
      mixedSequence.length === 3 &&
      [...mixedSequence].sort().join(',') === 'o-1,o-2,o-6' &&
      mixedSequence.join(',') !== savedSequence.join(','),
    { savedSequence, mixedSequence },
  );
  check(
    'test (utils): флажок «Вернуться позже» ставится и снимается',
    testRunUtils.createRun('block-test', sampleQuestions, {}).flags &&
      Object.keys(testRunUtils.createRun('block-test', sampleQuestions, {}).flags).length === 0 &&
      testRunUtils.isFlagged(testRunUtils.toggleFlag({ flags: {} }, 'q-2'), 'q-2') &&
      !testRunUtils.isFlagged(testRunUtils.toggleFlag({ flags: {} }, 'q-2'), 'q-1') &&
      !testRunUtils.isFlagged(testRunUtils.toggleFlag({ flags: { 'q-2': true } }, 'q-2'), 'q-2') &&
      Object.keys(testRunUtils.toggleFlag({ flags: { 'q-2': true } }, 'q-2').flags).length === 0 &&
      testRunUtils.flaggedCount({ flags: { 'q-2': true, 'q-3': true } }) === 2 &&
      testRunUtils.flaggedCount({}) === 0,
  );
  check(
    'test (utils): прогресс считает только проверенные ответы',
    testRunUtils.runProgress({ sequence: ['q-1', 'q-2'], answers: { 'q-1': { verdict: 'correct' } } }).percent === 50,
  );
  check(
    'test (utils): ветвление выключает оценку, но не прогресс',
    !testRunUtils.isGraded({ branching: true }) &&
      testRunUtils.isGraded({ branching: false }) &&
      testRunUtils.isResolved({ verdict: 'answered' }) &&
      testRunUtils.runProgress({ sequence: ['q-1', 'q-2'], answers: { 'q-1': { verdict: 'answered' } } }).percent === 50 &&
      testRunUtils.matchProgress(sampleQuestions[2], { 'p-1': 'p-2' }).matched === 1,
  );

  // Таймер: в линейном тесте он идёт и пишется в попытку, в ветвлении его нет
  // вовсе — ни отсчёта, ни полей времени в localStorage.
  const timedRun = testRunUtils.createRun('block-test', sampleQuestions, {});
  const untimedRun = testRunUtils.createRun('block-test', sampleQuestions, { branching: true });
  const timedToBranch = testRunUtils.reconcileRun(timedRun, sampleQuestions, { branching: true });
  const branchToTimed = testRunUtils.reconcileRun(untimedRun, sampleQuestions, { branching: false });
  const finishedUntimed = testRunUtils.finishRun(untimedRun);

  check(
    'test (utils): в ветвлении таймер не пишется в попытку',
    !testRunUtils.usesTimer({ branching: true }) &&
      testRunUtils.usesTimer({ branching: false }) &&
      typeof timedRun.startedAt === 'number' &&
      timedRun.running === true &&
      timedRun.elapsed === 0 &&
      untimedRun.startedAt === undefined &&
      untimedRun.elapsed === undefined &&
      untimedRun.running === undefined &&
      untimedRun.runningSince === undefined &&
      testRunUtils.elapsedSeconds(untimedRun) === 0 &&
      !('elapsed' in JSON.parse(JSON.stringify(untimedRun))),
  );
  check(
    'test (utils): ветвление снимает таймер линейной попытки, линейный режим запускает его заново',
    timedToBranch.startedAt === undefined &&
      timedToBranch.elapsed === undefined &&
      timedToBranch.running === undefined &&
      timedToBranch.runningSince === undefined &&
      testRunUtils.elapsedSeconds(timedToBranch) === 0 &&
      testRunUtils.withoutTimer(timedRun).startedAt === undefined &&
      typeof branchToTimed.startedAt === 'number' &&
      branchToTimed.elapsed === 0 &&
      branchToTimed.running === true &&
      testRunUtils.pauseRun(untimedRun) === untimedRun &&
      testRunUtils.resumeRun(untimedRun) === untimedRun &&
      finishedUntimed.finished === true &&
      finishedUntimed.running === undefined &&
      finishedUntimed.finishedAt > 0,
  );
  check(
    'test (utils): «Готово» активно после выбора и проверяет ответ',
    !testRunUtils.canSubmit(sampleQuestions[0], { selected: [] }) &&
      testRunUtils.canSubmit(sampleQuestions[0], { selected: ['o-2'] }) &&
      !testRunUtils.canSubmit(sampleQuestions[2], { matches: { 'p-1': 'p-1' } }) &&
      testRunUtils.canSubmit(sampleQuestions[2], { matches: { 'p-1': 'p-1', 'p-2': 'p-2' } }) &&
      testRunUtils.canSubmit(sampleQuestions[3], { know: true }) &&
      testRunUtils.gradeAnswer(sampleQuestions[0], { selected: ['o-1'] }).verdict === 'correct' &&
      testRunUtils.gradeAnswer(sampleQuestions[0], { selected: ['o-2'] }).verdict === 'wrong' &&
      testRunUtils.gradeAnswer(sampleQuestions[0], { selected: ['o-2'] }, false).verdict === 'answered' &&
      testRunUtils.gradeAnswer(sampleQuestions[1], { selected: ['o-3'] }).verdict === 'wrong' &&
      testRunUtils.gradeAnswer(sampleQuestions[1], { selected: ['o-3', 'o-4'] }).verdict === 'correct' &&
      testRunUtils.gradeAnswer(sampleQuestions[3], { know: true }).verdict === 'correct',
  );
  // Путь ветвления: цель варианта, защита от циклов, «Завершить (итог)» и
  // перестройка пути при смене ответа.
  const branchQuestions = [
    {
      ...sampleQuestions[0],
      options: [
        { id: 'o-1', text: 'Дальше по порядку', isCorrect: false, branchAction: 'next', branchNextId: null },
        { id: 'o-2', text: 'К вопросу 3', isCorrect: false, branchAction: 'next', branchNextId: 'q-3' },
        { id: 'o-3', text: 'К итогу', isCorrect: false, branchAction: 'finish', branchNextId: null },
      ],
    },
    { ...sampleQuestions[1], id: 'q-2', options: [] },
    { ...sampleQuestions[2], id: 'q-3', pairs: [] },
  ];
  const branchRunBase = {
    sequence: ['q-1', 'q-2', 'q-3'],
    path: ['q-1'],
    answers: { 'q-1': { selected: ['o-2'], verdict: 'answered' } },
    picks: {},
    flags: {},
  };

  check(
    'test (utils): ветвление ведёт к вопросу, повтор пути пропускает, «Завершить» — итог',
    testRunUtils.branchNextId({
      run: branchRunBase,
      question: branchQuestions[0],
      questions: branchQuestions,
      settings: { branching: true },
    }) === 'q-3' &&
      testRunUtils.branchNextId({
        run: { ...branchRunBase, path: ['q-1', 'q-3'] },
        question: branchQuestions[0],
        questions: branchQuestions,
        settings: { branching: true },
      }) === 'q-2' &&
      testRunUtils.branchNextId({
        run: { ...branchRunBase, answers: { 'q-1': { selected: ['o-3'] } } },
        question: branchQuestions[0],
        questions: branchQuestions,
        settings: { branching: true },
      }) === null &&
      testRunUtils.branchNextId({
        run: branchRunBase,
        question: branchQuestions[0],
        questions: branchQuestions,
        settings: { branching: false },
      }) === 'q-2',
  );

  const freshBranchAnswer = testRunUtils.branchAnswer(
    { ...branchRunBase, path: ['q-1'], answers: {} },
    branchQuestions[0],
    { selected: ['o-1'] },
  );
  const changedBranchAnswer = testRunUtils.branchAnswer(branchRunBase, branchQuestions[0], { selected: ['o-1'] });
  const sameBranchAnswer = testRunUtils.branchAnswer(branchRunBase, branchQuestions[0], { selected: ['o-2'] });

  check(
    'test (utils): ответ ветки фиксируется без оценки, смена ответа обрезает путь',
    freshBranchAnswer.answers['q-1'].verdict === 'answered' &&
      freshBranchAnswer.picks['q-1'] === undefined &&
      changedBranchAnswer.path.join(',') === 'q-1' &&
      changedBranchAnswer.currentId === 'q-1' &&
      changedBranchAnswer.answers['q-1'] === undefined &&
      changedBranchAnswer.picks['q-1'].selected.join(',') === 'o-1' &&
      sameBranchAnswer === branchRunBase,
  );
  check(
    'test (utils): путь ветвления начинается с первого вопроса попытки',
    testRunUtils.branchPath({ sequence: ['q-2', 'q-1'] }).join(',') === 'q-2' &&
      testRunUtils.branchPath({ sequence: [], path: [] }).length === 0 &&
      testRunUtils.createRun('block-test', sampleQuestions, { branching: true }).path.join(',') === 'q-1',
  );
  const chosenSource = {
    options: [
      { id: 'a', branchAction: 'next', branchNextId: null },
      { id: 'b', branchAction: 'finish', branchNextId: null },
    ],
  };
  check(
    'test (utils): выбранный вариант маршрута и пустой итог',
    testRunUtils.chosenOption(chosenSource, { selected: ['b', 'a'] }).id === 'a' &&
      testRunUtils.chosenOption(chosenSource, { selected: ['a', 'b'] }, ['b', 'a']).id === 'b' &&
      testRunUtils.chosenOption(chosenSource, { selected: [] }) === null &&
      testRunUtils.finishOption({ run: branchRunBase, questions: branchQuestions, settings: { branching: false } }) ===
        null &&
      testRunUtils.finishOption({
        run: { ...branchRunBase, answers: { 'q-1': { selected: ['o-3'], verdict: 'answered' } } },
        questions: branchQuestions,
        settings: { branching: true },
      })?.text === 'К итогу' &&
      !testRunUtils.hasDocText(null) &&
      !testRunUtils.hasDocText({ type: 'doc', content: [{ type: 'paragraph' }] }) &&
      testRunUtils.hasDocText(docWith('Текст')),
  );

  // Стили флажка и треугольника в сетке навигации.
  check(
    'test (css): флажок вопроса и красный треугольник в навигации',
    /\.test-question \{[^}]*position: relative;/.test(globalsCss) &&
      globalsCss.includes('.test-flag {') &&
      globalsCss.includes('.test-flag.is-flagged') &&
      globalsCss.includes('fill: currentColor;') &&
      globalsCss.includes('.test-nav__flag {') &&
      globalsCss.includes('border-top: 10px solid var(--color-danger)') &&
      globalsCss.includes('.test-run__flags {'),
  );

  // Стили ветвления: одна колонка без навигации, номер вопроса и предупреждение.
  check(
    'test (css): ветвление — одна колонка, «Вопрос N» и предупреждение',
    globalsCss.includes('.test-run__layout--single {') &&
      globalsCss.includes('.test-run__step {') &&
      globalsCss.includes('.test-run__step-hint {') &&
      globalsCss.includes('.test-run__notice {'),
  );

  // Карточка «Знаю / Не знаю»: компактный квадрат по центру, картинка внутри
  // рамки через медиа-слой, подписи у кнопок-контуров убраны.
  check(
    'test (css): карточка — квадрат по центру, изображение внутри рамки',
    /\.test-flashcard \{[^}]*max-width: 460px;/.test(globalsCss) &&
      /\.test-flashcard \{[^}]*margin: 8px auto 0;/.test(globalsCss) &&
      /\.test-flashcard__inner \{[^}]*aspect-ratio: 1 \/ 1;/.test(globalsCss) &&
      globalsCss.includes('.test-flashcard__media {') &&
      /\.test-flashcard__face \{[^}]*overflow: hidden;/.test(globalsCss) &&
      /\.test-flashcard__image \{[^}]*max-height: 100%;/.test(globalsCss) &&
      globalsCss.includes('.test-question--card {') &&
      /\.test-flashcard__round \{[^}]*border: 2px solid currentColor;/.test(globalsCss) &&
      !globalsCss.includes('.test-flashcard__action-label'),
  );

  // Логика режима редактора: схема ветвления, перетаскивание и переходы.
  check(
    'editor (utils): перетаскивание переносит вопрос',
    dragReorder(['a', 'b', 'c'], 'c', 'a')?.join('') === 'cab',
  );
  check('editor (utils): перетаскивание на себя — без изменений', dragReorder(['a', 'b'], 'a', 'a') === null);
  check(
    'editor (utils): значение цели перехода',
    optionTargetValue({ branchAction: 'finish', branchNextId: null }) === 'finish' &&
      optionTargetValue({ branchAction: 'next', branchNextId: 'q-2' }) === 'question:q-2' &&
      optionTargetValue({}) === 'next',
  );
  check(
    'editor (utils): разбор цели перехода',
    parseTargetValue('finish').branchAction === 'finish' &&
      parseTargetValue('finish').branchNextId === null &&
      parseTargetValue('question:q-2').branchAction === 'next' &&
      parseTargetValue('question:q-2').branchNextId === 'q-2' &&
      parseTargetValue('question:').branchNextId === null &&
      parseTargetValue('question:').branchAction === 'next',
  );
  const sanitizedOptions = sanitizeTargets(
    [
      { text: 'A', branchAction: 'next', branchNextId: 'gone' },
      { text: 'B', branchAction: 'finish', branchNextId: null, finishComment: docWith('Итог B') },
      { text: 'C', branchAction: 'next', branchNextId: 'q-2', finishComment: docWith('Итог C') },
      { text: 'D', branchAction: 'next', branchNextId: 'q-1' },
    ],
    branchQuestions,
    'q-1',
  );
  check(
    'editor (utils): удалённый вопрос превращается в «следующий по порядку»',
    sanitizedOptions.map((option) => `${option.branchAction}:${option.branchNextId ?? ''}`).join(',') ===
      'next:,finish:,next:q-2,next:',
  );
  check(
    'editor (utils): итог варианта переживает смену и сброс перехода',
    JSON.stringify(sanitizedOptions[1].finishComment).includes('Итог B') &&
      JSON.stringify(sanitizedOptions[2].finishComment).includes('Итог C') &&
      setOptionTarget(sanitizedOptions, 1, 'next')[1].finishComment?.content?.[0]?.content?.[0]?.text === 'Итог B' &&
      setOptionTarget(sanitizedOptions, 1, 'finish')[1].finishComment?.content?.[0]?.content?.[0]?.text === 'Итог B' &&
      setOptionFinishComment(sanitizedOptions, 0, docWith('Новый итог'))[0].finishComment?.content?.[0]?.content?.[0]
        ?.text === 'Новый итог' &&
      sanitizedOptions[0].finishComment === undefined,
  );

  const switchedOption = setOptionTarget(
    [
      { text: 'A', branchAction: 'next', branchNextId: null },
      { text: 'B', branchAction: 'finish', branchNextId: null },
    ],
    0,
    'question:q-3',
  );
  check(
    'editor (utils): список целей и подпись перехода у варианта',
    switchedOption[0].branchAction === 'next' &&
      switchedOption[0].branchNextId === 'q-3' &&
      switchedOption[1].branchAction === 'finish' &&
      targetChoices(branchQuestions, 'q-1')
        .map((item) => item.id)
        .join(',') === 'q-2,q-3' &&
      targetChoices(branchQuestions, 'q-1')[0].label === 'Вопрос 2: Какие СИЗ обязательны?' &&
      optionTargetBadge({ branchAction: 'finish' }, branchQuestions) === '→ Итог' &&
      optionTargetBadge({ branchAction: 'next', branchNextId: 'q-3' }, branchQuestions) === '→ Вопрос 3' &&
      optionTargetBadge({ branchAction: 'next', branchNextId: null }, branchQuestions) === null &&
      optionTargetBadge({ branchAction: 'next', branchNextId: 'gone' }, branchQuestions) === null,
  );
  check(
    'editor (utils): селектор перехода не показывает удалённый вопрос',
    optionTargetChoice({ branchAction: 'finish' }, branchQuestions, 'q-1') === 'finish' &&
      optionTargetChoice({ branchAction: 'next', branchNextId: 'q-3' }, branchQuestions, 'q-1') === 'question:q-3' &&
      optionTargetChoice({ branchAction: 'next', branchNextId: 'gone' }, branchQuestions, 'q-1') === 'next' &&
      optionTargetChoice({ branchAction: 'next', branchNextId: null }, branchQuestions, 'q-1') === 'next',
  );
  check(
    'editor (utils): черновик и тело запроса сохраняют итог варианта',
    (() => {
      const draft = toDraft({
        type: 'single',
        data: { text: 'Вопрос' },
        options: [
          { text: 'К итогу', isCorrect: true, branchAction: 'finish', branchNextId: null, finishComment: docWith('Итог пути') },
          { text: 'Дальше', isCorrect: false, branchAction: 'next', branchNextId: 'q-2' },
        ],
      });
      const payload = toPayload(draft);
      const fresh = toDraft({ type: 'single', data: { text: 'Без итога' }, options: [] });

      return (
        draft.options[0].finishComment?.content?.[0]?.content?.[0]?.text === 'Итог пути' &&
        draft.options[1].finishComment === null &&
        payload.options[0].branchAction === 'finish' &&
        payload.options[0].finishComment?.content?.[0]?.content?.[0]?.text === 'Итог пути' &&
        payload.options[1].branchAction === 'next' &&
        payload.options[1].branchNextId === 'q-2' &&
        payload.options[1].finishComment === null &&
        fresh.options.every((option) => option.finishComment === null)
      );
    })(),
  );
  check(
    'editor (utils): несовместимые с ветвлением вопросы — списком',
    incompatibleBranchQuestions(sampleQuestions)
      .map((item) => item.number)
      .join(',') === '3,4' &&
      incompatibleBranchQuestions(sampleQuestions)[0].question.type === 'match' &&
      incompatibleBranchQuestions(sampleQuestions)[1].question.type === 'card' &&
      incompatibleBranchQuestions([sampleQuestions[0], sampleQuestions[1]]).length === 0,
  );
  check(
    'test (css): строки вариантов, селектор перехода и поле итога',
    globalsCss.includes('.switch.is-disabled {') &&
      !globalsCss.includes('.test-settings__result') &&
      globalsCss.includes('.option-row__line {') &&
      /\.option-row__line \{[^}]*flex-wrap: wrap;/.test(globalsCss) &&
      globalsCss.includes('.option-row__target {') &&
      globalsCss.includes('.option-row__badge {') &&
      globalsCss.includes('.option-row__finish {') &&
      globalsCss.includes('.option-hint {') &&
      !globalsCss.includes('.test-editor__hint') &&
      !globalsCss.includes('.branch-row__badge') &&
      !globalsCss.includes('.branch-list {') &&
      !globalsCss.includes('.test-section-card') &&
      !globalsCss.includes('.test-section-add'),
  );

  check(
    'test (css): панель настроек вопроса закреплена справа',
    globalsCss.includes('.question-settings {') && globalsCss.includes('position: fixed;'),
  );
  check(
    'test (css): розовое пояснение и активная карточка',
    globalsCss.includes('#f472b6 12%') && globalsCss.includes('.question-card.is-active'),
  );
  check(
    'test (css): карточка тянется целиком, ручки нет',
    !globalsCss.includes('.question-card__grip') &&
      globalsCss.includes('.question-card__head {') &&
      globalsCss.includes('.question-card__settings.is-active'),
  );
  check(
    'test (css): строка без ручки — акцент в фокусе, линия места вставки',
    !globalsCss.includes('__grip') &&
      // Фокус (Tab) и строка, взятая с клавиатуры, обводятся акцентом
      /\.option-row:focus-visible,\s*\.pair-row:focus-visible,\s*\.option-row\.is-grabbed,\s*\.pair-row\.is-grabbed \{/.test(
        globalsCss,
      ) &&
      // Место вставки — линия над строкой или под ней
      /\.option-row\.is-drop-before,\s*\.pair-row\.is-drop-before \{/.test(globalsCss) &&
      /\.option-row\.is-drop-after,\s*\.pair-row\.is-drop-after \{/.test(globalsCss) &&
      /\.option-row\.is-drop-after,[\s\S]{0,160}inset 0 -2px 0 0 var\(--color-primary\)/.test(globalsCss) &&
      // Поля ввода и селект внутри строки сохраняют свой курсор, а сама строка
      // без ручки показывает cursor: grab / grabbing (тянут указателем)
      /\.option-row input,[\s\S]{0,200}cursor: text;/.test(globalsCss) &&
      globalsCss.includes('.option-row select,') &&
      // Промежуток между строками — поля самой строки (список без gap):
      // нажатие «между строками» тянет строку, а не карточку вопроса.
      /\.option-list,\s*\.pair-list \{[^}]*gap: 0;/.test(globalsCss) &&
      /\.option-row,\s*\.pair-row \{[^}]*padding: 3px 0;/.test(globalsCss) &&
      /\.option-row,\s*\.pair-row \{[^}]*cursor: grab;/.test(globalsCss) &&
      /\.option-row:active,\s*\.pair-row:active \{[^}]*cursor: grabbing;/.test(globalsCss) &&
      !globalsCss.includes('.option-row[draggable="true"]') &&
      !globalsCss.includes('.pair-row[draggable="true"]') &&
      // Взятая строка подсвечена синим акцентом, за указателем едет её призрак,
      // а курсор на всей странице — grabbing, даже над полем ввода и кнопкой.
      /\.option-row\.is-dragging,\s*\.pair-row\.is-dragging \{[^}]*var\(--color-primary\)/.test(
        globalsCss,
      ) &&
      /\.row-drag-ghost \{[^}]*position: fixed;[^}]*pointer-events: none;/.test(globalsCss) &&
      /body\.row-dragging,\s*body\.row-dragging \* \{[^}]*cursor: grabbing !important;/.test(globalsCss) &&
      globalsCss.includes('cursor: grab;') &&
      globalsCss.includes('cursor: grabbing;'),
  );
  check(
    'test (css): тумблеры и панель базовых настроек',
    globalsCss.includes('.switch__track') && globalsCss.includes('.test-settings__body'),
  );

  // Недоступность API: сеть, шлюз или перезапуск сервера. Раньше в алерте был
  // сырой текст axios («Request failed with status code 502»), теперь —
  // понятное сообщение, спокойная плашка и кнопка «Повторить».
  const { default: apiClient, getErrorMessage, isTransientError, errorKindOf } =
    await vite.ssrLoadModule('/src/api/axios.js');

  const axiosError = (status) => ({
    message: `Request failed with status code ${status}`,
    response: { status, data: {}, headers: {}, config: {} },
  });

  const unavailableText = 'Сервер временно недоступен. Попробуйте ещё раз через несколько секунд.';
  check(
    'api: 502/503/504 переведены в понятное сообщение',
    [502, 503, 504].every((status) => getErrorMessage(axiosError(status)) === unavailableText),
  );
  check(
    'api: технический текст axios не попадает в интерфейс',
    ![500, 502, 503, 504, 429].some((status) => /Request failed with status code/.test(getErrorMessage(axiosError(status)))),
  );
  check(
    'api: таймаут и обрыв связи объяснены пользователю',
    getErrorMessage(Object.assign(new Error('timeout of 20000ms exceeded'), { code: 'ECONNABORTED' })).includes(
      'не ответил вовремя',
    ) && getErrorMessage(new Error('Network Error')).includes('Нет связи с сервером'),
  );
  check(
    'api: ошибки валидации остаются как есть',
    getErrorMessage({
      response: { status: 400, data: { message: 'Ошибка валидации', errors: { name: 'Название: обязательное поле' } } },
    }) === 'Название: обязательное поле',
  );
  check(
    'api: временные ошибки отделены от ответов 4xx',
    isTransientError(axiosError(502)) &&
      isTransientError(axiosError(503)) &&
      isTransientError({ code: 'ECONNABORTED' }) &&
      !isTransientError(axiosError(404)) &&
      !isTransientError(axiosError(403)),
  );
  check(
    'api: характер ошибки для плашки',
    errorKindOf({ code: 'ECONNABORTED' }) === 'offline' &&
      errorKindOf(axiosError(503)) === 'server' &&
      errorKindOf(axiosError(404)) === 'request',
  );

  // Автоповтор GET: шлюз мог не застать API сразу после перезапуска.
  const apiAdapter = apiClient.defaults.adapter;
  let retryAttempts = 0;
  apiClient.defaults.adapter = async (config) => {
    retryAttempts += 1;
    if (retryAttempts === 1) {
      const error = new Error('Request failed with status code 503');
      error.config = config;
      error.response = { status: 503, data: {}, headers: {}, config };
      throw error;
    }
    return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
  };
  const retried = await apiClient.get('/retry-probe').then(
    (response) => ({ ok: true, data: response.data }),
    (error) => ({ ok: false, error }),
  );
  apiClient.defaults.adapter = apiAdapter;
  check(
    'api: GET повторяется после 503',
    retryAttempts === 2 && retried.ok === true && retried.data?.ok === true,
    { attempts: retryAttempts },
  );

  // 404 — это ответ сервера, а не сбой связи: повторять нельзя.
  let notFoundAttempts = 0;
  apiClient.defaults.adapter = async (config) => {
    notFoundAttempts += 1;
    const error = new Error('Request failed with status code 404');
    error.config = config;
    error.response = { status: 404, data: { message: 'Маршрут не найден' }, headers: {}, config };
    throw error;
  };
  const notFound = await apiClient.get('/not-found').then(
    () => ({ status: 200 }),
    (error) => ({ status: error.response?.status }),
  );
  apiClient.defaults.adapter = apiAdapter;
  check('api: 404 не повторяется', notFoundAttempts === 1 && notFound.status === 404, { attempts: notFoundAttempts });

  const axiosSource = await readFile(new URL('../src/api/axios.js', import.meta.url), 'utf8');
  check(
    'api: проверка «жив ли API» вынесена в checkApi',
    /export function checkApi\(\)/.test(axiosSource) && /api\.get\('\/health'/.test(axiosSource),
  );

  // Пачка запросов теста закрыта одной проверкой: при перезапуске сервера
  // в консоли одна ошибка вместо четырёх (и без повторов каждого запроса).
  const downCalls = [];
  apiClient.defaults.adapter = async (config) => {
    downCalls.push(String(config.url));
    const error = new Error('Request failed with status code 503');
    error.config = config;
    error.response = { status: 503, data: {}, headers: {}, config };
    throw error;
  };
  await useTestStore.getState().fetchAll('block-down');
  apiClient.defaults.adapter = apiAdapter;

  const downState = useTestStore.getState();
  check(
    'test: при недоступном API запрашивается только /health',
    downCalls.length > 0 && downCalls.every((url) => url === '/health'),
    { calls: downCalls },
  );
  check(
    'test: недоступный API -> спокойная ошибка загрузки',
    downState.error === unavailableText && downState.errorKind === 'server',
    { error: downState.error, kind: downState.errorKind },
  );

  // Проверка идёт до Promise.all: иначе батч уходит в сеть раньше неё.
  const storeSource = await readFile(new URL('../src/store/testStore.js', import.meta.url), 'utf8');
  check(
    'test: checkApi вызывается до загрузки данных',
    storeSource.indexOf('await checkApi()') < storeSource.indexOf('await Promise.all('),
  );

  // Порядок вариантов и пар (перестановка строк в редакторе): на сервер уходит
  // один PUT с полным списком id, строка встаёт на новое место сразу, а при
  // ошибке порядок возвращается к прежнему и карточка показывает сообщение.
  const reorderQuestions = [
    {
      id: 'q-1',
      blockId: 'block-test',
      type: 'single',
      data: { text: 'Что такое СИЗ?' },
      explanation: null,
      order: 0,
      group: null,
      options: [
        { id: 'o-1', text: 'Средства защиты', isCorrect: true, order: 0 },
        { id: 'o-2', text: 'Служба знаний', isCorrect: false, order: 1 },
        { id: 'o-6', text: 'К итогу', isCorrect: false, order: 2 },
      ],
      pairs: [],
    },
    {
      id: 'q-2',
      blockId: 'block-test',
      type: 'match',
      data: { text: 'Сопоставьте' },
      explanation: null,
      order: 1,
      group: null,
      options: [],
      pairs: [
        { id: 'p-1', left: 'Каска', right: 'Головной убор', order: 0 },
        { id: 'p-2', left: 'Респиратор', right: 'Защита дыхания', order: 1 },
      ],
    },
  ];

  // Методы стора читают «боевое» состояние (getState), а seed подменяет только
  // SSR-снимок (getInitialState) — здесь сидим именно состояние стора.
  useTestStore.setState({
    blockId: 'block-test',
    questions: reorderQuestions,
    loading: false,
    loaded: true,
    error: null,
    errorKind: null,
  });

  const reorderCalls = [];
  const reorderBody = (config) => (typeof config.data === 'string' ? JSON.parse(config.data) : config.data) ?? {};
  const reordered = (url, orderedIds) => {
    const question = useTestStore.getState().questions.find((item) => url.includes(`/questions/${item.id}/`));
    const options = url.endsWith('/options/reorder');
    const list = (options ? question?.options : question?.pairs) ?? [];
    const byId = new Map(list.map((item) => [item.id, item]));
    const next = orderedIds.map((id, index) => ({ ...byId.get(id), order: index }));
    return options ? { options: next } : { pairs: next };
  };
  const okReorderAdapter = async (config) => {
    const body = reorderBody(config);
    reorderCalls.push({ method: String(config.method).toLowerCase(), url: String(config.url), orderedIds: body.orderedIds });
    return { data: reordered(String(config.url), body.orderedIds ?? []), status: 200, statusText: 'OK', headers: {}, config };
  };
  const failReorderAdapter = (message) => async (config) => {
    const body = reorderBody(config);
    reorderCalls.push({ method: String(config.method).toLowerCase(), url: String(config.url), orderedIds: body.orderedIds });
    const error = new Error('Request failed with status code 400');
    error.config = config;
    error.response = { status: 400, data: { message }, headers: {}, config };
    throw error;
  };
  const optionIds = () => {
    const question = useTestStore.getState().questions.find((item) => item.id === 'q-1');
    return (question?.options ?? []).map((item) => item.id).join(',');
  };
  const pairIds = () => {
    const question = useTestStore.getState().questions.find((item) => item.id === 'q-2');
    return (question?.pairs ?? []).map((item) => item.id).join(',');
  };

  apiClient.defaults.adapter = okReorderAdapter;
  const optionsRequest = useTestStore.getState().reorderOptions('q-1', ['o-6', 'o-1', 'o-2']);
  // Оптимистично: строки уже на новых местах, ответа сервера ещё нет.
  const optimisticOptions = optionIds();
  const optionsSaved = await optionsRequest;

  check(
    'test (reorder): порядок вариантов уходит одним PUT с полным списком id',
    reorderCalls.length === 1 &&
      reorderCalls[0].method === 'put' &&
      reorderCalls[0].url === '/questions/q-1/options/reorder' &&
      reorderCalls[0].orderedIds.join(',') === 'o-6,o-1,o-2',
    reorderCalls,
  );
  check(
    'test (reorder): строка встаёт на новое место сразу, до ответа сервера',
    optimisticOptions === 'o-6,o-1,o-2' && optionsSaved.ok === true,
    { optimisticOptions },
  );
  check(
    'test (reorder): порядок из ответа сервера остаётся в сторе',
    optionIds() === 'o-6,o-1,o-2' && useTestStore.getState().questions[0].options.map((item) => item.order).join(',') === '0,1,2',
    { optionIds: optionIds() },
  );

  // Ошибка сохранения: порядок откатывается, текст ошибки — для карточки.
  reorderCalls.length = 0;
  apiClient.defaults.adapter = failReorderAdapter('Порядок устарел, обновите страницу');
  const optionsFailed = await useTestStore.getState().reorderOptions('q-1', ['o-2', 'o-6', 'o-1']);
  check(
    'test (reorder): при ошибке сохранения порядок вариантов откатывается',
    optionsFailed.ok === false &&
      optionsFailed.message === 'Порядок устарел, обновите страницу' &&
      optionIds() === 'o-6,o-1,o-2',
    { optionsFailed, optionIds: optionIds() },
  );

  // Неполный список id — запрос не отправляется вовсе.
  reorderCalls.length = 0;
  const optionsPartial = await useTestStore.getState().reorderOptions('q-1', ['o-1', 'o-2']);
  check(
    'test (reorder): неполный список id не уходит на сервер',
    optionsPartial.ok === false && reorderCalls.length === 0 && optionIds() === 'o-6,o-1,o-2',
    optionsPartial,
  );

  reorderCalls.length = 0;
  apiClient.defaults.adapter = okReorderAdapter;
  const pairsSaved = await useTestStore.getState().reorderPairs('q-2', ['p-2', 'p-1']);
  check(
    'test (reorder): пары сопоставления переставляются тем же способом',
    pairsSaved.ok === true &&
      reorderCalls.length === 1 &&
      reorderCalls[0].url === '/questions/q-2/pairs/reorder' &&
      reorderCalls[0].orderedIds.join(',') === 'p-2,p-1' &&
      pairIds() === 'p-2,p-1',
    reorderCalls,
  );

  apiClient.defaults.adapter = failReorderAdapter('Не удалось сохранить порядок');
  const pairsFailed = await useTestStore.getState().reorderPairs('q-2', ['p-1', 'p-2']);
  check(
    'test (reorder): при ошибке сохранения порядок пар откатывается',
    pairsFailed.ok === false && pairsFailed.message === 'Не удалось сохранить порядок' && pairIds() === 'p-2,p-1',
    pairsFailed,
  );

  apiClient.defaults.adapter = apiAdapter;

  seed(useTestStore, {
    blockId: 'block-test',
    groups: [],
    settings: { shuffleQuestions: false, shuffleOptions: false, branching: false, result: null },
    questions: [],
    loading: false,
    loaded: true,
    error: unavailableText,
    errorKind: 'offline',
  });
  seed(useUiStore, { uiMode: 'view' });
  const testOffline = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (offline): спокойная плашка вместо красной ошибки',
    testOffline.includes('alert--warn') && !testOffline.includes('alert--error'),
  );
  check(
    'test (offline): подсказка и кнопка «Повторить»',
    testOffline.includes('alert__hint') && testOffline.includes('Повторить'),
  );

  seed(useTestStore, { error: 'Тест не найден', errorKind: 'request' });
  const testRequestError = render(TestBlock, '/block/block-test', { block: testBlockData });
  check(
    'test (error): ошибка запроса остаётся красной',
    testRequestError.includes('alert--error') && !testRequestError.includes('alert--warn'),
  );

  check(
    'test (css): плашка недоступности сервера',
    globalsCss.includes('.alert--warn {') && globalsCss.includes('.alert__hint {'),
  );

  // Прокси Vite: ошибка upstream — это 503 с Retry-After, а не 502 от шлюза.
  const viteConfigSource = await readFile(fileURLToPath(new URL('../vite.config.js', import.meta.url)), 'utf8');
  check(
    'proxy: ошибка upstream превращается в 503 с Retry-After',
    viteConfigSource.includes('handleProxyError') &&
      viteConfigSource.includes("writeHead(503") &&
      viteConfigSource.includes("'Retry-After': '2'"),
  );

  check(
    'docToText не вставляет пробел между inline-узлами заголовка',
    docToText({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', marks: [{ type: 'bold' }], text: 'Заго' },
            { type: 'text', marks: [{ type: 'italic' }], text: 'ловок' },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'карточки' }] },
      ],
    }) === 'Заголовок карточки',
  );

  const glossaryBlockData = {
    id: 'block-glossary',
    courseId: 'course-1',
    course: { id: 'course-1', title: 'Охрана труда' },
    type: 'glossary',
    title: 'Термины',
    description: '',
    contentCount: 3,
  };

  // Переработка глоссария: слева термины активного глоссария, в центре
  // выбранный термин, справа «Содержание» со списком глоссариев.
  const glossarySections = [
    { id: 'gs-1', blockId: 'block-glossary', title: 'Термины продаж', order: 0, termsCount: 2 },
    { id: 'gs-2', blockId: 'block-glossary', title: 'IT-словарь', order: 1, termsCount: 1 },
  ];

  const glossaryTerms = [
    { id: 't-1', blockId: 'block-glossary', sectionId: 'gs-1', term: 'Яблоко', definition: docWith('Плод'), related: ['t-2'], order: 2 },
    { id: 't-2', blockId: 'block-glossary', sectionId: 'gs-1', term: 'Акт', definition: docWith('Документ проверки'), related: ['t-1'], order: 0 },
    { id: 't-3', blockId: 'block-glossary', sectionId: 'gs-2', term: 'Ёж', definition: docWith('Животное'), related: [], order: 0 },
  ];

  seed(useGlossaryStore, {
    blockId: 'block-glossary',
    sections: glossarySections,
    terms: glossaryTerms,
    activeSectionId: 'gs-1',
    activeTermId: 't-1',
    lastTermBySection: { 'gs-1': 't-1' },
    loading: false,
    loaded: true,
    error: null,
  });

  const glossaryView = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });

  // Левая панель — только термины активного глоссария
  const glossaryTermsPanel = glossaryView.slice(
    glossaryView.indexOf('glossary-panel--terms'),
    glossaryView.indexOf('glossary__main'),
  );
  // Центральная колонка — выбранный термин (срез до конца: навигация и «Связанные термины»)
  const glossaryMain = glossaryView.slice(glossaryView.indexOf('glossary__main'));
  const glossarySectionsPanel = glossaryView.slice(glossaryView.indexOf('glossary-panel--sections'));
  const activeTermIndex = glossaryView.indexOf('glossary-term is-active');

  check(
    'glossary (view): три колонки — термины, термин, содержание',
    glossaryView.includes('glossary-layout') &&
      glossaryView.includes('glossary-panel--terms') &&
      glossaryView.includes('glossary-panel--sections') &&
      glossaryView.includes('glossary__main'),
  );
  check(
    'glossary (view): в списке термины активного глоссария по алфавиту',
    glossaryTermsPanel.indexOf('Акт') !== -1 &&
      glossaryTermsPanel.indexOf('Акт') < glossaryTermsPanel.indexOf('Яблоко') &&
      !glossaryTermsPanel.includes('Ёж'),
    glossaryTermsPanel.slice(0, 160),
  );
  check(
    'glossary (view): поиск и галочка «В алфавитном порядке»',
    glossaryTermsPanel.includes('Поиск по терминам') &&
      glossaryTermsPanel.includes('В алфавитном порядке') &&
      glossaryTermsPanel.includes('glossary-check'),
  );
  check('glossary (view): указателя букв нет при алфавитном порядке', !glossaryView.includes('glossary-letters'));
  check(
    'glossary (view): выбранный термин в центре, остальные скрыты',
    glossaryMain.includes('term-card--view') &&
      glossaryMain.includes('Плод') &&
      !glossaryMain.includes('Документ проверки'),
  );
  check(
    'glossary (view): активный термин выделен в списке',
    activeTermIndex !== -1 && glossaryView.slice(activeTermIndex, activeTermIndex + 200).includes('>Яблоко<'),
    activeTermIndex === -1 ? 'нет glossary-term is-active' : glossaryView.slice(activeTermIndex, activeTermIndex + 120),
  );
  check(
    'glossary (view): навигация «Пред. / След.» по терминам раздела',
    glossaryMain.includes('glossary-nav') && glossaryMain.includes('2 / 2') && glossaryMain.includes('Пред.'),
  );
  check(
    'glossary (view): связанные термины — кнопки с подсказкой глоссария',
    glossaryMain.includes('term-card__related') &&
      glossaryMain.includes('Связанные термины') &&
      glossaryMain.includes('related-term related-term--link') &&
      glossaryMain.includes('title="Глоссарий: Термины продаж"'),
  );
  check(
    'glossary (view): содержание — глоссарии со счётчиками и активным пунктом',
    glossarySectionsPanel.includes('Содержание') &&
      glossarySectionsPanel.includes('Термины продаж') &&
      glossarySectionsPanel.includes('IT-словарь') &&
      glossarySectionsPanel.includes('slide-list__count">2<') &&
      glossarySectionsPanel.includes('slide-list__count">1<') &&
      glossarySectionsPanel.includes('slide-list__item is-active') &&
      !glossarySectionsPanel.includes('Новый глоссарий'),
  );

  // Термин не выбран и пустой глоссарий — подсказки в центральной колонке
  seed(useGlossaryStore, { activeTermId: null });
  const glossaryNoTerm = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (view): без выбранного термина — подсказка',
    glossaryNoTerm.includes('Выберите термин из списка слева') && !glossaryNoTerm.includes('term-card'),
  );

  seed(useGlossaryStore, {
    sections: [{ id: 'gs-empty', blockId: 'block-glossary', title: 'Пустой глоссарий', order: 0, termsCount: 0 }],
    terms: [],
    activeSectionId: 'gs-empty',
    activeTermId: null,
  });
  const glossaryEmptySection = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (view): пустой глоссарий — своя подсказка',
    glossaryEmptySection.includes('В этом глоссарии пока нет терминов') &&
      glossaryEmptySection.includes('В разделе пока нет терминов'),
  );

  seed(useGlossaryStore, {
    blockId: 'block-glossary',
    sections: glossarySections,
    terms: glossaryTerms,
    activeSectionId: 'gs-1',
    activeTermId: 't-1',
    lastTermBySection: { 'gs-1': 't-1' },
    loading: false,
    loaded: true,
    error: null,
  });
  seed(useUiStore, { uiMode: 'edit' });
  const glossaryEdit = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (edit): поиск, импорт и новый термин',
    glossaryEdit.includes('Поиск по терминам') &&
      glossaryEdit.includes('Импорт CSV') &&
      glossaryEdit.includes('Новый термин') &&
      glossaryEdit.includes('В алфавитном порядке'),
  );
  check(
    'glossary (edit): глоссарии создаются, переименовываются и перетаскиваются',
    glossaryEdit.includes('Новый глоссарий') &&
      // «Переименовать» и «Удалить» лежат в меню «⋮» глоссария: глоссарий называет
      // подпись кнопки меню, а сами пункты — в его скрытом списке.
      glossaryEdit.includes('Действия с глоссарием «Термины продаж»') &&
      glossaryEdit.includes('Действия с глоссарием «IT-словарь»') &&
      glossaryEdit.includes('Переименовать') &&
      glossaryEdit.includes('Удалить') &&
      glossaryEdit.includes('glossary-sections') &&
      glossaryEdit.includes('slide-list__item is-active is-draggable'),
  );
  check(
    'glossary (edit): указателя букв нет, пока список по алфавиту',
    !glossaryEdit.includes('glossary-letters') && glossaryEdit.includes('type="checkbox"'),
  );
  check(
    'glossary (edit): карточка термина — заголовок и удаление',
    glossaryEdit.includes('term-card__head') &&
      glossaryEdit.includes('aria-label="Удалить термин"') &&
      glossaryEdit.includes('term-card__divider') &&
      glossaryEdit.includes('term-card__body'),
  );
  check(
    'glossary (edit): панель инструментов у определений',
    glossaryEdit.includes('role="toolbar"') &&
      glossaryEdit.includes('Жирный') &&
      !glossaryEdit.includes('Добавить контент'),
  );

  // Ручной порядок (галочка снята): термины перетаскиваются, появляется указатель букв
  const { default: TermList } = await vite.ssrLoadModule('/src/components/glossary/TermList.jsx');
  const termListManual = renderToStaticMarkup(
    React.createElement(TermList, {
      terms: [glossaryTerms[0], glossaryTerms[1]],
      activeTermId: 't-1',
      query: '',
      alphabetical: false,
      canEdit: true,
      open: false,
      onSelect: () => {},
      onQueryChange: () => {},
      onAlphabeticalChange: () => {},
      onReorder: () => {},
    }),
  );
  check(
    'glossary (list): ручной порядок — перетаскивание и указатель букв',
    termListManual.includes('glossary-letters') &&
      termListManual.includes('Перейти к букве Я') &&
      termListManual.includes('Перейти к букве А') &&
      termListManual.includes('glossary-terms__item is-draggable') &&
      termListManual.includes('draggable="true"'),
  );

  // Глоссарий: тело термина — все типы контента, как у слайда теории
  const legacyBody = normalizeContentBody(docWith('Старое определение'), 'term-1');
  check(
    'contentBody: старый документ — один текстовый фрагмент',
    legacyBody.contents.length === 1 &&
      legacyBody.contents[0].type === 'text' &&
      legacyBody.contents[0].id === 'term-1-text',
    JSON.stringify(legacyBody),
  );

  const richBody = {
    version: 2,
    contents: [
      { id: 'fr-text', type: 'text', width: 50, data: docWith('Инструкция по охране труда') },
      {
        id: 'fr-image',
        type: 'image',
        width: 50,
        data: { url: '/uploads/plan.png', alt: 'План эвакуации', caption: 'Схема выхода' },
      },
      {
        id: 'fr-checklist',
        type: 'checklist',
        width: 100,
        data: { title: 'Проверка', columns: 1, items: [{ id: 'i1', text: 'Взять огнетушитель', checked: false }] },
      },
      {
        id: 'fr-audio',
        type: 'audio',
        width: 100,
        data: {
          fileId: 'file-audio-1',
          url: '/uploads/plan-audio.mp3',
          title: 'Озвучка инструкции',
          duration: 65,
          mimeType: 'audio/mpeg',
          size: 2048,
          align: 'center',
        },
      },
    ],
  };

  check(
    'contentBody: типы, ширины и id фрагментов сохраняются',
    contentBodyContents(richBody, 'card-1').map((item) => `${item.id}:${item.type}:${item.width}`).join(',') ===
      'fr-text:text:50,fr-image:image:50,fr-checklist:checklist:100,fr-audio:audio:100',
  );
  check(
    'contentBody: текст для поиска по всем фрагментам',
    ['Инструкция по охране труда', 'План эвакуации', 'Взять огнетушитель', 'Озвучка инструкции'].every((text) =>
      contentBodyToText(richBody).includes(text),
    ),
  );
  check('contentBody: битые фрагменты отбрасываются', contentBodyContents({ version: 2, contents: [{ type: 'unknown' }] }).length === 0);

  seed(useGlossaryStore, {
    blockId: 'block-glossary',
    sections: [{ id: 'gs-rich', blockId: 'block-glossary', title: 'Термины продаж', order: 0, termsCount: 2 }],
    terms: [
      {
        id: 't-rich',
        blockId: 'block-glossary',
        sectionId: 'gs-rich',
        term: 'Эвакуация',
        definition: richBody,
        related: ['t-plain'],
        order: 1,
      },
      {
        id: 't-plain',
        blockId: 'block-glossary',
        sectionId: 'gs-rich',
        term: 'Акт',
        definition: docWith('Документ проверки'),
        related: [],
        order: 0,
      },
    ],
    activeSectionId: 'gs-rich',
    activeTermId: 't-rich',
    lastTermBySection: { 'gs-rich': 't-rich' },
    loading: false,
    loaded: true,
    error: null,
  });

  seed(useUiStore, { uiMode: 'view' });
  const glossaryRichView = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (view): определение из нескольких фрагментов',
    glossaryRichView.includes('term-card--view') &&
      glossaryRichView.includes('Инструкция по охране труда') &&
      glossaryRichView.includes('Схема выхода') &&
      glossaryRichView.includes('src="/uploads/plan.png"') &&
      glossaryRichView.includes('Взять огнетушитель') &&
      !glossaryRichView.includes('Документ проверки'),
  );
  check(
    'glossary (view): аудио в определении — пузырь плеера',
    glossaryRichView.includes('audio-bubble') &&
      glossaryRichView.includes('Озвучка инструкции') &&
      glossaryRichView.includes('src="/uploads/plan-audio.mp3"') &&
      !glossaryRichView.includes('audio-dropzone'),
  );

  seed(useUiStore, { uiMode: 'edit' });
  const glossaryRichEdit = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (edit): в определении доступны все типы контента',
    CONTENT_TYPES.every((item) => glossaryRichEdit.includes(`>${item.label}<`)) &&
      glossaryRichEdit.includes('Добавить фрагмент в новый ряд'),
  );
  check(
    'glossary (edit): аудио в определении — редактор с зоной загрузки',
    glossaryRichEdit.includes('audio-dropzone') && glossaryRichEdit.includes('audio-bubble'),
  );

  check('glossary (view): панели инструментов нет', !glossaryView.includes('role="toolbar"'));

  // ===== Рамка глоссария (ТЗ «Рамка», п. 3.1, подзадача 9) =====
  // Рамка заголовков (слайда теории и термина) лежит в titleBorder, рамка
  // определения термина — в border.
  // В чтении и правке она рисуется инлайном по данным записи (utils/border.js),
  // «без рамки» — пустая рамка: у термина остаётся рамка темы.
  const borderFrame = { color: '#E03131', width: 2, radius: 12, style: 'dashed' };
  const borderTitleFrame = { color: '#2F71C8', width: 1, radius: 8, style: 'dotted' };
  const borderCssFrame = 'border:2px dashed #E03131;border-radius:12px';
  const borderTitleCssFrame = 'border:1px dotted #2F71C8;border-radius:8px';

  // Тег элемента по его data-атрибуту: порядок атрибутов в SSR не важен
  const tagByAttr = (html, attr, value, tag = 'article') => {
    const at = html.indexOf(`${attr}="${value}"`);
    if (at < 0) return '';
    const open = html.lastIndexOf(`<${tag}`, at);
    return html.slice(open, html.indexOf('>', at) + 1);
  };

  seed(useGlossaryStore, {
    blockId: 'block-glossary',
    sections: [{ id: 'gs-border', blockId: 'block-glossary', title: 'Раздел', order: 0, termsCount: 1 }],
    terms: [
      {
        id: 't-border',
        blockId: 'block-glossary',
        sectionId: 'gs-border',
        term: 'Термин с рамкой',
        titleDoc: null,
        titleBorder: borderTitleFrame,
        border: borderFrame,
        definition: docWith('Определение термина'),
        related: [],
        order: 0,
      },
    ],
    activeSectionId: 'gs-border',
    activeTermId: 't-border',
    lastTermBySection: { 'gs-border': 't-border' },
    loading: false,
    loaded: true,
    error: null,
  });

  seed(useUiStore, { uiMode: 'view' });
  const glossaryBorderView = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (border): в чтении рамка заголовка термина из titleBorder',
    glossaryBorderView.includes('term-card__title doc-title--border') &&
      tagByAttr(glossaryBorderView, 'class', 'term-card__title doc-title--border', 'div').includes(
        `style="${borderTitleCssFrame}"`,
      ),
    tagByAttr(glossaryBorderView, 'class', 'term-card__title doc-title--border', 'div') || 'заголовка нет',
  );
  check(
    'glossary (border): в чтении рамка определения термина из border',
    tagByAttr(glossaryBorderView, 'class', 'term-card__body term-card__body--border', 'div').includes(
      `style="${borderCssFrame}"`,
    ) && glossaryBorderView.includes('Определение термина'),
    tagByAttr(glossaryBorderView, 'class', 'term-card__body term-card__body--border', 'div') || 'определения нет',
  );

  seed(useUiStore, { uiMode: 'edit' });
  const glossaryBorderEdit = render(GlossaryBlock, '/block/block-glossary', { block: glossaryBlockData });
  check(
    'glossary (border): в правке рамка заголовка термина из titleBorder',
    tagByAttr(glossaryBorderEdit, 'class', 'term-card__input term-card__input--border', 'div').includes(
      `style="${borderTitleCssFrame}"`,
    ),
    tagByAttr(glossaryBorderEdit, 'class', 'term-card__input term-card__input--border', 'div') || 'заголовка нет',
  );
  check(
    'glossary (border): в правке рамка определения термина из border',
    tagByAttr(glossaryBorderEdit, 'class', 'term-card__body term-card__body--border', 'div').includes(
      `style="${borderCssFrame}"`,
    ),
    tagByAttr(glossaryBorderEdit, 'class', 'term-card__body term-card__body--border', 'div') || 'определения нет',
  );

  // Слайд теории: заголовок — titleBorder, в чтении и в правке
  seed(useContentStore, {
    blockId: 'block-1',
    activeSlideId: 'slide-border',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-border',
        blockId: 'block-1',
        title: 'Слайд с рамкой',
        titleBorder: borderFrame,
        order: 0,
        contentCount: 0,
        contents: [],
      },
    ],
  });
  seed(useUiStore, { uiMode: 'view' });
  const theoryTitleBorderView = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check(
    'theory (border): в чтении рамка заголовка слайда из titleBorder',
    theoryTitleBorderView.includes(`<h2 class="slide-head__title" style="${borderCssFrame}">`),
    theoryTitleBorderView.slice(
      theoryTitleBorderView.indexOf('slide-head__title'),
      theoryTitleBorderView.indexOf('slide-head__title') + 160,
    ),
  );

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit' });
  const theoryTitleBorderEdit = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  check(
    'theory (border): в правке рамка заголовка слайда из titleBorder',
    tagByAttr(theoryTitleBorderEdit, 'aria-label', 'Название слайда', 'input').includes(
      `style="${borderCssFrame}"`,
    ),
    tagByAttr(theoryTitleBorderEdit, 'aria-label', 'Название слайда', 'input') || 'заголовка нет',
  );

  // Стили: рамка заголовка и определения термина — плашка с отступами
  check(
    'border (css): отступы плашек заголовков и определения термина',
    globalsCss.includes('.doc-title--border,') &&
      globalsCss.includes('.term-card__input--border {') &&
      globalsCss.includes('.term-card__body--border {'),
  );

  // ===== Рамка карточки фрагмента на слайде (ТЗ «Рамка», п. 3.1, подзадача 10) =====
  // Своя рамка у карточки любого фрагмента — data.cardBorder. Она обводит
  // карточку целиком (шапку и тело) и видна и в чтении, и в правке; с рамкой
  // тела фрагмента (data.border) не связана. «Без рамки» — пустая рамка: у
  // карточки остаётся её обычный вид темы.
  const cardBorderFrame = { color: '#0CA678', width: 1, radius: 8, style: 'dotted' };
  const cardBorderCssFrame = 'border:1px dotted #0CA678;border-radius:8px';
  // Частичная рамка карточки (ТЗ «Рамка по отдельным сторонам», п. 3.3) —
  // те же классы .border-partial--* и переменные --border-*, что у плашек
  const cardSideFrame = { color: '#0CA678', width: 1, radius: 8, style: 'dotted', sides: ['left'] };
  const cardSideCssFrame = '--border-color:#0CA678;--border-width:1px;--border-radius:8px;--border-style:dotted';

  seed(useContentStore, {
    blockId: 'block-1',
    activeSlideId: 'slide-card-border',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-card-border',
        blockId: 'block-1',
        title: 'Слайд с рамкой карточки',
        order: 0,
        contentCount: 3,
        contents: [
          {
            id: 'c-bordered',
            slideId: 'slide-card-border',
            type: 'text',
            data: { ...docWith('Текст в рамке'), border: borderFrame, cardBorder: cardBorderFrame },
            dataVersion: 1,
            width: 100,
            order: 0,
          },
          {
            id: 'c-plain',
            slideId: 'slide-card-border',
            type: 'text',
            data: docWith('Текст без рамки'),
            dataVersion: 1,
            width: 100,
            order: 1,
          },
          {
            id: 'c-side',
            slideId: 'slide-card-border',
            type: 'text',
            data: { ...docWith('Текст с полосой слева'), cardBorder: cardSideFrame },
            dataVersion: 1,
            width: 100,
            order: 2,
          },
        ],
      },
    ],
  });

  seed(useUiStore, { uiMode: 'view' });
  const cardBorderView = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  const cardBorderViewTag = tagByAttr(cardBorderView, 'data-content-id', 'c-bordered', 'article');
  check(
    'theory (border): в чтении рамка карточки фрагмента из cardBorder',
    cardBorderViewTag.includes('class="content-card content-card--view content-card--bordered"') &&
      cardBorderViewTag.includes(`style="grid-column:span 12;${cardBorderCssFrame}"`),
    cardBorderViewTag || 'карточки нет',
  );
  const cardPlainViewTag = tagByAttr(cardBorderView, 'data-content-id', 'c-plain', 'article');
  check(
    'theory (border): карточка без рамки — без инлайновой рамки и без класса рамки',
    cardPlainViewTag.includes('class="content-card content-card--view"') &&
      cardPlainViewTag.includes('style="grid-column:span 12"'),
    cardPlainViewTag || 'карточки нет',
  );

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit' });
  const cardBorderEdit = render(TheoryBlock, '/block/block-1', { block: theoryBlock });
  const cardBorderEditTag = tagByAttr(cardBorderEdit, 'data-content-id', 'c-bordered', 'article');
  check(
    'theory (border): в правке рамка карточки фрагмента из cardBorder',
    cardBorderEditTag.includes('class="content-card content-card--bordered"') &&
      cardBorderEditTag.includes(`style="grid-column:span 12;${cardBorderCssFrame}"`),
    cardBorderEditTag || 'карточки нет',
  );
  check(
    'border (css): отступы внутри рамки карточки фрагмента',
    globalsCss.includes('.content-card--bordered > .content-card__body {') &&
      printCss.includes('.print-cell--border {'),
  );

  const cardSideViewTag = tagByAttr(cardBorderView, 'data-content-id', 'c-side', 'article');
  check(
    'theory (border): в чтении частичная рамка карточки — классы сторон и переменные --border-*',
    cardSideViewTag.includes(
      'class="content-card content-card--view content-card--bordered border-partial border-partial--left"',
    ) &&
      cardSideViewTag.includes(`style="grid-column:span 12;${cardSideCssFrame}"`) &&
      !cardSideViewTag.includes('border:1px dotted'),
    cardSideViewTag || 'карточки нет',
  );
  const cardSideEditTag = tagByAttr(cardBorderEdit, 'data-content-id', 'c-side', 'article');
  check(
    'theory (border): в правке частичная рамка карточки — те же классы и переменные',
    cardSideEditTag.includes('class="content-card content-card--bordered border-partial border-partial--left"') &&
      cardSideEditTag.includes(`style="grid-column:span 12;${cardSideCssFrame}"`) &&
      !cardSideEditTag.includes('border:1px dotted'),
    cardSideEditTag || 'карточки нет',
  );

  // 10.1 Шаг 13: импорт курса — кнопка на дашборде и клиентская проверка файла
  const { default: DashboardPage } = await vite.ssrLoadModule('/src/pages/DashboardPage.jsx');
  const { validateArchiveFile } = await vite.ssrLoadModule('/src/api/courseImport.js');

  check('import: ZIP проходит проверку файла', validateArchiveFile({ name: 'course.zip', size: 1024 }) === null);
  check(
    'import: не ZIP отклоняется',
    Boolean(validateArchiveFile({ name: 'course.rar', size: 1024 })),
  );
  // Аудио (ТЗ «Аудио», этап 8): с записями архив бывает больше — потолок 250 МБ,
  // а 50 МБ для курса без аудио проверяет сервер по манифесту.
  check(
    'import: архив больше 250 МБ отклоняется',
    Boolean(validateArchiveFile({ name: 'course.zip', size: 251 * 1024 * 1024 })),
  );
  check(
    'import: архив с аудио до 250 МБ проходит проверку файла',
    validateArchiveFile({ name: 'course.zip', size: 200 * 1024 * 1024 }) === null,
  );

  seed(useCourseStore, { courses: [], loading: false, loaded: true, error: null });
  seed(useAuthStore, { user: { id: 'u1', login: 'admin', role: 'admin' }, isEditor: true, isAuthenticated: true });

  const dashboardHtml = render(DashboardPage, '/');
  check(
    'import: у редактора есть кнопка «Импорт ZIP»',
    dashboardHtml.includes('Импорт ZIP') && dashboardHtml.includes('accept=".zip,application/zip"'),
  );

  seed(useAuthStore, { user: { id: 'u2', login: 'reader', role: 'reader' }, isEditor: false, isAuthenticated: true });

  const readerDashboardHtml = render(DashboardPage, '/');
  check('import: у читателя кнопки импорта нет', !readerDashboardHtml.includes('Импорт ZIP'));

  seed(useAuthStore, { user: { id: 'u1', login: 'admin', role: 'admin' }, isEditor: true, isAuthenticated: true });

  // 10.2 Шаг 14: экспорт курса — пункт меню и разбор имени файла
  const { archiveFilename } = await vite.ssrLoadModule('/src/api/courseExport.js');

  check(
    'export: имя из filename* (UTF-8)',
    archiveFilename("attachment; filename=\"course.zip\"; filename*=UTF-8''%D0%9A%D1%83%D1%80%D1%81.zip") ===
      'Курс.zip',
  );
  check('export: имя из filename', archiveFilename('attachment; filename="course.zip"') === 'course.zip');
  check('export: запасное имя без заголовка', archiveFilename('') === 'course.zip');

  seed(useCourseStore, {
    courses: [
      { id: 'course-1', title: 'Охрана труда', description: 'Курс', blocksCount: 2, updatedAt: '2026-01-01T00:00:00.000Z' },
    ],
    loading: false,
    loaded: true,
    error: null,
  });

  const editorCardHtml = render(DashboardPage, '/');
  check('export: у редактора есть пункт «Экспорт ZIP»', editorCardHtml.includes('Экспорт ZIP'));
  check('export: у редактора есть пункт «Печать / PDF»', editorCardHtml.includes('Печать / PDF'));

  seed(useAuthStore, { user: { id: 'u2', login: 'reader', role: 'reader' }, isEditor: false, isAuthenticated: true });

  const readerCardHtml = render(DashboardPage, '/');
  check('export: у читателя пункта «Экспорт ZIP» нет', !readerCardHtml.includes('Экспорт ZIP'));

  seed(useCourseStore, { courses: [], loading: false, loaded: true, error: null });
  seed(useAuthStore, { user: { id: 'u1', login: 'admin', role: 'admin' }, isEditor: true, isAuthenticated: true });

  // 10b. Шаг 15: печатная версия курса
  const { usePrintStore } = await vite.ssrLoadModule('/src/store/printStore.js');

  const printDoc = (text) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

  const printCourse = {
    id: 'print-course',
    title: 'Пожарная безопасность',
    description: 'Печатная версия курса',
    updatedAt: '2026-11-12T10:00:00.000Z',
    blocks: [
      {
        id: 'pb-theory',
        type: 'theory',
        title: 'Теория',
        description: 'Слайды для печати',
        coverImage: '/uploads/pb-cover.png',
        slides: [
          {
            id: 'pb-slide-1',
            title: 'Введение',
            order: 0,
            contents: [
              { id: 'pb-c1', type: 'text', width: 100, dataVersion: 1, data: printDoc('Правила пожарной безопасности') },
              {
                id: 'pb-c3',
                type: 'video',
                width: 50,
                dataVersion: 1,
                data: { url: 'https://youtu.be/abc123', caption: 'Видеоинструкция' },
              },
              {
                id: 'pb-c4',
                type: 'table',
                width: 50,
                dataVersion: 1,
                data: { columns: 2, rows: 2, cells: [['Класс', 'Срок'], ['A', '1 год']], headerRow: true },
              },
              {
                id: 'pb-c5',
                type: 'audio',
                width: 100,
                dataVersion: 1,
                data: {
                  fileId: 'pb-audio-file',
                  url: '/uploads/pb-audio.mp3',
                  title: 'Оповещение о пожаре',
                  duration: 65,
                  mimeType: 'audio/mpeg',
                  size: 4096,
                  align: 'left',
                },
              },
            ],
          },
          { id: 'pb-slide-2', title: 'Пустой слайд', order: 1, contents: [] },
        ],
      },
      {
        id: 'pb-test',
        type: 'test',
        title: 'Тест',
        description: '',
        coverImage: null,
        questions: [
          {
            id: 'pb-q1',
            type: 'single',
            data: { text: 'Что делать при пожаре?' },
            group: { id: 'pb-g1', name: 'Основы' },
            explanation: printDoc('Звонить 101'),
            options: [
              { id: 'pb-o1', text: 'Звонить 101', isCorrect: true, order: 0 },
              { id: 'pb-o2', text: 'Ждать', isCorrect: false, order: 1 },
            ],
            pairs: [],
          },
          {
            id: 'pb-q2',
            type: 'match',
            data: { text: 'Сопоставьте' },
            options: [],
            pairs: [
              { id: 'pb-p1', left: 'Огонь', right: '101', order: 0 },
              { id: 'pb-p2', left: 'Вода', right: '102', order: 1 },
            ],
          },
          { id: 'pb-q3', type: 'card', data: { front: 'Огнетушитель', back: 'Средство тушения' }, options: [], pairs: [] },
        ],
      },
      {
        id: 'pb-glossary',
        type: 'glossary',
        title: 'Глоссарий',
        description: '',
        coverImage: null,
        // Сервер печати отдаёт разделы (glossarySections), плоский terms — старые данные
        glossarySections: [
          {
            id: 'pb-s1',
            title: 'Термины пожарной безопасности',
            order: 0,
            terms: [
              {
                id: 'pb-t2',
                term: 'Эвакуация',
                definition: printDoc('Выход из здания'),
                related: ['pb-t3'],
                order: 1,
              },
              {
                id: 'pb-t1',
                term: 'Огнетушитель',
                definition: printDoc('Средство тушения'),
                related: ['pb-t2'],
                order: 0,
              },
            ],
          },
          {
            id: 'pb-s2',
            title: 'Действия при пожаре',
            order: 1,
            terms: [
              {
                id: 'pb-t3',
                term: 'Инструктаж',
                order: 0,
                definition: {
                  version: 2,
                  contents: [
                    {
                      id: 'pb-f2',
                      type: 'text',
                      width: 100,
                      data: printDoc('Проводится раз в квартал'),
                    },
                    {
                      id: 'pb-f4',
                      type: 'audio',
                      width: 100,
                      data: { url: '/uploads/fire-talk.ogg', title: 'Разбор пожара', duration: 3725, align: 'center' },
                    },
                    {
                      id: 'pb-f3',
                      type: 'audio',
                      width: 100,
                      data: { url: 'https://example.org/signal.mp3', title: '', duration: 125, align: 'center' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  };

  seed(usePrintStore, {
    course: printCourse,
    generatedAt: '2026-11-15T09:00:00.000Z',
    loading: false,
    loaded: true,
    error: null,
    notFound: false,
    showAnswers: true,
  });
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });

  const printHtml = render(App, '/course/print-course/print');
  check('print: документ отрисован', printHtml.includes('print-doc'));
  check(
    'print: панель и кнопка печати',
    printHtml.includes('print-toolbar') && printHtml.includes('Печать / Сохранить в PDF'),
  );
  check('print: название и описание курса', printHtml.includes('Пожарная безопасность') && printHtml.includes('Печатная версия курса'));
  check('print: метаданные документа', printHtml.includes('3 блока') && printHtml.includes('12.11.2026'));
  check('print: содержание по блокам', printHtml.includes('Содержание') && printHtml.includes('Теория') && printHtml.includes('Глоссарий'));

  check(
    'print: слайды блока и никакой обложки блока (п. 2.2 ТЗ)',
    printHtml.includes('Введение') &&
      printHtml.includes('Пустой слайд') &&
      !printHtml.includes('print-block__cover') &&
      !printHtml.includes('/uploads/pb-cover.png'),
  );
  check(
    'print: текст из контента',
    printHtml.includes('Правила пожарной безопасности') && !printHtml.includes('content-important'),
  );
  check('print: пустой слайд помечен', printHtml.includes('На слайде нет материалов.'));
  check(
    'print: видео — ссылкой, без iframe',
    printHtml.includes('https://youtu.be/abc123') && printHtml.includes('Видеоинструкция') && !printHtml.includes('<iframe'),
  );
  check('print: таблица контента', printHtml.includes('Класс') && printHtml.includes('1 год'));

  // Аудио (п. 7.4 ТЗ «Аудио»): вместо плеера — строка с наушниками, подписью,
  // длительностью и ссылкой; подписи нет — «Аудио, mm:ss».
  const printAudio = printHtml.slice(printHtml.indexOf('print-audio'), printHtml.indexOf('print-audio') + 900);
  check(
    'print: аудио — строкой: наушники, подпись, длительность, ссылка',
    printHtml.includes('class="print-audio"') &&
      /class="print-audio"><svg[^>]*headphones/.test(printHtml) &&
      printAudio.includes('Оповещение о пожаре') &&
      printAudio.includes('01:05') &&
      printAudio.includes('href="/uploads/pb-audio.mp3"'),
    printAudio.slice(0, 300),
  );
  check(
    'print: аудио — без плеера и медиаэлемента',
    !printHtml.includes('audio-bubble') && !printHtml.includes('<audio'),
  );
  check(
    'print: аудио без подписи — «Аудио, mm:ss»',
    printHtml.includes('Аудио, 02:05') && printHtml.includes('href="https://example.org/signal.mp3"'),
  );
  check(
    'print: аудио в глоссарии — подпись и длительность с часами',
    printHtml.includes('Разбор пожара') && printHtml.includes('1:02:05') && printHtml.includes('href="/uploads/fire-talk.ogg"'),
  );

  check(
    'print: вопрос, группа и варианты',
    printHtml.includes('Что делать при пожаре?') && printHtml.includes('Основы') && printHtml.includes('Ждать'),
  );
  check('print: верный ответ отмечен', printHtml.includes('print-option is-correct'));
  check('print: пояснение показано с ответами', printHtml.includes('Пояснение'));
  check('print: пары сопоставления', printHtml.includes('Сопоставьте') && printHtml.includes('>Огонь<') && printHtml.includes('>101<'));

  // Порядок строк из редактора тест не пересортировывает: варианты и пары
  // печатаются в сохранённом порядке (в фикстуре он не совпадает с алфавитным).
  const printOptionsStart = printHtml.indexOf('print-options');
  const printOptionsSlice = printHtml.slice(printOptionsStart, printHtml.indexOf('</ul>', printOptionsStart));
  check(
    'print: варианты печатаются в сохранённом порядке',
    printOptionsSlice.includes('Звонить 101') &&
      printOptionsSlice.includes('Ждать') &&
      printOptionsSlice.indexOf('Звонить 101') < printOptionsSlice.indexOf('Ждать'),
    printOptionsSlice,
  );
  check(
    'print: пары печатаются в сохранённом порядке',
    printHtml.includes('>Вода<') &&
      printHtml.indexOf('>Огонь<') !== -1 &&
      printHtml.indexOf('>Огонь<') < printHtml.indexOf('>Вода<'),
  );
  check('print: карточка вопрос-ответ', printHtml.includes('Средство тушения'));

  const glossarySlice = printHtml.slice(printHtml.indexOf('print-glossary'));
  check(
    'print: глоссарии по порядку и со своими названиями',
    glossarySlice.includes('1. Термины пожарной безопасности') &&
      glossarySlice.includes('2. Действия при пожаре') &&
      glossarySlice.indexOf('Термины пожарной безопасности') < glossarySlice.indexOf('Действия при пожаре'),
  );
  check(
    'print: глоссарий по алфавиту',
    glossarySlice.indexOf('Огнетушитель') !== -1 && glossarySlice.indexOf('Огнетушитель') < glossarySlice.indexOf('Эвакуация'),
  );
  check(
    'print: связанные термины печатаются названиями',
    glossarySlice.includes('Связанные термины: Эвакуация') &&
      glossarySlice.includes('Связанные термины: Инструктаж'),
  );
  check(
    'print: глоссарий — определение из фрагментов',
    glossarySlice.includes('Проводится раз в квартал'),
  );

  // Ответы выключены: без отметок, пояснений и обратной стороны карточки
  seed(usePrintStore, { showAnswers: false });
  const plainPrintHtml = render(App, '/course/print-course/print');
  check('print: без ответов нет отметок', !plainPrintHtml.includes('print-option is-correct'));
  check('print: без ответов нет пояснений', !plainPrintHtml.includes('Пояснение'));
  check('print: без ответов нет обратной стороны карточки', !plainPrintHtml.includes('print-label">Ответ<'));
  check('print: сам документ на месте', plainPrintHtml.includes('Что делать при пожаре?'));

  // Разделы в печати (ТЗ «Разделы», п. 7.2): раздел — заголовок группы (название,
  // описание), под ним его блоки по порядку цепочки; нумерация блоков сквозная;
  // пустой раздел остаётся заголовком с пометкой «нет блоков».
  const printSectionCourse = {
    id: 'print-sections',
    title: 'Курс с разделами',
    description: '',
    updatedAt: '2026-12-23T10:00:00.000Z',
    sections: [
      {
        id: 'ps-1',
        title: 'Раздел первый',
        description: 'Описание первого раздела',
        order: 0,
        blocks: [
          { id: 'ps-b1', type: 'theory', title: 'Теория раздела', description: '', coverImage: null, order: 0, slides: [] },
          { id: 'ps-b2', type: 'test', title: 'Тест раздела', description: '', coverImage: null, order: 1, questions: [] },
        ],
      },
      {
        id: 'ps-2',
        title: 'Раздел пустой',
        description: null,
        order: 1,
        blocks: [],
      },
      {
        id: 'ps-3',
        title: 'Раздел второй',
        description: '',
        order: 2,
        blocks: [
          { id: 'ps-b3', type: 'glossary', title: 'Глоссарий раздела', description: '', coverImage: null, order: 0, glossarySections: [] },
        ],
      },
    ],
    blocks: [
      { id: 'ps-b1', type: 'theory', title: 'Теория раздела', description: '', coverImage: null, order: 0, slides: [] },
      { id: 'ps-b2', type: 'test', title: 'Тест раздела', description: '', coverImage: null, order: 1, questions: [] },
      { id: 'ps-b3', type: 'glossary', title: 'Глоссарий раздела', description: '', coverImage: null, order: 2, glossarySections: [] },
    ],
  };

  seed(usePrintStore, { course: printSectionCourse, showAnswers: true });
  const printSectionsHtml = render(App, '/course/print-sections/print');
  const printSectionsToc = printSectionsHtml.slice(
    printSectionsHtml.indexOf('class="print-toc"'),
    printSectionsHtml.indexOf('class="print-section"'),
  );

  check(
    'print (разделы): метаданные — разделы и блоки',
    printSectionsHtml.includes('3 раздела') && printSectionsHtml.includes('3 блока'),
    printSectionsHtml.slice(printSectionsHtml.indexOf('print-doc__meta'), printSectionsHtml.indexOf('print-doc__meta') + 220),
  );
  check(
    'print (разделы): заголовок и описание раздела',
    printSectionsHtml.includes('<h2 class="print-section__title">Раздел первый</h2>') &&
      printSectionsHtml.includes('<p class="print-section__description">Описание первого раздела</p>'),
  );
  check(
    'print (разделы): порядок разделов и их блоков',
    printSectionsHtml.indexOf('Раздел первый') < printSectionsHtml.indexOf('Раздел пустой') &&
      printSectionsHtml.indexOf('Раздел пустой') < printSectionsHtml.indexOf('Раздел второй') &&
      printSectionsHtml.indexOf('Тест раздела') < printSectionsHtml.indexOf('Глоссарий раздела'),
  );
  check(
    'print (разделы): нумерация блоков сквозная по цепочке курса',
    printSectionsHtml.includes('1. Теория раздела') &&
      printSectionsHtml.includes('2. Тест раздела') &&
      printSectionsHtml.includes('3. Глоссарий раздела'),
  );
  check(
    'print (разделы): содержание группами по разделам',
    printSectionsToc.includes('print-toc__group') &&
      printSectionsToc.includes('<p class="print-toc__section">Раздел первый</p>') &&
      printSectionsToc.includes('print-toc__section">Раздел пустой<') &&
      printSectionsToc.includes('<ol start="3">'),
    printSectionsToc.slice(-320),
  );
  check(
    'print (разделы): пустой раздел помечен, у него нет блока-заглушки',
    printSectionsHtml.includes('В разделе пока нет блоков.') &&
      /print-toc__section">Раздел пустой<\/p>\s*<\/div>/.test(printSectionsToc),
    printSectionsToc.slice(printSectionsToc.indexOf('Раздел пустой'), printSectionsToc.indexOf('Раздел пустой') + 160),
  );

  // Разделы курса на странице курса (ТЗ «Разделы», п. 3.1, подзадача 6):
  // слева — аккордеон разделов вместо плоского списка блоков. В свёрнутой
  // строке только название, блоков в разметке нет; раскрытие по наведению
  // и клику проверяется в живом DOM ниже (п. 15).
  const { useSectionStore } = await vite.ssrLoadModule('/src/store/sectionStore.js');

  const sampleSections = [
    {
      id: 'sec-1',
      title: 'Раздел первый',
      description: 'Описание первого раздела',
      coverImage: '/uploads/section.png',
      order: 0,
      system: false,
      blocksCount: 2,
    },
    {
      id: 'sec-2',
      title: 'Раздел второй',
      description: '',
      coverImage: null,
      order: 1,
      system: false,
      blocksCount: 1,
    },
    { id: 'sec-3', title: 'Пустой раздел', description: '', coverImage: null, order: 2, system: false, blocksCount: 0 },
  ];

  // Плоский список курса с sectionId (как отдаёт GET /api/blocks): блоки
  // раздела идут в порядке order, поэтому sec-1 получает block-1 и block-3.
  const sectionBlocks = [
    { ...sampleBlocks[0], sectionId: 'sec-1', order: 0 },
    { ...sampleBlocks[1], sectionId: 'sec-2', order: 0 },
    { ...sampleBlocks[2], sectionId: 'sec-1', order: 1 },
  ];

  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });
  seed(useCourseStore, { currentCourse: sampleCourse, courseLoading: false, courseError: null, courseNotFound: false });
  seed(useSectionStore, { sections: sampleSections, courseId: 'course-1', loading: false, loaded: true, error: null });
  seed(useBlockStore, { courseId: 'course-1', blocks: sectionBlocks, loading: false, loaded: true, error: null });

  const sectionsCourseHtml = render(App, '/course/course-1');
  // Левая колонка целиком: поиск над списком и сам список разделов
  const sectionsSide = sectionsCourseHtml.slice(
    sectionsCourseHtml.indexOf('class="course-blocks"'),
    sectionsCourseHtml.indexOf('class="course-layout__preview"'),
  );

  check(
    'course (разделы): слева аккордеон разделов, плоского списка блоков нет',
    sectionsSide.length > 0 &&
      (sectionsSide.match(/class="section-item[ "]/g) ?? []).length === 3 &&
      !sectionsSide.includes('course-blocks__list') &&
      sectionsSide.includes('Раздел первый') &&
      sectionsSide.includes('Раздел второй') &&
      sectionsSide.includes('Пустой раздел'),
  );
  check(
    'course (разделы): по умолчанию все разделы свёрнуты — блоков в списке нет',
    (sectionsSide.match(/class="section-item__head"[^>]*aria-expanded="false"/g) ?? []).length === 3 &&
      !sectionsSide.includes('section-item__blocks') &&
      !/class="block-item[ "]/.test(sectionsSide),
  );
  check(
    'course (разделы): в свёрнутой строке только название — без описания, обложки и счётчика',
    !sectionsSide.includes('Описание первого раздела') &&
      !sectionsSide.includes('/uploads/section.png') &&
      !sectionsSide.includes('section-item__count') &&
      (sectionsSide.match(/class="section-item__title"/g) ?? []).length === 3,
  );
  check(
    'course (разделы): поиск по разделам и блокам остался над списком разделов',
    sectionsSide.includes('course-search') &&
      sectionsSide.includes('Поиск по разделам и блокам...') &&
      sectionsSide.includes('aria-label="Поиск по разделам и блокам"'),
  );
  check(
    'course (разделы): превью первого блока справа и счётчик блоков курса',
    sectionsCourseHtml.includes('block-preview__title') &&
      sectionsCourseHtml.includes('Введение') &&
      sectionsCourseHtml.includes('page__counter">3<'),
  );
  check(
    'course (разделы): превью показывает обложку раздела блока, а не блока',
    sectionsCourseHtml.includes('block-preview__image') &&
      sectionsCourseHtml.includes('src="/uploads/section.png"') &&
      !sectionsCourseHtml.includes('/uploads/cover.png'),
  );

  // Редактор разделов (подзадача 8): «Добавить раздел» в меню ⚙️, меню ⋮ у
  // каждого раздела, «Добавить блок» с выбором типа — только в раскрытом.
  check(
    'course (разделы, редактор): в меню курса «Добавить раздел» рядом с «Добавить блок»',
    sectionsCourseHtml.includes('aria-label="Настройки курса"') &&
      sectionsCourseHtml.includes('Добавить блок</button>') &&
      sectionsCourseHtml.includes('Добавить раздел</button>') &&
      sectionsCourseHtml.indexOf('Добавить блок</button>') <
        sectionsCourseHtml.indexOf('Добавить раздел</button>'),
  );
  check(
    'course (разделы, редактор): у каждого раздела меню ⋮ — правка, дублирование, удаление',
    (sectionsSide.match(/title="Действия с разделом"/g) ?? []).length === 3 &&
      sectionsSide.includes('Редактировать</button>') &&
      sectionsSide.includes('Дублировать</button>') &&
      sectionsSide.includes('Удалить</button>') &&
      sectionsSide.includes('menu__item--danger'),
  );
  check(
    'course (разделы, редактор): в свёрнутом разделе кнопки «Добавить блок» нет',
    !sectionsSide.includes('section-item__add') &&
      !sectionsSide.includes('Добавить блок в раздел'),
  );

  // Чтение: аккордеон тот же, тип блока в превью показывает цветная рамка
  seed(useAuthStore, { isEditor: false, isAuthenticated: true });
  const sectionsReaderHtml = render(App, '/course/course-1');
  const sectionsReaderSide = sectionsReaderHtml.slice(
    sectionsReaderHtml.indexOf('class="course-blocks"'),
    sectionsReaderHtml.indexOf('class="course-layout__preview"'),
  );
  check(
    'course (разделы, чтение): аккордеон на месте, превью в цветной рамке',
    (sectionsReaderSide.match(/class="section-item__head"[^>]*aria-expanded="false"/g) ?? []).length === 3 &&
      sectionsReaderSide.includes('Раздел первый') &&
      sectionsReaderHtml.includes('block-preview--view'),
  );
  check(
    'course (разделы, чтение): меню раздела, «Добавить блок» и «Добавить раздел» скрыты',
    !sectionsReaderSide.includes('menu__trigger') &&
      !sectionsReaderSide.includes('Действия с разделом') &&
      !sectionsReaderHtml.includes('Добавить раздел'),
  );

  // Перетаскивание в аккордеоне (ТЗ «Разделы», п. 2.3, подзадача 10): у
  // редактора строки разделов draggable, у читателя — нет; подсветка цели и
  // полупрозрачная строка, которую ведут, заданы в стилях.
  check(
    'course (разделы, редактор): строки разделов перетаскиваются — draggable',
    (sectionsSide.match(/draggable="true"/g) ?? []).length === 3,
    String((sectionsSide.match(/draggable="true"/g) ?? []).length),
  );
  check(
    'course (разделы, чтение): перетаскивания нет — ни одной строки draggable',
    !sectionsReaderSide.includes('draggable'),
  );
  check(
    'разделы (css): перетаскиваемая строка полупрозрачна, цель подсвечена акцентом',
    /\.section-item\.is-dragging \{\s*opacity: 0\.5;\s*\}/.test(globalsCss) &&
      /\.section-item\.is-drop-target \{[^}]*border-color: var\(--color-primary\);[^}]*box-shadow: inset 0 2px 0 0 var\(--color-primary\);/.test(
        globalsCss,
      ),
  );
  check(
    'client-сторы: у разделов и блоков есть действия перетаскивания',
    typeof useSectionStore.getState().reorderSections === 'function' &&
      typeof useBlockStore.getState().reorderSectionBlocks === 'function' &&
      typeof useBlockStore.getState().moveBlock === 'function',
  );

  // Модалки раздела (подзадача 8): создание, правка и удаление с числом блоков.
  // Счётчик блоков берётся из загруженного списка: у sec-1 их два (block-1, block-3).
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: { name: 'section-create', payload: { courseId: 'course-1' } } });

  const sectionCreateHtml = render(App, '/course/course-1');
  check(
    'modal: окно создания раздела',
    sectionCreateHtml.includes('Новый раздел') &&
      sectionCreateHtml.includes('Раздел появится в конце курса') &&
      sectionCreateHtml.includes('Создать раздел'),
  );
  check(
    'modal: у раздела название, описание и обложка',
    sectionCreateHtml.includes('>Название<') &&
      sectionCreateHtml.includes('>Описание<') &&
      sectionCreateHtml.includes('Обложка раздела (файл или ссылка)') &&
      sectionCreateHtml.includes('cover-field') &&
      sectionCreateHtml.includes('aria-label="Ссылка на обложку"'),
  );

  seed(useUiStore, { modal: { name: 'section-edit', payload: sampleSections[0] } });
  const sectionEditHtml = render(App, '/course/course-1');
  check(
    'modal: правка раздела с данными',
    sectionEditHtml.includes('Редактировать раздел') &&
      sectionEditHtml.includes('value="Раздел первый"') &&
      sectionEditHtml.includes('Описание первого раздела') &&
      sectionEditHtml.includes('value="/uploads/section.png"') &&
      sectionEditHtml.includes('Сохранить'),
  );

  seed(useUiStore, { modal: { name: 'section-delete', payload: sampleSections[0] } });
  const sectionDeleteHtml = render(App, '/course/course-1');
  check(
    'modal: удаление раздела спрашивает про его блоки',
    sectionDeleteHtml.includes('Удалить раздел и 2 блока?') &&
      sectionDeleteHtml.includes('Раздел «Раздел первый» будет удалён') &&
      sectionDeleteHtml.includes('Вместе с разделом удалятся 2 блока') &&
      sectionDeleteHtml.includes('Удалить раздел</button>'),
  );

  seed(useUiStore, { modal: { name: 'section-delete', payload: sampleSections[2] } });
  const sectionDeleteEmptyHtml = render(App, '/course/course-1');
  check(
    'modal: пустой раздел удаляется без вопроса о блоках',
    sectionDeleteEmptyHtml.includes('Удалить раздел?') &&
      !sectionDeleteEmptyHtml.includes('Вместе с разделом удалятся'),
  );

  // Возвращаем исходные данные для следующих разделов
  seed(useAuthStore, { isEditor: true, isAuthenticated: true });
  seed(useUiStore, { uiMode: 'edit', modal: null });
  seed(useSectionStore, { sections: [], courseId: null, loading: false, loaded: false, error: null });
  seed(useBlockStore, { courseId: 'course-1', blocks: sampleBlocks, loading: false, loaded: true, error: null });

  // Рамка в печати (ТЗ «Рамка», п. 5.2, подзадача 9): заголовки — titleBorder,
  // определение термина — border. Лист белый, тёмная тема
  // приложения рамку не затемняет (BorderDarkContext = false).
  const printBorderCourse = {
    id: 'print-course',
    title: 'Печать с рамкой',
    description: '',
    updatedAt: '2026-12-23T10:00:00.000Z',
    blocks: [
      {
        id: 'pbr-theory',
        type: 'theory',
        title: 'Теория',
        description: '',
        coverImage: null,
        slides: [
          {
            id: 'pbr-slide',
            title: 'Слайд с рамкой',
            titleBorder: { color: '#E03131', width: 2, radius: 12, style: 'dashed' },
            order: 0,
            // Рамка карточки фрагмента (ТЗ «Рамка», подзадача 10) — data.cardBorder
            contents: [
              {
                id: 'pbr-content',
                type: 'text',
                data: {
                  type: 'doc',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст в рамке' }] }],
                  cardBorder: { color: '#0CA678', width: 1, radius: 8, style: 'dotted' },
                },
                width: 100,
                order: 0,
              },
              {
                // Частичная рамка карточки (ТЗ «Рамка по отдельным сторонам»,
                // п. 3.4): на листе та же полоса, что и на экране
                id: 'pbr-content-side',
                type: 'text',
                data: {
                  type: 'doc',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст с полосой слева' }] }],
                  cardBorder: { color: '#0CA678', width: 1, radius: 8, style: 'dotted', sides: ['left'] },
                },
                width: 100,
                order: 1,
              },
            ],
          },
        ],
      },
      {
        id: 'pbr-glossary',
        type: 'glossary',
        title: 'Глоссарий',
        description: '',
        coverImage: null,
        glossarySections: [
          {
            id: 'pbr-gs',
            title: 'Раздел',
            order: 0,
            terms: [
              {
                id: 'pbr-term',
                term: 'Термин с рамкой',
                titleBorder: { color: '#2F71C8', width: 1, radius: 8, style: 'dotted' },
                border: { color: '#E03131', width: 2, radius: 12, style: 'dashed' },
                definition: { version: 2, contents: [] },
                related: [],
                order: 0,
              },
            ],
          },
        ],
      },
    ],
  };

  seed(usePrintStore, { course: printBorderCourse, showAnswers: false });
  const printBorderHtml = render(App, '/course/print-course/print');
  check(
    'print (border): рамка заголовка слайда теории',
    printBorderHtml.includes(
      `<h3 class="print-slide__title" style="${borderCssFrame}"><span class="print-slide__index">`,
    ),
    printBorderHtml.slice(printBorderHtml.indexOf('print-slide__title'), printBorderHtml.indexOf('print-slide__title') + 200),
  );
  check(
    'print (border): рамка заголовка термина и его определения',
    printBorderHtml.includes('print-glossary__term doc-title--border') &&
      printBorderHtml.includes(`style="${borderTitleCssFrame}"`) &&
      printBorderHtml.includes(`<div class="print-glossary__definition" style="${borderCssFrame}">`),
    printBorderHtml.slice(
      printBorderHtml.indexOf('print-glossary__item'),
      printBorderHtml.indexOf('print-glossary__item') + 420,
    ),
  );
  check(
    'print (border): рамка карточки фрагмента',
    printBorderHtml.includes(
      '<div class="print-cell print-cell--border" style="grid-column:span 12;border:1px dotted #0CA678;border-radius:8px">',
    ),
    printBorderHtml.slice(printBorderHtml.indexOf('print-cell'), printBorderHtml.indexOf('print-cell') + 240),
  );
  check(
    'print (border): частичная рамка карточки — класс стороны и переменные --border-*',
    printBorderHtml.includes(
      '<div class="print-cell print-cell--border border-partial border-partial--left" ' +
        'style="grid-column:span 12;--border-color:#0CA678;--border-width:1px;--border-radius:8px;--border-style:dotted">',
    ),
    printBorderHtml.slice(
      printBorderHtml.indexOf('border-partial'),
      printBorderHtml.indexOf('border-partial') + 240,
    ),
  );

  // Пустая таблица в печати (ТЗ «Удалить строку», п. 3.4, 4): строк нет (rows: 0) —
  // печать рисует тот же TableView, поэтому таблица выходит без тела, одной
  // подсказкой «Таблица пуста», а рамка фрагмента остаётся на месте.
  const printEmptyTableCourse = {
    id: 'print-course',
    title: 'Печать пустой таблицы',
    description: '',
    updatedAt: '2026-12-23T10:00:00.000Z',
    blocks: [
      {
        id: 'pet-theory',
        type: 'theory',
        title: 'Теория',
        description: '',
        coverImage: null,
        slides: [
          {
            id: 'pet-slide',
            title: 'Слайд с пустой таблицей',
            order: 0,
            contents: [
              {
                id: 'pet-table',
                type: 'table',
                width: 100,
                dataVersion: 1,
                order: 0,
                data: { columns: 3, rows: 0, headerRow: true, cells: [], merges: [], border: null },
              },
              {
                id: 'pet-table-border',
                type: 'table',
                width: 100,
                dataVersion: 1,
                order: 1,
                data: {
                  columns: 2,
                  rows: 0,
                  headerRow: true,
                  cells: [],
                  merges: [],
                  border: { color: '#E03131', width: 2, radius: 12, style: 'dashed' },
                },
              },
            ],
          },
        ],
      },
    ],
  };

  seed(usePrintStore, { course: printEmptyTableCourse, showAnswers: false });
  const printEmptyTableHtml = render(App, '/course/print-course/print');
  const printEmptyTableSlice = printEmptyTableHtml.slice(printEmptyTableHtml.indexOf('print-cell'));
  check(
    'print: пустая таблица — без тела, подсказка «Таблица пуста»',
    printEmptyTableHtml.includes('print-doc') &&
      printEmptyTableSlice.includes('content-empty') &&
      printEmptyTableSlice.includes('Таблица пуста') &&
      !printEmptyTableHtml.includes('<table') &&
      !printEmptyTableHtml.includes('<tbody') &&
      !printEmptyTableHtml.includes('<td'),
    printEmptyTableSlice.slice(0, 320),
  );
  check(
    'print: у пустой таблицы рамка фрагмента остаётся',
    printEmptyTableHtml.includes('class="content-fill"') && printEmptyTableHtml.includes(borderCssFrame),
    printEmptyTableHtml.slice(printEmptyTableHtml.indexOf('content-fill'), printEmptyTableHtml.indexOf('content-fill') + 240),
  );

  seed(usePrintStore, { course: null, loaded: true, notFound: true, showAnswers: true });
  const printMissingHtml = render(App, '/course/missing/print');
  check('print: курс не найден', printMissingHtml.includes('Курс не найден') && printMissingHtml.includes('К списку курсов'));

  seed(useAuthStore, { isAuthenticated: false });
  const printUnauthorizedHtml = (() => {
    const originalConsoleError = console.error;
    const originalConsoleWarn = console.warn;
    console.error = () => {};
    console.warn = () => {};
    const html = render(App, '/course/print-course/print');
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
    return html;
  })();
  check('print: без авторизации редирект', printUnauthorizedHtml === '');

  seed(useAuthStore, { user: { id: 'u1', login: 'admin', role: 'admin' }, isEditor: true, isAuthenticated: true });
  seed(usePrintStore, {
    course: printCourse,
    generatedAt: '2026-11-15T09:00:00.000Z',
    loading: false,
    loaded: true,
    error: null,
    notFound: false,
    showAnswers: true,
  });

  // 11. Шаг 12: темы оформления
  const { default: ThemeEditorPage } = await vite.ssrLoadModule('/src/pages/ThemeEditorPage.jsx');
  const { default: ThemeCard } = await vite.ssrLoadModule('/src/components/theme/ThemeCard.jsx');
  const { default: ThemeEditor } = await vite.ssrLoadModule('/src/components/theme/ThemeEditor.jsx');
  const { useThemeStore } = await vite.ssrLoadModule('/src/store/themeStore.js');
  const {
    DEFAULT_THEME_COLORS,
    contrastText,
    copyThemeName,
    draftFromTheme,
    mixHex,
    normalizeHex,
    themeVariables,
    validateThemeDraft,
  } = await vite.ssrLoadModule('/src/utils/themes.js');

  check('themes: normalizeHex раскрывает короткую запись', normalizeHex('#abc') === '#AABBCC', normalizeHex('#abc'));
  check('themes: normalizeHex отклоняет мусор', normalizeHex('красный') === null && normalizeHex('#12345') === null);
  check('themes: на тёмном акценте белый текст', contrastText('#111827') === '#FFFFFF');
  check('themes: на светлом акценте тёмный текст', contrastText('#E0A458') === '#1B1B16');

  const themeVars = themeVariables(DEFAULT_THEME_COLORS);
  check(
    'themes: CSS-переменные из ролей',
    themeVars['--color-primary'] === DEFAULT_THEME_COLORS.accent &&
      themeVars['--color-bg'] === DEFAULT_THEME_COLORS.background,
  );
  check('themes: девять переменных оформления', Object.keys(themeVars).length === 9, Object.keys(themeVars).join(','));

  const badDraft = validateThemeDraft({ name: '', colors: { ...DEFAULT_THEME_COLORS, accent: 'нет' } });
  check('themes: черновик без названия не проходит', !badDraft.ok && Boolean(badDraft.errors.name));
  check('themes: кривой HEX не проходит', Boolean(badDraft.errors['colors.accent']));
  check(
    'themes: короткая палитра не проходит',
    !validateThemeDraft({ name: 'Т', colors: { ...DEFAULT_THEME_COLORS, themeColors: ['#FFF'] } }).ok,
  );
  check('themes: корректный черновик проходит', validateThemeDraft({ name: 'Т', colors: DEFAULT_THEME_COLORS }).ok);

  const shortThemeDraft = draftFromTheme({ name: 'Классическая', colors: { accent: '#abc', themeColors: ['#fff'] } });
  check(
    'themes: черновик дополняет палитру до 10',
    shortThemeDraft.colors.themeColors.length === 10 && shortThemeDraft.colors.accent === '#AABBCC',
  );
  check('themes: имя копии', copyThemeName('Классическая') === 'Копия — Классическая');

  const sampleThemes = [
    {
      id: 'theme-1',
      name: 'Классическая',
      colors: DEFAULT_THEME_COLORS,
      isGlobal: true,
      ownerId: null,
      isOwn: false,
      isActive: true,
      canEdit: true,
      canDelete: false,
    },
    {
      id: 'theme-2',
      name: 'Моя тема',
      colors: { ...DEFAULT_THEME_COLORS, accent: '#2F6F6B' },
      isGlobal: false,
      ownerId: 'u1',
      isOwn: true,
      isActive: false,
      canEdit: true,
      canDelete: true,
    },
  ];

  seed(useThemeStore, {
    themes: sampleThemes,
    activeThemeId: 'theme-1',
    defaultThemeId: 'theme-1',
    loading: false,
    loaded: true,
    error: null,
    saving: false,
  });
  seed(useAuthStore, { user: { id: 'u1', login: 'admin', role: 'admin' }, isEditor: true, isAuthenticated: true });

  const themesHtml = render(ThemeEditorPage, '/themes');
  check('themes: две карточки тем', (themesHtml.match(/class="theme-card(?![-\w])/g) ?? []).length === 2);
  check('themes: бейджи «Глобальная» и «Личная»', themesHtml.includes('Глобальная') && themesHtml.includes('Личная'));
  check('themes: активная тема отмечена', themesHtml.includes('>Активна<'));
  check('themes: палитра по 10 цветов', (themesHtml.match(/class="theme-card__dot"/g) ?? []).length === 20);
  check('themes: кнопка новой темы', themesHtml.includes('Новая тема'));

  const noop = () => {};
  const globalCardHtml = render(ThemeCard, '/themes', {
    theme: sampleThemes[0],
    onApply: noop,
    onEdit: noop,
    onCopy: noop,
    onDelete: noop,
  });
  check(
    'themes: у глобальной темы нет кнопки удаления',
    !globalCardHtml.includes('Удалить') && globalCardHtml.includes('Копия'),
  );

  const themeFormHtml = render(ThemeEditor, '/themes', { initial: draftFromTheme(sampleThemes[1]) });
  check('themes: в форме шесть полей цвета', (themeFormHtml.match(/id="theme-color-/g) ?? []).length === 6);
  check('themes: палитра из 10 свотчей', (themeFormHtml.match(/class="color-field__swatch"/g) ?? []).length === 10);
  check('themes: предпросмотр в форме', themeFormHtml.includes('theme-preview'));

  // 11.1 Шаблоны CSV теста: ссылки на скачивание в модалке импорта
  const { default: CsvImportModal } = await vite.ssrLoadModule('/src/components/block/CsvImportModal.jsx');
  const { TEST_CSV_TEMPLATES } = await vite.ssrLoadModule('/src/utils/csv.js');

  const csvModalHtml = render(CsvImportModal, '/', {
    templates: TEST_CSV_TEMPLATES,
    parse: (text) => csvToQuestions(parseCsv(text).rows),
    onImport: async () => ({ ok: true, created: 0 }),
    onClose: noop,
  });

  check(
    'csv: в модалке три шаблона',
    (csvModalHtml.match(/class="csv-import__template"/g) ?? []).length === 3,
  );
  check(
    'csv: имена файлов шаблонов',
    ['Вопрос одиночный или множественный.csv', 'Карточки.csv', 'Соответствие.csv'].every((name) =>
      csvModalHtml.includes(`download="${name}"`),
    ),
  );
  check(
    'csv: ссылка шаблона с BOM для Excel',
    csvModalHtml.includes('data:text/csv;charset=utf-8,%EF%BB%BF'),
  );

  // Предпросмотр импорта: первые пять строк и «…и ещё N».
  const previewItems = Array.from({ length: 7 }, (_, index) => ({
    type: index === 0 ? 'multiple' : 'single',
    data: { text: `Вопрос ${index + 1}` },
    options: [{ text: 'A' }, { text: 'B' }],
    group: index === 0 ? 'Основы' : null,
  }));

  const csvPreviewHtml = render(CsvImportModal, '/', {
    templates: TEST_CSV_TEMPLATES,
    parse: () => ({ items: previewItems, errors: [] }),
    preview: (items) => items.map((item) => `${item.type}: ${item.data.text}`),
    onImport: async () => ({ ok: true, created: 0 }),
    onClose: noop,
  });

  check(
    'csv: предпросмотр показывает пять строк',
    (csvPreviewHtml.match(/class="csv-import__preview-row"/g) ?? []).length === 5 &&
      csvPreviewHtml.includes('multiple: Вопрос 1') &&
      csvPreviewHtml.includes('single: Вопрос 5'),
  );
  check('csv: предпросмотр сворачивает остаток', csvPreviewHtml.includes('…и ещё 2'));



  // 11.2 Аудио (этап 6 ТЗ): редактор, пузырь-плеер, чтение без рамки и защита
  // тела карточки от черновика без ссылки.
  const { default: AudioEditor } = await vite.ssrLoadModule('/src/components/content/editors/AudioEditor.jsx');
  const { default: AudioBubble } = await vite.ssrLoadModule('/src/components/content/AudioBubble.jsx');
  const { default: AudioGrid } = await vite.ssrLoadModule('/src/components/content/ContentGrid.jsx');
  const { contentBodyForSave } = await vite.ssrLoadModule('/src/utils/contentBody.js');
  const { isAudioSource } = await vite.ssrLoadModule('/src/utils/audio.js');
  const { getContentType } = await vite.ssrLoadModule('/src/utils/helpers.js');

  const audioData = {
    fileId: 'file-audio-1',
    url: '/uploads/voice.mp3',
    title: 'Вводный инструктаж',
    duration: 65,
    mimeType: 'audio/mpeg',
    size: 12345,
    align: 'right',
  };
  const audioContent = { id: 'content-audio', type: 'audio', width: 50, data: audioData };
  const audioHtml = renderToStaticMarkup(React.createElement(ContentRenderer, { content: audioContent }));

  check(
    'audio (view): плеер-пузырь с волной и перемоткой',
    audioHtml.includes('content-audio') &&
      audioHtml.includes('audio-bubble__play') &&
      audioHtml.includes('role="slider"') &&
      audioHtml.includes('audio-bubble__bars--played'),
    audioHtml.slice(0, 200),
  );
  check(
    'audio (view): длительность и подпись записи',
    audioHtml.includes('>01:05<') && audioHtml.includes('Вводный инструктаж'),
  );
  check('audio (view): файл тянется только по метаданным', audioHtml.includes('preload="metadata"'));
  check(
    'audio (view): кнопка «Скачать» с именем файла',
    audioHtml.includes('aria-label="Скачать аудио"') && audioHtml.includes('download="voice.mp3"'),
  );
  // Скорость воспроизведения: селект 0.25x–2x в строке плеера, по умолчанию 1x
  // (standard-набор плееров); выбранная нестандартная скорость подсвечена.
  const audioSpeedHtml = audioHtml.slice(audioHtml.indexOf('audio-bubble__speed'));
  check(
    'audio (view): скорость — селект 0.25x / 0.5x / 1x / 1.5x / 2x, по умолчанию 1x',
    audioHtml.includes('aria-label="Скорость воспроизведения"') &&
      audioHtml.includes('<option value="1" selected="">1x</option>') &&
      ['0.25x', '0.5x', '1.5x', '2x'].every((label) => audioSpeedHtml.includes(`>${label}</option>`)) &&
      !audioHtml.includes('is-changed'),
    audioSpeedHtml.slice(0, 260),
  );

  const externalAudioHtml = renderToStaticMarkup(
    React.createElement(AudioBubble, {
      data: { url: 'https://cdn.test/records/lesson-2.ogg', title: '', duration: 0 },
    }),
  );
  check(
    'audio (view): внешняя ссылка открывается в новой вкладке',
    externalAudioHtml.includes('target="_blank"') &&
      externalAudioHtml.includes('rel="noopener noreferrer"') &&
      externalAudioHtml.includes('download="lesson-2.ogg"'),
  );
  check('audio (view): до метаданных время «--:--»', externalAudioHtml.includes('>--:--<'));

  const emptyAudioHtml = renderToStaticMarkup(
    React.createElement(ContentRenderer, { content: { id: 'content-audio-empty', type: 'audio', data: { url: '' } } }),
  );
  check(
    'audio (view): пустое состояние без плеера',
    emptyAudioHtml.includes('Аудио не добавлено') && !emptyAudioHtml.includes('audio-bubble__media'),
  );

  // Чтение карточки: рамки и шапки нет, выравнивание берётся из data.align.
  const audioGridHtml = renderToStaticMarkup(
    React.createElement(AudioGrid, { contents: [audioContent], canEdit: false }),
  );
  check(
    'audio (view): карточка без рамки и шапки, выравнивание из data',
    audioGridHtml.includes('content-card--view') &&
      audioGridHtml.includes('content-card--audio') &&
      audioGridHtml.includes('data-align="right"') &&
      !audioGridHtml.includes('content-card__head'),
  );

  const audioDraftHtml = renderToStaticMarkup(
    React.createElement(AudioEditor, {
      content: { id: 'content-audio-draft', type: 'audio', data: undefined },
      onChange: noop,
    }),
  );
  check(
    'audio (editor): пустой черновик — дропзон вместо плеера',
    audioDraftHtml.includes('audio-dropzone__btn') &&
      audioDraftHtml.includes('Перетащите аудиофайл') &&
      !audioDraftHtml.includes('audio-bubble__play'),
  );
  check(
    'audio (editor): форматы и лимит 200 МБ в подсказке',
    audioDraftHtml.includes('MP3, WAV, M4A, AAC, OGG, Opus, FLAC, WebM — до 200 МБ'),
  );
  check(
    'audio (editor): поля ссылки, подписи и выравнивания',
    audioDraftHtml.includes('Ссылка на аудиофайл') &&
      audioDraftHtml.includes('Подпись') &&
      audioDraftHtml.includes('Выравнивание в колонке') &&
      audioDraftHtml.includes('Длительность записи: --:--'),
  );

  const audioFilledHtml = renderToStaticMarkup(
    React.createElement(AudioEditor, { content: audioContent, onChange: noop }),
  );
  check(
    'audio (editor): после загрузки — предпросмотр и «Заменить аудио»',
    audioFilledHtml.includes('audio-dropzone has-file') &&
      audioFilledHtml.includes('audio-bubble__play') &&
      audioFilledHtml.includes('Заменить аудио'),
  );
  // React 19 в SSR пишет атрибут как maxLength (HTML-имя — maxlength): принимаем оба.
  const audioTitleLimit = audioFilledHtml.includes('maxLength="200"') || audioFilledHtml.includes('maxlength="200"');
  check(
    'audio (editor): значения полей из data и сохранённая длительность',
    audioFilledHtml.includes('value="Вводный инструктаж"') &&
      audioTitleLimit &&
      audioFilledHtml.includes('Длительность записи: 01:05') &&
      audioFilledHtml.includes('<option value="right" selected="">Справа</option>'),
    `title=${audioFilledHtml.includes('value="Вводный инструктаж"')} limit=${audioTitleLimit}`,
  );

  // Встраиваемых плееров у аудио нет: ссылка на YouTube — ошибка под полем, и
  // плеер по заведомо битому адресу не рисуется.
  const audioBadHtml = renderToStaticMarkup(
    React.createElement(AudioEditor, {
      content: { id: 'content-audio-bad', type: 'audio', data: { url: 'https://youtu.be/abc123' } },
      onChange: noop,
    }),
  );
  check(
    'audio (editor): встраиваемая ссылка отклонена, плеера нет',
    audioBadHtml.includes('Нужна прямая ссылка на аудиофайл') && !audioBadHtml.includes('audio-bubble__play'),
  );

  // Тело термина глоссария: сервер отвечает 400 на всё тело, если
  // в нём есть аудио с пустым url, поэтому черновик отфильтровывается при
  // отправке, но остаётся в форме (п. 6.5 ТЗ).
  const audioBody = {
    version: 2,
    contents: [
      { id: 'f-text', type: 'text', width: 100, data: printDoc('Правило') },
      { id: 'f-audio-draft', type: 'audio', width: 100, data: { url: '' } },
      { id: 'f-audio-ok', type: 'audio', width: 50, data: audioData },
    ],
  };
  const audioBodySaved = contentBodyForSave(audioBody);
  check(
    'audio (body): черновик без ссылки не уходит на сервер',
    audioBodySaved.contents.length === 2 &&
      audioBodySaved.contents.every((item) => item.type !== 'audio' || isAudioSource(item.data.url)),
  );
  check('audio (body): черновик остался в форме', audioBody.contents.length === 3);

  check(
    'audio (grid): аудио держит авторскую ширину',
    spansOf([{ type: 'audio', width: 33 }]) === '[4]',
    spansOf([{ type: 'audio', width: 33 }]),
  );
  const audioCardAt = globalsCss.indexOf('.content-card--audio {');
  const audioCardBlock = audioCardAt === -1 ? '' : globalsCss.slice(audioCardAt, globalsCss.indexOf('}', audioCardAt));
  check(
    'audio (css): карточка не растягивается и не уезжает в центр ряда',
    audioCardBlock.includes('flex-grow: 0') &&
      !globalsCss.includes(".slide-row > .content-card--audio[data-align='center']"),
  );
  check(
    'audio (css): выравнивание внутри колонки',
    globalsCss.includes(".content-card--audio[data-align='center'] .content-audio") &&
      globalsCss.includes(".content-card--audio[data-align='right'] .content-audio"),
  );
  check(
    'audio (css): дропзон, прогресс загрузки и цвета волны из темы',
    globalsCss.includes('.audio-dropzone__btn') &&
      globalsCss.includes('.audio-upload__bar') &&
      globalsCss.includes('--audio-wave-played: var(--color-primary)'),
  );
  check(
    'audio (menu): пункт «Аудио» с иконкой наушников',
    getContentType('audio').label === 'Аудио' && getContentType('audio').icon === 'headphones',
  );

  // 12. Остальные маршруты не падают при рендере
  for (const path of ['/course/course-1', '/block/block-1', '/themes', '/course/print-course/print']) {
    const html = render(App, path);
    check(`route ${path}: отрисован`, html.length > 0);
  }

  // Неизвестный адрес отдаёт <Navigate to="/"> — на сервере это пустая разметка.
  // react-router предупреждает про Navigate при первом рендере в StaticRouter — глушим на этот рендер.
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  const unknownHtml = render(App, '/unknown');
  console.error = originalError;
  console.warn = originalWarn;
  check('route /unknown: редирект без падения', unknownHtml === '');

  // 13. «Содержание слайда» в живом DOM (jsdom): клик по пункту прокручивает
  // к карточке [data-content-id] и ставит content-card--found (ТЗ, п. 3.1, 9).
  const { JSDOM } = await import('jsdom');
  const outlineDom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  globalThis.window = outlineDom.window;
  globalThis.document = outlineDom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: outlineDom.window.navigator, configurable: true });
  globalThis.HTMLElement = outlineDom.window.HTMLElement;
  globalThis.Node = outlineDom.window.Node;
  const domGetComputedStyle = outlineDom.window.getComputedStyle.bind(outlineDom.window);
  // jsdom не отдаёт CSS-переменные из getComputedStyle: высоты шапки и тулбара
  // (их пишут Header и Toolbar) подставляем сами — тогда проверяется пересчёт
  // линии активного пункта, когда высоты меняются.
  const rootHeights = { '--app-header-h': '64px', '--toolbar-h': '0px' };
  globalThis.getComputedStyle = (element) =>
    element === outlineDom.window.document.documentElement
      ? { getPropertyValue: (name) => rootHeights[name] ?? '' }
      : domGetComputedStyle(element);
  globalThis.requestAnimationFrame = outlineDom.window.requestAnimationFrame.bind(outlineDom.window);
  globalThis.cancelAnimationFrame = outlineDom.window.cancelAnimationFrame.bind(outlineDom.window);

  // jsdom не умеет прокручивать — записываем вызовы scrollIntoView.
  const scrollCalls = [];
  outlineDom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView(options) {
    scrollCalls.push({ id: this.getAttribute('data-content-id'), options });
  };

  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');

  useAuthStore.setState({ isEditor: true, isAuthenticated: true });
  useUiStore.setState({ uiMode: 'edit', modal: null });
  useContentStore.setState({
    // Эффект загрузки не должен ходить в сеть во время проверки
    fetchSlides: async () => [],
    blockId: 'block-1',
    activeSlideId: 'slide-1',
    loading: false,
    loaded: true,
    error: null,
    slides: [
      {
        id: 'slide-1',
        blockId: 'block-1',
        title: 'Введение',
        order: 0,
        contentCount: 2,
        contents: [
          {
            id: 'content-1',
            slideId: 'slide-1',
            type: 'text',
            data: docWith('Текст теории'),
            dataVersion: 1,
            width: 100,
            order: 0,
          },
          {
            id: 'content-2',
            slideId: 'slide-1',
            type: 'checklist',
            data: {
              title: 'Проверка',
              columns: 1,
              items: [{ id: 'i1', text: 'Взять огнетушитель', checked: false }],
            },
            dataVersion: 1,
            width: 100,
            order: 1,
          },
        ],
      },
    ],
  });

  const outlineHost = outlineDom.window.document.createElement('div');
  outlineDom.window.document.body.appendChild(outlineHost);

  // Наблюдатель активного пункта: jsdom его не имеет — записываем параметры,
  // с которыми хук его создаёт (rootMargin считается по шапке и тулбару).
  const outlineObservers = [];
  globalThis.IntersectionObserver = class OutlineIntersectionObserver {
    constructor(callback, options) {
      this.options = options;
      outlineObservers.push(options);
    }

    observe() {}

    disconnect() {}
  };

  const outlineRoot = createRoot(outlineHost);
  outlineRoot.render(createElement(TheoryBlock, { block: theoryBlock }));

  const waitForOutline = async (predicate, timeout = 3000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return predicate();
  };

  await waitForOutline(() => Boolean(outlineHost.querySelector('.slide-outline__btn')));

  const outlineButtons = [...outlineHost.querySelectorAll('.slide-outline__btn')];
  const outlineNode = outlineHost.querySelector('.slide-outline');
  const slideListNode = outlineHost.querySelector('.slide-list');
  check(
    'содержание слайда (dom): список отрисован под списком слайдов',
    outlineButtons.length === 2 &&
      Boolean(outlineHost.querySelector('.theory__side .slide-outline')) &&
      Boolean(
        slideListNode?.compareDocumentPosition(outlineNode) & outlineDom.window.Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    `пунктов: ${outlineButtons.length}`,
  );

  outlineButtons[1]?.click();
  await waitForOutline(() => Boolean(outlineHost.querySelector('[data-content-id="content-2"].content-card--found')));

  const foundCard = outlineHost.querySelector('[data-content-id="content-2"]');
  const activeAfterClick = [...outlineHost.querySelectorAll('.slide-outline__btn')].find(
    (button) => button.getAttribute('aria-current') === 'true',
  );

  check(
    'содержание слайда (dom): клик прокручивает к карточке [data-content-id]',
    scrollCalls.length === 1 && scrollCalls[0].id === 'content-2' && scrollCalls[0].options?.behavior === 'smooth',
    JSON.stringify(scrollCalls.map((call) => ({ id: call.id, options: call.options }))),
  );
  check(
    'содержание слайда (dom): клик ставит content-card--found и активный пункт',
    Boolean(foundCard?.classList.contains('content-card--found')) &&
      activeAfterClick?.getAttribute('data-content-type') === 'checklist' &&
      activeAfterClick?.classList.contains('is-active'),
    foundCard?.className ?? 'карточка не найдена',
  );

  // Переключатель списка для ≤900px: aria-expanded и класс is-open
  const outlineToggle = outlineHost.querySelector('.outline-toggle');
  const outlineList = outlineHost.querySelector('.slide-outline__list');
  outlineToggle?.click();
  await waitForOutline(() => outlineList?.classList.contains('is-open'));
  const openedByToggle = outlineToggle?.getAttribute('aria-expanded') === 'true' && outlineList?.classList.contains('is-open');
  outlineToggle?.click();
  await waitForOutline(() => !outlineList?.classList.contains('is-open'));
  check(
    'содержание слайда (dom): кнопка «Показать содержание слайда» открывает и закрывает список',
    openedByToggle &&
      outlineToggle?.getAttribute('aria-expanded') === 'false' &&
      !outlineList?.classList.contains('is-open'),
    JSON.stringify({ expanded: outlineToggle?.getAttribute('aria-expanded'), className: outlineList?.className }),
  );

  // Высоты шапки и тулбара меняются на ходу (тулбар снимается в чтении, шапка
  // переносится на вторую строку): линия активного пункта следует за ними —
  // наблюдатель пересоздаётся с новым rootMargin (ТЗ, п. 4, 8).
  const firstOutlineMargin = outlineObservers[0]?.rootMargin;
  rootHeights['--toolbar-h'] = '48px';
  outlineDom.window.document.documentElement.style.setProperty('--toolbar-h', '48px');
  await waitForOutline(() => outlineObservers.length > 1 && outlineObservers.at(-1)?.rootMargin !== firstOutlineMargin);

  check(
    'содержание слайда (dom): линия активного пункта следует за высотами шапки и тулбара',
    firstOutlineMargin === '-80px 0px -55% 0px' &&
      outlineObservers.at(-1)?.rootMargin === '-128px 0px -55% 0px',
    JSON.stringify(outlineObservers.map((options) => options.rootMargin)),
  );

  // 14. ТЗ «Карточка»: карточка-контейнер (п. 4.1–4.4). Правка — в живом DOM
  // (название-редактор Tiptap и сетка тела), «Содержание» — три уровня,
  // чтение со сворачиванием и печать — теми же компонентами, что на странице.
  const cardData = (title, contents, icon = 'book') => ({
    titleDoc: docWith(title),
    title,
    collapsed: false,
    padding: 16,
    header: { icon, showToggle: true },
    contents,
  });

  const subCardData = cardData('Подкарточка', [
    { id: 'cf-sub-text', type: 'text', width: 100, data: docWith('Текст подкарточки') },
  ]);

  const slideCardData = cardData('Суть за 30 секунд', [
    { id: 'cf-text', type: 'text', width: 50, data: docWith('Вложенный текст') },
    { id: 'cf-text2', type: 'text', width: 50, data: docWith('Второй вложенный текст') },
    { id: 'cf-sub', type: 'card', width: 100, data: subCardData },
  ]);

  useContentStore.setState({
    slides: [
      {
        id: 'slide-1',
        blockId: 'block-1',
        title: 'Введение',
        order: 0,
        contentCount: 1,
        contents: [
          {
            id: 'card-1',
            slideId: 'slide-1',
            type: 'card',
            data: slideCardData,
            dataVersion: 2,
            width: 100,
            order: 0,
          },
        ],
      },
    ],
  });

  outlineRoot.render(createElement(TheoryBlock, { block: theoryBlock }));
  await waitForOutline(() =>
    Boolean(outlineHost.querySelector('.card-block__title')?.textContent.includes('Суть за 30 секунд')),
  );

  const cardShell = outlineHost.querySelector('[data-content-id="card-1"]');
  const outerCardNode = cardShell?.querySelector('.card-block');
  const outerCardHead = outerCardNode?.querySelector('.card-block__head');
  const outerCardBody = outerCardNode?.querySelector('.card-block__body');
  const cardBodyRow = outerCardBody?.querySelector('.slide-row');
  const nestedCardNode = outlineHost.querySelector('[data-content-id="cf-sub"] .card-block');

  check(
    'карточка (правка): шапка со стрелкой, иконкой и названием-редактором',
    Boolean(outerCardHead?.querySelector('.card-block__toggle')) &&
      Boolean(outerCardHead?.querySelector('.card-block__icon')) &&
      Boolean(outerCardHead?.querySelector('.card-block__title .tiptap, .card-block__title [contenteditable]')),
    outerCardHead?.textContent ?? 'шапки нет',
  );
  check(
    'карточка (правка): оболочка фрагмента осталась только шапкой',
    Boolean(cardShell?.classList.contains('content-card')) &&
      Boolean(cardShell?.classList.contains('content-card--card')),
    cardShell?.className ?? 'оболочки нет',
  );
  check(
    'карточка (правка): тело со своей рядовой сеткой и отступом автора',
    outerCardBody?.style.padding === '16px' &&
      Boolean(outerCardBody?.querySelector('.slide-grid')) &&
      Boolean(cardBodyRow?.querySelector('[data-content-id="cf-text"]')) &&
      Boolean(cardBodyRow?.querySelector('[data-content-id="cf-text2"]')) &&
      Boolean(cardBodyRow?.querySelector('[data-content-id="cf-text"]')?.style.gridColumn.includes('span 6')),
    outerCardBody?.getAttribute('style') ?? 'тела нет',
  );
  check(
    'карточка (правка): подкарточка второго уровня лежит в теле внешней',
    Boolean(nestedCardNode) &&
      nestedCardNode !== outerCardNode &&
      nestedCardNode?.closest('.card-block__body') === outerCardBody &&
      Boolean(nestedCardNode?.closest('.content-card--card')) &&
      outlineHost.querySelectorAll('.card-block').length === 2,
    `блоков карточки: ${outlineHost.querySelectorAll('.card-block').length}`,
  );

  // «Содержание»: карточка раскрывается своей стрелкой, у подкарточки свой
  // уровень — третий (п. 4.3 ТЗ)
  outlineHost.querySelector('.slide-outline__chevron')?.click();
  await waitForOutline(() => Boolean(outlineHost.querySelector('.slide-outline__btn[data-outline-level="2"]')));

  const levelTwoCard = [...outlineHost.querySelectorAll('.slide-outline__btn[data-outline-level="2"]')].find(
    (button) => button.getAttribute('data-content-type') === 'card',
  );
  levelTwoCard?.closest('li')?.querySelector('.slide-outline__chevron')?.click();
  await waitForOutline(() => Boolean(outlineHost.querySelector('.slide-outline__btn[data-outline-level="3"]')));

  const outlineLevels = [...outlineHost.querySelectorAll('.slide-outline__btn')].map((button) =>
    button.getAttribute('data-outline-level'),
  );
  check(
    'содержание (dom): три уровня — слайд, карточка, подкарточка',
    outlineLevels.join(',') === '1,2,2,2,3' &&
      Boolean(outlineHost.querySelector('.slide-outline__list--nested .slide-outline__list--nested')),
    outlineLevels.join(','),
  );

  const cardOutlineButton = outlineHost.querySelector('.slide-outline__btn[data-outline-level="1"]');
  check(
    'содержание (dom): подпись карточки — её название, тип card',
    cardOutlineButton?.getAttribute('data-content-type') === 'card' &&
      Boolean(cardOutlineButton?.textContent.includes('Суть за 30 секунд')),
    cardOutlineButton?.textContent ?? '',
  );
  check(
    'содержание: карточка без названия подписана «Карточка без названия»',
    renderToStaticMarkup(
      createElement(SlideOutline, {
        contents: [{ id: 'card-empty', type: 'card', data: { contents: [] } }],
        activeId: null,
      }),
    ).includes('Карточка без названия'),
  );

  // Чтение: ячейки ряда, подкарточка вторым уровнем, сворачивание из
  // localStorage и раскрытие при поиске внутри карточки (п. 4.2, 4.4)
  const cardReadContent = { id: 'card-1', type: 'card', data: slideCardData };
  const readCardHtml = renderToStaticMarkup(createElement(ContentRenderer, { content: cardReadContent }));
  check(
    'карточка (чтение): шапка со стрелкой, ячейки ряда и подкарточка',
    readCardHtml.includes('card-block__head') &&
      readCardHtml.includes('card-block__toggle') &&
      readCardHtml.includes('aria-expanded="true"') &&
      readCardHtml.includes('data-card-depth="1"') &&
      readCardHtml.includes('data-card-depth="2"') &&
      readCardHtml.includes('card-block__cell') &&
      readCardHtml.includes('grid-column:span 6') &&
      readCardHtml.includes('Вложенный текст') &&
      readCardHtml.includes('Текст подкарточки'),
  );

  // Подзадача 1 ТЗ: по умолчанию залита только шапка — цвет темы и текст по
  // контрасту к нему; тело карточки прозрачное и без рамки. Правило общее для
  // вложенных карточек (шапок с заливкой темы в разметке две).
  const readCardHeads = [...readCardHtml.matchAll(/<header class="card-block__head" style="([^"]*)"/g)].map(
    (match) => match[1],
  );
  check(
    'карточка (чтение): шапка залита цветом темы, текст — по контрасту',
    readCardHeads.length === 2 &&
      readCardHeads.every(
        (style) =>
          style.includes('background:var(--color-primary)') &&
          style.includes('color:var(--color-primary-text)') &&
          style.includes('border-radius:12px 12px 0 0'),
      ),
    JSON.stringify(readCardHeads),
  );

  const readCardBlockTag = readCardHtml.match(/<div class="card-block" data-card-depth="1"[^>]*>/)?.[0] ?? '';
  check(
    'карточка (чтение): тело без заливки и без рамки по умолчанию',
    readCardBlockTag !== '' && !readCardBlockTag.includes('background') && !readCardBlockTag.includes('border'),
    readCardBlockTag || 'карточки нет',
  );

  // Заливку шапки ставит общая кнопка «Заливка» (подзадача 1 ТЗ): заливка
  // (цвет, градиент, прозрачность) уходит в header.fill — тем же форматом,
  // что data.fill фрагмента, — пустой header.color — текст по контрасту к
  // заливке шапки. Своих цветов в настройках карточки нет.
  const cardHeadHtml = (header, extra = {}) =>
    renderToStaticMarkup(
      createElement(ContentRenderer, {
        content: {
          id: 'card-head',
          type: 'card',
          data: {
            ...cardData('Своя шапка', []),
            ...extra,
            header: { icon: 'book', showToggle: true, ...header },
          },
        },
      }),
    ).match(/<header class="card-block__head" style="([^"]*)"/)?.[1] ?? '';

  // Старые карточки хранили один цвет в header.background: пока header.fill
  // пустая, он и есть заливка шапки — фон и текст считаются как у фрагмента
  const legacyHeadStyle = cardHeadHtml({ background: '#2f71c8', color: '' });
  check(
    'карточка (чтение): старый цвет шапки (header.background) — как заливка, текст по контрасту',
    legacyHeadStyle.includes('background:rgba(47, 113, 200, 1)') &&
      legacyHeadStyle.includes(`color:${contrastText('#2F71C8')}`),
    legacyHeadStyle,
  );

  const textHeadStyle = cardHeadHtml({ background: '#2f71c8', color: '#ffe066' });
  check(
    'карточка (чтение): свой цвет текста шапки главнее контраста',
    textHeadStyle.includes('background:rgba(47, 113, 200, 1)') && textHeadStyle.includes('color:#FFE066'),
    textHeadStyle,
  );

  // Заливка шапки (header.fill): сплошной цвет, градиент и прозрачность —
  // тот же fillStyle, что у фрагментов
  const solidHeadStyle = cardHeadHtml({
    fill: { color: '#2f71c8', color2: '', direction: 'down', opacity: 100 },
  });
  check(
    'карточка (чтение): заливка шапки сплошным цветом — фон и текст по контрасту',
    solidHeadStyle.includes('background:rgba(47, 113, 200, 1)') &&
      solidHeadStyle.includes(`color:${contrastText('#2F71C8')}`),
    solidHeadStyle,
  );

  const gradientHeadStyle = cardHeadHtml({
    fill: { color: '#2f71c8', color2: '#ffeecc', direction: 'right', opacity: 100 },
  });
  check(
    'карточка (чтение): градиент шапки — linear-gradient и текст по среднему цвету',
    gradientHeadStyle.includes(
      'background:linear-gradient(to right, rgba(47, 113, 200, 1), rgba(255, 238, 204, 1))',
    ) && gradientHeadStyle.includes(`color:${contrastText(mixHex('#2F71C8', '#FFEECC', 0.5))}`),
    gradientHeadStyle,
  );

  const transparentHeadStyle = cardHeadHtml({
    fill: { color: '#2f71c8', color2: '#ffeecc', direction: 'down', opacity: 40 },
  });
  check(
    'карточка (чтение): прозрачность шапки — альфа у обоих цветов градиента',
    transparentHeadStyle.includes(
      'background:linear-gradient(to bottom, rgba(47, 113, 200, 0.4), rgba(255, 238, 204, 0.4))',
    ),
    transparentHeadStyle,
  );

  // Заливка всей карточки (data.fill) — шапка прозрачная, цвет текста от
  // заливки: иначе цвет темы перебивал бы вид «залита вся карточка»
  const filledHeadStyle = cardHeadHtml(
    {},
    { fill: { color: '#ffeecc', color2: '', direction: 'down', opacity: 100 } },
  );
  check(
    'карточка (чтение): залита вся карточка — шапка прозрачная',
    filledHeadStyle !== '' &&
      !filledHeadStyle.includes('background') &&
      !filledHeadStyle.includes('color:'),
    filledHeadStyle || 'шапки нет',
  );

  // Рамка карточки (data.border): залитая шапка не вылезает за скруглённые
  // углы — её радиус на толщину рамки меньше радиуса карточки
  const borderedHeadStyle = cardHeadHtml({}, {
    border: { width: 2, style: 'solid', color: '#2f71c8', radius: 10 },
  });
  check(
    'карточка (чтение): радиус шапки учитывает рамку карточки',
    borderedHeadStyle.includes('border-radius:8px 8px 0 0'),
    borderedHeadStyle,
  );

  const { cardCollapseKey, cardHeaderStyle } = await vite.ssrLoadModule('/src/utils/card.js');
  check(
    'карточка: у свёрнутой карточки скругляются все четыре угла шапки',
    cardHeaderStyle({ background: '', color: '' }, { collapsed: true }).borderRadius === '12px',
    cardHeaderStyle({ background: '', color: '' }, { collapsed: true }).borderRadius,
  );

  localStorage.setItem(cardCollapseKey('card-1'), 'true');
  const collapsedCardHtml = renderToStaticMarkup(createElement(ContentRenderer, { content: cardReadContent }));
  check(
    'карточка (чтение): свёрнутая — только шапка, стрелка вниз',
    collapsedCardHtml.includes('card-block--collapsed') &&
      collapsedCardHtml.includes('aria-expanded="false"') &&
      !collapsedCardHtml.includes('card-block__body') &&
      !collapsedCardHtml.includes('Вложенный текст'),
  );

  const forcedCardHtml = renderToStaticMarkup(
    createElement(ContentRenderer, { content: cardReadContent, highlightContentId: 'cf-sub-text' }),
  );
  check(
    'карточка (чтение): поиск внутри свёрнутой карточки раскрывает её и метит ячейку',
    forcedCardHtml.includes('card-block__body') &&
      !forcedCardHtml.includes('card-block--collapsed') &&
      forcedCardHtml.includes('card-block__cell--found') &&
      forcedCardHtml.includes('Текст подкарточки'),
  );
  localStorage.removeItem(cardCollapseKey('card-1'));

  const emptyCardHtml = renderToStaticMarkup(
    createElement(ContentRenderer, { content: { id: 'card-empty', type: 'card', data: { contents: [] } } }),
  );
  check(
    'карточка (чтение): пустая карточка — блок без тела',
    emptyCardHtml.includes('card-block') && !emptyCardHtml.includes('card-block__body'),
  );

  // Печать: стрелки нет, карточка всегда развёрнута (п. 3.4, 4.5 ТЗ)
  const printCardHtml = renderToStaticMarkup(
    createElement(ContentRenderer, { content: cardReadContent, printMode: true }),
  );
  check(
    'карточка (печать): без стрелки и всегда развёрнута',
    printCardHtml.includes('card-block') &&
      printCardHtml.includes('card-block__body') &&
      !printCardHtml.includes('card-block__toggle') &&
      !printCardHtml.includes('card-block--collapsed') &&
      printCardHtml.includes('Текст подкарточки'),
  );

  // Цвет точки «Содержания» у карточки — в обеих темах (п. 4.3 ТЗ)
  const themesCss = await readFile(new URL('../src/styles/themes.css', import.meta.url), 'utf8');
  const cardColorDeclarations = themesCss.split('--color-content-card:').length - 1;
  check(
    'карточка (css): --color-content-card объявлена в светлой и тёмной темах',
    cardColorDeclarations === 2,
    `объявлений: ${cardColorDeclarations}`,
  );

  // 15. Разделы курса в живом DOM (jsdom), ТЗ «Разделы», п. 3.1: наведение
  // раскрывает блоки раздела, клик закрепляет раскрытие (тач-устройства),
  // наведение на блок выбирает его для превью, поиск ищет по названиям
  // разделов и блоков.
  const { MemoryRouter } = await import('react-router-dom');
  const { default: SectionList } = await vite.ssrLoadModule('/src/components/section/SectionList.jsx');

  const accordionSections = [
    {
      id: 'as-1',
      title: 'Раздел с блоками',
      description: 'Описание раздела',
      coverImage: '/uploads/section.png',
      order: 0,
      system: false,
      blocksCount: 2,
    },
    { id: 'as-2', title: 'Пустой раздел', description: '', coverImage: null, order: 1, system: false, blocksCount: 0 },
  ];

  // Третий блок — сирота (sectionId = null): в списке он не теряется,
  // а попадает в служебную группу «Без раздела» в конце.
  const accordionBlocks = [
    {
      id: 'asb-1',
      sectionId: 'as-1',
      type: 'theory',
      title: 'Теория раздела',
      description: 'Краткое описание блока',
      contentCount: 2,
    },
    { id: 'asb-2', sectionId: 'as-1', type: 'test', title: 'Тест раздела', description: '', contentCount: 1 },
    { id: 'asb-3', sectionId: null, type: 'glossary', title: 'Глоссарий без раздела', description: '', contentCount: 4 },
  ];

  const sectionsHost = outlineDom.window.document.createElement('div');
  outlineDom.window.document.body.appendChild(sectionsHost);
  const sectionsRoot = createRoot(sectionsHost);
  const selectedBlocks = [];

  sectionsRoot.render(
    createElement(
      MemoryRouter,
      null,
      createElement(SectionList, {
        sections: accordionSections,
        blocks: accordionBlocks,
        activeId: 'asb-1',
        // Чтение: в карточке блока видно краткое описание (п. 2.2 ТЗ)
        canEdit: false,
        onSelect: (block) => selectedBlocks.push(block.id),
      }),
    ),
  );

  const waitForSections = async (predicate, timeout = 3000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return predicate();
  };

  // Наведение и уход курсора React ловит через mouseover/mouseout
  const fireMouse = (element, type, relatedTarget = null) =>
    element.dispatchEvent(
      new outlineDom.window.MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget }),
    );

  const sectionNodes = () => [...sectionsHost.querySelectorAll('.section-item')];
  const sectionHead = (index) => sectionNodes()[index]?.querySelector('.section-item__head');
  const sectionTitles = () =>
    sectionNodes().map((node) => node.querySelector('.section-item__title')?.textContent ?? '');

  await waitForSections(() => sectionsHost.querySelectorAll('.section-item').length === 3);

  check(
    'разделы (dom): разделы по порядку, сироты — в группе «Без раздела»',
    sectionTitles().join('|') === 'Раздел с блоками|Пустой раздел|Без раздела',
    sectionTitles().join('|'),
  );
  check(
    'разделы (dom): по умолчанию все разделы свёрнуты — блоков в разметке нет',
    sectionNodes().every(
      (node) => node.querySelector('.section-item__head')?.getAttribute('aria-expanded') === 'false',
    ) && !sectionsHost.querySelector('.section-item__blocks'),
  );

  // Наведение на раздел раскрывает его блоки
  fireMouse(sectionNodes()[0], 'mouseover');
  await waitForSections(() => Boolean(sectionsHost.querySelector('.section-item__blocks')));

  const openedSection = sectionNodes()[0];
  const openedBlockItems = [...(openedSection?.querySelectorAll('.block-item') ?? [])];
  check(
    'разделы (dom): наведение раскрывает блоки — название и описание блока',
    openedSection?.classList.contains('is-open') &&
      sectionHead(0)?.getAttribute('aria-expanded') === 'true' &&
      openedBlockItems.length === 2 &&
      openedSection.textContent.includes('Теория раздела') &&
      openedSection.textContent.includes('Краткое описание блока') &&
      openedSection.textContent.includes('Тест раздела'),
    `блоков: ${openedBlockItems.length}`,
  );

  // Наведение на блок выбирает его для превью справа
  fireMouse(openedBlockItems[1] ?? openedSection, 'mouseover');
  await waitForSections(() => selectedBlocks.includes('asb-2'));
  check(
    'разделы (dom): наведение на блок выбирает его для превью',
    selectedBlocks.includes('asb-2'),
    JSON.stringify(selectedBlocks),
  );

  // Уход курсора сворачивает раздел, пока он не закреплён кликом
  fireMouse(sectionNodes()[0], 'mouseout', outlineDom.window.document.body);
  await waitForSections(() => !sectionsHost.querySelector('.section-item__blocks'));
  check(
    'разделы (dom): уход курсора сворачивает незакреплённый раздел',
    !sectionNodes()[0].classList.contains('is-open') &&
      sectionHead(0)?.getAttribute('aria-expanded') === 'false' &&
      !sectionsHost.querySelector('.section-item__blocks'),
  );

  // Клик по разделу закрепляет раскрытие (тач-устройства): пустой раздел
  // показывает пометку вместо списка блоков
  sectionHead(1)?.click();
  await waitForSections(() => sectionHead(1)?.getAttribute('aria-expanded') === 'true');
  const emptyNote = sectionNodes()[1]?.querySelector('.section-item__empty');
  check(
    'разделы (dom): клик раскрывает и закрепляет раздел, пустой раздел помечен',
    sectionNodes()[1]?.classList.contains('is-open') &&
      sectionNodes()[1]?.classList.contains('is-pinned') &&
      emptyNote?.textContent === 'В разделе пока нет блоков',
    emptyNote?.textContent ?? 'пометки нет',
  );

  fireMouse(sectionNodes()[1], 'mouseout', outlineDom.window.document.body);
  await new Promise((resolve) => setTimeout(resolve, 60));
  check(
    'разделы (dom): закреплённый раздел остаётся раскрытым после ухода курсора',
    sectionNodes()[1]?.classList.contains('is-open') &&
      sectionNodes()[1]?.classList.contains('is-pinned') &&
      Boolean(sectionNodes()[1]?.querySelector('.section-item__empty')),
  );

  sectionHead(1)?.click();
  await waitForSections(() => sectionHead(1)?.getAttribute('aria-expanded') === 'false');
  check(
    'разделы (dom): повторный клик снимает закрепление и сворачивает раздел',
    !sectionNodes()[1]?.classList.contains('is-open') &&
      !sectionNodes()[1]?.classList.contains('is-pinned') &&
      !sectionNodes()[1]?.querySelector('.section-item__empty'),
  );

  // Поиск (п. 3.1 ТЗ): и по названиям разделов, и по названиям блоков
  const searchInput = sectionsHost.querySelector('.course-search__input');
  const setSearchValue = (value) => {
    const setter = Object.getOwnPropertyDescriptor(
      outlineDom.window.HTMLInputElement.prototype,
      'value',
    ).set;
    setter.call(searchInput, value);
    searchInput.dispatchEvent(new outlineDom.window.Event('input', { bubbles: true }));
  };

  // Блок: регистр не важен, остаётся его раздел, и раздел раскрыт
  setSearchValue('ТЕСТ');
  await waitForSections(() => sectionNodes().length === 1);
  check(
    'разделы (dom): поиск по названию блока оставляет его раздел и раскрывает его',
    sectionTitles().join('|') === 'Раздел с блоками' &&
      sectionNodes()[0]?.classList.contains('is-open') &&
      sectionNodes()[0]?.textContent.includes('Тест раздела') &&
      !sectionNodes()[0]?.textContent.includes('Теория раздела'),
    sectionTitles().join('|'),
  );

  // Найденный блок открывается сразу: наведение на карточку — выбор в превью
  selectedBlocks.length = 0;
  fireMouse(sectionNodes()[0]?.querySelector('.block-item') ?? sectionNodes()[0], 'mouseover');
  await waitForSections(() => selectedBlocks.includes('asb-2'));
  check(
    'разделы (dom): найденный блок можно открыть сразу',
    selectedBlocks.includes('asb-2'),
    JSON.stringify(selectedBlocks),
  );

  // Курсор уходит с найденной карточки на строку поиска (mouseover карточки
  // всплывает до строки раздела и оставляет раздел «наведённым»)
  fireMouse(sectionNodes()[0] ?? sectionsHost, 'mouseout', outlineDom.window.document.body);

  // Раздел: найденный по названию показывается целиком со всеми блоками
  setSearchValue('с блоками');
  await waitForSections(
    () => sectionNodes().length === 1 && sectionNodes()[0]?.querySelectorAll('.block-item').length === 2,
  );
  check(
    'разделы (dom): поиск по названию раздела показывает раздел целиком и раскрытым',
    sectionTitles().join('|') === 'Раздел с блоками' &&
      sectionNodes()[0]?.classList.contains('is-open') &&
      sectionNodes()[0]?.textContent.includes('Теория раздела') &&
      sectionNodes()[0]?.textContent.includes('Тест раздела'),
    sectionTitles().join('|'),
  );

  // Служебный раздел ищется по названию так же, как обычный
  setSearchValue('без раздела');
  await waitForSections(() => sectionTitles().join('|') === 'Без раздела');
  check(
    'разделы (dom): поиск находит служебный раздел «Без раздела»',
    sectionTitles().join('|') === 'Без раздела' &&
      sectionNodes()[0]?.classList.contains('is-open') &&
      sectionNodes()[0]?.textContent.includes('Глоссарий без раздела'),
    sectionTitles().join('|'),
  );

  setSearchValue('нет такого блока и раздела');
  await waitForSections(() => Boolean(sectionsHost.querySelector('.course-blocks__empty')));
  check(
    'разделы (dom): пустой результат поиска — подсказка вместо списка',
    sectionsHost.querySelector('.course-blocks__empty')?.textContent === 'Ничего не найдено',
    sectionsHost.querySelector('.course-blocks__empty')?.textContent ?? 'подсказки нет',
  );

  // Сброс запроса возвращает свёрнутый аккордеон: поиск ничего не закрепляет
  setSearchValue('');
  await waitForSections(() => sectionNodes().length === 3);
  check(
    'разделы (dom): после сброса поиска аккордеон снова свёрнут',
    sectionTitles().join('|') === 'Раздел с блоками|Пустой раздел|Без раздела' &&
      sectionNodes().every(
        (node) =>
          node.querySelector('.section-item__head')?.getAttribute('aria-expanded') === 'false',
      ) &&
      !sectionsHost.querySelector('.section-item__blocks'),
    sectionTitles().join('|'),
  );

  check(
    'разделы (dom, чтение): меню раздела и «Добавить блок» не выводятся',
    !sectionsHost.querySelector('.menu') && !sectionsHost.querySelector('.section-item__add'),
  );

  // Перетаскивание (подзадача 10) — только у редактора: в чтении ни строки
  // раздела, ни карточки блока не draggable (раздел раскрыт наведением)
  fireMouse(sectionNodes()[0], 'mouseover');
  await waitForSections(() => Boolean(sectionsHost.querySelector('.section-item__blocks')));
  check(
    'разделы (dom, чтение): перетаскивания нет — ни разделы, ни блоки не draggable',
    Boolean(sectionsHost.querySelector('.section-item__blocks')) &&
      !sectionsHost.querySelector('[draggable="true"]'),
  );

  sectionsRoot.unmount();

  // Редактор (подзадача 8): меню ⋮ у раздела, «Добавить блок» с выбором типа
  // блока в раскрытом разделе. Служебная группа «Без раздела» — без меню и
  // без добавления: в базе такой записи нет.
  const editorHost = outlineDom.window.document.createElement('div');
  outlineDom.window.document.body.appendChild(editorHost);
  const editorRoot = createRoot(editorHost);
  const sectionActions = [];
  const addedBlocks = [];

  editorRoot.render(
    createElement(
      MemoryRouter,
      null,
      createElement(SectionList, {
        sections: accordionSections,
        blocks: accordionBlocks,
        activeId: 'asb-1',
        canEdit: true,
        onSelect: () => {},
        onEditSection: (section) => sectionActions.push(`edit:${section.id}`),
        onDuplicateSection: (section) => sectionActions.push(`duplicate:${section.id}`),
        onDeleteSection: (section) => sectionActions.push(`delete:${section.id}`),
        onAddBlock: (section, type) => addedBlocks.push(`${section.id}:${type}`),
      }),
    ),
  );

  const editorNodes = () => [...editorHost.querySelectorAll('.section-item')];
  const editorHead = (index) => editorNodes()[index]?.querySelector('.section-item__head');
  const editorRowMenu = (index) => editorNodes()[index]?.querySelector('.section-item__row > .menu');
  const menuOpen = (menu) => Boolean(menu) && menu.querySelector('.menu__list')?.hasAttribute('hidden') === false;
  const menuItems = (menu) => [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])];
  const menuLabels = (menu) => menuItems(menu).map((item) => item.textContent);

  await waitForSections(() => editorNodes().length === 3);

  // Перетаскивания без обработчиков нет: аккордеон остаётся прежним
  check(
    'разделы (dom, редактор): без обработчиков перестановки строки не draggable',
    !editorHost.querySelector('[draggable="true"]'),
  );

  check(
    'разделы (dom, редактор): меню ⋮ в строке разделов, у «Без раздела» меню нет',
    editorNodes()
      .map((node) => Boolean(node.querySelector('.section-item__row > .menu')))
      .join('|') === 'true|true|false',
    editorNodes()
      .map((node) => Boolean(node.querySelector('.section-item__row > .menu')))
      .join('|'),
  );

  editorRowMenu(0)?.querySelector('.menu__trigger')?.click();
  await waitForSections(() => menuOpen(editorRowMenu(0)));
  check(
    'разделы (dom, редактор): меню раздела — правка, дублирование, удаление',
    menuLabels(editorRowMenu(0)).join('|') === 'Редактировать|Дублировать|Удалить' &&
      menuItems(editorRowMenu(0))[2]?.classList.contains('menu__item--danger'),
    menuLabels(editorRowMenu(0)).join('|'),
  );

  menuItems(editorRowMenu(0))[1]?.click();
  await waitForSections(() => sectionActions.length === 1);
  check(
    'разделы (dom, редактор): пункт меню действует на свой раздел',
    sectionActions.join('|') === 'duplicate:as-1',
    sectionActions.join('|'),
  );

  // Раскрытый раздел: кнопка «Добавить блок» с подписью (не круг «⋮»)
  editorHead(1)?.click();
  await waitForSections(() => Boolean(editorNodes()[1]?.querySelector('.section-item__add .menu')));

  const addMenu = editorNodes()[1]?.querySelector('.section-item__add .menu');
  const addTrigger = addMenu?.querySelector('.menu__trigger');
  check(
    'разделы (dom, редактор): в раскрытом разделе кнопка «Добавить блок» с подписью',
    addTrigger?.classList.contains('menu__trigger--text') === true &&
      addTrigger?.textContent === 'Добавить блок' &&
      Boolean(addMenu?.querySelector('.menu__trigger-text')) &&
      addTrigger?.getAttribute('aria-label') === 'Добавить блок в раздел' &&
      !String(editorHead(1)?.textContent ?? '').includes('Добавить блок'),
    addTrigger?.textContent ?? 'кнопки нет',
  );

  addTrigger?.click();
  await waitForSections(() => menuOpen(addMenu));
  check(
    'разделы (dom, редактор): «Добавить блок» предлагает типы блоков',
    menuLabels(addMenu).join('|') === 'Теория|Тест|Глоссарий',
    menuLabels(addMenu).join('|'),
  );

  menuItems(addMenu).find((item) => item.textContent === 'Тест')?.click();
  await waitForSections(() => addedBlocks.length === 1);
  check(
    'разделы (dom, редактор): блок создаётся в том разделе, где нажата кнопка',
    addedBlocks.join('|') === 'as-2:test',
    addedBlocks.join('|'),
  );

  // Служебная группа раскрывается, но меню и «Добавить блок» у неё нет
  editorHead(2)?.click();
  await waitForSections(() => editorNodes()[2]?.classList.contains('is-open'));
  check(
    'разделы (dom, редактор): у «Без раздела» нет ни меню, ни «Добавить блок»',
    editorNodes()[2]?.classList.contains('is-open') === true &&
      !editorNodes()[2]?.querySelector('.section-item__row > .menu') &&
      !editorNodes()[2]?.querySelector('.section-item__add .menu'),
  );

  editorRoot.unmount();

  // Редактор (подзадача 10): перетаскивание разделов и блоков в аккордеоне.
  // Раздел тянется за строку, блок — за карточку: внутри своего раздела бросок
  // меняет порядок, на другой раздел или его карточку — переносит блок.
  const dragHost = outlineDom.window.document.createElement('div');
  outlineDom.window.document.body.appendChild(dragHost);
  const dragRoot = createRoot(dragHost);
  const reorderedSections = [];
  const reorderedBlocks = [];
  const movedBlocks = [];

  dragRoot.render(
    createElement(
      MemoryRouter,
      null,
      createElement(SectionList, {
        sections: accordionSections,
        blocks: accordionBlocks,
        activeId: 'asb-1',
        canEdit: true,
        onSelect: () => {},
        onEditSection: () => {},
        onEdit: () => {},
        onReorderSections: (ids) => reorderedSections.push(ids.join('>')),
        onReorderBlocks: (sectionId, ids) => reorderedBlocks.push(`${sectionId}:${ids.join('>')}`),
        onMoveBlock: (block, sectionId, orderedIds) =>
          movedBlocks.push(
            `${block.id}->${sectionId || 'без раздела'}:${orderedIds ? orderedIds.join('>') : '-'}`,
          ),
      }),
    ),
  );

  const dragNodes = () => [...dragHost.querySelectorAll('.section-item')];
  const dragNode = (id) => dragHost.querySelector(`.section-item[data-section-id="${id}"]`);
  const dragBlock = (id) => dragHost.querySelector(`[data-block-id="${id}"]`);
  const dragFlags = () =>
    dragNodes()
      .map((node) => node.getAttribute('draggable') ?? 'null')
      .join('|');
  const draggingBlock = (id) =>
    Boolean(dragBlock(id)?.querySelector('.block-item.is-dragging'));
  const dropBlock = (id) =>
    Boolean(dragBlock(id)?.querySelector('.block-item.is-drop-target'));

  // drag&drop в jsdom: DragEvent нет, React ловит обычные события с dataTransfer
  const fireDrag = (element, type) => {
    const event = new outlineDom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: { setData() {}, getData: () => '', effectAllowed: '', dropEffect: '' },
    });
    element.dispatchEvent(event);
    return event;
  };

  await waitForSections(() => dragNodes().length === 3);
  check(
    'разделы (dom, перетаскивание): строки разделов редактора draggable, у «Без раздела» — нет',
    dragFlags() === 'true|true|null',
    dragFlags(),
  );

  // Раздел раскрывается кликом по строке: его блоки тоже draggable
  dragNodes()[0]?.querySelector('.section-item__head')?.click();
  await waitForSections(() => Boolean(dragBlock('asb-1')));
  check(
    'разделы (dom, перетаскивание): карточки блоков draggable',
    dragBlock('asb-1')?.getAttribute('draggable') === 'true' &&
      dragBlock('asb-2')?.getAttribute('draggable') === 'true',
  );

  // Раздел as-1 бросаем на строку as-2 — он встаёт на её место
  const sectionCard = dragNodes()[0]?.querySelector('.section-item__head');
  fireDrag(sectionCard, 'dragstart');
  await waitForSections(() => dragNodes()[0]?.classList.contains('is-dragging'));
  check(
    'разделы (dom, перетаскивание): взятый раздел подсвечен как перетаскиваемый',
    dragNodes()[0]?.classList.contains('is-dragging') === true &&
      !dragNodes()[1]?.classList.contains('is-dragging'),
  );

  const overSection = fireDrag(dragNodes()[1], 'dragover');
  await waitForSections(() => dragNodes()[1]?.classList.contains('is-drop-target'));
  check(
    'разделы (dom, перетаскивание): цель подсвечена, бросок разрешён',
    dragNodes()[1]?.classList.contains('is-drop-target') === true && overSection.defaultPrevented,
    `цель=${dragNodes()[1]?.classList.contains('is-drop-target')} prevented=${overSection.defaultPrevented}`,
  );

  fireDrag(dragNodes()[1], 'drop');
  fireDrag(sectionCard, 'dragend');
  await waitForSections(() => reorderedSections.length === 1);
  check(
    'разделы (dom, перетаскивание): бросок раздела шлёт новый порядок разделов',
    reorderedSections.join('|') === 'as-2>as-1' &&
      dragNodes().every(
        (node) => !node.classList.contains('is-dragging') && !node.classList.contains('is-drop-target'),
      ),
    reorderedSections.join('|'),
  );
  check(
    'разделы (dom, перетаскивание): о сдвиге сообщает aria-live',
    dragHost.querySelector('[role="status"]')?.textContent ===
      'Раздел «Раздел с блоками» перемещён на позицию 2',
    dragHost.querySelector('[role="status"]')?.textContent ?? 'сообщения нет',
  );

  // Блок тянется за карточку (ссылка-название) — это drag блока, а не раздела
  const blockCard = dragBlock('asb-1')?.querySelector('.block-item__main');
  fireDrag(blockCard, 'dragstart');
  await waitForSections(() => draggingBlock('asb-1'));
  check(
    'разделы (dom, перетаскивание): блок тянется за карточку, а не раздел',
    draggingBlock('asb-1') && !dragNode('as-1')?.classList.contains('is-dragging'),
  );

  // Свой раздел целью переноса не подсвечивается: блок уже в нём
  const overOwn = fireDrag(dragNode('as-1'), 'dragover');
  check(
    'разделы (dom, перетаскивание): свой раздел целью переноса не подсвечивается',
    !overOwn.defaultPrevented && !dragNode('as-1')?.classList.contains('is-drop-target'),
    `prevented=${overOwn.defaultPrevented}`,
  );

  fireDrag(dragBlock('asb-2'), 'dragover');
  await waitForSections(() => dropBlock('asb-2'));
  check(
    'разделы (dom, перетаскивание): карточка блока подсвечена как место вставки',
    dropBlock('asb-2') && !dragNode('as-1')?.classList.contains('is-drop-target'),
  );

  fireDrag(dragBlock('asb-2'), 'drop');
  fireDrag(blockCard, 'dragend');
  await waitForSections(() => reorderedBlocks.length === 1);
  check(
    'разделы (dom, перетаскивание): бросок блока в своём разделе шлёт порядок блока',
    reorderedBlocks.join('|') === 'as-1:asb-2>asb-1' && !draggingBlock('asb-1') && !dropBlock('asb-2'),
    reorderedBlocks.join('|'),
  );

  // Кнопка меню ⋮ перетаскивание не начинает: это действие, а не drag
  const cardMenuTrigger = dragBlock('asb-2')?.querySelector('.menu__trigger');
  const blockedDrag = fireDrag(cardMenuTrigger, 'dragstart');
  await new Promise((resolve) => setTimeout(resolve, 40));
  check(
    'разделы (dom, перетаскивание): кнопка «⋮» перетаскивание не начинает',
    Boolean(cardMenuTrigger) &&
      blockedDrag.defaultPrevented &&
      !dragHost.querySelector('.is-dragging'),
    `кнопка=${Boolean(cardMenuTrigger)} prevented=${blockedDrag.defaultPrevented}`,
  );

  // Блок, брошенный на строку другого раздела, уходит в конец этого раздела
  movedBlocks.length = 0;
  fireDrag(blockCard, 'dragstart');
  await waitForSections(() => draggingBlock('asb-1'));

  const overOther = fireDrag(dragNode('as-2'), 'dragover');
  await waitForSections(() => dragNode('as-2')?.classList.contains('is-drop-target'));
  check(
    'разделы (dom, перетаскивание): чужой раздел подсвечен как цель переноса блока',
    dragNode('as-2')?.classList.contains('is-drop-target') === true && overOther.defaultPrevented,
  );

  fireDrag(dragNode('as-2'), 'drop');
  fireDrag(blockCard, 'dragend');
  await waitForSections(() => movedBlocks.length === 1);
  check(
    'разделы (dom, перетаскивание): бросок блока на раздел переносит его в конец',
    movedBlocks.join('|') === 'asb-1->as-2:-' && !dragNode('as-2')?.classList.contains('is-drop-target'),
    movedBlocks.join('|'),
  );

  // Блок из «Без раздела» встаёт на место целевой карточки чужого раздела
  dragNode('__orphan__')?.querySelector('.section-item__head')?.click();
  await waitForSections(() => Boolean(dragBlock('asb-3')));

  movedBlocks.length = 0;
  const orphanCard = dragBlock('asb-3')?.querySelector('.block-item__main');
  fireDrag(orphanCard, 'dragstart');
  await waitForSections(() => draggingBlock('asb-3'));

  fireDrag(dragBlock('asb-2'), 'dragover');
  await waitForSections(() => dropBlock('asb-2'));
  fireDrag(dragBlock('asb-2'), 'drop');
  fireDrag(orphanCard, 'dragend');
  await waitForSections(() => movedBlocks.length === 1);
  check(
    'разделы (dom, перетаскивание): блок из «Без раздела» встаёт на место целевой карточки',
    movedBlocks.join('|') === 'asb-3->as-1:asb-1>asb-3>asb-2',
    movedBlocks.join('|'),
  );

  // Бросок блока на служебную группу: раздела в базе у неё нет — уходит
  // пустой sectionId, порядок внутри «Без раздела» не запрашивается
  movedBlocks.length = 0;
  fireDrag(blockCard, 'dragstart');
  await waitForSections(() => draggingBlock('asb-1'));

  fireDrag(dragBlock('asb-3'), 'dragover');
  await waitForSections(() => dropBlock('asb-3'));
  fireDrag(dragBlock('asb-3'), 'drop');
  fireDrag(blockCard, 'dragend');
  await waitForSections(() => movedBlocks.length === 1);
  check(
    'разделы (dom, перетаскивание): блок переносится в «Без раздела» пустым sectionId',
    movedBlocks.join('|') === 'asb-1->без раздела:-',
    movedBlocks.join('|'),
  );

  dragRoot.unmount();

  outlineRoot.unmount();
  outlineDom.window.close();
} finally {
  await vite.close();
}

const failed = results.filter((result) => !result.ok);
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` — ${result.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

// Отчёт пишем файлом: консоль Windows ломает кириллицу при перенаправлении.
await writeFile(
  fileURLToPath(new URL('../render-check.json', import.meta.url)),
  JSON.stringify({ passed: results.length - failed.length, total: results.length, results }, null, 2),
  'utf8',
);

process.exitCode = failed.length ? 1 : 0;
