import prisma from '../config/prisma.js';
import {
  CARD_LIMITS,
  CONTENT_SELECT,
  CONTENT_TYPES,
  CONTENT_WIDTHS,
  CURRENT_DATA_VERSION,
  countSlideCards,
  duplicateCardData,
  duplicateNestedFragment,
  flattenSlideCards,
  normalizeContentData,
} from '../utils/content.js';
import { getNextOrder, reorderItems, validateOrder } from '../utils/order.js';

const THEORY_ONLY = 'Контент доступен только в блоке «Теория»';

/** Приписка к названию скопированной карточки (п. 4 ТЗ «Дублирование фрагментов»). */
const COPY_TITLE_SUFFIX = ' (копия)';

const notFound = (res, message = 'Фрагмент контента не найден') => res.status(404).json({ message });

/**
 * Лимит карточек на слайд (п. 2, 7 ТЗ «Карточка»): 20, считая вложенные.
 * contents — как будет выглядеть слайд после сохранения. Возвращает тело 400
 * с полем errors или null, если лимит не превышен.
 */
function cardsLimitError(contents) {
  if (countSlideCards(contents) <= CARD_LIMITS.perSlide) return null;

  return {
    message: 'Ошибка валидации',
    errors: { cards: `Слайд: не более ${CARD_LIMITS.perSlide} карточек, считая вложенные` },
  };
}

/** Фрагменты слайда без лишних полей — для подсчёта карточек. */
const slideContents = (slideId, select = { type: true, data: true }) =>
  prisma.theoryContent.findMany({ where: { slideId }, select });

/** Слайд + проверка, что его блок — «Теория». */
async function loadSlide(res, slideId) {
  if (!slideId) {
    res.status(400).json({ message: 'Параметр slideId обязателен' });
    return null;
  }

  const slide = await prisma.theorySlide.findUnique({
    where: { id: slideId },
    select: { id: true, blockId: true, block: { select: { type: true } } },
  });

  if (!slide) {
    res.status(404).json({ message: 'Слайд не найден' });
    return null;
  }

  if (slide.block.type !== 'theory') {
    res.status(400).json({ message: THEORY_ONLY });
    return null;
  }

  return slide;
}

/** GET /api/contents?slideId= — контент слайда по order (с dataVersion) */
export async function listContents(req, res) {
  const slideId = String(req.query.slideId ?? '').trim();
  const slide = await loadSlide(res, slideId);
  if (!slide) return undefined;

  const contents = await prisma.theoryContent.findMany({
    where: { slideId },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: CONTENT_SELECT,
  });

  return res.json({ contents, dataVersion: CURRENT_DATA_VERSION });
}

/** GET /api/contents/:id */
export async function getContent(req, res) {
  const content = await prisma.theoryContent.findUnique({
    where: { id: req.params.id },
    select: { ...CONTENT_SELECT, slide: { select: { block: { select: { type: true } } } } },
  });

  if (!content) return notFound(res);
  if (content.slide.block.type !== 'theory') return res.status(400).json({ message: THEORY_ONLY });

  const { slide, ...rest } = content;
  return res.json({ content: rest });
}


/** POST /api/contents — dataVersion ставит сервер, клиент его не присылает */
export async function createContent(req, res) {
  const { slideId, type, data, width } = req.body;

  if (!CONTENT_TYPES.includes(type)) {
    return res.status(400).json({
      message: 'Ошибка валидации',
      errors: { type: `Тип: допустимые значения — ${CONTENT_TYPES.join(', ')}` },
    });
  }

  const slide = await loadSlide(res, slideId);
  if (!slide) return undefined;

  if (width !== undefined && !CONTENT_WIDTHS.includes(width)) {
    return res.status(400).json({
      message: 'Ошибка валидации',
      errors: { width: `Ширина: допустимые значения — ${CONTENT_WIDTHS.join(', ')}` },
    });
  }

  if (req.body.dataVersion !== undefined) {
    return res.status(400).json({ message: 'dataVersion задаётся сервером' });
  }

  const normalized = normalizeContentData(type, data);
  if (!normalized.ok) {
    return res.status(400).json({ message: 'Ошибка валидации', errors: { data: normalized.message } });
  }

  // Новая карточка добавляет на слайд себя и свои подкарточки (п. 2, 7 ТЗ)
  if (type === 'card') {
    const rows = await slideContents(slideId);
    const limitError = cardsLimitError([...rows, { type, data: normalized.data }]);
    if (limitError) return res.status(400).json(limitError);
  }

  const order = await getNextOrder(prisma.theoryContent, { slideId });

  const content = await prisma.theoryContent.create({
    data: {
      slideId,
      type,
      data: normalized.data,
      dataVersion: CURRENT_DATA_VERSION,
      width: width ?? 100,
      order,
    },
    select: CONTENT_SELECT,
  });

  res.locals.audit = { entityId: content.id };
  return res.status(201).json({ content });
}

