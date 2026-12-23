import prisma from '../config/prisma.js';
import { normalizeBorder } from '../utils/border.js';
import { BLOCK_LIMITS, loadBlockOfType, textField } from '../utils/blocks.js';
import { normalizeContentBody } from '../utils/contentBody.js';
import { ARCHIVE_LIMITS } from '../utils/courseArchive.js';
import { normalizeFill } from '../utils/fill.js';
import { relatedUpdates } from '../utils/glossary.js';
import { getNextOrder, reorderItems, validateOrder } from '../utils/order.js';
import { docToText, normalizeDoc } from '../utils/tiptap.js';

const TERM_SELECT = {
  id: true,
  blockId: true,
  sectionId: true,
  term: true,
  titleDoc: true,
  titleFill: true,
  titleBorder: true,
  border: true,
  definition: true,
  related: true,
  order: true,
};

const DEFAULT_SECTION_TITLE = 'Раздел 1';

const notFound = (res) => res.status(404).json({ message: 'Термин не найден' });

const validationError = (res, field, message) =>
  res.status(400).json({ message: 'Ошибка валидации', errors: { [field]: message } });

/** Термин для клиента: старые записи без related отдаём пустым списком. */
const toTerm = (term) => ({ ...term, related: Array.isArray(term.related) ? term.related : [] });

/**
 * Заголовок термина: форматированный titleDoc (Tiptap) важнее простого term —
 * простой текст выводим из документа для списка, поиска и ссылок (как у
 * карточки памятки). Возвращает { ok: true, term, titleDoc } | { ok: false, message }.
 */
function readTitle(item) {
  if (item?.titleDoc !== undefined && item.titleDoc !== null) {
    const parsed = normalizeDoc(item.titleDoc);
    if (!parsed.ok) return { ok: false, message: `термин: ${parsed.message}` };

    const plain = docToText(parsed.doc).slice(0, BLOCK_LIMITS.term);
    if (!plain) return { ok: false, message: 'термин не может быть пустым' };

    return { ok: true, term: plain, titleDoc: parsed.doc };
  }

  const term = textField(item?.term, BLOCK_LIMITS.term);
  if (!term) return { ok: false, message: 'термин не может быть пустым' };

  return { ok: true, term, titleDoc: null };
}

/** Список id связанных терминов из запроса: без повторов и пустых значений. */
function readRelatedIds(raw) {
  if (!Array.isArray(raw)) return [];

  const ids = [];
  for (const value of raw) {
    const id = textField(value);
    if (id && !ids.includes(id)) ids.push(id);
    if (ids.length >= BLOCK_LIMITS.relatedTerms) break;
  }

  return ids;
}

/**
 * Оставляет только существующие термины этого же блока (и не сам термин):
 * связанный id мог устареть после удаления, битая ссылка не должна ломать запрос.
 */
async function existingRelated(blockId, ids, selfId = null) {
  const wanted = ids.filter((id) => id !== selfId);
  if (wanted.length === 0) return [];

  const found = await prisma.glossaryTerm.findMany({
    where: { blockId, id: { in: wanted } },
    select: { id: true },
  });
  const known = new Set(found.map((term) => term.id));

  return wanted.filter((id) => known.has(id));
}

/**
 * Термин из строки запроса/CSV.
 * Возвращает { ok: true, term, titleDoc, definition, related } | { ok: false, message }.
 *
 * definition — тело карточки (все типы контента); старое Tiptap-определение
 * принимается и превращается в тело из одного текстового фрагмента.
 */
function normalizeTerm(item) {
  const title = readTitle(item);
  if (!title.ok) return title;

  const definition = normalizeContentBody(item?.definition);
  if (!definition.ok) return { ok: false, message: `определение: ${definition.message}` };

  return {
    ok: true,
    term: title.term,
    titleDoc: title.titleDoc,
    definition: definition.body,
    related: readRelatedIds(item?.related),
  };
}

/**
 * Раздел для нового термина: явный sectionId (должен принадлежать блоку) либо
 * первый раздел блока. Если разделов ещё нет — создаётся «Раздел 1», чтобы
 * старый вызов POST /api/terms без sectionId продолжал работать.
 */
