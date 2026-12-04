// Configurações › Erros › Exportar: turns `GET /error-groups/export` into the file an admin
// downloads and sends the developers, so they can reproduce and fix each error. JSON is the
// whole record; Markdown reads well pasted into a chat. Both carry what the registry already
// shows an admin and nothing more (no cookie, token or session: the registry never stores them).
import type { ErrorExportResponse, ErrorGroupDetailResponse } from '@rr/shared';
import type { TFunction } from 'i18next';

export type ErrorExportFormat = 'json' | 'md';

/** `rr-erros-AAAA-MM-DD.json`, with the day as the admin's clock reads it. */
export function errorExportFileName(at: Date, format: ErrorExportFormat): string {
  const year = String(at.getFullYear());
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `rr-erros-${year}-${month}-${day}.${format}`;
}

/** The export as indented JSON, each error with its kind and situação also in words. */
export function errorExportJson(exported: ErrorExportResponse, t: TFunction): string {
  const file = {
    exportedAt: exported.exportedAt,
    filters: exported.filters,
    errors: exported.items.map((group) => ({
      ...group,
      kindLabel: t(`settings.errors.kind.${group.kind}`),
      statusLabel: t(`settings.errors.status.${group.status}`),
    })),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The export as Markdown: one section per error, its occurrences under it with their stacks. */
export function errorExportMarkdown(exported: ErrorExportResponse, t: TFunction): string {
  const lines = [
    `# ${t('settings.errors.export.title', { when: exported.exportedAt })}`,
    '',
    filtersLine(exported, t),
    '',
  ];
  if (exported.items.length === 0) lines.push(t('settings.errors.empty'), '');
  exported.items.forEach((group, index) => lines.push(...groupLines(group, index + 1, t)));
  return lines.join('\n');
}

function filtersLine(exported: ErrorExportResponse, t: TFunction): string {
  const { sort, status } = exported.filters;
  const statusText = t(`settings.errors.statusFilter.${status ?? 'all'}`);
  const sortText = t(`settings.errors.sort.${sort}`);
  const countText = t('settings.errors.shown', { count: exported.items.length });
  return `${t('settings.errors.export.filters')}: ${statusText} · ${sortText} · ${countText}`;
}

function groupLines(group: ErrorGroupDetailResponse, number: number, t: TFunction): string[] {
  const kindText = `${t(`settings.errors.kind.${group.kind}`)} (\`${group.kind}\`)`;
  const lines = [
    `## ${number}. ${group.message}`,
    '',
    `- ${t('settings.errors.export.kind')}: ${kindText}`,
    `- ${t('settings.errors.export.route')}: \`${group.route}\``,
    `- ${t('settings.errors.statusLabel')}: ${t(`settings.errors.status.${group.status}`)}`,
    `- ${t('settings.errors.times', { count: group.occurrenceCount })} · ${t('settings.errors.people', { count: group.userCount })}`,
    `- ${t('settings.errors.firstSeen', { when: group.firstSeenAt })} · ${t('settings.errors.lastSeen', { when: group.lastSeenAt })}`,
  ];
  if (group.topFrame) lines.push(`- ${t('settings.errors.topFrame')}: \`${group.topFrame}\``);
  lines.push('', `### ${t('settings.errors.occurrences')}`, '');
  for (const occurrence of group.occurrences) lines.push(...occurrenceLines(occurrence, t));
  return lines;
}

function occurrenceLines(
  occurrence: ErrorGroupDetailResponse['occurrences'][number],
  t: TFunction,
): string[] {
  const who = occurrence.userName ?? t('settings.errors.nobody');
  const call = [occurrence.method, occurrence.path, occurrence.statusCode]
    .filter((part) => part !== null)
    .join(' ');
  const lines = [`#### ${occurrence.occurredAt} — ${who}`, '', `- \`${call}\``];
  if (occurrence.message)
    lines.push(`- ${t('settings.errors.export.message')}: ${occurrence.message}`);
  if (occurrence.userAgent)
    lines.push(`- ${t('settings.errors.export.browser')}: ${occurrence.userAgent}`);
  if (occurrence.appBuild)
    lines.push(`- ${t('settings.errors.build', { build: occurrence.appBuild })}`);
  if (occurrence.requestId)
    lines.push(`- ${t('settings.errors.request', { id: occurrence.requestId })}`);
  if (occurrence.note) lines.push(`- ${t('settings.errors.note')}: “${occurrence.note}”`);
  lines.push('');
  if (occurrence.stack) lines.push(fenced(occurrence.stack), '');
  return lines;
}

/** A code block whose fence is longer than any run of backticks inside, so it ends where meant. */
function fenced(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}\n${text}\n${fence}`;
}

/** Hands the browser a file to save, made here from text: no second trip to the server. */
export function downloadTextFile(fileName: string, text: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on the next turn: some browsers start the download only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url));
}
