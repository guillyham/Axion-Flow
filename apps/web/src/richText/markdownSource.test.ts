// @vitest-environment happy-dom
// The description's Código mode: the editor's content shown as Markdown and read back. Whatever
// goes HTML → Markdown → HTML comes back exactly as it was, so switching modes never changes a
// description; what Markdown cannot say stays in the Markdown as HTML.
import { Editor } from '@tiptap/react';
import { afterEach, describe, expect, test } from 'vitest';
import { richTextExtensions } from './extensions.js';
import { editorHtml } from './RichTextEditor.js';
import { markdownOf, contentOfMarkdown } from './markdownSource.js';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

/** An editor holding this content, set the way a screen sets it (the editor then keeps an empty
 * line after a last block that is not a paragraph, to type after). */
function newEditor(content = ''): Editor {
  const editor = new Editor({
    extensions: richTextExtensions({ placeholder: '', checklistItemLabel: (itemText) => itemText }),
  });
  editor.commands.setContent(content);
  editors.push(editor);
  return editor;
}

/** The HTML the editor saves for this content, its Markdown, and the HTML read back from it. */
function roundTrip(html: string) {
  const saved = editorHtml(newEditor(html));
  const markdown = markdownOf(newEditor(saved));
  const reading = newEditor();
  reading.commands.setContent(contentOfMarkdown(reading, markdown));
  return { saved, markdown, readBack: editorHtml(reading) };
}

const ATTACHMENT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

describe('everything the editor writes comes back from Markdown unchanged', () => {
  const samples: Record<string, { html: string; markdown: string }> = {
    headings: {
      html: '<h1>Objetivo</h1><h2>Contexto</h2><h3>Detalhes</h3>',
      markdown: '# Objetivo\n\n## Contexto\n\n### Detalhes',
    },
    'bold, italic, strike and inline code': {
      html: '<p><strong>Alta</strong> <em>logo</em> <s>antes</s> <code>npm test</code></p>',
      markdown: '**Alta** *logo* ~~antes~~ `npm test`',
    },
    link: {
      html: '<p>Ver <a href="https://example.com/docs">a documentação</a></p>',
      markdown: 'Ver [a documentação](https://example.com/docs)',
    },
    'bullet list with a nested item': {
      html: '<ul><li><p>Validar</p><ul><li><p>os dados</p></li></ul></li><li><p>Corrigir</p></li></ul>',
      markdown: '- Validar\n  - os dados\n- Corrigir',
    },
    'numbered list that starts at 3': {
      html: '<ol start="3"><li><p>Terceiro</p></li><li><p>Quarto</p></li></ol>',
      markdown: '3. Terceiro\n4. Quarto',
    },
    'checklist with ticks': {
      html:
        '<ul data-type="taskList">' +
        '<li data-type="taskItem" data-checked="true"><p>Desenvolvimento</p></li>' +
        '<li data-type="taskItem" data-checked="false"><p>Homologação</p></li></ul>',
      markdown: '- [x] Desenvolvimento\n- [ ] Homologação',
    },
    quote: { html: '<blockquote><p>Citação</p></blockquote>', markdown: '> Citação' },
    rule: { html: '<p>Antes</p><hr><p>Depois</p>', markdown: 'Antes\n\n---\n\nDepois' },
    'code block with an empty line': {
      html: '<pre><code class="language-sql">select 1;\n\nselect 2;</code></pre>',
      markdown: '```sql\nselect 1;\n\nselect 2;\n```',
    },
    'line break inside a paragraph': {
      html: '<p>Linha um<br>Linha dois</p>',
      markdown: 'Linha um  \nLinha dois',
    },
    underline: { html: '<p><u>sublinhado</u></p>', markdown: '<u>sublinhado</u>' },
  };

  for (const [name, sample] of Object.entries(samples)) {
    test(name, () => {
      const { saved, markdown, readBack } = roundTrip(sample.html);
      expect(markdown).toBe(sample.markdown);
      expect(readBack).toBe(saved);
    });
  }

  test('an imported Runrun.it checklist, split in two by its ticks, stays two checklists', () => {
    // The importer's output for task #57770 (apps/api/src/importer/task-details.test.ts).
    const imported =
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false">atualizar</li></ul>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">autobloqueio</li>' +
      '<li data-type="taskItem" data-checked="true"><s>filtros (exportação não funciona)</s></li></ul>';
    const { saved, markdown, readBack } = roundTrip(imported);
    expect(readBack).toBe(saved);
    expect(markdown).toContain('[ ] atualizar');
    expect(markdown).toContain('[x] ~~filtros (exportação não funciona)~~');
  });

  test('two bullet lists in a row stay two lists', () => {
    const { saved, readBack } = roundTrip(
      '<ul><li><p>um</p></li></ul><ul><li><p>dois</p></li></ul>' +
        '<ol><li><p>três</p></li></ol><ol><li><p>quatro</p></li></ol>',
    );
    expect(readBack).toBe(saved);
  });

  test('two numbered lists in a row are Markdown, kept apart by a Markdown comment', () => {
    // Regression: the second list was written with "1)", which Tiptap reads into the first list,
    // so the check failed and Código showed the whole description as HTML (owner report,
    // 2026-12-08).
    const { saved, markdown, readBack } = roundTrip(
      '<ol><li><p>um</p></li></ol><ol><li><p>dois</p></li></ol>',
    );
    expect(markdown).toBe('1. um\n\n[//]: #\n\n1. dois');
    expect(readBack).toBe(saved);
  });

  test('two checklists in a row stay two lists', () => {
    const checklist = (text: string) =>
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false">' +
      `<label><input type="checkbox"><span></span></label><div><p>${text}</p></div></li></ul>`;
    const { saved, markdown, readBack } = roundTrip(checklist('um') + checklist('dois'));
    expect(markdown).not.toContain('<ul');
    expect(readBack).toBe(saved);
  });

  test("the lists of the owner's report read as Markdown in Código, not HTML", () => {
    const { saved, markdown, readBack } = roundTrip(
      '<ol><li><p>teste</p></li></ol>' +
        '<ol><li><p>teste</p><ol><li><p>teste</p></li><li><p>teste</p></li></ol></li><li><p>teste</p></li></ol>' +
        '<ol><li><p>teste</p></li></ol>' +
        '<pre><code>teste2</code></pre>',
    );
    expect(markdown).toBe(
      [
        '1. teste',
        '[//]: #',
        '1. teste\n   1. teste\n   2. teste\n2. teste',
        '[//]: #',
        '1. teste',
        '```\nteste2\n```',
      ].join('\n\n'),
    );
    expect(readBack).toBe(saved);
  });

  test('text that looks like Markdown stays text', () => {
    const { saved, readBack } = roundTrip('<p># não é título, *nem* 1. lista</p>');
    expect(readBack).toBe(saved);
  });
});

