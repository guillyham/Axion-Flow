// "Entregue em 03/12/26 16:02" on the task screen: when a delivered task entered its delivery
// stage, to the minute (owner, 2026-12-09: Runrun.it's "Data de entrega" of task 64222 showed only
// on the board card). The same moment the board's done columns show (board/doneColumns.ts); for an
// imported task it is Runrun.it's close date. A task still open, or dropped in Abortada, has none.
import type { StageResponse, TaskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { deliveredAt } from '../board/doneColumns.js';
import { shortDateTime } from '../time/dateText.js';
import { SummaryRow } from './SummaryRow.js';

export function TaskDeliveredAt({
  task,
  stages,
}: {
  task: TaskResponse;
  stages: readonly StageResponse[];
}) {
  const { t } = useTranslation();
  const delivered = deliveredAt(task, stages);
  if (delivered === null) return null;
  return (
    <SummaryRow label={t('taskScreen.delivered')}>
      <time className="task-summary__delivered" dateTime={delivered}>
        {shortDateTime(delivered)}
      </time>
    </SummaryRow>
  );
}
