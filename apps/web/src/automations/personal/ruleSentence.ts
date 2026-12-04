// A personal automation in words (direction B's "Em resumo", docs/design/automations/
// b-construtor.html): "Quando alguém me mencionar num comentário, se a tarefa está aberta, então
// marcar como urgente e me avisar." Also the one line on a rule's card. Plain functions over the
// draft, so the wording is tested without the screen; the word order lives in pt-BR.json.
import type { PersonalAutomationAction } from '@rr/shared';
import type { TFunction } from 'i18next';
import type { AutomationConditions, AutomationDraft } from './automationDraft.js';

/** A name by id; undefined when the thing is gone or not visible any more. */
type NameOf = (id: string) => string | undefined;

/** Where the sentence finds the names of what a rule points at, and who "me" is. */
export type AutomationNames = {
  meId: string;
  boards: NameOf;
  projects: NameOf;
  taskTypes: NameOf;
  stages: NameOf;
  tags: NameOf;
  people: NameOf;
};

/** A comment is quoted only up to here, so the sentence stays readable. */
const COMMENT_EXCERPT_LENGTH = 40;

const list = new Intl.ListFormat('pt-BR', { style: 'long', type: 'conjunction' });

/** "a", "a e b", "a, b e c". */
function joined(items: readonly string[]): string {
  return list.format(items);
}

/** The name of a chosen thing; a gap while nothing is chosen; a marker when it is gone. */
export function nameOf(t: TFunction, lookup: NameOf, id: string | null): string {
  if (!id) return t('personalAutomations.sentence.blank');
  return lookup(id) ?? t('personalAutomations.unavailable');
}

function commentExcerpt(body: string): string {
  const oneLine = body.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= COMMENT_EXCERPT_LENGTH) return oneLine;
  return `${oneLine.slice(0, COMMENT_EXCERPT_LENGTH).trimEnd()}…`;
}

/** "eu der play numa tarefa", "uma tarefa entrar na coluna Em revisão". */
function triggerPhrase(t: TFunction, draft: AutomationDraft, names: AutomationNames): string {
  return t(`personalAutomations.sentence.triggers.${draft.trigger}.${draft.actorScope}`, {
    stage: nameOf(t, names.stages, draft.triggerStageId),
  });
}

/** Each condition set, as it reads after "se a tarefa", in the order the builder lists them. */
function conditionPhrases(
  t: TFunction,
  conditions: AutomationConditions,
  names: AutomationNames,
): string[] {
  const key = 'personalAutomations.sentence.condition';
  const phrases: string[] = [];
  if (conditions.boardId)
    phrases.push(t(`${key}.boardId`, { name: nameOf(t, names.boards, conditions.boardId) }));
  if (conditions.projectId)
    phrases.push(t(`${key}.projectId`, { name: nameOf(t, names.projects, conditions.projectId) }));
  if (conditions.taskTypeId) {
    const name = nameOf(t, names.taskTypes, conditions.taskTypeId);
    phrases.push(t(`${key}.taskTypeId`, { name }));
  }
  if (conditions.stageId)
    phrases.push(t(`${key}.stageId`, { name: nameOf(t, names.stages, conditions.stageId) }));
  if (conditions.tag) {
    const name = nameOf(t, names.tags, conditions.tag.tagId);
    phrases.push(t(`${key}.tag.${conditions.tag.presence}`, { name }));
  }
  if (conditions.urgency) phrases.push(t(`${key}.urgency.${conditions.urgency}`));
  if (conditions.assignee) phrases.push(t(`${key}.assignee.${conditions.assignee}`));
  if (conditions.delivery) phrases.push(t(`${key}.delivery.${conditions.delivery}`));
  return phrases;
}

/** One action, as it reads after "então": "pôr a tag Em andamento", "me avisar". */
export function actionPhrase(
  t: TFunction,
  action: PersonalAutomationAction,
  names: AutomationNames,
): string {
  const key = 'personalAutomations.sentence.actions';
  switch (action.kind) {
    case 'add_tags':
    case 'remove_tags': {
      const tags = action.tagIds.map((tagId) => nameOf(t, names.tags, tagId));
      const shown = tags.length > 0 ? joined(tags) : t('personalAutomations.sentence.blank');
      return t(`${key}.${action.kind}`, { count: Math.max(tags.length, 1), tags: shown });
    }
    case 'move_to_stage':
      return t(`${key}.move_to_stage`, { stage: nameOf(t, names.stages, action.stageId) });
    case 'assign':
    case 'unassign':
      if (action.userId === names.meId) return t(`${key}.${action.kind}Me`);
      return t(`${key}.${action.kind}`, { person: nameOf(t, names.people, action.userId) });
    case 'set_due_date':
      return t(`${key}.set_due_date`, { count: action.dayCount });
    case 'add_comment':
      return t(`${key}.add_comment`, { text: commentExcerpt(action.body) });
    default:
      return t(`${key}.${action.kind}`);
  }
}

/**
 * The two halves of Em resumo: what starts the rule with its conditions ("eu der play numa
 * tarefa, se a tarefa é urgente"), and its actions in order ("seguir a tarefa e me avisar").
 */
export function summaryParts(
  t: TFunction,
  draft: AutomationDraft,
  names: AutomationNames,
): { when: string; then: string } {
  const conditions = conditionPhrases(t, draft.conditions, names);
  const trigger = triggerPhrase(t, draft, names);
  const when =
    conditions.length === 0
      ? trigger
      : `${trigger}, ${t('personalAutomations.sentence.conditions', { conditions: joined(conditions) })}`;
  const actions = draft.actions.map((action) => actionPhrase(t, action, names));
  const then = actions.length > 0 ? joined(actions) : t('personalAutomations.sentence.noActions');
  return { when, then };
}

/** Em resumo as plain text: "Quando …, então …." */
export function ruleSentence(t: TFunction, draft: AutomationDraft, names: AutomationNames): string {
  const { when, then } = summaryParts(t, draft, names);
  const whenWord = t('personalAutomations.summary.when');
  const thenWord = t('personalAutomations.summary.then');
  return `${whenWord} ${when}, ${thenWord} ${then}.`;
}

/** A card's line: the trigger as its tile names it, then the actions ("Eu der play → me avisar"). */
export function cardLine(t: TFunction, draft: AutomationDraft, names: AutomationNames): string {
  const trigger = t(`personalAutomations.triggers.${draft.trigger}`);
  if (draft.actions.length === 0) return trigger;
  const actions = draft.actions.map((action) => actionPhrase(t, action, names)).join(', ');
  return t('personalAutomations.cardLine', { trigger, actions });
}
