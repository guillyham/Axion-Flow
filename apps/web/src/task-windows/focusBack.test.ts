// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest';
import { focusBack } from './focusBack.js';

afterEach(() => {
  document.body.innerHTML = '';
});

test('focus goes back to the element that had it, when it is still on the page', () => {
  document.body.innerHTML = '<main><button id="card">#12</button></main>';
  const card = document.getElementById('card')!;

  focusBack(card);

  expect(document.activeElement).toBe(card);
});

test("focus goes to the page's main area when that element has gone (the screen changed)", () => {
  document.body.innerHTML = '<main><h1>Quadro</h1></main>';
  const removed = document.createElement('button');

  focusBack(removed);

  expect(document.activeElement).toBe(document.querySelector('main'));
});
