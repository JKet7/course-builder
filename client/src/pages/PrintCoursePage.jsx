import { useEffect, useMemo } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import ContentRenderer, { TiptapContent } from '../components/content/ContentRenderer.jsx';
import TitleDoc from '../components/content/TitleDoc.jsx';
import RichText from '../components/content/RichText.jsx';
import Button from '../components/ui/Button.jsx';
import Icon from '../components/ui/Icon.jsx';
import { useAuthStore } from '../store/authStore.js';
import { FillDarkContext, useFillDark } from '../store/fillStore.js';
import { BorderDarkContext, useBorderDark } from '../store/borderStore.js';
import { usePrintStore } from '../store/printStore.js';
import { borderProps, borderStyle } from '../utils/border.js';
import { fillStyle } from '../utils/fill.js';
import {
  buildContentRows,
  contentRowSpans,
  formatDate,
  getBlockTypeLabel,
  getQuestionTypeLabel,
  normalizeContentData,
  pluralize,
  sortTerms,
} from '../utils/helpers.js';
import { collectNotes, collectPlainNotes, collectSlideNotes, plainNoteNumbers } from '../utils/notes.js';
import { collectPlainLinks } from '../utils/links.js';
import { contentBodyContents } from '../utils/contentBody.js';
import { AUDIO_UNKNOWN_DURATION, audioTitle, formatAudioDuration } from '../utils/audio.js';

/**
 * Фрагмент контента в печати. Видео — ссылка (iframe в PDF бесполезен),
 * аудио — строка с наушниками, подписью, длительностью и ссылкой (плеер на
 * бумаге бесполезен, п. 7.4 ТЗ «Аудио»), пустая картинка — короткая пометка
 * вместо рамки «Картинка не добавлена».
 * noteOffset — примечания предыдущих фрагментов слайда (номера сквозные).
 */
function PrintContent({ content, noteOffset = 0 }) {
  const data = normalizeContentData(content.type, content.data);

  if (content.type === 'video') {
    const numberById = plainNoteNumbers(data, noteOffset);

    return (
      <div className="print-video">
        <span className="print-label">Видео</span>
        {data.url ? (
          <a href={data.url} target="_blank" rel="noopener noreferrer">
            {data.url}
          </a>
        ) : (
          <p className="print-empty">Ссылка не добавлена</p>
        )}
        {data.caption && (
          <p className="print-video__caption">
            <RichText
              value={data.caption}
              notes={collectPlainNotes(data)}
              links={collectPlainLinks(data)}
              field="caption"
              refId=""
              numberById={numberById}
            />
          </p>
        )}
      </div>
    );
  }

  // Аудио (п. 7.4 ТЗ «Аудио»): вместо плеера — одна строка. Подписи нет —
  // «Аудио, mm:ss» (audioTitle), тогда длительность отдельным чипом не дублируем.
  if (content.type === 'audio') {
    const title = String(data.title ?? '').trim();
    const duration = formatAudioDuration(data.duration);

    return (
      <p className="print-audio">
        <Icon name="headphones" size={14} />
        <span className="print-audio__title">{audioTitle(data)}</span>
        {title && duration !== AUDIO_UNKNOWN_DURATION && (
          <span className="print-audio__duration">{duration}</span>
        )}
        {data.url ? (
          <a className="print-audio__link" href={data.url} target="_blank" rel="noopener noreferrer">
            {data.url}
          </a>
        ) : (
          <span className="print-audio__empty">Ссылка не добавлена</span>
        )}
      </p>
    );
  }

  if (content.type === 'image' && !data.url) {
    return <p className="print-empty">Картинка не добавлена</p>;
  }

  // Карточка-контейнер (ТЗ «Карточка», п. 4.2): в печати она всегда развёрнута,
  // а вложенные фрагменты печатаются теми же правилами, что и на слайде —
  // PrintContent передаётся вниз (видео — ссылка, аудио — строка, пустая
  // картинка — пометка). Остальные типы рисует общий ContentRenderer.
  return (
    <ContentRenderer
      content={content}
      noteOffset={noteOffset}
      printMode
      renderContent={(item, offset) => <PrintContent content={item} noteOffset={offset} />}
    />
  );
}

