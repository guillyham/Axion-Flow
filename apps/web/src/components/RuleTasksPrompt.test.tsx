// @vitest-environment happy-dom
// The "Criar em outro quadro" prompt (owner, 2026-12-10: "the prompt has to show up to the user
// that moves the task to the stage that procs the events"; ask before creating). A move whose
// answer lists rule offers asks the mover: Criar runs each rule, Agora não leaves them waiting.
// After a delivery that also offers the chain's next step, that question comes first. Requests are
// mocked; nothing reaches the network.
import type { NextFollowupResponse, RuleTasksOfferResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { FollowupPromptProvider, useOfferAfterMove } from './FollowupPrompt.js';

const offer = (taskNumber: number, extra: Partial<RuleTasksOfferResponse> = {}) => ({
  taskNumber,
  automationId: 'rule-1',
  automationName: 'Especificação pronta → Sprint',
  targetBoardName: 'Sprint 161',
  createdTypeName: 'Implementação Web',
  followupTypeNames: ['Revisar o código', 'Testar funcionalidade'],
  ...extra,
});
const followup: NextFollowupResponse = {
  id: 'f1',
  title: '[REV] 64262 - Tela de login',
  typeName: 'Revisão',
};

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom's <dialog> has no showModal.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
});

/** A screen that has just moved a task, with what the move answered. */
function Moved({
  answer,
}: {
  answer: { nextFollowup: NextFollowupResponse | null; ruleOffers: RuleTasksOfferResponse[] };
}) {
  const offerAfterMove = useOfferAfterMove();
  useEffect(() => offerAfterMove(answer), [answer, offerAfterMove]);
  return null;
}

async function showMoved(answer: {
  nextFollowup: NextFollowupResponse | null;
  ruleOffers: RuleTasksOfferResponse[];
}) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  await act(async () =>
    root!.render(
      <QueryClientProvider client={client}>
        <FollowupPromptProvider>
          <Moved answer={answer} />
        </FollowupPromptProvider>
      </QueryClientProvider>,
    ),
  );
}

const dialogTitle = () =>
  container!.querySelector('[role="alertdialog"] .modal__title')?.textContent;
const dialogText = () => container!.querySelector('[role="alertdialog"]')?.textContent ?? '';

async function clickButton(label: string) {
  const button = [...container!.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === label,
  )!;
  await act(async () => button.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test('the mover is asked before the rule creates its task and steps; Criar runs it', async () => {
  const create = vi
    .spyOn(api, 'createRuleTasks')
    .mockResolvedValue({ outcome: 'created', createdTaskNumber: 64278, skipReason: null });
  await showMoved({ nextFollowup: null, ruleOffers: [offer(64262)] });

  expect(dialogTitle()).toBe('Criar as tarefas em Sprint 161?');
  expect(dialogText()).toContain('Implementação Web');
  expect(dialogText()).toContain('depois Revisar o código, Testar funcionalidade');
  await clickButton('Criar');

  expect(create).toHaveBeenCalledWith(64262, 'rule-1');
  expect(container!.querySelector('[role="alertdialog"]')).toBeNull();
});

test('Agora não creates nothing and closes', async () => {
  const create = vi.spyOn(api, 'createRuleTasks');
  await showMoved({ nextFollowup: null, ruleOffers: [offer(64262)] });

  await clickButton('Agora não');

  expect(create).not.toHaveBeenCalled();
  expect(container!.querySelector('[role="alertdialog"]')).toBeNull();
});

test('a delivery that also offers the next step asks that first, then the rule', async () => {
  vi.spyOn(api, 'createFollowup');
  await showMoved({ nextFollowup: followup, ruleOffers: [offer(64262)] });

  expect(dialogTitle()).toBe(`Criar a próxima tarefa: ${followup.title}?`);
  await clickButton('Agora não');

  expect(dialogTitle()).toBe('Criar as tarefas em Sprint 161?');
});

test('several tasks moved at once: one question, each task named, Criar runs every rule', async () => {
  const create = vi
    .spyOn(api, 'createRuleTasks')
    .mockResolvedValue({ outcome: 'created', createdTaskNumber: null, skipReason: null });
  await showMoved({
    nextFollowup: null,
    ruleOffers: [offer(64262), offer(64263, { followupTypeNames: [] })],
  });

  expect(dialogTitle()).toBe('Criar as tarefas em outros quadros?');
  expect(dialogText()).toContain('#64262');
  expect(dialogText()).toContain('#64263');
  await clickButton('Criar');

  expect(create.mock.calls).toEqual([
    [64262, 'rule-1'],
    [64263, 'rule-1'],
  ]);
});

test('a Criar that fails says why and keeps the question open', async () => {
  vi.spyOn(api, 'createRuleTasks').mockRejectedValue(new Error('sem permissão'));
  await showMoved({ nextFollowup: null, ruleOffers: [offer(64262)] });

  await clickButton('Criar');

  expect(container!.querySelector('[role="alert"]')!.textContent).toBe(
    'Não foi possível criar: sem permissão',
  );
});