async function resolveSectionId(res, blockId, rawSectionId) {
  const sectionId = textField(rawSectionId);

  if (sectionId) {
    const section = await prisma.glossarySection.findFirst({
      where: { id: sectionId, blockId },
      select: { id: true },
    });

    if (!section) {
      validationError(res, 'sectionId', 'Раздел не найден в этом блоке');
      return null;
    }

    return section.id;
  }

  const first = await prisma.glossarySection.findFirst({
    where: { blockId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (first) return first.id;

  const order = await getNextOrder(prisma.glossarySection, { blockId });
  const created = await prisma.glossarySection.create({
    data: { blockId, title: DEFAULT_SECTION_TITLE, order },
    select: { id: true },
  });

  return created.id;
}

/** GET /api/terms?blockId= — термины глоссария (раздел, порядок редактора, related) */
export async function listTerms(req, res) {
  const blockId = String(req.query.blockId ?? '').trim();
  const block = await loadBlockOfType(res, blockId, 'glossary');
  if (!block) return undefined;

  const terms = await prisma.glossaryTerm.findMany({
    where: { blockId },
    orderBy: [{ sectionId: 'asc' }, { order: 'asc' }, { term: 'asc' }],
    select: TERM_SELECT,
  });

  return res.json({ terms: terms.map(toTerm) });
}

/** POST /api/terms  body: { blockId, sectionId?, term?, titleDoc?, definition, related? } */
export async function createTerm(req, res) {
  const block = await loadBlockOfType(res, req.body.blockId, 'glossary');
  if (!block) return undefined;

  const normalized = normalizeTerm(req.body);
  if (!normalized.ok) return validationError(res, 'term', normalized.message);

  const sectionId = await resolveSectionId(res, block.id, req.body.sectionId);
  if (!sectionId) return undefined;

  const related = await existingRelated(block.id, normalized.related);
  const order = await getNextOrder(prisma.glossaryTerm, { sectionId });

  const term = await prisma.glossaryTerm.create({
    data: {
      blockId: block.id,
      sectionId,
      term: normalized.term,
      titleDoc: normalized.titleDoc,
      titleFill: req.body.titleFill === undefined ? null : normalizeFill(req.body.titleFill),
      titleBorder: req.body.titleBorder === undefined ? null : normalizeBorder(req.body.titleBorder),
      border: req.body.border === undefined ? null : normalizeBorder(req.body.border),
      definition: normalized.definition,
      related,
      order,
    },
    select: TERM_SELECT,
  });

  res.locals.audit = { entityId: term.id };
  return res.status(201).json({ term: toTerm(term) });
}

/**
 * POST /api/terms/bulk  body: { blockId, sectionId?, terms: [{ term, definition }] }
 * Импорт CSV одной транзакцией: либо все строки, либо ни одной. Строки встают
 * в конец раздела в порядке файла.
 */
export async function importTerms(req, res) {
  const block = await loadBlockOfType(res, req.body.blockId, 'glossary');
  if (!block) return undefined;

  const rows = Array.isArray(req.body.terms) ? req.body.terms : [];

  if (rows.length === 0) {
    return validationError(res, 'terms', 'Список терминов пуст');
  }

  if (rows.length > BLOCK_LIMITS.importRows) {
    return validationError(
      res,
      'terms',
      `За один раз можно импортировать не более ${BLOCK_LIMITS.importRows} строк`,
    );
  }

  const normalized = [];
  for (const [index, row] of rows.entries()) {
    const result = normalizeTerm(row);
    if (!result.ok) {
      return validationError(res, 'terms', `Строка ${index + 1}: ${result.message}`);
    }
    normalized.push(result);
  }

  const sectionId = await resolveSectionId(res, block.id, req.body.sectionId);
  if (!sectionId) return undefined;

  // Связанные термины из CSV ссылаются на id, которые уже есть в блоке:
  // строки этого же импорта ещё не созданы, поэтому их id отбрасываем.
  const allowedRelated = new Set(
    await existingRelated(block.id, [...new Set(normalized.flatMap((item) => item.related))]),
  );
  const baseOrder = await getNextOrder(prisma.glossaryTerm, { sectionId });

  const created = await prisma.$transaction(
    normalized.map((item, index) =>
      prisma.glossaryTerm.create({
        data: {
          blockId: block.id,
          sectionId,
          term: item.term,
          titleDoc: item.titleDoc,
          definition: item.definition,
          related: item.related.filter((id) => allowedRelated.has(id)),
          order: baseOrder + index,
        },
        select: TERM_SELECT,
      }),
    ),
  );

  res.locals.audit = { entityId: null };
  return res.status(201).json({ created: created.length, terms: created.map(toTerm) });
}

/** PUT /api/terms/:id  body: { term?, titleDoc?, definition?, related?, sectionId? } */
export async function updateTerm(req, res) {
  const existing = await prisma.glossaryTerm.findUnique({
    where: { id: req.params.id },
    select: { id: true, blockId: true, sectionId: true },
  });

  if (!existing) return notFound(res);

  const data = {};

  if (req.body.titleDoc !== undefined && req.body.titleDoc !== null) {
    // Форматированный заголовок важнее обычного term: простой текст выводим
    // из документа, чтобы список терминов, поиск и ссылки видели одно и то же.
    const title = readTitle({ titleDoc: req.body.titleDoc });
    if (!title.ok) return validationError(res, 'term', title.message);
    data.term = title.term;
    data.titleDoc = title.titleDoc;
  } else if (req.body.term !== undefined) {
    const title = readTitle({ term: req.body.term });
    if (!title.ok) return validationError(res, 'term', title.message);
    data.term = title.term;
    // Клиент без titleDoc присылает только текст — старый форматированный
    // заголовок больше не должен перекрывать новое значение.
    data.titleDoc = null;
  }

  // Заливка заголовка термина (ТЗ «Заливка», подзадача 9): та же нормализация,
  // что у data.fill фрагмента.
  if (req.body.titleFill !== undefined) {
    data.titleFill = normalizeFill(req.body.titleFill);
  }

  // Рамка заголовка и определения термина (ТЗ «Рамка», подзадача 9): та же
  // нормализация, что у data.border фрагмента.
  if (req.body.titleBorder !== undefined) {
    data.titleBorder = normalizeBorder(req.body.titleBorder);
  }

  if (req.body.border !== undefined) {
    data.border = normalizeBorder(req.body.border);
  }

  if (req.body.definition !== undefined) {
    const definition = normalizeContentBody(req.body.definition);
    if (!definition.ok) {
      return validationError(res, 'definition', `определение: ${definition.message}`);
    }
    data.definition = definition.body;
  }

  if (req.body.related !== undefined) {
    data.related = await existingRelated(
      existing.blockId,
      readRelatedIds(req.body.related),
      existing.id,
    );
  }

  if (req.body.sectionId !== undefined) {
    const sectionId = textField(req.body.sectionId);
    if (!sectionId) return validationError(res, 'sectionId', 'Раздел: обязательное поле');

    const section = await prisma.glossarySection.findFirst({
      where: { id: sectionId, blockId: existing.blockId },
      select: { id: true },
    });
    if (!section) return validationError(res, 'sectionId', 'Раздел не найден в этом блоке');

    if (sectionId !== existing.sectionId) {
      data.sectionId = sectionId;
      // В новом разделе термин встаёт в конец списка.
      data.order = await getNextOrder(prisma.glossaryTerm, { sectionId });
    }
  }

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ message: 'Нет полей для обновления' });
  }

  try {
    const term = await prisma.glossaryTerm.update({
      where: { id: existing.id },
      data,
      select: TERM_SELECT,
    });

    res.locals.audit = { entityId: term.id };
    return res.json({ term: toTerm(term) });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }
}

