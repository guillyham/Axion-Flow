// One cached board read for picker badges. Already-assigned work is not charged a second time.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { boardQuery, boardCapacityQuery } from '../queries.js';
import { capacityHours } from './CapacityDialog.js';
export function AssigneeCapacity({
  boardId,
  userId,
  estimateMinutes,
  alreadyAssigned = false,
}: {
  boardId: string | null;
  userId: string;
  estimateMinutes?: number | null;
  alreadyAssigned?: boolean;
}) {
  const { t } = useTranslation();
  const board = useQuery({ ...boardQuery(boardId ?? ''), enabled: !!boardId });
  const capacity = useQuery({
    ...boardCapacityQuery(boardId ?? ''),
    enabled: !!boardId && board.data?.isSprint === true,
  });
  if (!board.data?.isSprint || !capacity.data) return null;
  const person = capacity.data.participants.find((person) => person.userId === userId);
  if (!person) return <small>{t('capacity.notParticipant')}</small>;
  const availableForTask = person.freeMinutes + (alreadyAssigned ? (estimateMinutes ?? 0) : 0);
  const excess = estimateMinutes == null ? 0 : Math.max(0, estimateMinutes - availableForTask);
  const exceeds = excess > 0;
  return (
    <small className={exceeds || person.freeMinutes < 0 ? 'capacity-exceeded' : ''}>
      {t('capacity.personFree', { hours: capacityHours(person.freeMinutes) })}
      {exceeds ? ` · ${t('capacity.exceedsBy', { hours: capacityHours(excess) })}` : ''}
    </small>
  );
}
