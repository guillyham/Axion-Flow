// What Configurações › Importar › Runrun.it lets a person choose, apart from the screen: the
// stages in groups a person understands, and their dependencies (`runrunitStageNeeds` in
// @rr/shared, the same rule the server checks). Switching a stage on switches on what it needs,
// unless an earlier run imported that already; the screen says what it added. A stage that a
// chosen one needs cannot be switched off while it is needed.
import { runrunitStageNeeds, runrunitStages, type RunrunitStage } from '@rr/shared';

/** The switches, in groups: who works, for whom, where, and the work itself. */
export const RUNRUNIT_GROUPS: readonly { key: string; stages: readonly RunrunitStage[] }[] = [
  { key: 'people', stages: ['users', 'teams'] },
  { key: 'clients', stages: ['clients', 'projects'] },
  { key: 'boards', stages: ['task-types', 'boards'] },
  { key: 'tasks', stages: ['tasks', 'time-worked', 'tags', 'task-details', 'comments'] },
  { key: 'files', stages: ['attachments', 'description-images'] },
];

/** How many records each stage brought in before; 0, null or absent: none. */
export type ImportedCounts = Partial<Record<RunrunitStage, number | null>>;

const isImported = (stage: RunrunitStage, imported: ImportedCounts) => (imported[stage] ?? 0) > 0;

const FILE_STAGES: readonly RunrunitStage[] = ['attachments', 'description-images'];

/**
 * The stages that start on. A first import brings everything, as `pnpm import:runrunit` does with
 * no --only. Once tasks came in, people work on them here, and the other stages would bring
 * Runrun.it's version over their changes: only the files start on (owner, 2026-12-15).
 */
export function startingStages(imported: ImportedCounts): RunrunitStage[] {
  return isImported('tasks', imported) ? [...FILE_STAGES] : [...runrunitStages];
}

/** `stages` in the order they run. */
const inRunOrder = (stages: Iterable<RunrunitStage>) => {
  const set = new Set(stages);
  return runrunitStages.filter((stage) => set.has(stage));
};

/** Every stage `stage` needs, directly or through another, that was not imported before. */
function missingNeeds(stage: RunrunitStage, imported: ImportedCounts): Set<RunrunitStage> {
  const missing = new Set<RunrunitStage>();
  const visit = (current: RunrunitStage) => {
    for (const need of runrunitStageNeeds[current]) {
      if (isImported(need, imported) || missing.has(need)) continue;
      missing.add(need);
      visit(need);
    }
  };
  visit(stage);
  return missing;
}

/**
 * The stages chosen after switching `stage` on or off, and the ones switched on with it because
 * it needs them (to tell the person).
 */
export function switchStage(
  chosen: readonly RunrunitStage[],
  stage: RunrunitStage,
  isOn: boolean,
  imported: ImportedCounts,
): { chosen: RunrunitStage[]; added: RunrunitStage[] } {
  if (!isOn) return { chosen: chosen.filter((other) => other !== stage), added: [] };
  const added = inRunOrder(missingNeeds(stage, imported)).filter((need) => !chosen.includes(need));
  return { chosen: inRunOrder([...chosen, stage, ...added]), added };
}

/** The chosen stages that need `stage`, while no earlier run imported it; in run order. */
export function neededBy(
  chosen: readonly RunrunitStage[],
  stage: RunrunitStage,
  imported: ImportedCounts,
): RunrunitStage[] {
  if (isImported(stage, imported)) return [];
  return inRunOrder(chosen).filter((other) => runrunitStageNeeds[other].includes(stage));
}

/** "Sprint 150..161, 576515" → the selectors, as `--boards` takes them (names have spaces). */
export function boardSelectorsOf(text: string): string[] {
  return text
    .split(',')
    .map((selector) => selector.trim())
    .filter((selector) => selector !== '');
}
