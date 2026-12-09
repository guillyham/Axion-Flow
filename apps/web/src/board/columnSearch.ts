// "Buscar em <coluna>" (board.dc.html): each column filters its own cards as the person types.
// Every word must appear in the task's number or title; case and accents are ignored, so
// "analise" finds "Análise".
import { matchesEveryWord, type TaskCardResponse } from '@rr/shared';

export function matchingTasks(
  tasks: readonly TaskCardResponse[],
  query: string,
): readonly TaskCardResponse[] {
  if (query.trim() === '') return tasks;
  return tasks.filter((task) => matchesEveryWord(`#${task.number} ${task.title}`, query));
}