/**
 * POST /api/terms/:id/duplicate — копия термина сразу после оригинала в том же
 * разделе: term, titleDoc, заливка и рамка (titleFill, titleBorder, border),
 * definition, related и sectionId. Файлы в определении не дублируются. Лимит
 * тот же, что у импорта архива (5000 терминов в блоке).
 */
export async function duplicateTerm(req, res) {
  const existing = await prisma.glossaryTerm.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      blockId: true,
      sectionId: true,
      term: true,
      titleDoc: true,
      titleFill: true,
      titleBorder: true,
      border: true,
      definition: true,
      related: true,
      order: true,
    },
  });

  if (!existing) return notFound(res);

  const termCount = await prisma.glossaryTerm.count({ where: { blockId: existing.blockId } });

  if (termCount + 1 > ARCHIVE_LIMITS.terms) {
    return res.status(400).json({ message: `В блоке не может быть больше ${ARCHIVE_LIMITS.terms} терминов` });
  }

  const term = await prisma.$transaction(async (tx) => {
    // Освобождаем место после оригинала, чтобы копия встала следом.
    await tx.glossaryTerm.updateMany({
      where: { sectionId: existing.sectionId, order: { gt: existing.order } },
      data: { order: { increment: 1 } },
    });

    return tx.glossaryTerm.create({
      data: {
        blockId: existing.blockId,
        sectionId: existing.sectionId,
        term: existing.term,
        titleDoc: existing.titleDoc ?? null,
        titleFill: existing.titleFill ?? null,
        titleBorder: existing.titleBorder ?? null,
        border: existing.border ?? null,
        definition: existing.definition,
        related: Array.isArray(existing.related) ? existing.related : [],
        order: existing.order + 1,
      },
      select: TERM_SELECT,
    });
  });

  res.locals.audit = { entityId: term.id };
  return res.status(201).json({ term: toTerm(term) });
}