/** Фрагменты слайда в порядке показа — для ответа после дублирования. */
const orderedSlideContents = (client, slideId) =>
  client.theoryContent.findMany({
    where: { slideId },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: CONTENT_SELECT,
  });

/**
 * Копия фрагмента слайда (п. 2, 6 ТЗ «Дублирование фрагментов»): одна
 * транзакция — остальные фрагменты слайда сдвигаются на 1, копия встаёт со
 * следующим order после оригинала. Карточка копируется целиком (п. 3–4):
 * вложенные фрагменты получают новые id, collapsed — false, к названию
 * дописывается « (копия)».
 */
async function duplicateSlideContent(res, existing) {
  const isCard = existing.type === 'card';
  const data = isCard ? duplicateCardData(existing.data, { suffix: COPY_TITLE_SUFFIX }) : existing.data;

  // Копия карточки добавляет на слайд себя и свои подкарточки (п. 7 ТЗ)
  if (isCard) {
    const rows = await slideContents(existing.slideId);
    const limitError = cardsLimitError([...rows, { type: existing.type, data }]);
    if (limitError) return res.status(400).json(limitError);
  }

  const [content, contents] = await prisma.$transaction(async (tx) => {
    await tx.theoryContent.updateMany({
      where: { slideId: existing.slideId, order: { gt: existing.order } },
      data: { order: { increment: 1 } },
    });

    const created = await tx.theoryContent.create({
      data: {
        slideId: existing.slideId,
        type: existing.type,
        data,
        dataVersion: CURRENT_DATA_VERSION,
        width: existing.width,
        order: existing.order + 1,
      },
      select: CONTENT_SELECT,
    });

    return [created, await orderedSlideContents(tx, existing.slideId)];
  });

  res.locals.audit = { entityId: content.id };
  return res.status(201).json({ content, contents, cards: flattenSlideCards(contents) });
}

/**
 * Копия вложенного фрагмента или подкарточки (п. 2, 6 ТЗ): копия встаёт в
 * data.contents сразу после оригинала, карточка сохраняется целиком. Лимиты
 * (п. 7): 50 фрагментов в карточке и 20 карточек на слайд — 400, копия не
 * создаётся.
 */
async function duplicateNestedContent(res, card, fragmentId) {
  if (card.type !== 'card') {
    return res.status(400).json({ message: 'Вложенных фрагментов нет — фрагмент не карточка' });
  }

  const result = duplicateNestedFragment(card.data?.contents, fragmentId);

  if (result.limit) {
    return res.status(400).json({
      message: 'Ошибка валидации',
      errors: { contents: `Карточка: не более ${CARD_LIMITS.contents} фрагментов` },
    });
  }

  if (!result.copy) return notFound(res, 'Фрагмент внутри карточки не найден');

  const data = { ...card.data, contents: result.contents };

  // Копия подкарточки добавляет на слайд ещё одну карточку (п. 7 ТЗ)
  if (result.copy.type === 'card') {
    const rows = await slideContents(card.slideId, { id: true, type: true, data: true });
    const next = rows.map((row) => (row.id === card.id ? { type: row.type, data } : row));
    const limitError = cardsLimitError(next);
    if (limitError) return res.status(400).json(limitError);
  }

  const normalized = normalizeContentData('card', data);
  if (!normalized.ok) {
    return res.status(400).json({ message: 'Ошибка валидации', errors: { data: normalized.message } });
  }

  const updated = await prisma.theoryContent.update({
    where: { id: card.id },
    data: { data: normalized.data },
    select: CONTENT_SELECT,
  });

  const contents = await orderedSlideContents(prisma, card.slideId);

  res.locals.audit = { entityId: updated.id };
  return res.status(201).json({ content: result.copy, contents, cards: flattenSlideCards(contents) });
}

/**
 * POST /api/contents/:id/duplicate — копия фрагмента сразу после оригинала
 * (ТЗ «Дублирование фрагментов и карточек», п. 6). :id — фрагмент слайда
 * (в том числе карточка); id вложенного фрагмента или подкарточки приходит в
 * теле как fragmentId. Ответ 201: новый фрагмент (content), фрагменты слайда по
 * порядку (contents) и его карточки (cards) — клиент берёт порядок из ответа
 * (п. 8). Аудит — Content / create.
 */
