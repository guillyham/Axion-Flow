// @vitest-environment happy-dom
// The task screen's Descrição opens for reading, and Editar / Concluir switch to the editor and back.
// Editar is a pencil in the tab row (TaskParts), so these tests put it beside the description the
// same way, sharing the mode.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { Description, EditDescriptionButton } from './Description.js';

const CHECKLIST =
  '<ul data-type="taskList">' +
  '<li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Homologação</p></div></li>' +
  '</ul>';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

/** Editar and the description, sharing whether it is being edited, as in the tab row. */
function DescriptionWithEditar(props: {
  description: string | null;
  canEdit: boolean;
  onSave: (description: string | null) => void;
  taskNumber?: number;
  title?: string;
}) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <>
      {props.canEdit && !isEditing && <EditDescriptionButton onClick={() => setIsEditing(true)} />}
      <Description {...props} isEditing={isEditing} onEditingChange={setIsEditing} />
    </>
  );
}

function show(
  description: string | null,
  onSave = vi.fn(),
  canEdit = true,
  task: { taskNumber?: number; title?: string } = {},
) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // The editor shows task links' titles, which it reads through TanStack Query.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <DescriptionWithEditar
          description={description}
          canEdit={canEdit}
          onSave={onSave}
          {...task}
        />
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

/** Tiptap keeps its editor on the text box's element. */
const editorOf = (element: HTMLElement) => (element as unknown as { editor: Editor }).editor;
const toolbar = () => container.querySelector('[role="toolbar"]');
const textBox = () => container.querySelector<HTMLElement>('[role="textbox"]')!;

describe('Descrição on the task screen', () => {
  test('opens for reading: formatted text, no toolbar, not editable', () => {
    show('<h2>Objetivo</h2><p>Texto</p>');
    expect(textBox().querySelector('h2')?.textContent).toBe('Objetivo');
    expect(toolbar()).toBeNull();
    expect(textBox().getAttribute('contenteditable')).toBe('false');
    expect(button('Editar')).toBeTruthy();
  });

  test('Editar is a pencil with no text, named and titled "Editar"', () => {
    show('<p>Texto</p>');
    const editar = button('Editar');
    expect(editar.textContent?.trim()).toBe('');
    expect(editar.querySelector('svg')).not.toBeNull();
    expect(editar.getAttribute('aria-label')).toBe('Editar');
    expect(editar.getAttribute('title')).toBe('Editar');
  });

  test('Editar opens the editor with its toolbar; Concluir saves and goes back to reading', () => {
    const onSave = show('<p>Antes</p>');
    act(() => button('Editar').click());
    expect(toolbar()).not.toBeNull();
    expect(textBox().getAttribute('contenteditable')).toBe('true');

    act(() => {
      editorOf(textBox()).commands.setContent('<p>Depois</p>', { emitUpdate: true });
    });
    expect(onSave).not.toHaveBeenCalled(); // still within the autosave pause

    act(() => button('Concluir').click());
    expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
    expect(toolbar()).toBeNull();
    expect(textBox().getAttribute('contenteditable')).toBe('false');
  });

  test("Concluir stands at the toolbar's right end", () => {
    show('<p>Texto</p>');
    act(() => button('Editar').click());
    const end = toolbar()!.querySelector('.rich-toolbar__end')!;
    expect(end.lastElementChild?.textContent?.trim()).toBe('Concluir');
    expect(end.querySelector('[aria-label="Abrir atalhos de teclado"]')).not.toBeNull();
  });

  test('Editar puts the cursor at the start of a long text, not at its end', () => {
    const paragraphs = Array.from({ length: 30 }, (_, index) => `<p>Linha ${index}</p>`).join('');
    show(paragraphs);
    act(() => button('Editar').click());
    // Position 1 is inside the first paragraph; the end would scroll a long text to its bottom.
    expect(editorOf(textBox()).state.selection.from).toBe(1);
  });

  test('Esc while editing goes back to reading', () => {
    show('<p>Texto</p>');
    act(() => button('Editar').click());
    act(() => {
      textBox().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(toolbar()).toBeNull();
    expect(button('Editar')).toBeTruthy();
  });

  test('an empty description shows the prompt, which opens the editor', () => {
    show(null);
    expect(toolbar()).toBeNull();
    act(() => button('Escreva aqui o que precisa ser feito.').click());
    expect(toolbar()).not.toBeNull();
    expect(button('Concluir')).toBeTruthy();
  });

  test('ticking a box while reading saves that change at once', () => {
    const onSave = show(CHECKLIST);
    const checkbox = textBox().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => checkbox.click());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![0]).toContain('data-checked="true"');
    expect(toolbar()).toBeNull();
  });

  // Regression (#64191): a follower without "pode editar" could open the editor and tick boxes.
  describe('for someone who may not edit the task', () => {
    test('a box cannot be ticked, and nothing is saved', () => {
      const onSave = show(CHECKLIST, vi.fn(), false);
      const checkbox = textBox().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      act(() => checkbox.click());
      expect(onSave).not.toHaveBeenCalled();
      expect(checkbox.checked).toBe(false);
    });

    test('an empty description says so, with no prompt to write one', () => {
      show(null, vi.fn(), false);
      expect(container.textContent).toContain('Sem descrição.');
      expect(container.querySelector('button')).toBeNull();
    });
  });
});

