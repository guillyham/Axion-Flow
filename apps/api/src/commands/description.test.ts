import { describe, expect, test } from 'vitest';
import { plainTextToHtml, storedDescription } from './description.js';

describe('storedDescription', () => {
  test('keeps what the editor writes: headings, marks, lists, quotes, code and alignment', () => {
    const html =
      '<h2 style="text-align:center">Objetivo</h2>' +
      '<p><strong>negrito</strong> <em>itálico</em> <u>sublinhado</u> <s>riscado</s> <code>x</code></p>' +
      '<ol><li><p>um</p></li></ol><ul><li><p>dois</p></li></ul>' +
      '<blockquote><p>citação</p></blockquote><pre><code>const a = 1;</code></pre>';
    expect(storedDescription(html)).toBe(html);
  });

  test('keeps the checklist the editor writes, ticked or not', () => {
    const html =
      '<ul data-type="taskList">' +
      '<li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked" /><span></span></label><div><p>feito</p></div></li>' +
      '<li data-checked="false" data-type="taskItem"><label><input type="checkbox" /><span></span></label><div><p>falta</p></div></li>' +
      '</ul>';
    expect(storedDescription(html)).toBe(html);
  });

  test('keeps everything pasted Markdown becomes in the editor', () => {
    // The editor's HTML after pasting Markdown (apps/web/src/richText/markdownPaste.test.ts).
    const html =
      '<h1>Tarefa</h1><h2>Objetivo</h2><h3>Detalhes</h3>' +
      '<ul><li><p>Validar os dados.</p></li></ul><ol><li><p>um</p></li></ol>' +
      '<p><strong>Prioridade:</strong> Alta, <em>itálico</em>, <code>código</code> e ' +
      '<a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com">site</a></p>' +
      '<ul data-type="taskList">' +
      '<li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Desenvolvimento</p></div></li>' +
      '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Homologação</p></div></li>' +
      '</ul>' +
      '<blockquote><p>citação</p></blockquote><pre><code>const a = 1;</code></pre><hr><p>fim</p>';
    expect(storedDescription(html)).toBe(
      '<h1>Tarefa</h1><h2>Objetivo</h2><h3>Detalhes</h3>' +
        '<ul><li><p>Validar os dados.</p></li></ul><ol><li><p>um</p></li></ol>' +
        '<p><strong>Prioridade:</strong> Alta, <em>itálico</em>, <code>código</code> e ' +
        '<a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com">site</a></p>' +
        '<ul data-type="taskList">' +
        '<li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked" /><span></span></label><div><p>Desenvolvimento</p></div></li>' +
        '<li data-checked="false" data-type="taskItem"><label><input type="checkbox" /><span></span></label><div><p>Homologação</p></div></li>' +
        '</ul>' +
        '<blockquote><p>citação</p></blockquote><pre><code>const a = 1;</code></pre><hr /><p>fim</p>',
    );
  });

  test('keeps legacy palette colours and custom hex colours, and drops unsafe styles', () => {
    const html =
      '<p><span style="color:var(--color-rich-red)">vermelho</span> ' +
      '<mark data-color="var(--color-rich-mark-yellow)" style="background-color:var(--color-rich-mark-yellow);color:inherit">marcado</mark> ' +
      '<span style="color:#ff00ff">rosa</span> <mark data-color="red; background:url(x)">x</mark></p>';
    expect(storedDescription(html)).toBe(
      '<p><span style="color:var(--color-rich-red)">vermelho</span> ' +
        '<mark data-color="var(--color-rich-mark-yellow)" style="background-color:var(--color-rich-mark-yellow);color:inherit">marcado</mark> ' +
        '<span style="color:#ff00ff">rosa</span> <mark>x</mark></p>',
    );
  });

  test('custom picker colours survive saving without accepting arbitrary CSS', () => {
    const html =
      '<p><mark data-color="#12AB34" style="background-color:#12AB34;color:inherit"><span style="color:#aBc123">custom</span></mark></p>';
    expect(storedDescription(html)).toBe(html);
    const unsafe = storedDescription(
      '<p><mark data-color="url(https://example.com/x)" style="background-color:url(https://example.com/x)">bad</mark><span style="color:var(--unknown)">bad</span></p>',
    );
    expect(unsafe).toBe('<p><mark>bad</mark><span>bad</span></p>');
  });

  test('normalizes the browser serialization of custom colours and remains idempotent', () => {
    const stored = storedDescription(
      '<p><mark data-color="#FFFF00" style="background-color: rgb(255, 255, 0); color: inherit;"><span style="color: rgb(12, 34, 56);">text</span></mark></p>',
    );
    expect(stored).toContain('background-color:#ffff00');
    expect(stored).toContain('color:#0c2238');
    expect(storedDescription(stored)).toBe(stored);
  });

  test('no script survives: script tags, event handlers and javascript: links are removed', () => {
    const html =
      '<p>oi<script>alert(1)</script></p>' +
      '<p><img src="x" onerror="alert(2)"><a href="javascript:alert(3)" onclick="alert(4)">link</a></p>' +
      '<iframe src="https://example.com"></iframe><style>p{}</style>';
    const stored = storedDescription(html);
    expect(stored).toBe(
      '<p>oi</p><p><a rel="noopener noreferrer nofollow" target="_blank">link</a></p>',
    );
    expect(stored).not.toMatch(/script|onerror|onclick|javascript|iframe|<img|<style/i);
  });

  test('links open in a new tab, without access to this page', () => {
    expect(storedDescription('<p><a href="https://runrun.it">site</a></p>')).toBe(
      '<p><a href="https://runrun.it" rel="noopener noreferrer nofollow" target="_blank">site</a></p>',
    );
  });

  test('keeps a task link: its number, and an address inside this app', () => {
    expect(
      storedDescription('<p><a data-task-number="57942" href="/tasks/57942">#57942</a></p>'),
    ).toBe(
      '<p><a data-task-number="57942" href="/tasks/57942" rel="noopener noreferrer nofollow" target="_blank">#57942</a></p>',
    );
  });

  test('a task link cannot point anywhere else: its address is always made from its number', () => {
    const stored = storedDescription(
      '<p><a data-task-number="12" href="javascript:alert(1)">#12</a>' +
        '<a data-task-number="13" href="https://evil.example/tasks/13">#13</a></p>',
    );
    expect(stored).toBe(
      '<p><a data-task-number="12" href="/tasks/12" rel="noopener noreferrer nofollow" target="_blank">#12</a>' +
        '<a data-task-number="13" href="/tasks/13" rel="noopener noreferrer nofollow" target="_blank">#13</a></p>',
    );
  });

  test('a task number that is not a number is dropped, and the link stays an ordinary one', () => {
    const stored = storedDescription(
      '<p><a data-task-number="1&quot; onclick=&quot;x" href="https://example.com">a</a>' +
        '<a data-task-number="abc">b</a></p>',
    );
    expect(stored).toBe(
      '<p><a href="https://example.com" rel="noopener noreferrer nofollow" target="_blank">a</a>' +
        '<a rel="noopener noreferrer nofollow" target="_blank">b</a></p>',
    );
    expect(stored).not.toMatch(/data-task-number|onclick/);
  });

  test('plain text (API clients, older descriptions) becomes one paragraph per line, escaped', () => {
    expect(storedDescription('Primeira linha\n\nTerceira: 1 < 2 & "aspas"')).toBe(
      '<p>Primeira linha</p><p></p><p>Terceira: 1 &lt; 2 &amp; "aspas"</p>',
    );
  });

  test('the empty lines the editor keeps at the end are not stored', () => {
    expect(storedDescription('<ul><li><p>item</p></li></ul><p></p><p></p>')).toBe(
      '<ul><li><p>item</p></li></ul>',
    );
    expect(storedDescription('<p>a</p><p></p><p>b</p>')).toBe('<p>a</p><p></p><p>b</p>');
  });

  test('a description with no text is none', () => {
    expect(storedDescription('')).toBeNull();
    expect(storedDescription('<p></p>')).toBeNull();
    expect(storedDescription('<p> </p><p><script>x</script></p>')).toBeNull();
    expect(storedDescription(null)).toBeNull();
  });
});

