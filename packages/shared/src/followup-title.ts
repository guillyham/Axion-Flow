// Generated follow-up titles: `[TAG] <main number> - <main title>` (spec §22). The server writes
// them (apps/api/src/commands/chain.ts) and the new-task form shows them before they exist, so both
// build the tag here.
import type { TaskTypeWorkKind } from './schemas/task.js';

/**
 * The tag a kind of work gives a type without a Sigla, as the tasks were named in Runrun.it
 * (owner, 2026-12-14: imported types have no Sigla, and "[TESTAR FUNCIONALIDADE - MÉDIO]" came out
 * where "[TESTE]" was meant). Implementation work has none: such a type uses its name.
 */
const TAG_OF_WORK_KIND: Partial<Record<TaskTypeWorkKind, string>> = {
  review: 'REVISÃO',
  test: 'TESTE',
};

/**
 * The `[TAG]` of a follow-up's title, in capitals: the type's Sigla (Configurações › Tipos), else
 * the tag of its kind of work, else its name.
 */
export function followupTag(type: {
  name: string;
  shortName: string | null;
  workKind: TaskTypeWorkKind | null;
}): string {
  const workKindTag = type.workKind === null ? undefined : TAG_OF_WORK_KIND[type.workKind];
  const tag = type.shortName ?? workKindTag ?? type.name;
  return tag.trim().toLocaleUpperCase('pt-BR');
}

/** The main task's title once, even when it came from a follow-up (no "[TAG] n - " repeated). */
export function followupBaseTitle(title: string): string {
  return title.replace(/^(?:\[[^\]\r\n]+\]\s*(?:\d+\s*-\s*)?)+/u, '').trim();
}
