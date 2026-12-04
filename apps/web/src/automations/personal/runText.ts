// How a personal automation has been running, in words: the line under each card ("34 vezes em
// 30 dias · 1 não pôde agir") and the lines of a Simular result ("✓ As condições batem.").
// Skip reasons come from the run log (plan 2026-12-03 batch 1, "Run log" and "Simular").
import {
  personalAutomationSkipReasons,
  type PersonalAutomationSimulateResponse,
  type PersonalAutomationSkipReason,
  type PersonalAutomationStats,
} from '@rr/shared';
import type { TFunction } from 'i18next';

export type RunLine = {
  text: string;
  /** The runs that could not act, with the latest reason; null when every run acted. */
  problem: { text: string; detail: string } | null;
};

/** ✓ for what matches or would change, – for what would not. */
export type SimulationLine = { mark: 'yes' | 'no'; text: string };

function isSkipReason(reason: string): reason is PersonalAutomationSkipReason {
  return (personalAutomationSkipReasons as readonly string[]).includes(reason);
}

/** Why an action did not act. A reason this screen does not know yet reads as a failure. */
export function skipReasonText(t: TFunction, reason: string): string {
  const known = isSkipReason(reason) ? reason : 'failed';
  return t(`personalAutomations.skipReasons.${known}`);
}

function runCountText(t: TFunction, isEnabled: boolean, stats: PersonalAutomationStats): string {
  if (!isEnabled) return t('personalAutomations.runs.off');
  if (stats.runsLast30Days === 0 && stats.lastRanAt === null) {
    return t('personalAutomations.runs.new');
  }
  return t('personalAutomations.runs.count', { count: stats.runsLast30Days });
}

function problemText(t: TFunction, stats: PersonalAutomationStats): RunLine['problem'] {
  if (stats.problemsLast30Days === 0) return null;
  const text = t('personalAutomations.runs.problems', { count: stats.problemsLast30Days });
  const last = stats.lastProblem;
  if (!last) return { text, detail: text };
  const reason = skipReasonText(t, last.reason);
  const detail =
    last.taskNumber === null
      ? t('personalAutomations.runs.lastProblem', { reason })
      : t('personalAutomations.runs.lastProblemOnTask', { reason, number: last.taskNumber });
  return { text, detail };
}

export function runLine(t: TFunction, isEnabled: boolean, stats: PersonalAutomationStats): RunLine {
  return { text: runCountText(t, isEnabled, stats), problem: problemText(t, stats) };
}

/** The result of Simular, a line for the conditions and then one per action, in order. */
export function simulationLines(
  t: TFunction,
  result: PersonalAutomationSimulateResponse,
): SimulationLine[] {
  if (!result.conditionsMatch) {
    return [{ mark: 'no', text: t('personalAutomations.simulate.conditionsDoNotMatch') }];
  }
  const lines: SimulationLine[] = [
    { mark: 'yes', text: t('personalAutomations.simulate.conditionsMatch') },
  ];
  for (const action of [...result.actions].sort((a, b) => a.position - b.position)) {
    const name = t(`personalAutomations.actions.kinds.${action.kind}`);
    if (action.outcome === 'would_change') {
      lines.push({
        mark: 'yes',
        text: t('personalAutomations.simulate.wouldChange', { action: name }),
      });
    } else if (action.outcome === 'no_change') {
      lines.push({
        mark: 'no',
        text: t('personalAutomations.simulate.noChange', { action: name }),
      });
    } else {
      const reason = skipReasonText(t, action.reason ?? 'failed');
      lines.push({
        mark: 'no',
        text: t('personalAutomations.simulate.skipped', { action: name, reason }),
      });
    }
  }
  return lines;
}
