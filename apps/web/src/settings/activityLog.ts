// How Configurações › Log de atividades writes a row (ActivityLogTab.tsx). The server gives each
// entry's Descrição as an i18n key and names (apps/api/src/activity-log/sentences.ts); this puts
// them into words, writes the moment in the company's time zone as Runrun.it did
// (`DD/MM/YYYY HH:mm`), and says who did it.
import type { ActivityLogDescription, ActivityLogEntry } from '@rr/shared';
import type { TFunction } from 'i18next';

/** `DD/MM/YYYY HH:mm` in `timeZone`. */
export function logDateText(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((piece) => piece.type === type)?.value ?? '';
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;
}

/** The Descrição in pt-BR; a name the server could not find any more reads "(sem nome)". */
export function descriptionText(description: ActivityLogDescription, t: TFunction): string {
  const values: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(description.values)) {
    values[key] = value ?? t('activityLog.unknownName');
  }
  return t(`activityLog.description.${description.key}`, values);
}

/** The Usuário column: the person's or integration's name, or Sistema for our own code. */
export function actorText(actor: ActivityLogEntry['actor'], t: TFunction): string {
  if (actor.kind === 'system') return t('activityLog.system');
  return actor.name ?? t('activityLog.unknownName');
}

/** Which rows of how many a page shows: "1–25 de 1778". */
export function pageRange(page: { page: number; pageSize: number; total: number }) {
  if (page.total === 0) return { from: 0, to: 0, total: 0 };
  return {
    from: (page.page - 1) * page.pageSize + 1,
    to: Math.min(page.page * page.pageSize, page.total),
    total: page.total,
  };
}
