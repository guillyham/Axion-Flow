// @vitest-environment happy-dom
// A task's tab keeps the person's place: scroll a task, go to another tab, come back, and the task
// shows the same part scrolled as far as before (owner report 2026-12-21: it went back to the top).
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { forgetTaskTabPlace, useTaskTabPlace } from './taskTabPlace.js';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  forgetTaskTabPlace(7);
});

/** A task's parts as TaskParts draws them: the open part's name, and the panel that scrolls. */
function Parts({ number, isTab }: { number: number; isTab: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const place = useTaskTabPlace(number, isTab, panel);
  return (
    <>
      <output>{place.firstPart}</output>
      <button type="button" onClick={() => place.rememberPart('comments')}>
        Comentários
      </button>
      <div className="panel" ref={panel} onScroll={() => place.rememberScroll('description')} />
    </>
  );
}

const panel = () => container.querySelector<HTMLDivElement>('.panel')!;
const openPart = () => container.querySelector('output')!.textContent;

function show(isTab = true) {
  act(() => root.render(<Parts key={Math.random()} number={7} isTab={isTab} />));
}

function hide() {
  act(() => root.render(<></>));
}

function scrollPanelTo(top: number) {
  act(() => {
    panel().scrollTop = top;
    panel().dispatchEvent(new Event('scroll'));
  });
}

async function nextFrames() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

test('a task tab left and shown again is scrolled as far as it was', async () => {
  show();
  scrollPanelTo(480);

  hide();
  show();
  await nextFrames();

  expect(panel().scrollTop).toBe(480);
});

test('a task tab shown again opens on the part that was open', () => {
  show();
  act(() => container.querySelector('button')!.click());

  hide();
  show();

  expect(openPart()).toBe('comments');
});

test('a closed tab forgets the place: the task opens anew at the top of Descrição', async () => {
  show();
  scrollPanelTo(480);

  hide();
  forgetTaskTabPlace(7);
  show();
  await nextFrames();

  expect(panel().scrollTop).toBe(0);
  expect(openPart()).toBe('description');
});

test('a task window or mini window keeps no place: each opening starts at the top', async () => {
  show(false);
  scrollPanelTo(480);

  hide();
  show(false);
  await nextFrames();

  expect(panel().scrollTop).toBe(0);
});
