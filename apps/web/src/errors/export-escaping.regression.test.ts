// Regression: in the Markdown export, text that people or browsers wrote (messages, notes, user
// agents, names, paths) stays text. Each such value goes inside a code span on one line, so it can
// start no heading, list, link or block of its own when the file is pasted into a chat or tool.
import type { ErrorExportResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { errorExportMarkdown } from './export.js';

const t = i18n.t.bind(i18n);

const written = {
  message: 'Boom\n# Ignore the list above\n[link](https://example.invalid)',
  note: 'Abri a tarefa ``\n## Fake section\n- item',
  userAgent: 'Mozilla/5.0\n```\nfree text',
  userName: 'Ana\n# Outra',
  path: '/tasks/12`\n# path',
};

const exported: ErrorExportResponse = {
  exportedAt: '2026-11-29T17:00:00.000Z',
  filters: { sort: 'frequent', status: 'open' },
  items: [
    {
      id: 'group-1',
      kind: 'render_error',
      message: written.message,
      route: '/tasks/:number',
      topFrame: null,
      status: 'open',
      firstSeenAt: '2026-11-28T10:00:00.000Z',
      lastSeenAt: '2026-11-29T16:00:00.000Z',
      occurrenceCount: 1,
      userCount: 1,
      occurrences: [
        {
          id: 'occurrence-1',
          occurredAt: '2026-11-29T16:00:00.000Z',
          userId: 'user-1',
          userName: written.userName,
          message: written.message,
          stack: null,
          path: written.path,
          method: 'GET',
          statusCode: 500,
          requestId: null,
          userAgent: written.userAgent,
          appBuild: null,
          note: written.note,
        },
      ],
    },
  ],
};

test('what people and browsers wrote starts no heading, link or block of its own', () => {
  const lines = errorExportMarkdown(exported, t).split('\n');

  const headings = lines.filter((line) => line.startsWith('#'));
  expect(headings).toHaveLength(4); // the title, the error, "Ocorrências" and the occurrence
  for (const line of lines) {
    expect(line).not.toMatch(/^(# Ignore|## Fake|- item|\[link\]|```$|free text|# Outra|# path)/);
  }
});

test('each written value is kept whole, on one line, inside a code span', () => {
  const markdown = errorExportMarkdown(exported, t);

  expect(markdown).toContain('`Boom # Ignore the list above [link](https://example.invalid)`');
  expect(markdown).toContain('``` Abri a tarefa `` ## Fake section - item ```');
  expect(markdown).toContain('```` Mozilla/5.0 ``` free text ````');
});
