// @vitest-environment happy-dom
// Regression: the description saved almost every second while someone typed (800 ms after each
// pause), and each save became its own "mudou a descrição" in Registro. Now it saves by itself a
// set time after the first change not yet saved: 5 minutes unless the person chose another time,
// or never ("só ao concluir") in Meu perfil. Concluir, Esc, leaving the task and hiding the tab
// save at once; clicking elsewhere on the page does not. Opening an imported description and
// saving it unchanged sends nothing: the editor writes the same content its own way.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import type { DescriptionAutosaveMinutes } from '@rr/shared';
import { Description } from './Description.js';

const MINUTE = 60_000;

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.useRealTimers();
});

/** The description already being edited, as after Editar. */
function Editing({
  description,
  onSave,
  autosaveMinutes,
}: {
  description: string;
  onSave: (description: string | null) => void;
  autosaveMinutes?: DescriptionAutosaveMinutes;
}) {
  const [isEditing, setIsEditing] = useState(true);
  return (
    <Description
      description={description}
      canEdit
      onSave={onSave}
      isEditing={isEditing}
      onEditingChange={setIsEditing}
      {...(autosaveMinutes === undefined ? {} : { autosaveMinutes })}
    />
  );
}

function edit(description: string, autosaveMinutes?: DescriptionAutosaveMinutes) {
  const onSave = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <Editing description={description} onSave={onSave} autosaveMinutes={autosaveMinutes} />
      </QueryClientProvider>,
    ),
  );
  return onSave;
}

const editor = () =>
  (container.querySelector('[role="textbox"]') as unknown as { editor: Editor }).editor;

/** What typing does to the editor: new content, reported as a change. */
function type(html: string) {
  act(() => {
    editor().commands.setContent(html, { emitUpdate: true });
  });
}

function wait(milliseconds: number) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

test('by default it saves once, 5 minutes after the first change, however the typing goes', () => {
  const onSave = edit('<p>Antes</p>');

  for (let minute = 1; minute <= 4; minute++) {
    type(`<p>Palavra ${minute}</p>`);
    wait(MINUTE);
  }
  expect(onSave).not.toHaveBeenCalled();

  type('<p>Palavra 5</p>');
  wait(MINUTE);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith('<p>Palavra 5</p>');
});

test('the next change after a save waits its own full time', () => {
  const onSave = edit('<p>Antes</p>');
  type('<p>Um</p>');
  wait(5 * MINUTE);
  expect(onSave).toHaveBeenCalledTimes(1);

  type('<p>Um dois</p>');
  wait(5 * MINUTE - 1_000);
  expect(onSave).toHaveBeenCalledTimes(1);
  wait(1_000);
  expect(onSave).toHaveBeenCalledTimes(2);
});

test('the time the person chose in Meu perfil is the time it waits', () => {
  const onSave = edit('<p>Antes</p>', 1);
  type('<p>Depois</p>');

  wait(MINUTE);

  expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
});

test('"só ao concluir" never saves by itself; Concluir saves', () => {
  const onSave = edit('<p>Antes</p>', null);
  type('<p>Depois</p>');
  wait(60 * MINUTE);
  expect(onSave).not.toHaveBeenCalled();

  const concluir = [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Concluir',
  )!;
  act(() => concluir.click());

  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
});

test('clicking elsewhere on the page does not save', () => {
  const onSave = edit('<p>Antes</p>');
  type('<p>Depois</p>');

  act(() => {
    editor().commands.blur();
    editor().view.dom.dispatchEvent(new FocusEvent('blur'));
  });

  expect(onSave).not.toHaveBeenCalled();
});

test('hiding the tab saves what is waiting at once', () => {
  const onSave = edit('<p>Antes</p>');
  type('<p>Depois</p>');

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

  expect(onSave).toHaveBeenCalledWith('<p>Depois</p>');
});

test('an imported description written again by the editor, with nothing changed, is not saved', () => {
  // As the importer stores Runrun.it's lists: no paragraph inside the item.
  const onSave = edit('<p>Mudanças:</p><ul><li>login</li><li>relatórios</li></ul>');

  // A letter typed and erased: the editor then reports the same content in its own writing.
  type('<p>Mudanças:</p><ul><li><p>login!</p></li><li><p>relatórios</p></li></ul>');
  type('<p>Mudanças:</p><ul><li><p>login</p></li><li><p>relatórios</p></li></ul>');
  wait(60 * MINUTE);

  expect(onSave).not.toHaveBeenCalled();
});

test('opening an imported description that ends with a list saves nothing', () => {
  // The editor adds an empty line after a last list and reports it as a change; while reading,
  // a change is saved at once (a ticked box), so it must be a change of content to count.
  const onSave = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <Description
          description="<p>Mudanças:</p><ul><li>login</li></ul>"
          canEdit
          onSave={onSave}
          isEditing={false}
          onEditingChange={() => {}}
        />
      </QueryClientProvider>,
    ),
  );
  // What the browser's editor does on opening: an empty paragraph after the list, as an update.
  act(() => {
    const end = editor().state.doc.content.size;
    editor().commands.insertContentAt(end, '<p></p>', { updateSelection: false });
  });
  wait(60 * MINUTE);

  expect(onSave).not.toHaveBeenCalled();
});
