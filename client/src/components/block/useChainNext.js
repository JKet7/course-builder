import { useEffect, useMemo } from 'react';
import { useBlockStore } from '../../store/blockStore.js';
import { useSectionStore } from '../../store/sectionStore.js';
import { courseChain, nextInChain } from '../../utils/chain.js';

/**
 * Следующий блок цепочки курса в режиме чтения (ТЗ «Разделы», п. 4.1–4.2).
 *
 * Возвращает { next, courseId } — или null, пока цепочка не собрана: в правке
 * (enabled = false) перехода по цепочке нет вовсе, а в чтении списки курса
 * могут быть ещё не загружены (например, пришли по прямой ссылке на блок).
 * next = null — блок последний в курсе: кнопка цепочки становится «К курсу».
 *
 * Цепочка — разделы курса по порядку и блоки внутри них по порядку, поэтому
 * нужны оба списка: блоки лежат в blockStore, разделы — в sectionStore.
 */
export default function useChainNext(block, enabled = true) {
  const courseId = block?.courseId ?? block?.course?.id ?? null;
  const blockId = block?.id ?? null;

  const blocks = useBlockStore((state) => state.blocks);
  const blocksCourseId = useBlockStore((state) => state.courseId);
  const fetchBlocks = useBlockStore((state) => state.fetchBlocks);

  const sections = useSectionStore((state) => state.sections);
  const sectionsCourseId = useSectionStore((state) => state.courseId);
  const fetchSections = useSectionStore((state) => state.fetchSections);

  useEffect(() => {
    if (!enabled || !courseId) return;
    if (blocksCourseId !== courseId) fetchBlocks(courseId);
    if (sectionsCourseId !== courseId) fetchSections(courseId);
  }, [enabled, courseId, blocksCourseId, sectionsCourseId, fetchBlocks, fetchSections]);

  const ready =
    enabled && Boolean(courseId) && blocksCourseId === courseId && sectionsCourseId === courseId;

  const chain = useMemo(() => (ready ? courseChain(sections, blocks) : []), [ready, sections, blocks]);

  return useMemo(() => {
    if (!ready) return null;
    return { next: nextInChain(chain, blockId), courseId };
  }, [ready, chain, blockId, courseId]);
}
