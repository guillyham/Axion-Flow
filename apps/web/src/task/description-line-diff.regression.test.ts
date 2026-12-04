// @vitest-environment happy-dom
// A description revision reads as aligned lines, including additions and rich formatting.
import { descriptionLineDiff } from './descriptionLineDiff.js';

test('aligns replacements and inserted lines, retaining original line numbers', () => {
  const rows = descriptionLineDiff(
    '<p>Introduction</p><p>Use the old endpoint.</p><p>Footer</p>',
    '<p>Introduction</p><p>Use the new endpoint.</p><p>New detail</p><p>Footer</p>',
  );
  expect(rows.map((row) => [row.kind, row.before?.number, row.after?.number])).toEqual([
    ['equal', 1, 1],
    ['changed', 2, 2],
    ['changed', undefined, 3],
    ['equal', 3, 4],
  ]);
  expect(rows[1]!.before?.text).toBe('Use the old endpoint.');
  expect(rows[1]!.after?.text).toBe('Use the new endpoint.');
  expect(rows[2]!.after?.text).toBe('New detail');
});

test('aligns line breaks, list items, and removed-only lines', () => {
  const rows = descriptionLineDiff(
    '<p>First<br>Removed<br>Last</p><ul><li>Same</li></ul>',
    '<p>First<br>Last</p><ul><li>Same</li></ul>',
  );
  expect(rows.map((row) => row.kind)).toEqual(['equal', 'changed', 'equal', 'equal']);
  expect(rows[1]!.before?.text).toBe('Removed');
  expect(rows[1]!.after).toBeNull();
});

test('ignores editor metadata and equivalent markup but preserves visual changes', () => {
  const rows = descriptionLineDiff(
    '<p class="editor"><b>Same</b></p><p><a href="https://old.example">Manual</a></p><p><img src="/a.png" width="100"></p>',
    '<p><strong>Same</strong></p><p><a href="https://new.example">Manual</a></p><p><img width="200" src="/a.png"></p>',
  );
  expect(rows.map((row) => row.kind)).toEqual(['equal', 'changed', 'changed']);
  expect(rows[1]!.before?.html).toContain('https://old.example');
  expect(rows[1]!.after?.html).toContain('https://new.example');
  expect(rows[2]!.before?.html).toContain('100');
  expect(rows[2]!.after?.html).toContain('200');
});

test('ignores indentation between list items rather than adding phantom lines', () => {
  const rows = descriptionLineDiff(
    '<ul>\n  <li>One</li>\n  <li>Old</li>\n</ul>',
    '<ul><li>One</li><li>New</li></ul>',
  );
  expect(rows.map((row) => row.kind)).toEqual(['equal', 'changed']);
});

test('handles empty descriptions and bounds large replacements', () => {
  expect(descriptionLineDiff('', '<p>New</p>')[0]!.before).toBeNull();
  expect(descriptionLineDiff('<p>Old</p>', '')[0]!.after).toBeNull();
  const before = '<p>Before</p>'.repeat(600);
  const after = '<p>After</p>'.repeat(600);
  expect(descriptionLineDiff(before, after)).toHaveLength(600);
});
