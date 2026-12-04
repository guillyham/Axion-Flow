// @vitest-environment happy-dom
// Show the changed passages, with additions and removals, without repeating the document.
import { descriptionChanges, descriptionText, focusedTextDiff } from './conflictDiff.js';

test('leaves unchanged paragraphs and unchanged list items out of the comparison', () => {
  const before =
    '<h2>Information</h2><p>Unchanged introduction</p><ul><li>clientId</li><li>old-value</li><li>Unchanged item</li></ul><p>Unchanged footer</p>';
  const after = before.replace('old-value', 'new-value');
  const changes = descriptionChanges(before, after);
  expect(changes).toHaveLength(1);
  expect(changes[0]!.before).toContain('old-value');
  expect(changes[0]!.after).toContain('new-value');
  expect(JSON.stringify(changes)).not.toContain('Unchanged');
});

test('highlights only changed words and short surrounding context', () => {
  const context = 'unrelated '.repeat(100);
  const diff = focusedTextDiff(`${context}old-value${context}`, `${context}new-value${context}`);
  expect(
    diff
      .filter((part) => part.kind === 'removed')
      .map((part) => part.text)
      .join(''),
  ).toBe('old');
  expect(
    diff
      .filter((part) => part.kind === 'added')
      .map((part) => part.text)
      .join(''),
  ).toBe('new');
  expect(diff.map((part) => part.text).join('').length).toBeLessThan(160);
});

test('keeps formatting, link and image changes even when the visible words stay the same', () => {
  expect(descriptionChanges('<p>Hello</p>', '<p><strong>Hello</strong></p>')).toHaveLength(1);
  expect(
    descriptionChanges('<p><a href="/old">Link</a></p>', '<p><a href="/new">Link</a></p>'),
  ).toHaveLength(1);
  expect(
    descriptionChanges(
      '<p><img src="/api/old" width="200"></p>',
      '<p><img src="/api/old" width="300"></p>',
    ),
  ).toHaveLength(1);
  expect(descriptionChanges('<p>Same</p>', '<p>Same</p>')).toEqual([]);
});

test('separates distant edits and handles a large replacement without an unbounded diff matrix', () => {
  const changes = descriptionChanges(
    '<p>old A</p><p>Same middle</p><p>old B</p>',
    '<p>new A</p><p>Same middle</p><p>new B</p>',
  );
  expect(changes).toHaveLength(2);
  expect(JSON.stringify(changes)).not.toContain('Same middle');
  expect(
    focusedTextDiff('a '.repeat(2000), 'b '.repeat(2000)).some((part) => part.kind === 'added'),
  ).toBe(true);
});

test('keeps paragraph and line boundaries in the changed excerpts', () => {
  expect(descriptionText('<p>First</p><p>Second<br>Third</p>')).toBe('First\nSecond\nThird');
});
