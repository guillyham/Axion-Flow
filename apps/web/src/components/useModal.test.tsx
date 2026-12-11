// "Fechar janelas ao clicar fora" (owner request 2026-12-11): with the person's choice on, a click
// on the dimmed area around a modal closes it the way its × and Esc do, one modal per click. Off
// (the default), such a click does nothing. Nothing typed and not saved is lost to a stray click.
// @vitest-environment happy-dom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { usePopover } from '../task/usePopover.js';
import { ClosesOnOutsideClick } from './closesOnOutsideClick.js';
import { useModal, type ModalOptions } from './useModal.js';

/** Where every dialog of these tests is drawn; OUTSIDE is a point on the dimmed area. */
const BOX = { left: 100, top: 100, right: 500, bottom: 400 };
const INSIDE = { clientX: 300, clientY: 200 };
const OUTSIDE = { clientX: 20, clientY: 20 };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLDialogElement.prototype, 'getBoundingClientRect').mockReturnValue(BOX as DOMRect);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function Modal({
  name,
  onClose,
  options,
  children,
}: {
  name: string;
  onClose: () => void;
  options?: ModalOptions;
  children?: ReactNode;
}) {
  const modal = useModal(onClose, options);
  return (
    <dialog ref={modal.ref} aria-label={name} onCancel={modal.onCancel}>
      {children}
    </dialog>
  );
}

const show = (isOn: boolean, content: ReactNode) =>
  act(() =>
    root.render(
      <ClosesOnOutsideClick.Provider value={isOn}>{content}</ClosesOnOutsideClick.Provider>,
    ),
  );
const modal = (name: string) => container.querySelector(`dialog[aria-label="${name}"]`)!;
const find = <Found extends HTMLElement>(selector: string) =>
  container.querySelector<Found>(selector)!;

type Point = { clientX: number; clientY: number };
const press = (target: Element, at: Point, button = 0) => {
  const init = { bubbles: true, isPrimary: true, button, ...at };
  act(() => void target.dispatchEvent(new PointerEvent('pointerdown', init)));
  act(() => void target.dispatchEvent(new MouseEvent('mousedown', init)));
};
const release = (target: Element, at: Point) =>
  act(() => void target.dispatchEvent(new MouseEvent('click', { bubbles: true, ...at })));
/** A whole click on the dimmed area around `name`: the browser aims it at the dialog itself. */
const clickOutside = (name: string) => {
  press(modal(name), OUTSIDE);
  release(modal(name), OUTSIDE);
};
/** Text typed into a field, which takes the focus first, as in the browser. */
const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    field.focus();
    field.value = text;
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });

test('a click outside does nothing while the choice is off', () => {
  const onClose = vi.fn();
  show(false, <Modal name="janela" onClose={onClose} />);
  clickOutside('janela');
  expect(onClose).not.toHaveBeenCalled();
});

test('a click outside closes the modal while the choice is on', () => {
  const onClose = vi.fn();
  show(true, <Modal name="janela" onClose={onClose} />);
  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('turning the choice on applies to a modal that is already open', () => {
  const onClose = vi.fn();
  show(false, <Modal name="janela" onClose={onClose} />);
  show(true, <Modal name="janela" onClose={onClose} />);
  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a click inside does not close, on the content or on the edge of the dialog itself', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <p>texto</p>
    </Modal>,
  );
  press(find('p'), INSIDE);
  release(find('p'), INSIDE);
  press(modal('janela'), INSIDE);
  release(modal('janela'), INSIDE);
  expect(onClose).not.toHaveBeenCalled();
});

// The browser sends the click of a drag to what holds both ends: the dialog.
test('selecting text and releasing the mouse outside does not close, nor the other way round', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <p>texto</p>
    </Modal>,
  );
  press(find('p'), INSIDE);
  release(modal('janela'), OUTSIDE);
  press(modal('janela'), OUTSIDE);
  release(modal('janela'), INSIDE);
  expect(onClose).not.toHaveBeenCalled();
});

test('a press of the right button outside does not close', () => {
  const onClose = vi.fn();
  show(true, <Modal name="janela" onClose={onClose} />);
  press(modal('janela'), OUTSIDE, 2);
  release(modal('janela'), OUTSIDE);
  expect(onClose).not.toHaveBeenCalled();
});

