// "Criar em outro quadro" in words (d-quadro-outros.html): the line on each rule's card ("Entrar em
// Entregue → criar Implementação Web na sprint atual"), how it has been running ("12 vezes em 30
// dias · 2 sem estimativa"), the target of today ("Sprint 161 · 01/12 a 12/12"), Em resumo and the
// lines of a Simular result.
import {
  boardAutomationSkipReasons,
  type BoardAutomationPreviewResponse,
  type BoardAutomationSkipReason,
  type BoardAutomationStats,
  type BoardAutomationTargetBoard,
} from '@rr/shared';
import type { TFunction } from 'i18next';
import { formatDuration } from '../../task/duration.js';
import type { CrossBoardDraft } from './crossBoardDraft.js';

/** Names for the ids a rule holds; an id the person cannot name reads as "?". */
export type CrossBoardNames = {
  stage: (id: string) => string | undefined;
  type: (id: string) => string | undefined;
  board: (id: string) => string | undefined;
};

/** A piece of a Simular line; a warning (a missing estimate) shows in the warning colour. */
export type LinePart = { text: string; isWarning: boolean };

/** ✓ for what matches or would happen, – for what would not. */
export type SimulationLine = { mark: 'yes' | 'no'; parts: LinePart[] };

const plain = (text: string): LinePart[] => [{ text, isWarning: false }];

const named = (lookup: (id: string) => string | undefined, id: string | null) =>
  (id === null ? undefined : lookup(id)) ?? '…';

/** "2026-12-01" as "01/12". */
function dayAndMonth(day: string): string {
  const [, month, date] = day.split('-');
  return `${date}/${month}`;
}

/** The board a rule goes to, with its sprint days when it has both: "Sprint 161 · 01/12 a 12/12". */
export function targetText(board: BoardAutomationTargetBoard): string {
  if (board.sprintStartsOn === null || board.sprintEndsOn === null) return board.name;
  return `${board.name} · ${dayAndMonth(board.sprintStartsOn)} a ${dayAndMonth(board.sprintEndsOn)}`;
}

function triggerText(t: TFunction, draft: CrossBoardDraft, names: CrossBoardNames): string {
  const stage = named(names.stage, draft.triggerStageId);
  if (draft.taskTypeId === null) return t('crossBoardAutomations.card.trigger', { stage });
  return t('crossBoardAutomations.card.triggerOfType', {
    stage,
    type: named(names.type, draft.taskTypeId),
  });
}

/** The card's line under the rule's name. */
export function cardLine(t: TFunction, draft: CrossBoardDraft, names: CrossBoardNames): string {
  const trigger = triggerText(t, draft, names);
  const type = named(names.type, draft.createdTypeId);
  if (draft.targetMode === 'current_sprint') {
    return t('crossBoardAutomations.card.sprint', { trigger, type });
  }
  return t('crossBoardAutomations.card.board', {
    trigger,
    type,
    board: named(names.board, draft.targetBoardId),
  });
}

/** Em resumo, in two halves the builder sets after "Quando" and "então". */
export function summaryParts(
  t: TFunction,
  draft: CrossBoardDraft,
  names: CrossBoardNames,
  targetToday: BoardAutomationTargetBoard | null,
): { when: string; then: string } {
  const stage = named(names.stage, draft.triggerStageId);
  const when =
    draft.taskTypeId === null
      ? t('crossBoardAutomations.summary.trigger', { stage })
      : t('crossBoardAutomations.summary.triggerOfType', {
          stage,
          type: named(names.type, draft.taskTypeId),
        });
  return {
    when,
    then: t('crossBoardAutomations.summary.create', {
      type: named(names.type, draft.createdTypeId),
      where: whereText(t, draft, names, targetToday),
    }),
  };
}

function whereText(
  t: TFunction,
  draft: CrossBoardDraft,
  names: CrossBoardNames,
  targetToday: BoardAutomationTargetBoard | null,
): string {
  if (draft.targetMode === 'fixed_board') {
    return t('crossBoardAutomations.summary.whereBoard', {
      board: named(names.board, draft.targetBoardId),
    });
  }
  if (targetToday !== null) {
    return t('crossBoardAutomations.summary.whereSprintToday', { board: targetToday.name });
  }
  return t('crossBoardAutomations.summary.whereSprint', { stem: draft.targetNameStem ?? '…' });
}

function isSkipReason(reason: string): reason is BoardAutomationSkipReason {
  return (boardAutomationSkipReasons as readonly string[]).includes(reason);
}

