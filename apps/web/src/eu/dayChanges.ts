// What the person may change about a day of Eu › Tempo (Perfis, Tempo): its hours (Ajustar horas)
// and why it stands as it does (Justificar dias), each its own permission. The week's buttons and
// the tabs of "Ajustar registros" show only these.
import { useCan } from '../permissions/can.js';

export type DayChange = 'hours' | 'justify';

export function useDayChanges(): readonly DayChange[] {
  const mayAdjust = useCan('time.adjust_own');
  const mayJustify = useCan('time.justify_days');
  return [
    ...(mayAdjust ? (['hours'] as const) : []),
    ...(mayJustify ? (['justify'] as const) : []),
  ];
}