describe('what Markdown cannot say is kept as HTML inside the Markdown', () => {
  const kept: Record<string, string> = {
    'an image with its size': `<img data-attachment-id="${ATTACHMENT_ID}" alt="tela" width="240">`,
    'a link to a task': '<p>Depende de <a data-task-number="12" href="/tasks/12">#12</a> hoje</p>',
    'an imported Runrun.it task address':
      '<p>Ver <a href="https://runrun.it/pt-BR/tasks/34">a tarefa antiga</a></p>',
    'text colour': '<p>Fica <span style="color: #e03131;">vermelho</span></p>',
    'a highlight colour': '<p><mark data-color="#ffe066">marcado</mark></p>',
    'centred text': '<h2 style="text-align: center;">Centro</h2>',
    'an empty line': '<p>Antes</p><p></p><p>Depois</p>',
    'a code block with an empty line inside a quote':
      '<blockquote><pre><code>a\n\nb</code></pre><p style="text-align: right;">c</p></blockquote>',
  };

  for (const [name, html] of Object.entries(kept)) {
    test(name, () => {
      const { saved, markdown, readBack } = roundTrip(html);
      expect(readBack).toBe(saved);
      expect(markdown).toMatch(/</);
    });
  }

  test('a link to a task is written as its anchor, and the rest of its line stays Markdown', () => {
    const { saved, markdown, readBack } = roundTrip(
      '<p><strong>Depende</strong> de <a data-task-number="12" href="/tasks/12">#12</a> e ' +
        '<a href="https://runrun.it/pt-BR/tasks/34">a &lt;antiga&gt;</a></p>',
    );
    expect(markdown).toBe(
      '**Depende** de <a data-task-number="12" href="/tasks/12">#12</a> e ' +
        '<a href="https://runrun.it/pt-BR/tasks/34">a &lt;antiga&gt;</a>',
    );
    expect(readBack).toBe(saved);
  });

  test('only the block Markdown cannot say becomes HTML; the rest stays Markdown', () => {
    const { markdown } = roundTrip(
      '<h2>Objetivo</h2><p style="text-align: center;">Centro</p><ul><li><p>item</p></li></ul>',
    );
    expect(markdown).toBe('## Objetivo\n\n<p style="text-align: center;">Centro</p>\n\n- item');
  });
});

describe('reading Markdown typed in Código', () => {
  function read(markdown: string): string {
    const editor = newEditor();
    editor.commands.setContent(contentOfMarkdown(editor, markdown));
    return editorHtml(editor);
  }

  test('headings deeper than ### become ###, as when pasting', () => {
    expect(read('#### Fundo')).toBe('<h3>Fundo</h3><p></p>');
  });

  test('"#### " inside a code block stays as typed', () => {
    expect(read('```\n#### não é título\n```')).toBe(
      '<pre><code>#### não é título</code></pre><p></p>',
    );
  });

  test('gives the same HTML as the same content made in the visual editor', () => {
    const visual = newEditor();
    visual.commands.setContent(
      '<h2>Objetivo</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>feito</p></li></ul>',
    );
    expect(read('## Objetivo\n\n- [x] feito')).toBe(editorHtml(visual));
  });

  test('an empty source is an empty description', () => {
    expect(read('')).toBe('');
    expect(read('  \n\n')).toBe('');
  });
});
