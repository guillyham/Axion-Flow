// Equipes asks for its people first and for their capacity and tasks apart (2026-12-09: the
// whole screen used to wait on the slowest count). A part is still coming, failed, or has each
// person's piece; a row asks it for its person's piece and shows a placeholder while it comes.

export type OverviewPart<Piece> =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; byPerson: ReadonlyMap<string, Piece> };

export type PersonPiece<Piece> =
  { state: 'loading' } | { state: 'failed' } | { state: 'ready'; value: Piece };

/** A part from its query: each person's piece once it has arrived, by user id. */
export function overviewPart<Person extends { userId: string }, Piece>(
  query: { data?: { people: Person[] } | undefined; isError: boolean },
  pieceOf: (person: Person) => Piece,
): OverviewPart<Piece> {
  if (query.data) {
    return {
      state: 'ready',
      byPerson: new Map(query.data.people.map((person) => [person.userId, pieceOf(person)])),
    };
  }
  return query.isError ? { state: 'failed' } : { state: 'loading' };
}

/**
 * One person's piece of a part. Someone the part does not list yet (they joined the team between
 * the two answers) waits like the rest: the live refresh that told the screen asks again.
 */
export function pieceFor<Piece>(part: OverviewPart<Piece>, userId: string): PersonPiece<Piece> {
  if (part.state !== 'ready') return part;
  if (!part.byPerson.has(userId)) return { state: 'loading' };
  return { state: 'ready', value: part.byPerson.get(userId)! };
}

/** Every person's piece, or the part's state when any of them has not arrived. */
export function piecesFor<Piece>(
  part: OverviewPart<Piece>,
  userIds: readonly string[],
): PersonPiece<Piece[]> {
  const values: Piece[] = [];
  for (const userId of userIds) {
    const piece = pieceFor(part, userId);
    if (piece.state !== 'ready') return piece;
    values.push(piece.value);
  }
  return { state: 'ready', value: values };
}