// Regression: Runrun.it's checklists (Quill: <ul data-checked="true|false"><li>…) came in as plain
// bullets, their ticks lost. They are the editor's checklist now, each tick next to its text.
describe('storedDescription with a Runrun.it checklist', () => {
  test('a ticked and an unticked Quill checklist become checklist items (sample from task #59559)', () => {
    const quill =
      '<ul data-checked="false"><li><a href="https://runrun.it/pt-BR/tasks/59235" rel="noopener noreferrer" target="_blank"><s>Refazer o envio das notificações push para os celulares</s></a></li></ul>' +
      '<ul data-checked="true"><li><a href="https://runrun.it/pt-BR/tasks/59245" rel="noopener noreferrer" target="_blank">Corrigir problema na rotina de ativação de cadastros da Demo Telecom</a></li><li>backup</li></ul>';
    expect(storedDescription(quill)).toBe(
      '<ul data-type="taskList">' +
        '<li data-type="taskItem" data-checked="false"><a href="https://runrun.it/pt-BR/tasks/59235" rel="noopener noreferrer nofollow" target="_blank"><s>Refazer o envio das notificações push para os celulares</s></a></li>' +
        '</ul><ul data-type="taskList">' +
        '<li data-type="taskItem" data-checked="true"><a href="https://runrun.it/pt-BR/tasks/59245" rel="noopener noreferrer nofollow" target="_blank">Corrigir problema na rotina de ativação de cadastros da Demo Telecom</a></li>' +
        '<li data-type="taskItem" data-checked="true">backup</li></ul>',
    );
  });

  test('ordinary lists stay lists', () => {
    expect(storedDescription('<ul><li>um</li></ul><ol><li>dois</li></ol>')).toBe(
      '<ul><li>um</li></ul><ol><li>dois</li></ol>',
    );
  });
});

describe('plainTextToHtml', () => {
  test('turns Windows line breaks into paragraphs too', () => {
    expect(plainTextToHtml('a\r\nb')).toBe('<p>a</p><p>b</p>');
  });

  test('escapes the characters HTML would read as markup', () => {
    expect(plainTextToHtml(`<a href='x'>&</a>`)).toBe("<p>&lt;a href='x'&gt;&amp;&lt;/a&gt;</p>");
  });
});
