// Configurações › Erros › Exportar: turns `GET /error-groups/export` into the file an admin
// downloads and sends the developers, so they can reproduce and fix each error. JSON is the
// whole record; Markdown reads well pasted into a chat. Both carry what the registry already
// shows an admin and nothing more (no cookie, token or session: the registry never stores them).
//
// In Markdown, every value a person or a browser wrote (messages, notes, user agents, names,
// paths, frames) goes inside a code span on one line (`inlineCode`), so pasted into a chat or an
// AI tool it reads as data: it cannot open a heading, a link, a list or a block of its own.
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
    t('settings.errors.export.writtenByPeople'),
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
    `## ${number}. ${inlineCode(group.message)}`,
    '',
    `- ${t('settings.errors.export.kind')}: ${kindText}`,
    `- ${t('settings.errors.export.route')}: ${inlineCode(group.route)}`,
    `- ${t('settings.errors.statusLabel')}: ${t(`settings.errors.status.${group.status}`)}`,
    `- ${t('settings.errors.times', { count: group.occurrenceCount })} · ${t('settings.errors.people', { count: group.userCount })}`,
    `- ${t('settings.errors.firstSeen', { when: group.firstSeenAt })} · ${t('settings.errors.lastSeen', { when: group.lastSeenAt })}`,
  ];
  if (group.topFrame)
    lines.push(`- ${t('settings.errors.topFrame')}: ${inlineCode(group.topFrame)}`);
  lines.push('', `### ${t('settings.errors.occurrences')}`, '');
  for (const occurrence of group.occurrences) lines.push(...occurrenceLines(occurrence, t));
  return lines;
}

function occurrenceLines(
  occurrence: ErrorGroupDetailResponse['occurrences'][number],
  t: TFunction,
): string[] {
  const who =
    occurrence.userName === null ? t('settings.errors.nobody') : inlineCode(occurrence.userName);
  const call = [occurrence.method, occurrence.path, occurrence.statusCode]
    .filter((part) => part !== null)
    .join(' ');
  const lines = [`#### ${occurrence.occurredAt} — ${who}`, '', `- ${inlineCode(call)}`];
  if (occurrence.message)
    lines.push(`- ${t('settings.errors.export.message')}: ${inlineCode(occurrence.message)}`);
  if (occurrence.userAgent)
    lines.push(`- ${t('settings.errors.export.browser')}: ${inlineCode(occurrence.userAgent)}`);
  if (occurrence.appBuild)
    lines.push(`- ${t('settings.errors.build', { build: inlineCode(occurrence.appBuild) })}`);
  if (occurrence.requestId)
    lines.push(`- ${t('settings.errors.request', { id: inlineCode(occurrence.requestId) })}`);
  if (occurrence.note) lines.push(`- ${t('settings.errors.note')}: ${inlineCode(occurrence.note)}`);
  lines.push('');
  if (occurrence.stack) lines.push(fenced(occurrence.stack), '');
  return lines;
}

function longestBacktickRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

/**
 * A code span on one line: line breaks become spaces, and its fence is longer than any run of
 * backticks inside, so it ends where meant. Spaces pad a span that holds backticks (CommonMark
 * strips one on each side).
 */
function inlineCode(text: string): string {
  const oneLine = text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  const longestRun = longestBacktickRun(oneLine);
  const fence = '`'.repeat(longestRun + 1);
  const pad = longestRun > 0 ? ' ' : '';
  return `${fence}${pad}${oneLine}${pad}${fence}`;
}

/** A code block whose fence is longer than any run of backticks inside, so it ends where meant. */
function fenced(text: string): string {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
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
