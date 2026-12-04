// The words of Regras de colunas (user request 2026-11-29): a rule as the list shows it
// ("Entregue · exige anexo .sql · tipos: Banco de dados"), what a refused move says ("Para entrar em
// Entregue, anexe um arquivo .sql.") and the question to someone who may move anyway ("Esta tarefa
// não tem o anexo .sql exigido. Entregar mesmo assim?"). Plain functions, so they are tested alone.
import type {
  ColumnRequirementsUnmetDetails,
  ColumnRuleResponse,
  UnmetColumnRule,
} from '@rr/shared';
import type { TFunction } from 'i18next';
import type { ColumnRuleDraft } from './columnRuleDraft.js';

/** ".sql", ".sql ou .zip", ".sql, .zip ou .txt". */
export function extensionsText(t: TFunction, extensions: readonly string[]): string {
  if (extensions.length <= 1) return extensions[0] ?? '';
  const last = extensions.at(-1)!;
  return t('columnRules.either', { first: extensions.slice(0, -1).join(', '), last });
}

/** What one rule asks for, after "exige": "anexo .sql". */
export function requirementText(t: TFunction, requirement: UnmetColumnRule['requirement']): string {
  if (requirement.kind === 'description_text')
    return t('columnRules.requires.description_text', { text: requirement.text });
  return t('columnRules.requires.attachment_extension', {
    extensions: extensionsText(t, requirement.extensions),
  });
}

/** One line of the list: "Entregue · exige anexo .sql · tipos: Banco de dados, Implementação Web". */
export function ruleSummary(t: TFunction, rule: ColumnRuleResponse): string {
  const types =
    rule.taskTypes === null
      ? t('columnRules.allTypes')
      : t('columnRules.typesList', { types: rule.taskTypes.map((type) => type.name).join(', ') });
  const requires = t('columnRules.requiresPrefix', {
    requirement: requirementText(t, rule.requirement),
  });
  return [rule.stageName, requires, types].join(' · ');
}

/** A rule's card on the board's Automações: "Para entrar em Entregue". */
export function columnCardTitle(t: TFunction, rule: ColumnRuleResponse): string {
  return t('columnRules.cardTitle', { stage: rule.stageName });
}

/** Under the card's title: "exige anexo .sql · tipos: Banco de dados". */
export function columnCardLine(t: TFunction, rule: ColumnRuleResponse): string {
  return ruleSummary(t, rule).split(' · ').slice(1).join(' · ');
}

/** Stands for a part not chosen yet, as in the personal rules' summary. */
const NOT_CHOSEN = '…';

type Named = { id: string; name: string };

/** What the draft asks for, with a place held for what is not typed yet. */
function draftRequirement(t: TFunction, draft: ColumnRuleDraft): string {
  if (draft.kind === 'description_text') {
    const text = draft.requiredText.trim() || NOT_CHOSEN;
    return t('columnRules.requires.description_text', { text });
  }
  const { extensions } = parseExtensions(draft.extensionsText);
  const shown = extensions.length > 0 ? extensionsText(t, extensions) : NOT_CHOSEN;
  return t('columnRules.requires.attachment_extension', { extensions: shown });
}

/**
 * "Em resumo" under a column rule being built: "Quando uma tarefa for entrar em Entregue, se for do
 * tipo Banco de dados, então ela precisa ter anexo .sql". `onlyIf` is null for every type.
 */
export function columnDraftSummary(
  t: TFunction,
  draft: ColumnRuleDraft,
  stages: readonly Named[],
  types: readonly Named[],
): { when: string; onlyIf: string | null; then: string } {
  const stage = stages.find((each) => each.id === draft.stageId)?.name ?? NOT_CHOSEN;
  const typeNames = types
    .filter((type) => draft.typeIds.includes(type.id))
    .map((type) => type.name);
  let onlyIf: string | null = null;
  if (!draft.isForEveryType) {
    const list = typeNames.length > 0 ? typeNames.join(', ') : NOT_CHOSEN;
    onlyIf = t('columnRules.summaryIf', { types: list });
  }
  return {
    when: t('columnRules.summaryWhen', { stage }),
    onlyIf,
    then: t('columnRules.summaryThen', { requirement: draftRequirement(t, draft) }),
  };
}

