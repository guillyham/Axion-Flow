// Sprint pools, a person's sprints or current week. Assign through the existing versioned task command, never a balance write.
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { boardCapacityQuery, boardQuery, userCapacityQuery } from '../queries.js';
import { useModal } from '../components/useModal.js';
import './capacity.css';
import { SprintCapacity } from './SprintCapacity.js';
import { Close } from '../components/icons.js';
import { CapacityHint } from './CapacityHint.js';
import { SprintCapacityPlaceholder } from './CapacityPlaceholders.js';
import { capacityDate } from './format.js';
import { WeekCapacitySection } from './WeekCapacitySection.js';
export { capacityHours } from './format.js';

export function CapacityDialog({
  boardId,
  userId,
  userName,
  onClose,
}: {
  boardId?: string;
  userId?: string;
  /** The person, for the week's labels when no sprint runs for them. */
  userName?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const heading = useId();
  const board = useQuery({ ...boardCapacityQuery(boardId ?? ''), enabled: !!boardId });
  const user = useQuery({ ...userCapacityQuery(userId ?? ''), enabled: !!userId });
  const query = boardId ? board : user;
  const sprints = boardId ? (board.data ? [board.data] : []) : (user.data?.sprints ?? []);
  // The board the dialog opened from is already loaded: its sprint names the header at once,
  // while the capacity is still being worked out (staleTime keeps this from asking again).
  const boardDetail = useQuery({
    ...boardQuery(boardId ?? ''),
    enabled: !!boardId && board.isPending,
    staleTime: Infinity,
  });
  const loadingSprint =
    board.isPending && boardDetail.data?.isSprint
      ? {
          name: boardDetail.data.name,
          startsOn: boardDetail.data.sprintStartsOn,
          endsOn: boardDetail.data.sprintEndsOn,
        }
      : undefined;
  const singleSprint = sprints.length === 1 ? sprints[0] : loadingSprint;
  // With no sprint the dialog shows the person's week, named with its dates in the header.
  const week = sprints.length === 0 ? (user.data?.week ?? undefined) : undefined;
  return (
    <dialog
      ref={modal.ref}
      onCancel={modal.onCancel}
      className="modal capacity-dialog"
      aria-labelledby={heading}
    >
      <div className="modal__header">
        <div className="capacity-dialog__heading">
          <h2 id={heading} className="modal__title">
            {t('capacity.title')}
          </h2>
          {singleSprint && (
            <div className="capacity-period capacity-dialog__period">
              <span className="capacity-dialog__period-name">{singleSprint.name}</span>
              <span>
                <time dateTime={singleSprint.startsOn ?? undefined}>
                  {capacityDate(singleSprint.startsOn)}
                </time>
                <span aria-hidden="true"> — </span>
                <time dateTime={singleSprint.endsOn ?? undefined}>
                  {capacityDate(singleSprint.endsOn)}
                </time>
              </span>
            </div>
          )}
          {week && (
            <div className="capacity-period capacity-dialog__period">
              <span className="capacity-dialog__period-name">{t('capacity.currentWeek')}</span>
              <CapacityHint label={t('capacity.currentWeek')} text={t('capacity.columnHint')} />
              <span>
                <time dateTime={week.startsOn}>{capacityDate(week.startsOn)}</time>
                <span aria-hidden="true"> — </span>
                <time dateTime={week.endsOn}>{capacityDate(week.endsOn)}</time>
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={t('dialog.close')}
          autoFocus
          onClick={onClose}
        >
          <Close />
        </button>
      </div>
      <div className="modal__body">
        {query.isPending ? (
          boardId ? (
            <SprintCapacityPlaceholder />
          ) : (
            <LoadingPlaceholder />
          )
        ) : query.isError ? (
          <p role="alert" className="error-text">
            {t('app.error')}
          </p>
        ) : (
          <>
            {week && <WeekCapacitySection week={week} userId={userId!} userName={userName ?? ''} />}
            {sprints.length === 0 && !user.data?.week && (
              <div>
                <p>{t('capacity.noSprint')}</p>
                <CapacityHint label={t('capacity.title')} text={t('capacity.noSprintHint')} />
              </div>
            )}
            {sprints.map((sprint) => (
              <SprintCapacity
                key={sprint.boardId}
                sprint={sprint}
                userId={userId}
                showHeading={sprints.length > 1}
              />
            ))}
          </>
        )}
      </div>
    </dialog>
  );
}
