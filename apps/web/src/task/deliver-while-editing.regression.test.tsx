// @vitest-environment happy-dom
// Regression (owner report 2026-12-09): with the description open in the editor and changes not
// saved yet, Entregar delivered the task and the changes were lost without a word (a finished
// task's description is locked, so their save was refused). Now a delivery asks first: "Você está
// editando a tarefa atual, quer entregar sem salvar? Todas as alterações serão perdidas!"
// Entregar sem salvar delivers and drops the changes; Continuar editando keeps them, still open.
import type { StageResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { Description, type UnsavedEdits } from './Description.js';
import { useDeliveryCheck } from './useDeliveryCheck.js';

const QUESTION =
  'Você está editando a tarefa atual, quer entregar sem salvar? Todas as alterações serão perdidas!';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function stage(id: string, timeBehaviour: StageResponse['timeBehaviour']): StageResponse {
  return { id, name: id, timeBehaviour, isAborted: false } as StageResponse;
}
const STAGES = [
  stage('Trabalhando', 'counting'),
  stage('Pausado', 'paused'),
  stage('Entregue', 'done'),
];

/** The task screen's two halves as far as this goes: Descrição being edited, and the moves. */
function EditingWithMoves({
  onMove,
  onSave,
}: {
  onMove: (stageId: string) => void;
  onSave: (description: string | null) => void;
}) {
  const unsavedEdits = useRef<UnsavedEdits | null>(null);
  const [isEditing, setIsEditing] = useState(true);
  const check = useDeliveryCheck(STAGES, unsavedEdits, onMove);
  return (
    <>
      <Description
        description="<p>Antes</p>"
        canEdit
        onSave={onSave}
        isEditing={isEditing}
        onEditingChange={setIsEditing}
        unsavedEdits={unsavedEdits}
      />
      <button type="button" onClick={() => check.moveTo('Entregue')}>
        Entregar
      </button>
      <button type="button" onClick={() => check.moveTo('Pausado')}>
        Pausar
      </button>
      {check.question}
    </>
  );
}

function editing() {
  const onMove = vi.fn();
  const onSave = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <EditingWithMoves onMove={onMove} onSave={onSave} />
      </QueryClientProvider>,
    ),
  );
  return { onMove, onSave };
}

const editor = () =>
  (container.querySelector('[role="textbox"]') as unknown as { editor: Editor }).editor;

function type(html: string) {
  act(() => {
    editor().commands.setContent(html, { emitUpdate: true });
  });
}

function click(name: string, within: ParentNode = container) {
  const button = [...within.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  )!;
  act(() => button.click());
}

const question = () => container.querySelector<HTMLElement>('[role="alertdialog"]');

test('Entregar with unsaved description changes asks first, and nothing moves yet', () => {
  const { onMove } = editing();
  type('<p>Depois</p>');

  click('Entregar');

  expect(question()!.textContent).toContain(QUESTION);
  expect(onMove).not.toHaveBeenCalled();
});

test('Continuar editando keeps the changes, still in the editor, and moves nothing', () => {
  const { onMove, onSave } = editing();
  type('<p>Depois</p>');
  click('Entregar');

  click('Continuar editando', question()!);

  expect(question()).toBeNull();
  expect(editor().isEditable).toBe(true);
  expect(editor().getHTML()).toBe('<p>Depois</p>');
  expect(onMove).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});

test('Entregar sem salvar delivers and drops the changes, even when the screen goes', () => {
  const { onMove, onSave } = editing();
  type('<p>Depois</p>');
  click('Entregar');

  click('Entregar sem salvar', question()!);

  expect(question()).toBeNull();
  expect(onMove).toHaveBeenCalledWith('Entregue');
  expect(editor().isEditable).toBe(false);
  act(() => root?.unmount());
  root = undefined;
  expect(onSave).not.toHaveBeenCalled();
});

test('with nothing changed, Entregar delivers at once', () => {
  const { onMove } = editing();

  click('Entregar');

  expect(question()).toBeNull();
  expect(onMove).toHaveBeenCalledWith('Entregue');
});

test('a move that does not deliver does not ask', () => {
  const { onMove } = editing();
  type('<p>Depois</p>');

  click('Pausar');

  expect(question()).toBeNull();
  expect(onMove).toHaveBeenCalledWith('Pausado');
});
