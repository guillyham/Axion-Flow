// Day explanations are read from the API, including days on which no hours were recorded, and so
// are the reasons to pick from (Configurações › Motivos de justificativa).
import { OTHER_REASON } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { justificationReasonsQuery } from '../queries.js';

export const justificationKey = ['time-justifications'] as const;

export function useDayJustifications(from: string, to: string) {
  return useQuery({
    queryKey: [...justificationKey, from, to],
    queryFn: async () => (await api.dayJustifications(from, to)).items,
  });
}

/** The company's reasons by name, in the order to offer them. */
export function useJustificationReasons() {
  return useQuery({
    ...justificationReasonsQuery,
    select: (reasons) => reasons.map((reason) => reason.name),
  });
}

/**
 * What a day can be justified with: the company's reasons, then the one the day was saved with when
 * the list no longer has it (renamed or archived since: the day keeps its text), then "Outro". A
 * company with no reasons offers nothing to pick, and the details explain the day.
 */
export function reasonChoices(listed: readonly string[], savedReason: string | null): string[] {
  if (listed.length === 0 && savedReason === null) return [];
  const isMissing =
    savedReason !== null && savedReason !== OTHER_REASON && !listed.includes(savedReason);
  return [...listed, ...(isMissing ? [savedReason] : []), OTHER_REASON];
}

export function canSaveJustification(reason: string | null, details: string): boolean {
  if (reason === null || reason === OTHER_REASON) return details.trim() !== '';
  return true;
}
