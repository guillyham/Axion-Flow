// Two descriptions are the same content only when a reader could not tell them apart.
import { sameDescriptionContent } from './description-equivalence.js';

test('the editor’s way of writing a list, checklist, quote and code block is the same content', () => {
  expect(sameDescriptionContent('<ul><li>a</li></ul>', '<ul><li><p>a</p></li></ul><p></p>')).toBe(
    true,
  );
  expect(
    sameDescriptionContent(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">feito</li></ul>',
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked" /><span></span></label><div><p>feito</p></div></li></ul>',
    ),
  ).toBe(true);
  expect(
    sameDescriptionContent('<blockquote>cit</blockquote>', '<blockquote><p>cit</p></blockquote>'),
  ).toBe(true);
  expect(sameDescriptionContent('<pre>x</pre>', '<pre><code>x</code></pre>')).toBe(true);
  expect(sameDescriptionContent('<p>a</p>\n<p>b</p>', '<p>a</p><p>b</p>')).toBe(true);
  expect(sameDescriptionContent(null, '')).toBe(true);
});

test('anything a reader sees differently is a change', () => {
  expect(sameDescriptionContent('<p>login</p>', '<p>login e senha</p>')).toBe(false);
  expect(sameDescriptionContent('<p><u>a</u> <s>b</s></p>', '<p><u>a</u><s>b</s></p>')).toBe(false);
  expect(sameDescriptionContent('<pre>a\n  b</pre>', '<pre><code>a\nb</code></pre>')).toBe(false);
  expect(
    sameDescriptionContent(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false">x</li></ul>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">x</li></ul>',
    ),
  ).toBe(false);
  expect(sameDescriptionContent('<p>a</p>', '<h2>a</h2>')).toBe(false);
  expect(sameDescriptionContent('<p>a</p>', null)).toBe(false);
});
