// The card fields of one board (cardFields.ts has the rules): read from the person's preferences
// and saved there at once. The board hands them to its cards through `CardFieldsContext`, so a
// card reads them without every card watching the preferences.
import { createContext, useContext, useMemo } from 'react';
import { usePreferences } from '../preferences.js';
import {
  cardFieldsOf,
  everyCardField,
  withBoardCardFields,
  type CardFields,
} from './cardFields.js';

export function useCardFields(boardId: string): {
  fields: CardFields;
  save: (fields: CardFields) => void;
} {
  const { preferences, update } = usePreferences();
  const hiddenByBoard = preferences.hiddenCardFieldsByBoard;
  // The same object until the choice changes, so the memoised cards are not drawn again.
  const fields = useMemo(() => cardFieldsOf(hiddenByBoard, boardId), [hiddenByBoard, boardId]);
  return {
    fields,
    save: (fields) =>
      update(
        { hiddenCardFieldsByBoard: withBoardCardFields(hiddenByBoard, boardId, fields) },
        { immediate: true },
      ),
  };
}

/** What the cards of the board on screen show; every field outside a board. */
export const CardFieldsContext = createContext<CardFields>(everyCardField(true));

export function useShownCardFields(): CardFields {
  return useContext(CardFieldsContext);
}
