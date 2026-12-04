// A person's week as the person editor edits it (PersonEditor.tsx): starting from the saved
// one, shown as one line (quickWeek.ts) when it is one and as the seven-day table otherwise. The
// line keeps its own state, so a time half typed does not turn its working days into days off.
// Someone not saved yet (Nova pessoa) starts from the default week, as the server would give them.
import { defaultWorkSchedule, type WorkScheduleResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { workScheduleQuery } from '../queries.js';
import {
  draftsFromQuickWeek,
  quickWeekOf,
  quickWeekProblems,
  type QuickWeek,
} from './quickWeek.js';
import { draftsFrom, readWeek, sameWeek, type WorkDayDraft } from './workSchedule.js';

export type WeekEdit = { kind: 'line'; line: QuickWeek } | { kind: 'days'; drafts: WorkDayDraft[] };

/** Not "still the default" for someone new: the week shown is the one they will get. */
const NEW_PERSON_WEEK: Pick<WorkScheduleResponse, 'days' | 'isDefault'> = {
  days: defaultWorkSchedule(),
  isDefault: false,
};

/** The week as one line when it is one, else as its seven days. */
function startingEdit(drafts: WorkDayDraft[]): WeekEdit {
  const line = quickWeekOf(drafts);
  if (line !== null) return { kind: 'line', line };
  return { kind: 'days', drafts };
}

function draftsOf(edit: WeekEdit): WorkDayDraft[] {
  if (edit.kind === 'line') return draftsFromQuickWeek(edit.line);
  return edit.drafts;
}

/**
 * `edit` is null while the saved week loads. `changedDays` is the week to save when it differs
 * from the saved one and has no problems; null otherwise.
 */
export function useWeekDraft(userId: string | null) {
  const query = useQuery({ ...workScheduleQuery(userId ?? ''), enabled: userId !== null });
  const saved = userId === null ? NEW_PERSON_WEEK : query.data;
  const [edited, setEdited] = useState<WeekEdit | null>(null);
  const savedDrafts = saved ? draftsFrom(saved.days) : null;
  const edit = edited ?? (savedDrafts === null ? null : startingEdit(savedDrafts));
  const drafts = edit === null ? null : draftsOf(edit);
  const days = drafts === null ? null : readWeek(drafts).days;
  const lineProblems = edit?.kind === 'line' ? quickWeekProblems(edit.line) : [];
  const hasProblems = (drafts !== null && days === null) || lineProblems.length > 0;
  const isChanged =
    edited !== null && days !== null && saved !== undefined && !sameWeek(days, saved.days);

  return {
    edit,
    drafts,
    isDefault: saved?.isDefault ?? false,
    hasProblems,
    lineProblems,
    changedDays: isChanged && !hasProblems ? days : null,
    setLine: (line: QuickWeek) => setEdited({ kind: 'line', line }),
    setDrafts: (next: WorkDayDraft[]) => setEdited({ kind: 'days', drafts: next }),
  };
}

export type WeekDraft = ReturnType<typeof useWeekDraft>;