/** Раскладка контента слайда: те же ряды и ширины, что в редакторе. */
function PrintContents({ contents, noteOffset = 0 }) {
  // Рамка карточки фрагмента (ТЗ «Рамка», подзадача 10): лист белый, поэтому
  // рамка печатается как выбрана (BorderDarkContext = false)
  const borderDark = useBorderDark();
  // Строки слайда + колонки сетки (33 % → 4 колонки из 12), как в ContentGrid
  const rows = useMemo(
    () => buildContentRows(contents).map((row) => ({ ...row, spans: contentRowSpans(row.items) })),
    [contents],
  );
  // Номера примечаний сквозные по слайду — как в редакторе и режиме чтения
  const noteOffsets = useMemo(
    () => collectSlideNotes(contents, noteOffset).offsetById,
    [contents, noteOffset],
  );

  return rows.map((row) => (
    <div className="print-row" key={row.items.map((item) => item.id).join('-')}>
      {row.items.map((content, index) => {
        // Карточка обводится целиком — своя рамка у любого фрагмента; частичная
        // (ТЗ «Рамка по отдельным сторонам», п. 3.3, 3.4) печатается теми же
        // классами .border-partial--* и переменными --border-* (print.css)
        const cardFrame = borderProps(content.data?.cardBorder, { dark: borderDark });
        const cardBordered = Object.keys(cardFrame.style).length > 0;

        return (
          <div
            key={content.id}
            className={[
              'print-cell',
              cardBordered ? 'print-cell--border' : '',
              cardFrame.className,
            ]
              .filter(Boolean)
              .join(' ')}
            style={{ gridColumn: `span ${row.spans[index]}`, ...cardFrame.style }}
          >
            <PrintContent content={content} noteOffset={noteOffsets.get(content.id) ?? 0} />
          </div>
        );
      })}
    </div>
  ));
}

/** Блок «Теория»: все слайды подряд, каждый — со своим контентом. */
function PrintTheory({ block }) {
  // Заливка заголовка слайда (ТЗ «Заливка», п. 5.1, подзадача 9): фон и
  // контрастный текст, как в редакторе и чтении. Рамка заголовка (ТЗ «Рамка»,
  // п. 5.2, подзадача 9) — titleBorder, на белом листе как выбрана.
  const dark = useFillDark();
  const borderDark = useBorderDark();

  if (block.slides.length === 0) {
    return <p className="print-empty">В блоке пока нет слайдов.</p>;
  }

  return block.slides.map((slide, index) => (
    <section className="print-slide" key={slide.id}>
      <h3
        className="print-slide__title"
        style={{ ...fillStyle(slide.titleFill, { dark }), ...borderStyle(slide.titleBorder, { dark: borderDark }) }}
      >
        <span className="print-slide__index">{index + 1}</span>
        {slide.title || 'Слайд без названия'}
      </h3>

      {slide.contents.length === 0 ? (
        <p className="print-empty">На слайде нет материалов.</p>
      ) : (
        <PrintContents contents={slide.contents} />
      )}
    </section>
  ));
}

