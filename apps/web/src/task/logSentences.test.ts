import type { TaskLogEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { logSentence, type LogContext } from './logSentences.js';

const context: LogContext = {
  taskNumber: 20,
  createdFromNumber: null,
  mainNumber: 10,
  stageName: (id) => ({ s1: 'Backlog', s2: 'Trabalhando' })[id] ?? '?',
  personName: (id) => ({ u1: 'Márcio Membro' })[id] ?? '?',
  typeName: (id) => ({ t1: 'Teste', t2: 'Revisão', t3: 'Documentação' })[id] ?? '?',
  projectName: (id) => ({ p1: 'V7.1' })[id] ?? '?',
  reopenReasonName: (reason) => ({ fix_problem: 'Corrigir um problema' })[reason] ?? '?',
  day: (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7),
};

function entry(type: string, data: Record<string, unknown>): TaskLogEntryResponse {
  return { id: 'e', at: '2026-11-27T12:00:00.000Z', actor: null, type, data };
}

describe('logSentence', () => {
  it('says imported time was replaced, not that someone deleted an adjustment', () => {
    const replaced = entry('time_entry.deleted', {
      source: 'imported',
      before: { workedOn: '2026-03-10', durationSeconds: 7200 },
    });
    expect(logSentence(replaced, context)).toEqual({
      key: 'importedTimeReplaced',
      values: { delta: '+2:00' },
    });
  });

  it('says the task was reopened, with the reason and its note when given', () => {
    const withReason = entry('task.reopened', { reason: 'fix_problem', note: 'Quebrou no Safari' });
    expect(logSentence(withReason, context)).toEqual({
      key: 'reopenedTaskBecause',
      values: { reason: 'Corrigir um problema: Quebrou no Safari' },
    });
    const skipped = entry('task.reopened', { reason: null, note: null });
    expect(logSentence(skipped, context)).toEqual({ key: 'reopenedTask' });
  });

  it('says when the board’s chain rule gave the new task its follow-ups', () => {
    const applied = entry('task.created', { appliedChainRule: true });
    expect(logSentence(applied, context)).toEqual({ key: 'createdWithChainRule' });
    expect(logSentence(applied, { ...context, createdFromNumber: 7 })).toEqual({
      key: 'createdFromWithChainRule',
      values: { number: 7 },
    });
    const notApplied = entry('task.created', { appliedChainRule: false });
    expect(logSentence(notApplied, context)).toEqual({ key: 'created' });
  });

  it('says a board rule created the task, naming the rule, its board and the task it came from', () => {
    const made = entry('task.created', {
      appliedChainRule: true,
      boardAutomation: { name: 'Especificação pronta → Sprint', boardName: 'Especificação' },
    });
    expect(logSentence(made, { ...context, createdFromNumber: 64000 })).toEqual({
      key: 'createdByBoardRule',
      values: { rule: 'Especificação pronta → Sprint', board: 'Especificação', number: 64000 },
      taskLink: 64000,
    });
  });

  it('says on the source what its board’s rule created, and where, or why it created nothing', () => {
    const created = entry('board_automation.ran', {
      automationName: 'Especificação pronta → Sprint',
      outcome: 'created',
      skipReason: null,
      createdTaskNumber: 64181,
      targetBoardName: 'Sprint 161',
    });
    expect(logSentence(created, context)).toEqual({
      key: 'boardRuleCreated',
      values: { rule: 'Especificação pronta → Sprint', number: 64181, board: 'Sprint 161' },
      taskLink: 64181,
    });
    const incomplete = entry('board_automation.ran', {
      ...created.data,
      skipReason: 'missing_estimate',
    });
    expect(logSentence(incomplete, context).key).toBe('boardRuleCreatedMissingEstimate');
    const skipped = entry('board_automation.ran', {
      automationName: 'Especificação pronta → Sprint',
      outcome: 'skipped',
      skipReason: 'no_target_board',
      createdTaskNumber: null,
      targetBoardName: null,
    });
    expect(logSentence(skipped, context)).toEqual({
      key: 'boardRuleSkipped.no_target_board',
      values: { rule: 'Especificação pronta → Sprint' },
    });
    const goneRule = entry('board_automation.ran', { ...skipped.data, automationName: null });
    expect(logSentence(goneRule, context).values).toEqual({ rule: '' });
    expect(logSentence(goneRule, context).key).toBe('boardRuleSkipped.no_target_board');
  });

  it('says which planned hours someone set, changed or cleared in Planejamento', () => {
    const set = entry('task.planned_estimate_set', { taskTypeId: 't1', before: null, after: 60 });
    expect(logSentence(set, context)).toEqual({
      key: 'plannedEstimateSet',
      values: { type: 'Teste', hours: '1h' },
    });
    const cleared = entry('task.planned_estimate_set', {
      taskTypeId: 't1',
      before: 60,
      after: null,
    });
    expect(logSentence(cleared, context)).toEqual({
      key: 'plannedEstimateCleared',
      values: { type: 'Teste' },
    });
  });

  it('says a planned step was made Contínua, or no longer is', () => {
    const ongoing = entry('task.planned_estimate_set', {
      taskTypeId: 't1',
      before: null,
      after: null,
      wasOngoing: false,
      isOngoing: true,
    });
    const notOngoing = entry('task.planned_estimate_set', {
      taskTypeId: 't1',
      before: null,
      after: null,
      wasOngoing: true,
      isOngoing: false,
    });
    const hours = entry('task.planned_estimate_set', {
      taskTypeId: 't1',
      before: null,
      after: 60,
      wasOngoing: true,
      isOngoing: false,
    });
    expect(logSentence(ongoing, context)).toEqual({
      key: 'plannedStepOngoing',
      values: { type: 'Teste' },
    });
    expect(logSentence(notOngoing, context)).toEqual({
      key: 'plannedStepNotOngoing',
      values: { type: 'Teste' },
    });
    expect(logSentence(hours, context)).toEqual({
      key: 'plannedEstimateSet',
      values: { type: 'Teste', hours: '1h' },
    });
  });

  it('says which step of a rule’s chain was added, removed or moved on the task', () => {
    const steps = (before: string[], after: string[]) =>
      logSentence(entry('task.planned_steps_set', { automationId: 'a1', before, after }), context);
    expect(steps(['t2'], ['t2', 't1'])).toEqual({
      key: 'chainStepAdded',
      values: { type: 'Teste' },
    });
    expect(steps(['t2', 't1'], ['t1'])).toEqual({
      key: 'chainStepRemoved',
      values: { type: 'Revisão' },
    });
    expect(steps(['t2', 't1'], ['t1', 't2'])).toEqual({
      key: 'chainStepsMoved',
      values: { steps: 'Teste, Revisão' },
    });
    expect(steps(['t2'], ['t1', 't3'])).toEqual({
      key: 'chainSet',
      values: { steps: 'Teste, Documentação' },
    });
    expect(steps(['t2'], [])).toEqual({ key: 'chainStepRemoved', values: { type: 'Revisão' } });
    expect(steps(['t2', 't1'], [])).toEqual({ key: 'chainSetEmpty' });
  });

  it('says what changed in the task’s own chain: a step added, removed, moved or made Contínua', () => {
    const item = (id: string, typeId: string, isOngoing = false) => ({
      id,
      typeId,
      maxDurationMinutes: null,
      ...(isOngoing ? { isOngoing: true } : {}),
    });
    const chain = (before: object[], after: object[]) =>
      logSentence(entry('task.chain_set', { before, after, round: 1 }), context);
    expect(chain([item('a', 't2')], [item('a', 't2'), item('b', 't1')])).toEqual({
      key: 'chainStepAdded',
      values: { type: 'Teste' },
    });
    expect(chain([item('a', 't2')], [item('a', 't2', true)])).toEqual({
      key: 'chainStepOngoing',
      values: { type: 'Revisão' },
    });
    expect(chain([item('a', 't2', true)], [item('a', 't2')])).toEqual({
      key: 'chainStepNotOngoing',
      values: { type: 'Revisão' },
    });
  });

  it('says whose save of the board’s rule changed the task’s chain', () => {
    const followed = (after: object[]) =>
      logSentence(entry('task.chain_set', { before: [], after, isRuleUpdate: true }), context);
    const item = (id: string, typeId: string) => ({ id, typeId, maxDurationMinutes: null });

    expect(followed([item('a', 't2'), item('b', 't1')])).toEqual({
      key: 'chainFollowedRule',
      values: { steps: 'Revisão, Teste' },
    });
    expect(followed([])).toEqual({ key: 'chainFollowedRuleEmpty' });
  });

  it('says who turned the task’s Tarefas encadeadas off, and on again', () => {
    const off = entry('task.chain_enabled_set', { isEnabled: false });
    const on = entry('task.chain_enabled_set', { isEnabled: true });

    expect(logSentence(off, context)).toEqual({ key: 'chainDisabled' });
    expect(logSentence(on, context)).toEqual({ key: 'chainEnabled' });
  });

  it('says who someone picked to do a planned task, or that nobody is picked any more', () => {
    const picked = entry('task.planned_assignee_set', {
      taskTypeId: 't1',
      before: null,
      after: 'u1',
    });
    expect(logSentence(picked, context)).toEqual({
      key: 'plannedAssigneeSet',
      values: { type: 'Teste', person: 'Márcio Membro' },
    });
    const cleared = entry('task.planned_assignee_set', {
      taskTypeId: 't1',
      before: 'u1',
      after: null,
    });
    expect(logSentence(cleared, context)).toEqual({
      key: 'plannedAssigneeCleared',
      values: { type: 'Teste' },
    });
  });

  it('says who someone picked for a chain step, or that nobody is picked any more', () => {
    const picked = entry('followup.planned_assignee_set', {
      followupId: 'f1',
      typeId: 't1',
      before: null,
      after: 'u1',
    });
    expect(logSentence(picked, context)).toEqual({
      key: 'followupAssigneeSet',
      values: { type: 'Teste', person: 'Márcio Membro' },
    });
    const cleared = entry('followup.planned_assignee_set', {
      followupId: 'f1',
      typeId: 't1',
      before: 'u1',
      after: null,
    });
    expect(logSentence(cleared, context)).toEqual({
      key: 'followupAssigneeCleared',
      values: { type: 'Teste' },
    });
  });

  it('says the task was created without the person planned, who may no longer be assigned', () => {
    const skipped = entry('task.planned_assignee_skipped', { taskTypeId: 't1', userId: 'u1' });
    expect(logSentence(skipped, context)).toEqual({
      key: 'plannedAssigneeSkipped',
      values: { person: 'Márcio Membro' },
    });
  });

  it('says which board someone chose for a rule in Planejamento, or gave back to the rule', () => {
    const chosen = entry('task.planned_target_set', {
      automationId: 'r1',
      before: null,
      after: 'b150',
      automationName: 'Especificação pronta → Sprint',
      beforeBoardName: null,
      afterBoardName: 'Sprint 150',
    });
    expect(logSentence(chosen, context)).toEqual({
      key: 'plannedTargetSet',
      values: { rule: 'Especificação pronta → Sprint', board: 'Sprint 150' },
    });
    const back = entry('task.planned_target_set', {
      automationId: 'r1',
      before: 'b150',
      after: null,
      automationName: 'Especificação pronta → Sprint',
      beforeBoardName: 'Sprint 150',
      afterBoardName: null,
    });
    expect(logSentence(back, context)).toEqual({
      key: 'plannedTargetCleared',
      values: { rule: 'Especificação pronta → Sprint' },
    });
  });

  it('says which project someone chose for a rule’s task in Planejamento, or gave back', () => {
    const chosen = entry('task.planned_project_set', {
      automationId: 'r1',
      before: null,
      after: 'p1',
      automationName: 'Especificação pronta → Sprint',
      beforeProjectName: null,
      afterProjectName: 'web build 01',
    });
    expect(logSentence(chosen, context)).toEqual({
      key: 'plannedProjectSet',
      values: { rule: 'Especificação pronta → Sprint', project: 'web build 01' },
    });
    const back = entry('task.planned_project_set', {
      automationId: 'r1',
      before: 'p1',
      after: null,
      automationName: 'Especificação pronta → Sprint',
      beforeProjectName: 'web build 01',
      afterProjectName: null,
    });
    expect(logSentence(back, context)).toEqual({
      key: 'plannedProjectCleared',
      values: { rule: 'Especificação pronta → Sprint' },
    });
    const hidden = entry('task.planned_project_set', {
      automationId: 'r1',
      before: null,
      after: 'p2',
      automationName: 'Especificação pronta → Sprint',
      beforeProjectName: null,
      afterProjectName: null,
    });
    expect(logSentence(hidden, context)).toEqual({
      key: 'plannedProjectSetUnnamedProject',
      values: { rule: 'Especificação pronta → Sprint' },
    });
  });

  it('says which title someone planned for a rule’s task, or gave back', () => {
    const planned = entry('task.planned_title_set', {
      automationId: 'r1',
      before: null,
      after: 'Tratar RG no campo NFSe',
      automationName: 'Especificação pronta → Sprint',
    });
    expect(logSentence(planned, context)).toEqual({
      key: 'plannedTitleSet',
      values: { rule: 'Especificação pronta → Sprint', title: 'Tratar RG no campo NFSe' },
    });
    const back = entry('task.planned_title_set', {
      automationId: 'r1',
      before: 'Tratar RG no campo NFSe',
      after: null,
      automationName: 'Especificação pronta → Sprint',
    });
    expect(logSentence(back, context)).toEqual({
      key: 'plannedTitleCleared',
      values: { rule: 'Especificação pronta → Sprint' },
    });
  });

  it('says the task was created, and from which task when it was made from one', () => {
    expect(logSentence(entry('task.created', {}), context)).toEqual({ key: 'created' });
    expect(logSentence(entry('task.created', {}), { ...context, createdFromNumber: 7 })).toEqual({
      key: 'createdFrom',
      values: { number: 7 },
    });
  });

  it('says a delivery after a reopen started a new round of the chain', () => {
    expect(
      logSentence(entry('task.chain_round_started', { round: 2, items: [] }), context),
    ).toEqual({ key: 'roundStarted', values: { round: 2 } });
  });

  it('says which linked task was deleted, and what that did to this one', () => {
    const cut = (link: string) =>
      logSentence(entry('task.link_cut', { link, deletedTaskNumber: 9 }), context);
    expect(cut('created_from')).toEqual({ key: 'linkCutCreatedFrom', values: { number: 9 } });
    expect(cut('main_task')).toEqual({ key: 'linkCutMainTask', values: { number: 9 } });
    expect(cut('followup')).toEqual({ key: 'linkCutFollowup', values: { number: 9 } });
  });

  it('says which task a clone came from', () => {
    expect(logSentence(entry('task.cloned', { fromNumber: 12 }), context)).toEqual({
      key: 'cloned',
      values: { number: 12 },
    });
  });

  // Regression (hardening, 2026-12-07): the API leaves out the numbers of tasks, and the names of
  // boards, the reader does not see; the sentence then says so without a number or a blank.
  it('says what happened without the tasks and boards the reader does not see', () => {
    expect(logSentence(entry('task.cloned', {}), context)).toEqual({ key: 'clonedFromHidden' });
    const ran = {
      automationName: 'Especificação pronta → Sprint',
      outcome: 'created',
      skipReason: null,
      createdTaskNumber: null,
      targetBoardName: null,
    };
    expect(logSentence(entry('board_automation.ran', ran), context)).toEqual({
      key: 'boardRuleCreatedHidden',
      values: { rule: 'Especificação pronta → Sprint' },
    });
    const incomplete = { ...ran, skipReason: 'missing_estimate' };
    expect(logSentence(entry('board_automation.ran', incomplete), context).key).toBe(
      'boardRuleCreatedHiddenMissingEstimate',
    );
    const seenTask = { ...ran, createdTaskNumber: 64181 };
    expect(logSentence(entry('board_automation.ran', seenTask), context)).toEqual({
      key: 'boardRuleCreatedNoBoard',
      values: { rule: 'Especificação pronta → Sprint', number: 64181 },
      taskLink: 64181,
    });
    const toHiddenMain = entry('comment.copied', { fromTaskNumber: 20 });
    expect(logSentence(toHiddenMain, context)).toEqual({ key: 'copiedToHiddenMain' });
    const fromHiddenFollowup = entry('comment.copied', { toTaskNumber: 10 });
    expect(logSentence(fromHiddenFollowup, { ...context, taskNumber: 10 })).toEqual({
      key: 'copiedFromHiddenFollowup',
    });
  });

  it('names the stages of a move, or the stage of a change of place inside it', () => {
    const between = { fromStageId: 's1', toStageId: 's2', fromPosition: '1', toPosition: '2' };
    expect(logSentence(entry('task.moved', between), context)).toEqual({
      key: 'moved',
      values: { from: 'Backlog', to: 'Trabalhando' },
    });
    const inside = { ...between, toStageId: 's1' };
    expect(logSentence(entry('task.moved', inside), context)).toEqual({
      key: 'reordered',
      values: { stage: 'Backlog' },
    });
  });

  it('names the person assigned or taken off', () => {
    expect(logSentence(entry('task.assigned', { userId: 'u1' }), context)).toEqual({
      key: 'assigned',
      values: { person: 'Márcio Membro' },
    });
    expect(logSentence(entry('task.unassigned', { userId: 'u1' }), context)).toEqual({
      key: 'unassigned',
      values: { person: 'Márcio Membro' },
    });
  });

  // Regression: these showed as "Nome: task.follower_added" in Registro.
  it('names who started or stopped following, and who was given or lost "pode editar"', () => {
    const person = (type: string, side: 'after' | 'before') =>
      logSentence(entry(type, { [side]: { userId: 'u1' } }), context);
    const values = { person: 'Márcio Membro' };
    expect(person('task.follower_added', 'after')).toEqual({ key: 'followerAdded', values });
    expect(person('task.follower_removed', 'before')).toEqual({ key: 'followerRemoved', values });
    expect(person('task.follower_edit_granted', 'after')).toEqual({
      key: 'followerEditGranted',
      values,
    });
    expect(person('task.follower_edit_revoked', 'before')).toEqual({
      key: 'followerEditRevoked',
      values,
    });
  });

  it('names everyone a task was shared with', () => {
    const shared = logSentence(entry('task.shared', { userIds: ['u1', 'u2'] }), {
      ...context,
      personName: (id) => ({ u1: 'Márcio Membro', u2: 'Bia Lima' })[id] ?? '?',
    });
    expect(shared).toEqual({ key: 'shared', values: { people: 'Márcio Membro e Bia Lima' } });
  });

  it('lists every field an edit changed, with the new value', () => {
    const data = {
      before: { isUrgent: false, title: 'A', typeId: null, desiredDueAt: null },
      after: { isUrgent: true, title: 'B', typeId: 't1', desiredDueAt: '2026-12-01T12:00:00Z' },
    };
    expect(logSentence(entry('task.updated', data), context)).toEqual({
      key: 'updated',
      changes: [
        { key: 'urgent' },
        { key: 'title', values: { title: 'B' } },
        { key: 'type', values: { type: 'Teste' } },
        { key: 'due', values: { date: '01/12' } },
      ],
    });
  });

  it('says a field was cleared', () => {
    const data = {
      before: { projectId: 'p1', isUrgent: true },
      after: { projectId: null, isUrgent: false },
    };
    expect(logSentence(entry('task.updated', data), context)).toEqual({
      key: 'updated',
      changes: [{ key: 'noProject' }, { key: 'notUrgent' }],
    });
  });

  it('says the task was edited when no field it knows changed', () => {
    const data = { before: { somethingNew: 1 }, after: { somethingNew: 2 } };
    expect(logSentence(entry('task.updated', data), context)).toEqual({ key: 'edited' });
  });

  it('tells the two sides of a comment copied across a chain apart', () => {
    const copied = entry('comment.copied', { fromTaskNumber: 20, toTaskNumber: 10 });
    expect(logSentence(copied, context)).toEqual({ key: 'copiedToMain', values: { number: 10 } });
    expect(logSentence(copied, { ...context, taskNumber: 10 })).toEqual({
      key: 'copiedFromFollowup',
      values: { number: 20 },
    });
  });

  it('names the file added, and says when it came with a comment', () => {
    expect(
      logSentence(entry('attachment.created', { fileName: 'a.pdf', commentId: null }), context),
    ).toEqual({ key: 'attached', values: { file: 'a.pdf' } });
    expect(
      logSentence(entry('attachment.created', { fileName: 'a.pdf', commentId: 'c' }), context),
    ).toEqual({ key: 'attachedWithComment', values: { file: 'a.pdf' } });
  });

  it('says a follow-up was made by its chain, naming the main task', () => {
    expect(logSentence(entry('followup.created', { mainTaskId: 'x' }), context)).toEqual({
      key: 'followupCreated',
      values: { number: 10 },
    });
  });

  it('still says something for an event it does not know', () => {
    expect(logSentence(entry('task.archived', {}), context)).toEqual({
      key: 'other',
      values: { type: 'task.archived' },
    });
  });
});

describe('a move past the column rules', () => {
  it('names the column and the attachment that was missing', () => {
    const bypassed = entry('task.column_rules_bypassed', {
      stageId: 's2',
      rules: [
        { ruleId: 'r1', requirement: { kind: 'attachment_extension', extensions: ['.sql'] } },
        { ruleId: 'r2', requirement: { kind: 'attachment_extension', extensions: ['.zip'] } },
      ],
    });
    expect(logSentence(bypassed, context)).toEqual({
      key: 'columnRulesBypassed',
      values: { stage: 'Trabalhando', missing: '.sql, .zip' },
    });
  });
});
