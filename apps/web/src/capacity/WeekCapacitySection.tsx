// A person's current week in their capacity dialog, shown when no sprint runs for them: the same
// occupancy ring and "O que já tem" as a sprint participant (owner, 2026-12-03), and Backlog tasks
// from any board they see that fit their free hours. The dialog's header names the week and its
// dates (CapacityDialog.tsx), so the section starts with the ring.
import type { WeekCapacityWithSuggestions } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { CapacitySuggestions } from './CapacitySuggestions.js';
import { PersonOccupancy } from './PersonOccupancy.js';

export function WeekCapacitySection({
  week,
  userId,
  userName,
}: {
  week: WeekCapacityWithSuggestions;
  userId: string;
  userName: string;
}) {
  const { t } = useTranslation();
  const heading = t('capacity.currentWeek');

  return (
    <section className="capacity-week" aria-label={heading}>
      <PersonOccupancy person={{ name: userName, ...week }} period="week" />
      <CapacitySuggestions person={{ userId, ...week }} period="week" />
    </section>
  );
}
