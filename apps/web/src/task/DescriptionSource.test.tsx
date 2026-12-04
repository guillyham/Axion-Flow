// @vitest-environment happy-dom
// Descrição's Código / Visual switch: while writing, the description can be shown and edited as
// Markdown, and what is saved from Código is the same HTML the visual editor saves. The choice of
// view is remembered per person.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { keys } from '../queries.js';
import { Description } from './Description.js';

const USER_ID = 'user-1';
let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  localStorage.clear();
});

function EditableDescription(props: {
  description: string | null;
  onSave: (description: string | null) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <>
      {!isEditing && (
        <button type="button" onClick={() => setIsEditing(true)}>
          Editar
        </button>
      )}
      <Description {...props} canEdit isEditing={isEditing} onEditingChange={setIsEditing} />
    </>
  );
}

function show(description: string | null, onSave = vi.fn()) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Who is signed in, as the app loads it before any screen.
  queryClient.setQueryData(keys.me, { id: USER_ID });
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <EditableDescription description={description} onSave={onSave} />
      </QueryClientProvider>,
    ),
  );
  return onSave;
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (candidate) =>
      candidate.textContent?.trim() === name || candidate.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

const sourceBox = () =>
  container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Descrição da tarefa em Markdown"]',
  );
const textBox = () => container.querySelector<HTMLElement>('[role="textbox"]')!;
const editorOf = (element: HTMLElement) => (element as unknown as { editor: Editor }).editor;

/** Types into the text box the way React sees it: a new value, then an input event. */
function typeSource(text: string) {
  const box = sourceBox()!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Código / Visual in Descrição', () => {
  test('Código shows the description as Markdown in a text box, without the formatting buttons', () => {
    show('<h2>Objetivo</h2><p><strong>Prioridade:</strong> Alta</p>');
    act(() => button('Editar').click());
    expect(sourceBox()).toBeNull();

    act(() => button('Código').click());
    expect(sourceBox()!.value).toBe('## Objetivo\n\n**Prioridade:** Alta');
    expect(document.activeElement).toBe(sourceBox());
    expect(container.querySelector('[aria-label="Negrito"]')).toBeNull();
    expect(button('Visual').getAttribute('title')).toBe('Voltar ao editor visual');
    expect(button('Concluir')).toBeTruthy();
  });

  test('Markdown typed in Código shows formatted on going back to Visual', () => {
    show('<p>Antes</p>');
    act(() => button('Editar').click());
    act(() => button('Código').click());
    typeSource('## Objetivo\n\n- [x] feito\n- [ ] falta');

    act(() => button('Visual').click());
    expect(sourceBox()).toBeNull();
    expect(textBox().querySelector('h2')?.textContent).toBe('Objetivo');
    expect(textBox().querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(button('Negrito')).toBeTruthy();
  });

  test('saving from Código sends the same HTML as saving the same content from Visual', () => {
    const fromVisual = show('<p>Antes</p>');
    act(() => button('Editar').click());
    act(() => {
      editorOf(textBox()).commands.setContent(
        '<h2>Objetivo</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>feito</p></li></ul>',
        { emitUpdate: true },
      );
    });
    act(() => button('Concluir').click());
    act(() => root?.unmount());
    container.remove();

    const fromSource = show('<p>Antes</p>');
    act(() => button('Editar').click());
    act(() => button('Código').click());
    typeSource('## Objetivo\n\n- [x] feito');
    act(() => button('Concluir').click());

    expect(fromVisual).toHaveBeenCalledTimes(1);
    expect(fromSource).toHaveBeenCalledTimes(1);
    expect(fromSource.mock.calls[0]![0]).toBe(fromVisual.mock.calls[0]![0]);
  });

  test('leaving the text box in Código does not save, as in Visual; Concluir does', () => {
    const onSave = show('<p>Antes</p>');
    act(() => button('Editar').click());
    act(() => button('Código').click());
    typeSource('Depois');
    act(() => sourceBox()!.blur());
    expect(onSave).not.toHaveBeenCalled();

    act(() => button('Concluir').click());
    expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
  });

  test('Esc in Código saves and goes back to reading, formatted', () => {
    const onSave = show('<p>Antes</p>');
    act(() => button('Editar').click());
    act(() => button('Código').click());
    typeSource('**Depois**');
    act(() => {
      sourceBox()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onSave).toHaveBeenCalledWith('<p><strong>Depois</strong></p>');
    expect(sourceBox()).toBeNull();
    expect(textBox().querySelector('strong')?.textContent).toBe('Depois');
  });

  // Owner rule (2026-12-03): Visual is the default; Código is opt-in each time, never remembered.
  test('Editar always opens in Visual, even after Código was used last time', () => {
    show('<p>Texto</p>');
    act(() => button('Editar').click());
    act(() => button('Código').click());
    expect(sourceBox()).not.toBeNull();
    act(() => root?.unmount());
    container.remove();

    show('<p>Texto</p>');
    act(() => button('Editar').click());

    expect(sourceBox()).toBeNull();
    expect(textBox().querySelector('p')?.textContent).toBe('Texto');
  });

  test('an image with its size survives a trip through Código', () => {
    const image =
      '<img data-attachment-id="01ARZ3NDEKTSV4RRFFQ69G5FAV" src="/api/v1/attachments/01ARZ3NDEKTSV4RRFFQ69G5FAV/download" alt="tela" width="240">';
    const onSave = show(`<p>Antes</p>${image}`);
    act(() => button('Editar').click());
    act(() => button('Código').click());
    expect(sourceBox()!.value).toContain('width="240"');
    typeSource(sourceBox()!.value.replace('Antes', 'Depois'));
    act(() => button('Concluir').click());
    expect(onSave.mock.calls[0]![0]).toContain(image);
    expect(onSave.mock.calls[0]![0]).toContain('<p>Depois</p>');
  });
});
