// @vitest-environment happy-dom
// The search on top of the people lists (Alocados, Quem faz): every select searches (owner rule
// 2026-12-08), ignoring case and accents, every typed word in any order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { PeopleMenuSearch, peopleMatching } from './PeopleMenuSearch.js';

const people = [
  { id: '1', name: 'Márcio Souza' },
  { id: '2', name: 'Ana Lima' },
  { id: '3', name: 'Ana Márcia Dias' },
];

describe('peopleMatching', () => {
  test('keeps everyone when nothing is typed', () => {
    expect(peopleMatching(people, ' ')).toEqual(people);
  });

  test('ignores case and accents', () => {
    expect(peopleMatching(people, 'MARCIO').map((person) => person.id)).toEqual(['1']);
  });

  test('wants every typed word, in any order', () => {
    expect(peopleMatching(people, 'dias ana').map((person) => person.id)).toEqual(['3']);
  });
});

describe('PeopleMenuSearch', () => {
  let root: Root | undefined;
  let container: HTMLElement;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
  });

  test('is a focused search box named "Digite para procurar..."', () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const onChange = vi.fn();
    act(() => root!.render(<PeopleMenuSearch value="" onChange={onChange} />));
    const input = container.querySelector('input')!;
    expect(input.type).toBe('search');
    expect(input.getAttribute('aria-label')).toBe('Digite para procurar...');
    expect(input).toBe(document.activeElement);
  });
});
