// @vitest-environment happy-dom
// Where each screen tab was last, so clicking it brings the screen back with its filters and its
// scroll (screenTabAddresses.ts).
import { afterEach, expect, test } from 'vitest';
import {
  rememberScreenTabAddress,
  rememberScreenTabScroll,
  screenTabAddress,
  screenTabScroll,
} from './screenTabAddresses.js';

afterEach(() => {
  sessionStorage.clear();
});

test('a screen tab goes back to the address it was last at', () => {
  rememberScreenTabAddress('/projetos?filter=%22open%22&search=%22site%22');
  expect(screenTabAddress('/projetos')).toBe('/projetos?filter=%22open%22&search=%22site%22');
});

test('a screen never seen in this browser tab opens at its own address', () => {
  expect(screenTabAddress('/equipes')).toBe('/equipes');
});

test('the task window over a screen is not reopened by its tab', () => {
  rememberScreenTabAddress('/equipes?task=12');
  expect(screenTabAddress('/equipes')).toBe('/equipes');
  rememberScreenTabAddress('/pessoas/p1?view=%22list%22&task=12');
  expect(screenTabAddress('/pessoas/p1')).toBe('/pessoas/p1?view=%22list%22');
});

test('Eu keeps its own memory of its view, so its tab always goes to Eu', () => {
  rememberScreenTabAddress('/eu?view=%22board%22');
  expect(screenTabAddress('/eu')).toBe('/eu');
});

test('a broken memory reads as nothing remembered', () => {
  sessionStorage.setItem('rr.screenTabAddresses', '{not json');
  expect(screenTabAddress('/projetos')).toBe('/projetos');
  sessionStorage.setItem('rr.screenTabAddresses', JSON.stringify({ '/projetos': 3 }));
  expect(screenTabAddress('/projetos')).toBe('/projetos');
});

test('a screen tab comes back scrolled where its screen was left', () => {
  rememberScreenTabScroll('/projetos', { page: { top: 640, left: 0 } });
  expect(screenTabScroll('/projetos')).toEqual({ page: { top: 640, left: 0 } });
  expect(screenTabScroll('/equipes')).toEqual({});
  sessionStorage.setItem('rr.screenTabScroll', JSON.stringify({ '/projetos': { page: 'x' } }));
  expect(screenTabScroll('/projetos')).toEqual({});
});
