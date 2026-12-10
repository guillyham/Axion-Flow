// What the activity log says about deleted tasks, boards, their stages and access, and their
// rules and automations. A deleted thing is named by its payload, which kept its name.
import { changedFields, sentence, type SentenceBuilders } from './sentence-kit.js';

type BoardTypes =
  | 'task.deleted'
  | 'board.created'
  | 'board.updated'
  | 'board.team_added'
  | 'board.team_removed'
  | 'board.member_added'
  | 'board.member_removed'
  | 'board.deleted'
  | 'board.stage_created'
  | 'board.stage_updated'
  | 'board.stage_removed'
  | 'board.chain_rules_set'
  | 'board.column_rule_created'
  | 'board.column_rule_updated'
  | 'board.column_rule_deleted'
  | 'board.automation_created'
  | 'board.automation_updated'
  | 'board.automation_deleted';

export const boardSentences: SentenceBuilders<BoardTypes> = {
  // Runrun.it's `A tarefa "#64246 - <título>" foi apagada.`; deletes before migration 0017 kept
  // only the number.
  'task.deleted': ({ number, snapshot }) =>
    snapshot === undefined
      ? sentence('taskDeletedNumber', { number })
      : sentence('taskDeleted', { number, title: snapshot.title }),

  'board.created': ({ after }) => sentence('boardCreated', { name: after.name }),

  'board.updated': (payload, context) => {
    const changed = changedFields(payload);
    if (changed.has('name')) {
      return sentence('boardRenamed', {
        from: payload.before.name ?? null,
        to: payload.after.name ?? null,
      });
    }
    const board = context.name('board', context.entityId);
    if (changed.has('isLocked')) {
      return sentence(payload.after.isLocked ? 'boardLocked' : 'boardUnlocked', { board });
    }
    if (changed.has('sprintStartsOn') || changed.has('sprintEndsOn')) {
      return sentence('boardSprintDatesSet', { board });
    }
    return sentence('boardEdited', { board });
  },

  'board.team_added': ({ after }, context) =>
    sentence('boardTeamAdded', {
      board: context.name('board', context.entityId),
      team: context.name('team', after.teamId),
    }),

  'board.team_removed': ({ before }, context) =>
    sentence('boardTeamRemoved', {
      board: context.name('board', context.entityId),
      team: context.name('team', before.teamId),
    }),

  'board.member_added': ({ after }, context) =>
    sentence(after.isAdmin ? 'boardAdminAdded' : 'boardMemberAdded', {
      person: context.name('person', after.userId),
      board: context.name('board', context.entityId),
    }),

  'board.member_removed': ({ before }, context) =>
    sentence('boardMemberRemoved', {
      person: context.name('person', before.userId),
      board: context.name('board', context.entityId),
    }),

  'board.deleted': ({ before }) => sentence('boardDeleted', { name: before.name }),

  // Runrun.it's `Criou a etapa "Aguardando Estimativa" no quadro "Especificação"`.
  'board.stage_created': ({ after }, context) =>
    sentence('stageCreated', {
      stage: after.name,
      board: context.name('board', context.entityId),
    }),

  'board.stage_updated': (payload, context) => {
    const board = context.name('board', context.entityId);
    if (changedFields(payload).has('name')) {
      return sentence('stageRenamed', {
        from: payload.before.name ?? null,
        to: payload.after.name ?? null,
        board,
      });
    }
    return sentence('stageEdited', { stage: context.name('stage', payload.stageId), board });
  },

  'board.stage_removed': ({ before }, context) =>
    sentence('stageDeleted', {
      stage: before.name,
      board: context.name('board', context.entityId),
    }),

  'board.chain_rules_set': (_payload, context) =>
    sentence('chainRulesSet', { board: context.name('board', context.entityId) }),

  'board.column_rule_created': ({ after }, context) =>
    sentence('columnRuleCreated', {
      stage: context.name('stage', after.stageId),
      board: context.name('board', context.entityId),
    }),

  'board.column_rule_updated': (_payload, context) =>
    sentence('columnRuleUpdated', { board: context.name('board', context.entityId) }),

  'board.column_rule_deleted': ({ before }, context) =>
    sentence('columnRuleDeleted', {
      stage: context.name('stage', before.stageId),
      board: context.name('board', context.entityId),
    }),

  'board.automation_created': ({ after }, context) =>
    sentence('automationCreated', {
      name: after.name,
      board: context.name('board', context.entityId),
    }),

  // An update holds the name only when it changed; otherwise the rule's name now.
  'board.automation_updated': ({ automationId, after }, context) =>
    sentence('automationUpdated', {
      name: after.name ?? context.name('boardAutomation', automationId),
      board: context.name('board', context.entityId),
    }),

  'board.automation_deleted': ({ before }, context) =>
    sentence('automationDeleted', {
      name: before.name,
      board: context.name('board', context.entityId),
    }),
};
