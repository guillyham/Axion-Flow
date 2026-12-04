// "Personalizar cards" (board.dc.html): what a board's cards show besides the title. The panel
// says the choice is for "os cards deste quadro" and "Vale só para você", so it is kept per board
// in the person's preferences (`hiddenCardFieldsByBoard`, packages/shared/src/preferences.ts),
// which follow them to every browser and survive a reload. Only the hidden fields are stored: a
// board the person never customised shows every field.
import { CARD_FIELDS, type CardField } from '@rr/shared';

/** Each field, shown or not. */
export type CardFields = Record<CardField, boolean>;

/** Every field shown, or every field hidden. */
export function everyCardField(shown: boolean): CardFields {
  return Object.fromEntries(CARD_FIELDS.map((field) => [field, shown])) as CardFields;
}

/** The fields a board's cards show, from the fields hidden on that board. */
export function cardFieldsOf(
  hiddenByBoard: Readonly<Record<string, readonly CardField[]>>,
  boardId: string,
): CardFields {
  const hidden = hiddenByBoard[boardId] ?? [];
  const fields = everyCardField(true);
  for (const field of hidden) fields[field] = false;
  return fields;
}

/**
 * The hidden fields of every board, with this board's replaced by what `fields` hides. A board
 * that hides nothing leaves the record, so it only holds real choices.
 */
export function withBoardCardFields(
  hiddenByBoard: Readonly<Record<string, CardField[]>>,
  boardId: string,
  fields: CardFields,
): Record<string, CardField[]> {
  const others = { ...hiddenByBoard };
  delete others[boardId];
  const hidden = CARD_FIELDS.filter((field) => !fields[field]);
  if (hidden.length === 0) return others;
  return { ...others, [boardId]: hidden };
}