export async function duplicateContent(req, res) {
  const existing = await prisma.theoryContent.findUnique({
    where: { id: req.params.id },
    select: { ...CONTENT_SELECT, slide: { select: { block: { select: { type: true } } } } },
  });

  if (!existing) return notFound(res);
  if (existing.slide.block.type !== 'theory') return res.status(400).json({ message: THEORY_ONLY });

  const fragmentId = typeof req.body?.fragmentId === 'string' ? req.body.fragmentId.trim() : '';
  if (fragmentId) return duplicateNestedContent(res, existing, fragmentId);

  return duplicateSlideContent(res, existing);
}

/** PUT /api/contents/:id — data (для не-текста мержим с текущей), width */
export async function updateContent(req, res) {
  const existing = await prisma.theoryContent.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      slideId: true,
      type: true,
      data: true,
      slide: { select: { block: { select: { type: true } } } },
    },
  });

  if (!existing) return notFound(res);
  if (existing.slide.block.type !== 'theory') return res.status(400).json({ message: THEORY_ONLY });

  if (req.body.dataVersion !== undefined) {
    return res.status(400).json({ message: 'dataVersion задаётся сервером' });
  }

  const patch = {};

  if (req.body.data !== undefined) {
    const isTiptap = existing.type === 'text' || existing.type === 'important';
    const base = isTiptap ? undefined : existing.data ?? {};

    const normalized = normalizeContentData(
      existing.type,
      base ? { ...base, ...(req.body.data ?? {}) } : req.body.data,
    );

    if (!normalized.ok) {
      return res.status(400).json({ message: 'Ошибка валидации', errors: { data: normalized.message } });
    }

    patch.data = normalized.data;
  }

  // Правка карточки может добавить подкарточки: считаем слайд целиком с новыми
  // data (п. 2, 7 ТЗ «Карточка») — не больше 20 карточек, включая вложенные
  if (existing.type === 'card' && patch.data !== undefined) {
    const rows = await slideContents(existing.slideId, { id: true, type: true, data: true });
    const next = rows.map((row) => (row.id === existing.id ? { type: row.type, data: patch.data } : row));
    const limitError = cardsLimitError(next);
    if (limitError) return res.status(400).json(limitError);
  }

  if (req.body.width !== undefined) {
    if (!CONTENT_WIDTHS.includes(req.body.width)) {
      return res.status(400).json({
        message: 'Ошибка валидации',
        errors: { width: `Ширина: допустимые значения — ${CONTENT_WIDTHS.join(', ')}` },
      });
    }
    patch.width = req.body.width;
  }

  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ message: 'Нет полей для обновления' });
  }

  const content = await prisma.theoryContent.update({
    where: { id: req.params.id },
    data: patch,
    select: CONTENT_SELECT,
  });

  res.locals.audit = { entityId: content.id };
  return res.json({ content });
}

/** DELETE /api/contents/:id — комментарии удаляются каскадом */
export async function deleteContent(req, res) {
  try {
    await prisma.theoryContent.delete({ where: { id: req.params.id } });
  } catch (error) {
    if (error.code === 'P2025') return notFound(res);
    throw error;
  }

  res.locals.audit = { entityId: req.params.id };
  return res.json({ ok: true, id: req.params.id });
}

/** PUT /api/contents/reorder  body: { slideId, orderedIds } */
export async function reorderContents(req, res) {
  const { slideId, orderedIds } = req.body;
  const slide = await loadSlide(res, slideId);
  if (!slide) return undefined;

  const contents = await prisma.theoryContent.findMany({ where: { slideId }, select: { id: true } });
  const knownIds = new Set(contents.map((content) => content.id));
  const unknownIds = orderedIds.filter((id) => !knownIds.has(id));

  if (unknownIds.length > 0) {
    return res.status(400).json({ message: 'Контент не принадлежит этому слайду', unknownIds });
  }

  const orderError = validateOrder(orderedIds, knownIds, 'элементов контента');
  if (orderError) return res.status(400).json(orderError);

  await reorderItems(prisma.theoryContent, orderedIds);

  const updated = await prisma.theoryContent.findMany({
    where: { slideId },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: CONTENT_SELECT,
  });

  res.locals.audit = { entityId: null };
  return res.json({ contents: updated });
}