test('a list of the modal drawn outside its box is part of the modal', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <ul style={{ position: 'fixed' }} />
    </Modal>,
  );
  press(find('ul'), OUTSIDE);
  release(find('ul'), OUTSIDE);
  expect(onClose).not.toHaveBeenCalled();
});

function List() {
  const popover = usePopover();
  return (
    <div ref={popover.root}>
      <button type="button" onClick={() => popover.setOpen(true)} />
      {popover.open && <ul />}
    </div>
  );
}

// As with Esc: the first one closes the list, the next one the modal.
test('with a list open, the first click outside closes only the list', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <List />
    </Modal>,
  );
  act(() => find('button').click());
  expect(find('ul')).not.toBeNull();

  clickOutside('janela');
  expect(find('ul')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(1);
});

function Stacked({ onCloseUnder }: { onCloseUnder: () => void }) {
  const [isTopOpen, setTopOpen] = useState(true);
  return (
    <Modal name="de baixo" onClose={onCloseUnder}>
      {isTopOpen && <Modal name="de cima" onClose={() => setTopOpen(false)} />}
    </Modal>
  );
}

test('of stacked modals only the top one closes, one per click', () => {
  const onCloseUnder = vi.fn();
  show(true, <Stacked onCloseUnder={onCloseUnder} />);

  clickOutside('de cima');
  expect(modal('de cima')).toBeNull();
  expect(onCloseUnder).not.toHaveBeenCalled();

  clickOutside('de baixo');
  expect(onCloseUnder).toHaveBeenCalledTimes(1);
});

test('typed text that is not saved keeps the modal open', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <textarea defaultValue="como estava" />
    </Modal>,
  );
  const box = find<HTMLTextAreaElement>('textarea');

  type(box, 'como estava, e mais');
  clickOutside('janela');
  expect(onClose).not.toHaveBeenCalled();

  // Back as it was, or emptied: nothing left to lose.
  type(box, 'como estava');
  clickOutside('janela');
  type(box, '');
  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(2);
});

test('typed rich text keeps the modal open, and so does a picture pasted into it', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <div contentEditable suppressContentEditableWarning tabIndex={0} />
    </Modal>,
  );
  const editor = find('[contenteditable]');
  act(() => editor.focus());
  editor.innerHTML = '<p>texto</p>';
  clickOutside('janela');
  editor.innerHTML = '<p><img alt="captura" /></p>';
  clickOutside('janela');
  expect(onClose).not.toHaveBeenCalled();
});

test('a search box holds nothing to lose', () => {
  const onClose = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={onClose}>
      <input type="search" />
    </Modal>,
  );
  type(find<HTMLInputElement>('input'), 'nome');
  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a form that knows whether it is saved says so, with data-unsaved', () => {
  const onClose = vi.fn();
  const form = (unsaved: boolean) => (
    <Modal name="janela" onClose={onClose}>
      <form data-unsaved={unsaved}>
        <input type="text" />
      </form>
    </Modal>
  );
  show(true, form(true));
  clickOutside('janela');
  expect(onClose).not.toHaveBeenCalled();

  type(find<HTMLInputElement>('input'), 'já salvo');
  show(true, form(false));
  clickOutside('janela');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a modal that asks about unsaved changes itself is left to ask', () => {
  const askBeforeClosing = vi.fn();
  show(
    true,
    <Modal name="janela" onClose={askBeforeClosing} options={{ asksAboutUnsaved: true }}>
      <input type="text" />
    </Modal>,
  );
  type(find<HTMLInputElement>('input'), 'texto');
  clickOutside('janela');
  expect(askBeforeClosing).toHaveBeenCalledTimes(1);
});

// Personalizar cards closed on an outside click before the choice existed.
test('a panel that always closed on an outside click still does while the choice is off', () => {
  const onClose = vi.fn();
  show(
    false,
    <Modal name="painel" onClose={onClose} options={{ alwaysClosesOnOutsideClick: true }} />,
  );
  clickOutside('painel');
  expect(onClose).toHaveBeenCalledTimes(1);
});