/** Блок «Тест»: вопросы с вариантами; ответы — по переключателю. */
function PrintQuestion({ question, index, answers }) {
  const data = question.data ?? {};
  const options = question.options ?? [];
  const pairs = question.pairs ?? [];

  return (
    <article className="print-question">
      <header className="print-question__head">
        <span className="print-question__num">{index + 1}.</span>
        <span className="print-question__type">{getQuestionTypeLabel(question.type)}</span>
        {question.group?.name && <span className="print-question__group">{question.group.name}</span>}
      </header>

      {question.type === 'card' ? (
        <dl className="print-qcard">
          <dt className="print-label">Вопрос</dt>
          <dd>{data.front || '—'}</dd>
          {answers && (
            <>
              <dt className="print-label">Ответ</dt>
              <dd>{data.back || '—'}</dd>
            </>
          )}
        </dl>
      ) : (
        <>
          <p className="print-question__text">{data.text || '—'}</p>

          {question.type === 'match' ? (
            pairs.length > 0 && (
              <table className="print-pairs">
                <tbody>
                  {pairs.map((pair) => (
                    <tr key={pair.id}>
                      <td>{pair.left}</td>
                      <td>{pair.right}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <ul className="print-options">
              {options.map((option) => {
                const correct = answers && option.isCorrect;

                return (
                  <li key={option.id} className={correct ? 'print-option is-correct' : 'print-option'}>
                    <span className="print-option__mark" aria-hidden="true">
                      {correct ? '✓' : ''}
                    </span>
                    <span>{option.text}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {answers && question.explanation && (
        <div className="print-question__explanation">
          <span className="print-label">Пояснение</span>
          <TiptapContent doc={question.explanation} />
        </div>
      )}
    </article>
  );
}

function PrintTest({ block, answers }) {
  if (block.questions.length === 0) {
    return <p className="print-empty">В блоке пока нет вопросов.</p>;
  }

  return block.questions.map((question, index) => (
    <PrintQuestion key={question.id} question={question} index={index} answers={answers} />
  ));
}

/**
 * Блок «Глоссарий»: глоссарии (разделы) по порядку, внутри — термины
 * по алфавиту, как в блоке. Плоский список terms — старые данные и тесты.
 */
function PrintGlossary({ block }) {
  // Рамка термина (ТЗ «Рамка», п. 5.2, подзадача 9): заголовок — titleBorder,
  // определение — border; на белом листе как выбрана
  const borderDark = useBorderDark();
  const sections = useMemo(
    () => (block.glossarySections ?? []).map((section) => ({ ...section, terms: section.terms ?? [] })),
    [block.glossarySections],
  );
  const flat = useMemo(() => block.terms ?? [], [block.terms]);

  // id → термин: строка «Связанные термины» печатается названиями, не id
  const titlesById = useMemo(() => {
    const map = new Map();
    for (const term of [...flat, ...sections.flatMap((section) => section.terms)]) {
      map.set(term.id, term.term);
    }
    return map;
  }, [flat, sections]);

  const renderItem = (term) => {
    const related = (Array.isArray(term.related) ? term.related : [])
      .map((id) => titlesById.get(id))
      .filter(Boolean);
    const definitionStyle = borderStyle(term.border, { dark: borderDark });
    const definition = <PrintContents contents={contentBodyContents(term.definition, term.id)} />;

    return (
      <div className="print-glossary__item" key={term.id}>
        <dt>
          <TitleDoc
            title={term.term}
            titleDoc={term.titleDoc}
            className="print-glossary__term"
            fill={term.titleFill}
            border={term.titleBorder}
          />
        </dt>
        <dd>
          {Object.keys(definitionStyle).length > 0 ? (
            <div className="print-glossary__definition" style={definitionStyle}>
              {definition}
            </div>
          ) : (
            definition
          )}
          {related.length > 0 && (
            <p className="print-glossary__related">Связанные термины: {related.join(', ')}</p>
          )}
        </dd>
      </div>
    );
  };

  if (sections.length > 0) {
    return sections.map((section, index) => (
      <section className="print-glossary" key={section.id}>
        <h3 className="print-glossary__title">
          {index + 1}. {section.title || 'Глоссарий без названия'}
        </h3>
        {section.terms.length > 0 ? (
          <dl className="print-glossary__list">{sortTerms(section.terms).map(renderItem)}</dl>
        ) : (
          <p className="print-empty">В этом глоссарии пока нет терминов.</p>
        )}
      </section>
    ));
  }

  if (flat.length === 0) {
    return <p className="print-empty">В блоке пока нет терминов.</p>;
  }

  return <dl className="print-glossary__list">{sortTerms(flat).map(renderItem)}</dl>;
}

/**
 * Один блок документа: заголовок, описание и содержимое по типу.
 * Обложки у блока нет (ТЗ «Разделы», п. 2.2) — она переехала на раздел,
 * поэтому в печати блока картинка не выводится.
 */
function PrintBlock({ block, index, answers }) {
  return (
    <section className={`print-block print-block--${block.type}`}>
      <header className="print-block__head">
        <h2 className="print-block__title">
          {index + 1}. {block.title}
        </h2>
        <span className="print-block__type">{getBlockTypeLabel(block.type)}</span>
      </header>

      {block.description && <p className="print-block__description">{block.description}</p>}

      {block.type === 'theory' && <PrintTheory block={block} />}
      {block.type === 'test' && <PrintTest block={block} answers={answers} />}
      {block.type === 'glossary' && <PrintGlossary block={block} />}
    </section>
  );
}

/** Панель управления: в печать не попадает (см. styles/print.css). */
function PrintToolbar({ course, courseId, loading, showAnswers, onAnswersChange, onPrint }) {
  return (
    <header className="print-toolbar">
      <Link className="btn btn--ghost btn--sm" to={`/course/${courseId}`}>
        <Icon name="arrowLeft" size={16} />
        К курсу
      </Link>

      <span className="print-toolbar__title">{course?.title ?? 'Печать курса'}</span>

      <label className="print-toolbar__answers">
        <input
          type="checkbox"
          checked={showAnswers}
          onChange={(event) => onAnswersChange(event.target.checked)}
        />
        Ответы теста
      </label>

      <div className="print-toolbar__spacer" />

      <Button size="sm" onClick={onPrint} disabled={!course || loading}>
        <Icon name="printer" size={16} />
        Печать / Сохранить в PDF
      </Button>
    </header>
  );
}

/**
 * Разделы печатного документа (ТЗ «Разделы», п. 7.2): раздел — заголовок группы
 * (название, при наличии — описание), под ним его блоки в порядке цепочки.
 * Номера блоков сквозные по курсу, поэтому считаются здесь же.
 * Старый ответ без `sections` печатается одним безымянным разделом — как раньше.
 */
function printSections(course) {
  const source = course.sections?.length
    ? course.sections
    : [{ id: 'course', title: '', description: '', blocks: course.blocks ?? [] }];

  let index = 0;

  return source
    .map((section) => ({
      id: section.id,
      title: section.title ?? '',
      description: section.description ?? '',
      blocks: (section.blocks ?? []).map((block) => ({ block, index: index++ })),
    }))
    // Пустой безымянный раздел — это старый курс без блоков: документа нет
    .filter((section) => section.blocks.length > 0 || section.title || section.description);
}

/** Содержание: по разделам, если они названы, иначе — плоский список блоков. */
function PrintToc({ sections }) {
  const grouped = sections.some((section) => section.title);

  if (!grouped) {
    const blocks = sections.flatMap((section) => section.blocks);

    return (
      <nav className="print-toc">
        <p className="print-toc__title">Содержание</p>
        <ol>
          {blocks.map(({ block }) => (
            <li key={block.id}>
              <span>{block.title}</span>
              <span className="print-toc__type">{getBlockTypeLabel(block.type)}</span>
            </li>
          ))}
        </ol>
      </nav>
    );
  }

  return (
    <nav className="print-toc">
      <p className="print-toc__title">Содержание</p>
      {sections.map((section) => (
        <div className="print-toc__group" key={section.id}>
          {section.title && <p className="print-toc__section">{section.title}</p>}
          {section.blocks.length > 0 && (
            <ol start={section.blocks[0].index + 1}>
              {section.blocks.map(({ block }) => (
                <li key={block.id}>
                  <span>{block.title}</span>
                  <span className="print-toc__type">{getBlockTypeLabel(block.type)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </nav>
  );
}

/** Документ целиком: шапка, содержание, разделы с блоками и подвал. */
function PrintDocument({ course, generatedAt, showAnswers }) {
  const sections = useMemo(() => printSections(course), [course]);
  const blocksCount = sections.reduce((total, section) => total + section.blocks.length, 0);
  // Разделы настоящие (из API); у старого ответа — один безымянный, его не считаем
  const sectionsCount = course.sections?.length ?? 0;

  return (
    <article className="print-doc">
      <header className="print-doc__head">
        <h1 className="print-doc__title">{course.title}</h1>
        {course.description && <p className="print-doc__description">{course.description}</p>}

        <p className="print-doc__meta">
          {sectionsCount > 0 && (
            <span>
              {sectionsCount} {pluralize(sectionsCount, ['раздел', 'раздела', 'разделов'])}
            </span>
          )}
          <span>
            {blocksCount} {pluralize(blocksCount, ['блок', 'блока', 'блоков'])}
          </span>
          {course.updatedAt && <span>Обновлён {formatDate(course.updatedAt)}</span>}
          {generatedAt && <span>Документ от {formatDate(generatedAt)}</span>}
        </p>
      </header>

      {blocksCount > 0 ? (
        <PrintToc sections={sections} />
      ) : (
        <p className="print-empty">В курсе пока нет блоков.</p>
      )}

      {sections.map((section) => (
        <section className="print-section" key={section.id}>
          {(section.title || section.description) && (
            <header className="print-section__head">
              {section.title && <h2 className="print-section__title">{section.title}</h2>}
              {section.description && <p className="print-section__description">{section.description}</p>}
            </header>
          )}

          {section.blocks.length === 0 ? (
            <p className="print-empty">В разделе пока нет блоков.</p>
          ) : (
            section.blocks.map(({ block, index }) => (
              <PrintBlock key={block.id} block={block} index={index} answers={showAnswers} />
            ))
          )}
        </section>
      ))}

      <footer className="print-doc__footer">
        Конструктор курсов
        {generatedAt ? ` · документ сформирован ${formatDate(generatedAt)}` : ''}
      </footer>
    </article>
  );
}

/**
 * Страница печати курса (Шаг 15). Открывается в новой вкладке из меню карточки
 * курса или кнопки на странице курса; с `?print=1` сразу вызывает диалог печати,
 * и браузер сохраняет документ в PDF (кириллица и картинки — его средствами).
 */
export default function PrintCoursePage() {
  const { courseId } = useParams();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const course = usePrintStore((state) => state.course);
  const generatedAt = usePrintStore((state) => state.generatedAt);
  const loading = usePrintStore((state) => state.loading);
  const loaded = usePrintStore((state) => state.loaded);
  const error = usePrintStore((state) => state.error);
  const notFound = usePrintStore((state) => state.notFound);
  const showAnswers = usePrintStore((state) => state.showAnswers);
  const setShowAnswers = usePrintStore((state) => state.setShowAnswers);
  const fetchPrintCourse = usePrintStore((state) => state.fetchPrintCourse);
  const reset = usePrintStore((state) => state.reset);

  const [searchParams] = useSearchParams();
  const autoPrint = searchParams.get('print') === '1';

  useEffect(() => {
    if (!isAuthenticated) return undefined;

    fetchPrintCourse(courseId);
    return () => reset();
  }, [courseId, isAuthenticated, fetchPrintCourse, reset]);

  useEffect(() => {
    if (!course) return undefined;

    const previous = document.title;
    document.title = `${course.title} — печать`;
    return () => {
      document.title = previous;
    };
  }, [course]);

  useEffect(() => {
    if (!autoPrint || !course) return undefined;

    const timer = setTimeout(() => window.print?.(), 500);
    return () => clearTimeout(timer);
  }, [autoPrint, course]);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: `/course/${courseId}/print` }} />;
  }

  const current = course?.id === courseId ? course : null;
  const missing = loaded && !current && !error && !loading;

  return (
    <div className="print-app">
      <PrintToolbar
        course={current}
        courseId={courseId}
        loading={loading}
        showAnswers={showAnswers}
        onAnswersChange={setShowAnswers}
        onPrint={() => window.print?.()}
      />

      {loading && !current && <p className="print-status">Готовим документ…</p>}

      {error && (
        <div className="print-status">
          <div className="alert alert--error" role="alert">
            <Icon name="alert" size={18} />
            <span className="alert__text">{error}</span>
            <Button variant="ghost" size="sm" onClick={() => fetchPrintCourse(courseId)}>
              Повторить
            </Button>
          </div>
        </div>
      )}

      {(notFound || missing) && (
        <div className="print-status empty-state empty-state--center">
          <Icon name="alert" size={32} />
          <p className="empty-state__title">Курс не найден</p>
          <p>Возможно, его удалили или ссылка устарела.</p>
          <Link to="/" className="btn btn--secondary btn--sm">
            <Icon name="arrowLeft" size={16} />
            К списку курсов
          </Link>
        </div>
      )}

      {current && (
        /* Печать (п. 5.1 ТЗ): лист белый, заливка печатается как выбрана —
           тёмная тема приложения её не затемняет; рамка (п. 5.2 ТЗ) тоже */
        <FillDarkContext.Provider value={false}>
          <BorderDarkContext.Provider value={false}>
            <PrintDocument course={current} generatedAt={generatedAt} showAnswers={showAnswers} />
          </BorderDarkContext.Provider>
        </FillDarkContext.Provider>
      )}
    </div>
  );
}

