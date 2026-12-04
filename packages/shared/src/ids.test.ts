import { newId } from './ids.js';

test('newId returns sortable 26-char ULIDs', () => {
  const a = newId(),
    b = newId();
  expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  expect(a < b).toBe(true);
});
