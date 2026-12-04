// Day explanations are read from the API, including days on which no hours were recorded.
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';

export const justificationKey = ['time-justifications'] as const;

export function useDayJustifications(from: string, to: string) {
  return useQuery({
    queryKey: [...justificationKey, from, to],
    queryFn: async () => (await api.dayJustifications(from, to)).items,
  });
}

export function canSaveJustification(reason: string | null, details: string): boolean {
  if (reason === null || reason === 'Outro') return details.trim() !== '';
  return true;
}
