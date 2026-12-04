// @vitest-environment happy-dom
// Markdown pasted as plain text (from an AI chat or a README) becomes the editor's own formatting.
import { Editor } from '@tiptap/react';
import { afterEach, describe, expect, test } from 'vitest';
import { richTextExtensions } from './extensions.js';

const SAMPLE = [
  '# Tarefa de desenvolvimento',
  '## Objetivo',
  'Implementar uma nova funcionalidade.',
  '- Validar os dados.',
  '- Corrigir inconsistências.',
  '**Prioridade:** Alta',
  '- [x] Desenvolvimento',
  '- [ ] Homologação',
].join('\n');

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function newEditor(content = ''): Editor {
  editor = new Editor({
    extensions: richTextExtensions({ placeholder: '', checklistItemLabel: (itemText) => itemText }),
    content,
  });
  return editor;
}

/** Ctrl+V: the clipboard holds plain text, and HTML too when copied from a web page. */
function paste(target: Editor, clipboard: { text: string; html?: string }): void {
  const clipboardData = {
    getData: (format: string) => {
      if (format === 'text/plain') return clipboard.text;
      if (format === 'text/html') return clipboard.html ?? '';
      return '';
    },
  };
  const event = Object.assign(new Event('paste'), { clipboardData }) as unknown as ClipboardEvent;
  if (clipboard.html === undefined) target.view.pasteText(clipboard.text, event);
  else target.view.pasteHTML(clipboard.html, event);
}

/** The editor's HTML without the empty line it always keeps at the end to type after a block. */
function htmlOf(target: Editor): string {
  return target.getHTML().replace(/<p><\/p>$/, '');
}

/** Types the text one character at a time, the way input rules see a person typing. */
function type(target: Editor, text: string): void {
  for (const character of text) {
    const { from, to } = target.state.selection;
    const handled = target.view.someProp('handleTextInput', (handleTextInput) =>
      handleTextInput(target.view, from, to, character, () =>
        target.state.tr.insertText(character, from, to),
      ),
    );
    if (!handled) target.view.dispatch(target.state.tr.insertText(character, from, to));
  }
}

describe('pasting Markdown', () => {
  test('the sample task becomes headings, a list, bold text and a checklist', () => {
    const target = newEditor();
    paste(target, { text: SAMPLE });
    expect(htmlOf(target)).toBe(
      '<h1>Tarefa de desenvolvimento</h1>' +
        '<h2>Objetivo</h2>' +
        '<p>Implementar uma nova funcionalidade.</p>' +
        '<ul><li><p>Validar os dados.</p></li><li><p>Corrigir inconsistências.</p></li></ul>' +
        '<p><strong>Prioridade:</strong> Alta</p>' +
        '<ul data-type="taskList">' +
        '<li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Desenvolvimento</p></div></li>' +
        '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Homologação</p></div></li>' +
        '</ul>',
    );
  });

  test('numbered lists, italic, inline code, links, quotes, code blocks and rules', () => {
    const target = newEditor();
    paste(target, {
      text: [
        '1. um',
        '2. dois',
        '',
        '*itálico* e `código` e [site](https://example.com)',
        '',
        '> citação',
        '',
        '```',
        'const a = 1;',
        '```',
        '',
        '---',
      ].join('\n'),
    });
    const html = target.getHTML();
    expect(html).toContain('<ol><li><p>um</p></li><li><p>dois</p></li></ol>');
    expect(html).toContain('<em>itálico</em>');
    expect(html).toContain('<code>código</code>');
    expect(html).toMatch(/<a [^>]*href="https:\/\/example\.com"[^>]*>site<\/a>/);
    expect(html).toContain('<blockquote><p>citação</p></blockquote>');
    expect(html).toContain('<pre><code>const a = 1;</code></pre>');
    expect(html).toContain('<hr>');
  });

  test('each pasted line stays its own paragraph, as it was written', () => {
    const target = newEditor();
    paste(target, { text: '**Prazo:** sexta\nResponsável: Ana\n- item\nDepois da lista' });
    expect(htmlOf(target)).toBe(
      '<p><strong>Prazo:</strong> sexta</p><p>Responsável: Ana</p>' +
        '<ul><li><p>item</p></li></ul><p>Depois da lista</p>',
    );
  });

  test('headings deeper than the editor offers become its smallest heading', () => {
    const target = newEditor();
    paste(target, { text: '#### Detalhes' });
    expect(htmlOf(target)).toBe('<h3>Detalhes</h3>');
  });

  test('plain text with no Markdown in it is pasted as it is', () => {
    const target = newEditor();
    paste(target, { text: 'Ligar para o cliente às 14h - sem falta' });
    expect(target.getHTML()).toBe('<p>Ligar para o cliente às 14h - sem falta</p>');
  });

  test('pasted HTML keeps its own formatting, even when its text looks like Markdown', () => {
    const target = newEditor();
    paste(target, { text: '# not a heading', html: '<p><em># not a heading</em></p>' });
    expect(target.getHTML()).toBe('<p><em># not a heading</em></p>');
  });

  test('a stored description loads as HTML, not as Markdown', () => {
    const target = newEditor('<p>**not bold**</p>');
    expect(target.getHTML()).toBe('<p>**not bold**</p>');
  });
});

describe('typing Markdown shortcuts', () => {
  test.each([
    ['# ', 'Título', '<h1>Título</h1>'],
    ['## ', 'Título', '<h2>Título</h2>'],
    ['- ', 'item', '<ul><li><p>item</p></li></ul>'],
    ['1. ', 'item', '<ol><li><p>item</p></li></ol>'],
    ['> ', 'citação', '<blockquote><p>citação</p></blockquote>'],
  ])('"%s" at the start of a line starts that block', (shortcut, text, html) => {
    const target = newEditor();
    type(target, shortcut + text);
    expect(htmlOf(target)).toBe(html);
  });

  test.each(['[ ] ', '- [ ] '])('"%s" starts a checklist', (shortcut) => {
    const target = newEditor();
    type(target, shortcut + 'fazer');
    expect(htmlOf(target)).toBe(
      '<ul data-type="taskList"><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>fazer</p></div></li></ul>',
    );
  });

  test('"[x] " starts a ticked checklist item', () => {
    const target = newEditor();
    type(target, '[x] feito');
    expect(target.getHTML()).toContain('data-checked="true"');
  });

  test.each([
    ['**negrito** ', '<strong>negrito</strong>'],
    ['*itálico* ', '<em>itálico</em>'],
    ['`código` ', '<code>código</code>'],
  ])('"%s" formats the text as it is typed', (typed, html) => {
    const target = newEditor();
    type(target, typed);
    expect(target.getHTML()).toContain(html);
  });

  test('"---" draws a rule', () => {
    const target = newEditor();
    type(target, '---');
    expect(target.getHTML()).toContain('<hr>');
  });
});
