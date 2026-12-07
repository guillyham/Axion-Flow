// Erros › Exportar: the file an admin sends the developers. Its name carries the day, the JSON
// file reads the kind and situação in words beside their codes, and the Markdown file keeps each
// stack whole inside its block, even a stack that has backticks of its own.
import type { ErrorExportResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { errorExportFileName, errorExportJson, errorExportMarkdown } from './export.js';

const t = i18n.t.bind(i18n);

const exported: ErrorExportResponse = {
  exportedAt: '2026-11-29T17:00:00.000Z',
  filters: { sort: 'frequent', status: 'open' },
  items: [
    {
      id: 'group-1',
      kind: 'render_error',
      message: 'Cannot read properties of undefined',
      route: '/tasks/:number',
      topFrame: 'TaskTitle (src/task/TaskTitle.tsx:12:34)',
      status: 'open',
      firstSeenAt: '2026-11-28T10:00:00.000Z',
      lastSeenAt: '2026-11-29T16:00:00.000Z',
      occurrenceCount: 3,
      userCount: 2,
      occurrences: [
        {
          id: 'occurrence-1',
          occurredAt: '2026-11-29T16:00:00.000Z',
          userId: 'user-1',
          userName: 'Ana Souza',
          message: 'Cannot read properties of undefined',
          stack: 'TypeError: ```odd```\n    at TaskTitle (src/task/TaskTitle.tsx:12:34)',
          path: '/tasks/12',
          method: null,
          statusCode: null,
          requestId: null,
          userAgent: 'Mozilla/5.0 (test)',
          appBuild: 'build-7',
          note: 'Eu abri a tarefa',
        },
      ],
    },
  ],
};

describe('errorExportFileName', () => {
  test('names the file rr-erros with the local day', () => {
    expect(errorExportFileName(new Date(2026, 10, 9, 23, 30), 'json')).toBe(
      'rr-erros-2026-11-09.json',
    );
    expect(errorExportFileName(new Date(2026, 0, 2), 'md')).toBe('rr-erros-2026-01-02.md');
  });
});

describe('errorExportJson', () => {
  test('keeps every field and adds the kind and situação in words', () => {
    const file = JSON.parse(errorExportJson(exported, t));

    expect(file.exportedAt).toBe('2026-11-29T17:00:00.000Z');
    expect(file.filters).toEqual({ sort: 'frequent', status: 'open' });
    expect(file.errors[0]).toMatchObject({
      kind: 'render_error',
      kindLabel: 'Erro ao mostrar a tela',
      status: 'open',
      statusLabel: 'Aberto',
      route: '/tasks/:number',
      occurrenceCount: 3,
      userCount: 2,
    });
    expect(file.errors[0].occurrences[0]).toMatchObject({
      userName: 'Ana Souza',
      userAgent: 'Mozilla/5.0 (test)',
      appBuild: 'build-7',
      note: 'Eu abri a tarefa',
    });
    expect(file.errors[0].occurrences[0].stack).toContain('TaskTitle.tsx:12:34');
  });
});

describe('errorExportMarkdown', () => {
  test('lists each error with its details and each occurrence with its stack', () => {
    const markdown = errorExportMarkdown(exported, t);

    expect(markdown).toContain('## 1. `Cannot read properties of undefined`');
    expect(markdown).toContain('Erro ao mostrar a tela (`render_error`)');
    expect(markdown).toContain('`/tasks/:number`');
    expect(markdown).toContain('Ana Souza');
    expect(markdown).toContain('Mozilla/5.0 (test)');
    expect(markdown).toContain('Eu abri a tarefa');
  });

  test('fences a stack with more backticks than it has, so the block never ends early', () => {
    const markdown = errorExportMarkdown(exported, t);

    expect(markdown).toContain(
      '````\nTypeError: ```odd```\n    at TaskTitle (src/task/TaskTitle.tsx:12:34)\n````',
    );
  });

  test('says so when the filters match no error', () => {
    const markdown = errorExportMarkdown({ ...exported, items: [] }, t);

    expect(markdown).toContain('Nenhum erro por aqui.');
  });
});
