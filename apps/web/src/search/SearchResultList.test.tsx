// What a task row of "Buscar em tudo" shows. The search covers every board, so each task says which
// board it is on: a task opened from the search must not be taken for one of the board tab that
// happens to be open.
import type { SearchTaskResponse } from '@rr/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import '../i18n/index.js';
import { searchSections } from './searchOptions.js';
import { SearchResultList } from './SearchResultList.js';

const task: SearchTaskResponse = {
  number: 58877,
  title: 'PagamentoExemplo Cliente Demo - Alteração de valor',
  boardId: 'board-161',
  boardName: 'Sprint 161',
  stageName: 'Pausado',
  isDelivered: false,
  isUrgent: false,
  matchedIn: 'title',
  assignee: null,
};

/** The list's HTML for one task found. */
function listHtml(found: SearchTaskResponse): string {
  const sections = searchSections({
    tasks: [found],
    boards: [],
    projects: [],
    clients: [],
    people: [],
  });
  return renderToStaticMarkup(
    <SearchResultList
      listId="search"
      query="alteracao"
      words={['alteracao']}
      sections={sections}
      activeIndex={0}
      onChoose={() => undefined}
    />,
  );
}

/** The quieter second line of the row (board, stage…), as text. */
function contextLine(html: string): string {
  const line = /<span class="search-everything__context">(.*?)<\/span>/.exec(html);
  return line?.[1] ?? '';
}

describe('a task row of the search results', () => {
  it("shows the task's board, small and muted, next to its stage", () => {
    expect(contextLine(listHtml(task))).toBe('Sprint 161 · Pausado');
  });

  it('says when only the description matched, after the board and stage', () => {
    const html = listHtml({ ...task, matchedIn: 'description' });
    expect(contextLine(html)).toBe('Sprint 161 · Pausado · na descrição');
  });

  it('marks the matched words in the title', () => {
    expect(listHtml(task)).toContain('<mark class="search-everything__match">Alteração</mark>');
  });
});
