// Which pages open as screen tabs, and how the list of screen tabs changes ("Abrir telas em abas",
// owner idea 2026-12-21).
import { expect, test } from 'vitest';
import {
  closeScreenTab,
  nextScreenTabAfterClose,
  openScreenTab,
  screenTabAllowed,
  screenTabOf,
} from './screenTabs.js';

const nothingGone: ReadonlySet<string> = new Set();

test('each page of the app that is a screen has its kind of tab', () => {
  expect(screenTabOf('/boards')).toEqual({ kind: 'boardList', path: '/boards', id: null });
  expect(screenTabOf('/equipes')).toEqual({ kind: 'teams', path: '/equipes', id: null });
  expect(screenTabOf('/pessoas/abc')).toEqual({ kind: 'person', path: '/pessoas/abc', id: 'abc' });
  expect(screenTabOf('/eu')).toEqual({ kind: 'me', path: '/eu', id: null });
  expect(screenTabOf('/projetos')).toEqual({ kind: 'projects', path: '/projetos', id: null });
  expect(screenTabOf('/projetos/p1')).toEqual({ kind: 'project', path: '/projetos/p1', id: 'p1' });
  expect(screenTabOf('/tarefas')).toEqual({ kind: 'tasks', path: '/tarefas', id: null });
  expect(screenTabOf('/clientes')).toEqual({ kind: 'clients', path: '/clientes', id: null });
  expect(screenTabOf('/clientes/c1')).toEqual({ kind: 'client', path: '/clientes/c1', id: 'c1' });
  expect(screenTabOf('/relatorios')).toEqual({ kind: 'reports', path: '/relatorios', id: null });
  expect(screenTabOf('/relatorios/planilhas')).toEqual({
    kind: 'timesheet',
    path: '/relatorios/planilhas',
    id: null,
  });
  expect(screenTabOf('/relatorios/horas-por-projeto')).toEqual({
    kind: 'projectHours',
    path: '/relatorios/horas-por-projeto',
    id: null,
  });
  expect(screenTabOf('/relatorios/personalizados/7')).toEqual({
    kind: 'customReport',
    path: '/relatorios/personalizados/7',
    id: '7',
  });
  expect(screenTabOf('/empresa/api')).toEqual({ kind: 'apiWiki', path: '/empresa/api', id: null });
});

test('a trailing slash and an encoded id name the same tab', () => {
  expect(screenTabOf('/equipes/')).toEqual({ kind: 'teams', path: '/equipes', id: null });
  expect(screenTabOf('/pessoas/a%20b')).toEqual({
    kind: 'person',
    path: '/pessoas/a%20b',
    id: 'a b',
  });
});

test('boards, tasks, report forms and other pages are no screen tab', () => {
  for (const pathname of [
    '/boards/b1',
    '/tasks/3',
    '/relatorios/personalizados/novo',
    '/relatorios/personalizados/7/editar',
    '/login',
    '/trocar-senha',
    '/',
    '/qualquer',
  ]) {
    expect(screenTabOf(pathname), pathname).toBeNull();
  }
});

test('opening a screen adds its tab at the end, once', () => {
  expect(openScreenTab(['/equipes'], '/projetos', null, nothingGone)).toEqual([
    '/equipes',
    '/projetos',
  ]);
  expect(openScreenTab(['/equipes', '/projetos'], '/equipes', null, nothingGone)).toEqual([
    '/equipes',
    '/projetos',
  ]);
});

test('at the most screen tabs, the leftmost one not shown makes room', () => {
  const full = Array.from({ length: 30 }, (_, i) => `/projetos/${i}`);
  const opened = openScreenTab(full, '/equipes', '/projetos/0', nothingGone);
  expect(opened).toHaveLength(30);
  expect(opened[0]).toBe('/projetos/0');
  expect(opened).not.toContain('/projetos/1');
  expect(opened.at(-1)).toBe('/equipes');
});

test('tabs whose page is gone are left out when the list changes', () => {
  const gone = new Set(['/projetos/p1']);
  expect(openScreenTab(['/projetos/p1', '/equipes'], '/eu', null, gone)).toEqual([
    '/equipes',
    '/eu',
  ]);
  expect(closeScreenTab(['/a', '/b', '/c'], '/a', new Set(['/b']))).toEqual(['/c']);
});

test('closing a tab removes only that tab', () => {
  expect(closeScreenTab(['/equipes', '/eu'], '/equipes', nothingGone)).toEqual(['/eu']);
  expect(closeScreenTab(['/equipes'], '/projetos', nothingGone)).toEqual(['/equipes']);
});

test('after closing a tab, its right neighbour shows, else its left one, else none', () => {
  expect(nextScreenTabAfterClose(['/a', '/b', '/c'], '/b')).toBe('/c');
  expect(nextScreenTabAfterClose(['/a', '/b', '/c'], '/c')).toBe('/b');
  expect(nextScreenTabAfterClose(['/a'], '/a')).toBeNull();
  expect(nextScreenTabAfterClose(['/a'], '/x')).toBeNull();
});

test('the report screens show a tab only to people who may open Relatórios', () => {
  const reports = ['/relatorios', '/relatorios/planilhas', '/relatorios/personalizados/7'];
  const mayNothing = () => false;
  const mayReports = (permission: string) => permission === 'reports.custom';
  for (const path of reports) {
    expect(screenTabAllowed(screenTabOf(path)!, mayNothing), path).toBe(false);
    expect(screenTabAllowed(screenTabOf(path)!, mayReports), path).toBe(true);
  }
  expect(screenTabAllowed(screenTabOf('/equipes')!, mayNothing)).toBe(true);
});
