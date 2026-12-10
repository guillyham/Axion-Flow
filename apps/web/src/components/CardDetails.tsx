// The parts of a card and a Backlog row past the basics (l-dark.html, blk-dark.html): the tag
// chips with their "+N", the checklist and comment counts, the ⚠ alert badge, the lines under
// the title ("Pausou sozinha: …", "Não pode sair daqui: …") and a row's "4h estimadas".
// Tags and comments are real (TaskCardResponse.tags, .commentCount); the rest comes from
// pending/board.ts, empty until it has a backend: ☑ 0/0, no alerts, no estimate. A count that is
// zero is left out: "☑ 0/0" and "💬 0" only add noise to a card.
import type { TaskCardResponse, TaskTagResponse } from '@rr/shared';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortHours } from '../time/durationText.js';
import { taskAlerts, taskAutoPauseReason, taskChecklist } from '../pending/board.js';
import { taskEstimateSeconds } from '../time/timeTotals.js';
import { Checklist, CommentBubble, Lock, Tag, WarningSmall } from './icons.js';

/** How many tags a card shows before "+N". */
const MAX_TAGS = 2;

/** A tag in its colour (tinted like the type chip), or the grey pill when it has none. */
export function tagStyle(tag: Pick<TaskTagResponse, 'color'>): CSSProperties | undefined {
  return tag.color ? ({ '--tag-color': tag.color } as CSSProperties) : undefined;
}

export function TagChips({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const shown = task.tags.slice(0, MAX_TAGS);
  const hidden = task.tags.slice(MAX_TAGS);
  return (
    <>
      {shown.map((tag) => (
        <span
          key={tag.id}
          className={tag.color ? 'tag-chip tag-chip--coloured' : 'tag-chip'}
          style={tagStyle(tag)}
          title={t('card.tag', { name: tag.name })}
        >
          <Tag />
          <span className="tag-chip__name">{tag.name}</span>
        </span>
      ))}
      {hidden.length > 0 && (
        <span
          className="tag-chip tag-chip--more"
          title={t('card.moreTags', {
            count: hidden.length,
            names: hidden.map((tag) => tag.name).join(', '),
          })}
        >
          +{hidden.length}
        </span>
      )}
    </>
  );
}

/** ☑ 1/3 and 💬 4; each only when it is more than zero. */
export function CardCounts({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const checklist = taskChecklist(task);
  const hasChecklist = checklist.total > 0;
  const hasComments = task.commentCount > 0;
  if (!hasChecklist && !hasComments) return null;
  const checklistLabel = t('card.checklist', checklist);
  const commentsLabel = t('card.comments', { count: task.commentCount });
  return (
    <span className="card-counts">
      {hasChecklist && (
        <span className="card-counts__item" title={checklistLabel}>
          <Checklist />
          <span aria-hidden="true">
            {checklist.done}/{checklist.total}
          </span>
          <span className="visually-hidden">{checklistLabel}</span>
        </span>
      )}
      {hasComments && (
        <span className="card-counts__item" title={commentsLabel}>
          <CommentBubble />
          <span aria-hidden="true">{task.commentCount}</span>
          <span className="visually-hidden">{commentsLabel}</span>
        </span>
      )}
    </span>
  );
}

/** ⚠ N next to the date: the rules holding the task, listed in its name. */
export function AlertBadge({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const alerts = taskAlerts(task);
  if (alerts.length === 0) return null;
  const list = alerts.map((alert) => alert.message).join('; ');
  const label = t('card.alerts', { count: alerts.length, list });
  return (
    <span className="alert-badge" role="img" aria-label={label} title={list}>
      <WarningSmall />
      {alerts.length}
    </span>
  );
}

/** The lines under a card's chips: why its timer stopped, and what keeps it in its column. */
export function CardNotes({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const pausedBecause = taskAutoPauseReason(task);
  const alerts = taskAlerts(task);
  if (pausedBecause === null && alerts.length === 0) return null;
  return (
    <>
      {pausedBecause !== null && (
        <p className="card-note card-note--paused">
          {t('card.autoPaused', { reason: pausedBecause })}
        </p>
      )}
      {alerts.map((alert) => (
        <p key={alert.id} className="card-note card-note--blocked">
          <Lock />
          {t('card.blocked', { reason: alert.message })}
        </p>
      ))}
    </>
  );
}

/** A Backlog row's "4h estimadas" (nothing while the task has no estimate). */
export function EstimateLine({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const estimateSeconds = taskEstimateSeconds(task);
  if (estimateSeconds === null) return null;
  return <span>{t('card.estimated', { hours: formatShortHours(estimateSeconds) })}</span>;
}
