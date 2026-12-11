// One planned step's hours in Tarefas encadeadas (owner's combined design, 2026-12-03): the app's
// hours box (time/HoursField.tsx), HH:MM as every estimate, saved on its own when the box is left
// or Enter is pressed. Before the merge it lived in the Planejamento section.
import { PLANNED_ESTIMATE_MINUTES_MAX } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { HoursField } from '../time/HoursField.js';
import { formatHoursInput, parseHoursInput } from '../time/hoursInput.js';
import type { PlanningRow } from './planningRows.js';

/** The hours typed, in minutes: as every hours box reads them, up to the most a row takes. */
function parsePlannedHours(text: string): number | null | 'invalid' {
  const minutes = parseHoursInput(text);
  if (typeof minutes === 'number' && minutes > PLANNED_ESTIMATE_MINUTES_MAX) return 'invalid';
  return minutes;
}

/**
 * One row's hours in the app's hours box (time/HoursField.tsx), HH:MM as every estimate: "0030"
 * shows "00:30" as it is typed. Saved when the box is left or Enter is pressed; empty clears the
 * row. What cannot be read is said once the box is left, and never saved.
 */
export function PlannedHours({ taskNumber, row }: { taskNumber: number; row: PlanningRow }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const saved = row.estimateMinutes === null ? '' : formatHoursInput(row.estimateMinutes);
  const [text, setText] = useState<string | null>(null);
  const [wasLeft, setWasLeft] = useState(false);
  const shown = text ?? saved;
  const parsed = parsePlannedHours(shown);
  const isInvalid = wasLeft && parsed === 'invalid';
  const save = useMutation({
    mutationFn: (minutes: number | null) => api.setPlannedEstimate(taskNumber, row.typeId, minutes),
    onSuccess: (planning) => {
      ownWrites.rememberPlanningSaved(taskNumber);
      client.setQueryData(keys.taskPlanning(taskNumber), planning);
      setText(null);
    },
  });

  const commit = () => {
    setWasLeft(true);
    if (text === null || parsed === 'invalid') return;
    if (parsed === row.estimateMinutes) {
      setText(null);
      return;
    }
    save.mutate(parsed);
  };

  return (
    <>
      <HoursField
        className="input planning__hours"
        aria-label={t('planning.hoursOf', { type: row.typeName })}
        aria-invalid={isInvalid || undefined}
        data-unsaved={parsed === 'invalid' || save.isError}
        title={isInvalid ? t('planning.invalid') : undefined}
        data-missing={row.estimateMinutes === null && text === null ? '' : undefined}
        placeholder={t('planning.placeholder')}
        value={shown}
        disabled={save.isPending}
        onValueChange={(next) => {
          setWasLeft(false);
          setText(next);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
          if (event.key === 'Escape') {
            setWasLeft(false);
            setText(null);
          }
        }}
      />
      {(isInvalid || save.isError) && (
        <span className="planning__error" role="alert">
          {save.isError ? save.error.message : t('planning.invalid')}
        </span>
      )}
    </>
  );
}

/** A step's hours as locked text: once the rule has created its task, or for whoever may not edit. */
export function PlannedHoursText({
  minutes,
  isOngoing = false,
}: {
  minutes: number | null;
  isOngoing?: boolean;
}) {
  if (isOngoing) return <OngoingText />;
  return (
    <span className="planning__hours-text">
      {minutes === null ? '—' : formatHoursInput(minutes)}
    </span>
  );
}

/** "contínua" where a Contínua step's hours would be (owner, 2026-12-10): it has none. */
export function OngoingText({ typeName }: { typeName?: string }) {
  const { t } = useTranslation();
  return (
    <span
      className="chain__ongoing"
      title={typeName === undefined ? undefined : t('chain.ongoingOf', { type: typeName })}
    >
      {t('chain.ongoingShort')}
    </span>
  );
}
