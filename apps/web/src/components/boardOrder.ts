// The order of boards wherever they are listed: Quadros, the board switcher, and the Quadro pickers
// of the new-task form, Clonar and "Alterar etapa e quadro"; and the families of numbered boards a
// "Criar em outro quadro" rule can follow ("a sprint atual dos quadros Sprint"). Companies number their
// sprints ("Sprint 150", "Sprint 161"), and the one a person wants is almost always the newest,
// so among boards that share a name the highest number comes first. Different names stay A→Z.

type NamedBoard = { id: string; name: string };

/** Dictionary order that ignores case and accents ("especificação" sits between B and F). */
const byName = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** A number at the very end of a name, after the name it numbers: "Sprint 161" → 161. */
const trailingNumber = /^(.*?)\s*(\d+)$/;

/** The name without its trailing number, and that number (null when there is none). */
function splitNumber(name: string): { stem: string; number: number | null } {
  const found = trailingNumber.exec(name.trim());
  if (!found) return { stem: name.trim(), number: null };
  return { stem: found[1] ?? '', number: Number(found[2]) };
}

function compareBoards(a: NamedBoard, b: NamedBoard): number {
  const first = splitNumber(a.name);
  const second = splitNumber(b.name);
  const byStem = byName.compare(first.stem, second.stem);
  if (byStem !== 0) return byStem;
  // "Sprint" on its own goes before "Sprint 10".
  if (first.number !== second.number) {
    if (first.number === null) return -1;
    if (second.number === null) return 1;
    return second.number - first.number;
  }
  return a.id.localeCompare(b.id);
}

/** A sorted copy: names A→Z, and the highest number first among boards with the same name. */
export function newestNumberFirst<Board extends NamedBoard>(boards: readonly Board[]): Board[] {
  return [...boards].sort(compareBoards);
}

/**
 * The board with the highest trailing number of all ("Sprint 161" over "Release 9"), which "Novo
 * quadro" copies automations from by default: a new sprint usually follows the newest one. With
 * no numbered board, the first in list order; null with no boards at all.
 */
export function newestBoard<Board extends NamedBoard>(boards: readonly Board[]): Board | null {
  const sorted = newestNumberFirst(boards);
  let newest: Board | null = sorted[0] ?? null;
  let highest = -1;
  for (const board of sorted) {
    const { number } = splitNumber(board.name);
    if (number !== null && number > highest) {
      newest = board;
      highest = number;
    }
  }
  return newest;
}

/**
 * The names that number boards ("Sprint" for "Sprint 150" and "Sprint 161"), once each, A→Z. Names
 * that differ only in case or accents are one family, as the server compares them
 * (board-automation-target.ts); the first spelling met is kept.
 */
export function numberedNameStems(boards: readonly NamedBoard[]): string[] {
  const stems: string[] = [];
  for (const board of newestNumberFirst(boards)) {
    const { stem, number } = splitNumber(board.name);
    if (number === null || stem === '') continue;
    if (stems.some((known) => byName.compare(known, stem) === 0)) continue;
    stems.push(stem);
  }
  return stems;
}
