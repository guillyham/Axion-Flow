// Where a task goes when its Quadro is changed from the task screen's summary. The API moves a task
// to a stage of the other board (the bulk "Alterar etapa e quadro" move, spec §27), so the screen
// has to name one. Sprint boards repeat the same columns, so the task keeps its column by name;
// when the new board has no such column it starts over where a new task would: its Backlog, or
// its first open column when the Backlog was removed (entryStage.ts).
import type { StageResponse } from '@rr/shared';
import { entryStageId } from '../board/entryStage.js';

type NamedStage = Pick<StageResponse, 'id' | 'name' | 'isFixed' | 'timeBehaviour'>;

/** Same name, ignoring case and accents ("Revisão" and "REVISAO"). */
const sameName = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** The id of the stage on the new board for a task now in `currentStageName`; null without stages. */
export function stageOnNewBoard(
  currentStageName: string,
  stages: readonly NamedStage[],
): string | null {
  const namesake = stages.find((stage) => sameName.compare(stage.name, currentStageName) === 0);
  if (namesake) return namesake.id;
  return entryStageId(stages);
}
