// People and boards named in a history question become filters instead of words to search for.
import { expect, test } from 'vitest';
import { namedInQuestion } from './question-names.js';

const people = [
  { id: 'william', name: 'William Tavares' },
  { id: 'priscila', name: 'Priscila Falcão' },
  { id: 'william-souza', name: 'William Souza' },
  { id: 'ana', name: 'Ana da Silva' },
];
const boards = [
  { id: 'sprint-161', name: 'Sprint 161' },
  { id: 'sprint-16', name: 'Sprint 16' },
  { id: 'fiscal', name: 'Fiscal' },
];
const projects = [
  { id: 'portal', name: 'Portal do Cliente' },
  { id: 'erp', name: 'ERP' },
];
const clients = [{ id: 'acme', name: 'Acme' }];
const types = [{ id: 'bug', name: 'Bug' }];
const known = { people, boards, projects, clients, types };

test('a surname and a sprint name are recognised, and the rest is the question left to read', () => {
  const named = namedInQuestion('quais tarefas o tavares fez na sprint 161?', known);
  expect(named.people.map((person) => person.name)).toEqual(['William Tavares']);
  expect(named.boards.map((board) => board.name)).toEqual(['Sprint 161']);
  expect(named.namingText).toBe('tavares sprint 161');
  expect(named.rest).toBe('quais tarefas o fez na');
});

test('names are matched without case or accents, and the topic words stay in the rest', () => {
  const named = namedInQuestion('Quais tarefas a PRISCILA FALCAO fez de NFSe?', known);
  expect(named.people.map((person) => person.name)).toEqual(['Priscila Falcão']);
  expect(named.rest).toBe('Quais tarefas a fez de NFSe?');
});

test('a first name shared by two people names both', () => {
  const named = namedInQuestion('o que o william entregou?', known);
  expect(named.people.map((person) => person.id)).toEqual(['william', 'william-souza']);
});

test('"sprint 16" is not "sprint 161", and words inside names such as "da" name no one', () => {
  expect(namedInQuestion('tarefas da sprint 16', known).boards.map((board) => board.id)).toEqual([
    'sprint-16',
  ]);
  expect(namedInQuestion('melhorias da nota', known).people).toEqual([]);
});

test('a one-word board name is a filter only after "quadro", otherwise it is a topic word', () => {
  expect(namedInQuestion('quais melhorias fiscal', known).boards).toEqual([]);
  expect(
    namedInQuestion('tarefas do quadro fiscal', known).boards.map((board) => board.id),
  ).toEqual(['fiscal']);
});

test('projects, clients and task types are names too; one-word ones only after their kind word', () => {
  const named = namedInQuestion('tarefas do projeto Portal do Cliente para a acme', known);
  expect(named.projects.map((project) => project.id)).toEqual(['portal']);
  expect(named.clients).toEqual([]);
  const withKindWords = namedInQuestion(
    'quais tarefas do tipo bug do cliente acme no projeto erp',
    known,
  );
  expect(withKindWords.types.map((type) => type.id)).toEqual(['bug']);
  expect(withKindWords.clients.map((client) => client.id)).toEqual(['acme']);
  expect(withKindWords.projects.map((project) => project.id)).toEqual(['erp']);
  expect(withKindWords.rest).toBe('quais tarefas do do no');
});

test('a person is still found with one letter wrong, but short names must be exact', () => {
  expect(namedInQuestion('o que a priscilla fez?', known).people.map((p) => p.id)).toEqual([
    'priscila',
  ]);
  expect(namedInQuestion('o que o anis fez?', known).people).toEqual([]);
  expect(namedInQuestion('o que o wiliam fez?', known).people.map((p) => p.id)).toEqual([
    'william',
    'william-souza',
  ]);
});