// The owner's request (2026-12-10): Expandir, as in Runrun.it, grows the editor into a panel over
// almost the whole window, with the task's number and title on top, and Recolher brings it back.
// It is the same editor, so nothing typed, undone or selected is lost on the way.
describe("Expandir on the task screen's Descrição", () => {
  const TASK = { taskNumber: 64211, title: 'Mudanças Fatura Personalizada' };
  const panel = () => container.querySelector<HTMLElement>('.rich-text[data-expanded]');
  /** The toolbar group just after the one that ends with Bloco de código. */
  const expandGroup = () =>
    button('Bloco de código').closest('.rich-toolbar__group')!.nextElementSibling;
  /** Tiptap moves the focus on the next animation frame. */
  const nextFrame = () =>
    act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

  test('Expandir is offered only while editing, with an icon and the tooltip "Expandir"', () => {
    show('<p>Texto</p>', vi.fn(), true, TASK);
    expect(container.querySelector('[aria-label="Expandir"]')).toBeNull();

    act(() => button('Editar').click());

    const expand = button('Expandir');
    // In a group of its own, right after Bloco de código (owner, 2026-12-10), not by Concluir.
    expect(expand.closest('.rich-toolbar__group')).toBe(expandGroup());
    expect(expand.closest('.rich-toolbar__end')).toBeNull();
    expect(expand.getAttribute('title')).toBe('Expandir');
    expect(expand.querySelector('svg')).not.toBeNull();
    expect(expand.textContent?.trim()).toBe('');
  });

  test('expanding keeps the same editor, its unsaved text and its undo history', () => {
    const onSave = show('<p>Antes</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    const editor = editorOf(textBox());
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' e depois');
    });

    act(() => button('Expandir').click());

    expect(panel()).not.toBeNull();
    expect(editorOf(textBox())).toBe(editor);
    expect(textBox().textContent).toBe('Antes e depois');
    expect(editor.can().undo()).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    act(() => button('Desfazer').click());
    expect(textBox().textContent).toBe('Antes');
  });

  test('the expanded panel shows the task number and title, and keeps the cursor in the text', async () => {
    show('<p>Texto</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    await nextFrame(); // Editar's own move of the focus into the text

    // As after pressing it from the keyboard: the button has the focus.
    act(() => button('Expandir').focus());
    act(() => button('Expandir').click());
    await nextFrame();

    const heading = panel()!.querySelector('.rich-text__expanded-heading');
    expect(heading?.textContent).toContain('#64211');
    expect(heading?.textContent).toContain('Mudanças Fatura Personalizada');
    expect(panel()!.getAttribute('role')).toBe('dialog');
    expect(panel()!.getAttribute('aria-label')).toBe('#64211 Mudanças Fatura Personalizada');
    expect(textBox().contains(document.activeElement)).toBe(true);
  });

  test("Recolher, in Expandir's place, brings the editor back and keeps the cursor in it", async () => {
    show('<p>Texto</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    await nextFrame(); // Editar's own move of the focus into the text
    act(() => button('Expandir').click());

    const shrink = button('Recolher');
    expect(shrink.getAttribute('title')).toBe('Recolher');
    expect(shrink.closest('.rich-toolbar__group')).toBe(expandGroup());
    act(() => shrink.focus());
    act(() => shrink.click());
    await nextFrame();

    expect(panel()).toBeNull();
    expect(toolbar()).not.toBeNull();
    expect(textBox().contains(document.activeElement)).toBe(true);
  });

  test('Esc first only collapses the panel, keeping the text being edited; a second Esc concludes', () => {
    const onSave = show('<p>Antes</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    act(() => {
      editorOf(textBox()).commands.setContent('<p>Depois</p>', { emitUpdate: true });
    });
    act(() => button('Expandir').click());

    const escape = () =>
      textBox().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    act(escape);

    expect(panel()).toBeNull();
    expect(toolbar()).not.toBeNull();
    expect(textBox().textContent).toBe('Depois');
    expect(onSave).not.toHaveBeenCalled();

    act(escape);
    expect(toolbar()).toBeNull();
    expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
  });

  test('Concluir in the panel saves, leaves editing and closes the panel', () => {
    const onSave = show('<p>Antes</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    act(() => {
      editorOf(textBox()).commands.setContent('<p>Depois</p>', { emitUpdate: true });
    });
    act(() => button('Expandir').click());

    act(() => button('Concluir').click());

    expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
    expect(panel()).toBeNull();
    expect(toolbar()).toBeNull();
  });

  test('in Código, Expandir is still there and the panel keeps the Markdown text', () => {
    show('<p>Texto</p>', vi.fn(), true, TASK);
    act(() => button('Editar').click());
    act(() => button('Código').click());

    act(() => button('Expandir').click());

    expect(panel()).not.toBeNull();
    expect(panel()!.querySelector('textarea')?.value).toBe('Texto');
    act(() => button('Recolher').click());
    expect(panel()).toBeNull();
  });
});
