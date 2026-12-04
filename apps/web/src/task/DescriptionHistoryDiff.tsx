// One aligned comparison with line numbers, change gutters, and expandable unchanged runs.
//
// Both sides are compared as the editor reads them (editorForm.ts): a description imported from
// Runrun.it and the same text saved by the editor are written differently, and compared as stored
// every line of the first edit would look changed. A change of many lines draws a page of them at
// a time (DESCRIPTION_DIFF_PAGE_ROWS), since a line with formatting draws two read-only editors.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { editorForm } from '../richText/editorForm.js';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import { focusedTextDiff, type DiffPart } from './conflictDiff.js';
import {
  descriptionLineDiff,
  type DescriptionDiffRow,
  type DescriptionLine,
} from './descriptionLineDiff.js';
import type { DescriptionRevision } from './descriptionHistory.js';

function groupedRows(rows: DescriptionDiffRow[]): DescriptionDiffRow[][] {
  const groups: DescriptionDiffRow[][] = [];
  for (const row of rows) {
    const previous = groups.at(-1);
    if (row.kind === 'equal' && previous?.[0]?.kind === 'equal') previous.push(row);
    else groups.push([row]);
  }
  return groups;
}

/** How many rows of the comparison are drawn at first, and how many more each Mostrar mais adds. */
export const DESCRIPTION_DIFF_PAGE_ROWS = 100;

export function DescriptionHistoryDiff({ revision }: { revision: DescriptionRevision }) {
  const { t } = useTranslation();
  const groups = useMemo(
    () => groupedRows(descriptionLineDiff(editorForm(revision.before), editorForm(revision.after))),
    [revision.before, revision.after],
  );
  const [shownGroups, setShownGroups] = useState(DESCRIPTION_DIFF_PAGE_ROWS);
  if (!groups.some((group) => group[0]!.kind === 'changed'))
    return <p>{t('taskScreen.conflict.unchanged')}</p>;
  const hiddenLines = groups.slice(shownGroups).reduce((count, group) => count + group.length, 0);
  return (
    <>
      <p className="description-history__hint">{t('taskLog.descriptionHistory.hint')}</p>
      <div className="description-history__scroll">
        <table
          className="description-history__diff"
          aria-label={t('taskLog.descriptionHistory.title')}
        >
          <thead>
            <tr>
              <th scope="col">{t('taskScreen.conflict.before')}</th>
              <th scope="col">{t('taskScreen.conflict.after')}</th>
            </tr>
          </thead>
          {groups.slice(0, shownGroups).map((group, index) =>
            group[0]!.kind === 'equal' ? (
              <UnchangedLines key={index} rows={group} />
            ) : (
              <tbody key={index}>
                <HistoryLine row={group[0]!} />
              </tbody>
            ),
          )}
        </table>
      </div>
      {hiddenLines > 0 && (
        <button
          type="button"
          className="button description-history__more"
          onClick={() => setShownGroups(shownGroups + DESCRIPTION_DIFF_PAGE_ROWS)}
        >
          {t('taskLog.descriptionHistory.more', { count: hiddenLines })}
        </button>
      )}
    </>
  );
}

function UnchangedLines({ rows }: { rows: DescriptionDiffRow[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <tbody>
      <tr className="description-history__context">
        <td colSpan={2}>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span aria-hidden="true">{expanded ? '⌄' : '>'}</span>{' '}
            {t('taskLog.descriptionHistory.context', { count: rows.length })}
          </button>
        </td>
      </tr>
      {expanded && rows.map((row, index) => <HistoryLine key={index} row={row} />)}
    </tbody>
  );
}

function HistoryLine({ row }: { row: DescriptionDiffRow }) {
  const before = row.before?.text ?? '';
  const after = row.after?.text ?? '';
  const parts = row.kind === 'changed' ? focusedTextDiff(before, after) : [];
  const visual =
    (row.kind === 'changed' && before === after) ||
    /<(?:img|hr|input)\b/i.test((row.before?.html ?? '') + (row.after?.html ?? ''));
  return (
    <tr>
      {(['before', 'after'] as const).map((side) => (
        <HistoryCell
          key={side}
          side={side}
          line={row[side]}
          changed={row.kind === 'changed'}
          visual={visual}
          parts={parts}
        />
      ))}
    </tr>
  );
}

function HistoryCell({
  side,
  line,
  changed,
  visual,
  parts,
}: {
  side: 'before' | 'after';
  line: DescriptionLine | null;
  changed: boolean;
  visual: boolean;
  parts: DiffPart[];
}) {
  const { t } = useTranslation();
  return (
    <td
      data-side={side}
      data-empty={line === null ? 'true' : undefined}
      data-change={changed && line ? side : undefined}
    >
      {line ? (
        <div className="description-history__line">
          <span className="description-history__number" aria-hidden="true">
            {line.number}
            {changed ? (side === 'before' ? ' −' : ' +') : ''}
          </span>
          <div className="description-history__content">
            {visual ? (
              <>
                <RichTextEditor
                  label={t(`taskScreen.conflict.${side}`)}
                  value={line.html}
                  placeholder=""
                  isEditable={false}
                  canTickWhileReading={false}
                  onChange={() => {}}
                />
                {changed && line.links.length > 0 && <code>{line.links.join('\n')}</code>}
              </>
            ) : changed ? (
              <HistoryWords parts={parts} side={side} />
            ) : (
              line.text
            )}
          </div>
        </div>
      ) : (
        <span className="visually-hidden">{t('taskLog.descriptionHistory.empty')}</span>
      )}
    </td>
  );
}

function HistoryWords({ parts, side }: { parts: DiffPart[]; side: 'before' | 'after' }) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === 'equal') return <span key={index}>{part.text}</span>;
        if (side === 'before' && part.kind === 'removed') return <del key={index}>{part.text}</del>;
        if (side === 'after' && part.kind === 'added') return <ins key={index}>{part.text}</ins>;
        return null;
      })}
    </>
  );
}