/** "um arquivo .sql", or "um arquivo .sql e um arquivo .pdf" when two rules are not met. */
function filesToAttach(t: TFunction, unmet: readonly UnmetColumnRule[]): string {
  const files = unmet
    .filter((rule) => rule.requirement.kind === 'attachment_extension')
    .map((rule) =>
      t('columnRules.aFile', {
        extensions: extensionsText(
          t,
          rule.requirement.kind === 'attachment_extension' ? rule.requirement.extensions : [],
        ),
      }),
    );
  if (files.length <= 1) return files[0] ?? '';
  return t('columnRules.both', { first: files.slice(0, -1).join(', '), last: files.at(-1)! });
}

/** What a refused move says: "Para entrar em Entregue, anexe um arquivo .sql." */
export function refusalText(t: TFunction, details: ColumnRequirementsUnmetDetails): string {
  if (details.unmet.some((rule) => rule.requirement.kind === 'description_text'))
    return t('columnRules.refusedRequirements', {
      stage: details.stageName,
      requirements: details.unmet.map((rule) => requirementText(t, rule.requirement)).join('; '),
    });
  return t('columnRules.refused', {
    stage: details.stageName,
    files: filesToAttach(t, details.unmet),
  });
}

/**
 * The question to someone who may move anyway: "Esta tarefa não tem o anexo .sql exigido.
 * Entregar mesmo assim?" (into a delivery column), or "Mover para Revisão mesmo assim?".
 */
export function overrideQuestion(
  t: TFunction,
  details: ColumnRequirementsUnmetDetails,
  isDelivery: boolean,
): { lack: string; question: string } {
  const missing = details.unmet.map((rule) => requirementText(t, rule.requirement));
  const lack =
    missing.length === 1
      ? t('columnRules.lacksOne', { requirement: missing[0] })
      : t('columnRules.lacksMany', { requirements: missing.join('; ') });
  const question = isDelivery
    ? t('columnRules.deliverAnyway')
    : t('columnRules.moveAnyway', { stage: details.stageName });
  return { lack, question };
}

/** The `details` of a `column_requirements_unmet` refusal, when that is what `details` is. */
export function unmetDetails(details: unknown): ColumnRequirementsUnmetDetails | null {
  if (typeof details !== 'object' || details === null) return null;
  const candidate = details as Partial<ColumnRequirementsUnmetDetails>;
  if (typeof candidate.stageName !== 'string' || !Array.isArray(candidate.unmet)) return null;
  return candidate as ColumnRequirementsUnmetDetails;
}

/**
 * The extensions typed in the form (".sql, zip .TXT"), as the server stores them (".sql",
 * ".zip", ".txt"), each once; `invalid` lists what is not an extension.
 */
export function parseExtensions(typed: string): { extensions: string[]; invalid: string[] } {
  const extensions: string[] = [];
  const invalid: string[] = [];
  for (const piece of typed.split(/[\s,;]+/)) {
    if (piece === '') continue;
    if (!/^\.?[A-Za-z0-9]{1,16}$/.test(piece)) {
      invalid.push(piece);
      continue;
    }
    const extension = `.${piece.replace(/^\./, '').toLowerCase()}`;
    if (!extensions.includes(extension)) extensions.push(extension);
  }
  return { extensions, invalid };
}

/** A column rule a copy left out, as its report lists it: "Homologação · exige anexo .sql". */
export function skippedRuleText(
  t: TFunction,
  rule: { stageName: string; requirement: UnmetColumnRule['requirement'] },
): string {
  const requires = t('columnRules.requiresPrefix', {
    requirement: requirementText(t, rule.requirement),
  });
  return [rule.stageName, requires].join(' · ');
}