/** DELETE /api/terms/:id — связанные термины блока теряют ссылку на удалённый */
export async function deleteTerm(req, res) {
  const existing = await prisma.glossaryTerm.findUnique({
    where: { id: req.params.id },
    select: { id: true, blockId: true },
  });

  if (!existing) return notFound(res);

  const updates = await relatedUpdates(existing.blockId, [existing.id]);

  try {
    await prisma.$transaction([
      ...updates.map((item) =>
        prisma.glossaryTerm.update({ where: { id: item.id }, data: { related: item.related } }),
      ),
      prisma.glossaryTerm.delete({ where: { id: existing.id } }),
    ]);
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }

  res.locals.audit = { entityId: existing.id };
  return res.json({ ok: true, id: existing.id });
}

/** PUT /api/terms/reorder  body: { blockId, sectionId?, orderedIds } */
export async function reorderTerms(req, res) {
  const block = await loadBlockOfType(res, req.body.blockId, 'glossary');
  if (!block) return undefined;

  const sectionId = textField(req.body.sectionId);

  if (sectionId) {
    const section = await prisma.glossarySection.findFirst({
      where: { id: sectionId, blockId: block.id },
      select: { id: true },
    });

    if (!section) return validationError(res, 'sectionId', 'Раздел не найден в этом блоке');
  }

  const where = sectionId ? { blockId: block.id, sectionId } : { blockId: block.id };
  const terms = await prisma.glossaryTerm.findMany({ where, select: { id: true } });
  const knownIds = new Set(terms.map((term) => term.id));
  const unknownIds = req.body.orderedIds.filter((id) => !knownIds.has(id));

  if (unknownIds.length > 0) {
    return res.status(400).json({
      message: sectionId
        ? 'Термины не принадлежат этому разделу'
        : 'Термины не принадлежат этому блоку',
      unknownIds,
    });
  }

  const orderError = validateOrder(req.body.orderedIds, knownIds, 'терминов');
  if (orderError) return res.status(400).json(orderError);

  await reorderItems(prisma.glossaryTerm, req.body.orderedIds);

  const updated = await prisma.glossaryTerm.findMany({
    where,
    orderBy: [{ order: 'asc' }, { term: 'asc' }],
    select: TERM_SELECT,
  });

  res.locals.audit = { entityId: null };
  return res.json({ terms: updated.map(toTerm) });
}