/** Why a run created nothing. A reason this screen does not know yet reads as a failure. */
export function skipReasonText(t: TFunction, reason: string): string {
  const known = isSkipReason(reason) ? reason : 'failed';
  return t(`crossBoardAutomations.skipReasons.${known}`);
}

export type RunLine = {
  text: string;
  /** "2 sem estimativa": runs that created a task without some planned hours. */
  missing: string | null;
  /** Runs that created nothing, with the latest reason. */
  problem: { text: string; detail: string } | null;
};

export function runLine(t: TFunction, isEnabled: boolean, stats: BoardAutomationStats): RunLine {
  return {
    text: runCountText(t, isEnabled, stats),
    missing:
      stats.missingEstimatesLast30Days === 0
        ? null
        : t('crossBoardAutomations.runs.missing', { count: stats.missingEstimatesLast30Days }),
    problem: problemText(t, stats),
  };
}

function runCountText(t: TFunction, isEnabled: boolean, stats: BoardAutomationStats): string {
  if (!isEnabled) return t('crossBoardAutomations.runs.off');
  if (stats.runsLast30Days === 0 && stats.lastProblem === null) {
    return t('crossBoardAutomations.runs.new');
  }
  return t('crossBoardAutomations.runs.count', { count: stats.runsLast30Days });
}

function problemText(t: TFunction, stats: BoardAutomationStats): RunLine['problem'] {
  if (stats.problemsLast30Days === 0) return null;
  const text = t('crossBoardAutomations.runs.problems', { count: stats.problemsLast30Days });
  const last = stats.lastProblem;
  if (!last) return { text, detail: text };
  const reason = skipReasonText(t, last.reason);
  const detail =
    last.taskNumber === null
      ? t('crossBoardAutomations.runs.lastProblem', { reason })
      : t('crossBoardAutomations.runs.lastProblemOnTask', { reason, number: last.taskNumber });
  return { text, detail };
}

/** What Simular found for one task: the conditions, the task it would create, its follow-ups. */
export function simulationLines(
  t: TFunction,
  preview: BoardAutomationPreviewResponse,
): SimulationLine[] {
  const task = preview.task;
  if (task === null) return [];
  if (!task.conditionsMatch) {
    return [{ mark: 'no', parts: plain(t('crossBoardAutomations.simulate.conditionsDoNotMatch')) }];
  }
  const lines: SimulationLine[] = [
    { mark: 'yes', parts: plain(t('crossBoardAutomations.simulate.conditionsMatch')) },
  ];
  if (!task.wouldCreate) {
    const reason = skipReasonText(t, task.reason ?? 'failed');
    lines.push({
      mark: 'no',
      parts: plain(t('crossBoardAutomations.simulate.wouldNotCreate', { reason })),
    });
    return lines;
  }
  const [created, ...followups] = preview.rows;
  lines.push(createdLine(t, preview, task.title, created?.estimateMinutes ?? null));
  if (followups.length > 0) lines.push(followupsLine(t, followups));
  return lines;
}

function createdLine(
  t: TFunction,
  preview: BoardAutomationPreviewResponse,
  title: string,
  minutes: number | null,
): SimulationLine {
  const values = {
    title,
    board: preview.target?.name ?? '…',
    stage: preview.targetStageName ?? '…',
  };
  if (minutes === null) {
    return {
      mark: 'yes',
      parts: plain(t('crossBoardAutomations.simulate.wouldCreateNoEstimate', values)),
    };
  }
  return {
    mark: 'yes',
    parts: plain(
      t('crossBoardAutomations.simulate.wouldCreate', {
        ...values,
        hours: formatDuration(minutes),
      }),
    ),
  };
}

/**
 * "Seguintes: Revisar o código 1h, Testar funcionalidade sem estimativa: falta no Planejamento.",
 * each row in the target board's order, a missing one in the warning colour as the mock shows.
 */
function followupsLine(t: TFunction, rows: BoardAutomationPreviewResponse['rows']): SimulationLine {
  const parts: LinePart[] = [
    { text: t('crossBoardAutomations.simulate.followups'), isWarning: false },
  ];
  rows.forEach((row, index) => {
    if (index > 0) parts.push({ text: ', ', isWarning: false });
    if (row.estimateMinutes === null) {
      const text = t('crossBoardAutomations.simulate.followupMissing', { type: row.typeName });
      parts.push({ text, isWarning: true });
      return;
    }
    const hours = formatDuration(row.estimateMinutes);
    const text = t('crossBoardAutomations.simulate.followupHours', { type: row.typeName, hours });
    parts.push({ text, isWarning: false });
  });
  parts.push({ text: '.', isWarning: false });
  return { mark: 'yes', parts };
}
