// Regression: "Personalizar cards" was kept in the page's memory, for every board at once, and lost
// on reload. It is now kept per board in the person's preferences.
import { describe, expect, test } from 'vitest';
import { cardFieldsOf, everyCardField, withBoardCardFields } from './cardFields.js';

describe('the card fields of a board', () => {
  test('a board nobody customised shows every field', () => {
    expect(cardFieldsOf({}, 'sprint-161')).toEqual(everyCardField(true));
  });

  test('a board shows every field but the ones hidden on it', () => {
    const fields = cardFieldsOf({ 'sprint-161': ['project', 'tags'] }, 'sprint-161');
    expect(fields.project).toBe(false);
    expect(fields.tags).toBe(false);
    expect(fields.type).toBe(true);
  });

  test('hiding on one board leaves the other boards as they were', () => {
    const fields = { ...everyCardField(true), project: false };
    const byBoard = withBoardCardFields({ 'sprint-150': ['play'] }, 'sprint-161', fields);
    expect(byBoard).toEqual({ 'sprint-150': ['play'], 'sprint-161': ['project'] });
    expect(cardFieldsOf(byBoard, 'sprint-150').project).toBe(true);
  });

  test('showing every field again takes the board out of the record', () => {
    const byBoard = withBoardCardFields(
      { 'sprint-161': ['project'] },
      'sprint-161',
      everyCardField(true),
    );
    expect(byBoard).toEqual({});
  });
});
