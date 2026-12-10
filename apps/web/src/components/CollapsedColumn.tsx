// A done column (Entregue) collapsed into a narrow strip: an open arrow, the count and the name
// written downwards (spec §27, done-closed.html). Clicking it opens the column. It still takes a
// dropped card, so a task can be delivered by dragging it onto the strip. Until the board's counts
// come, a placeholder stands for its count (BoardSkeleton.tsx), never a 0.
import { useDroppable } from '@dnd-kit/core';
import type { StageResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { columnDropId } from '../board/dnd.js';
import { ChevronRight } from './icons.js';

export function CollapsedColumn({
  stage,
  count,
  onOpen,
}: {
  stage: StageResponse;
  /** Null while the board's counts have not come. */
  count: number | null;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({ id: columnDropId(stage.id) });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={isOver ? 'collapsed-column collapsed-column--over' : 'collapsed-column'}
      aria-label={
        count === null
          ? t('column.openCounting', { stage: stage.name })
          : t('column.open', { stage: stage.name, count })
      }
      title={t('column.openTitle', { stage: stage.name })}
      aria-expanded="false"
      onClick={onOpen}
    >
      <span className="collapsed-column__arrow" aria-hidden="true">
        <ChevronRight />
      </span>
      <span className="collapsed-column__count" aria-hidden="true">
        {count === null ? <span className="skeleton skeleton--count" /> : count}
      </span>
      <span className="collapsed-column__name" aria-hidden="true">
        {stage.name}
      </span>
      <span className="collapsed-column__state" aria-hidden="true">
        {t('column.collapsed')}
      </span>
    </button>
  );
}
