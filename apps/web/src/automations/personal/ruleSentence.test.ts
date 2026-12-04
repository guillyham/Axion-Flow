import { describe, expect, it } from 'vitest';
import i18n from '../../i18n/index.js';
import { emptyDraft, type AutomationDraft } from './automationDraft.js';
import { cardLine, ruleSentence, summaryParts, type AutomationNames } from './ruleSentence.js';

const t = i18n.t;
const ME = 'ME';

const lookup =
  (entries: Record<string, string>) =>
  (id: string): string | undefined =>
    entries[id];

const names: AutomationNames = {
  meId: ME,
  boards: lookup({ B161: 'Sprint 161' }),
  projects: lookup({ P1: 'Portal' }),
  taskTypes: lookup({ T1: 'Bug' }),
  stages: lookup({ S1: 'Em revisão', S2: 'Aguardando' }),
  tags: lookup({ G1: 'Em andamento', G2: 'Revisar' }),
  people: lookup({ ME: 'Felipe', U2: 'Rafael' }),
};

const draft = (fields: Partial<AutomationDraft>): AutomationDraft => ({
  ...emptyDraft(),
  name: 'Regra',
  ...fields,
});

describe('Em resumo', () => {
  it('reads the trigger and the actions in order as one pt-BR sentence', () => {
    const rule = draft({
      trigger: 'mentioned',
      actorScope: 'others',
      actions: [{ kind: 'set_urgent' }, { kind: 'follow' }, { kind: 'notify_me' }],
    });
    expect(ruleSentence(t, rule, names)).toBe(
      'Quando alguém me mencionar num comentário, então marcar como urgente, seguir a tarefa e me avisar.',
    );
  });

  it('says whose action starts the rule', () => {
    const created = (actorScope: AutomationDraft['actorScope']) =>
      summaryParts(t, draft({ trigger: 'task_created', actorScope }), names).when;
    expect(created('me')).toBe('eu criar uma tarefa');
    expect(created('others')).toBe('outra pessoa criar uma tarefa');
    expect(created('anyone')).toBe('uma tarefa for criada');
  });

  it('names the column of "Entrar na coluna", or leaves a gap until it is chosen', () => {
    const moved = (triggerStageId: string | null) =>
      summaryParts(
        t,
        draft({ trigger: 'task_moved_to_stage', actorScope: 'anyone', triggerStageId }),
        names,
      ).when;
    expect(moved('S1')).toBe('uma tarefa entrar na coluna Em revisão');
    expect(moved(null)).toBe('uma tarefa entrar na coluna …');
  });

  it('adds every condition set, joined with "e"', () => {
    const rule = draft({
      conditions: {
        boardId: 'B161',
        projectId: 'P1',
        taskTypeId: 'T1',
        stageId: 'S2',
        tag: { tagId: 'G2', presence: 'lacks' },
        urgency: 'not_urgent',
        assignee: 'me',
        delivery: 'open',
      },
    });
    expect(summaryParts(t, rule, names).when).toBe(
      'eu der play numa tarefa, se a tarefa está no quadro Sprint 161, é do projeto Portal, ' +
        'é do tipo Bug, está na coluna Aguardando, não tem a tag Revisar, não é urgente, ' +
        'me tem como responsável e está aberta',
    );
  });

  it('describes each action with what it was given', () => {
    const then = (actions: AutomationDraft['actions']) =>
      summaryParts(t, draft({ actions }), names).then;
    expect(then([{ kind: 'add_tags', tagIds: ['G1'] }])).toBe('pôr a tag Em andamento');
    expect(then([{ kind: 'remove_tags', tagIds: ['G1', 'G2'] }])).toBe(
      'tirar as tags Em andamento e Revisar',
    );
    expect(then([{ kind: 'move_to_stage', stageId: 'S2' }])).toBe('mover para a coluna Aguardando');
    expect(then([{ kind: 'assign', userId: ME }])).toBe('me atribuir');
    expect(then([{ kind: 'assign', userId: 'U2' }])).toBe('atribuir a Rafael');
    expect(then([{ kind: 'unassign', userId: ME }])).toBe('me tirar dos responsáveis');
    expect(then([{ kind: 'unassign', userId: 'U2' }])).toBe('tirar Rafael dos responsáveis');
    expect(then([{ kind: 'set_due_date', dayCount: 0 }])).toBe('pôr o prazo no mesmo dia');
    expect(then([{ kind: 'set_due_date', dayCount: 1 }])).toBe('pôr o prazo para 1 dia depois');
    expect(then([{ kind: 'set_due_date', dayCount: 3 }])).toBe('pôr o prazo para 3 dias depois');
    expect(then([{ kind: 'add_comment', body: 'Vou olhar hoje' }])).toBe(
      'comentar “Vou olhar hoje”',
    );
    expect(then([{ kind: 'start_timer' }, { kind: 'clear_urgent' }])).toBe(
      'dar play e tirar a urgência',
    );
  });

  it('shortens a long comment', () => {
    const body = 'Recebi, vou olhar ainda hoje e respondo aqui assim que tiver novidades';
    expect(summaryParts(t, draft({ actions: [{ kind: 'add_comment', body }] }), names).then).toBe(
      'comentar “Recebi, vou olhar ainda hoje e respondo…”',
    );
  });

  it('leaves gaps for what is not chosen yet, and marks what no longer exists', () => {
    const then = (actions: AutomationDraft['actions']) =>
      summaryParts(t, draft({ actions }), names).then;
    expect(then([])).toBe('…');
    expect(then([{ kind: 'move_to_stage', stageId: '' }])).toBe('mover para a coluna …');
    expect(then([{ kind: 'add_tags', tagIds: ['GONE'] }])).toBe('pôr a tag indisponível');
  });
});

describe('the line on a rule’s card', () => {
  it('is the trigger’s name and what the rule does', () => {
    const rule = draft({ actions: [{ kind: 'add_tags', tagIds: ['G1'] }, { kind: 'notify_me' }] });
    expect(cardLine(t, rule, names)).toBe('Eu der play → pôr a tag Em andamento, me avisar');
  });
});
