// What a screen shows where its data will be while the data is on its way (owner request
// 2026-12-10): the screen draws at once, its header, filters, search and column headings, and
// these grey placeholders stand in for the rows, the title or the list still coming, instead of a
// bare "Carregando…". The same idea as the board's (BoardSkeleton.tsx) and Equipes'
// (team-overview/Placeholder.tsx), shared by every other screen. placeholders.css draws the bars
// with an edge, so they read in light mode too, and a light passing over them unless the person
// asked for less motion. Screen readers hear one "Carregando…" instead: the bars are hidden from
// them and the part around them says it is busy (aria-busy).
import { useTranslation } from 'react-i18next';

/** How many rows stand in for a list: about the first screen of it, not the real number. */
export const PLACEHOLDER_ROWS = 5;

/** How wide a bar is: a name in three lengths, or a short value such as a count or a date. */
export type PlaceholderWidth = 'wide' | 'medium' | 'narrow' | 'value';

/**
 * Rows' names are of different lengths, so the placeholders read as a list of different names
 * and not as one grey block.
 */
const NAME_WIDTHS = ['wide', 'medium', 'narrow'] as const;

function nameWidth(row: number): PlaceholderWidth {
  return NAME_WIDTHS[row % NAME_WIDTHS.length]!;
}

/** One grey bar, standing for a line of text. */
export function PlaceholderBar({ width = 'wide' }: { width?: PlaceholderWidth }) {
  return <span className={`placeholder-bar placeholder-bar--${width}`} aria-hidden="true" />;
}

/** The one "Carregando…" screen readers hear while the placeholders show. */
export function LoadingStatus() {
  const { t } = useTranslation();
  return (
    <span className="visually-hidden" role="status">
      {t('app.loading')}
    </span>
  );
}

/**
 * A bar in place of a short text still coming, such as a title or a tab's name, that screen
 * readers read as "Carregando…".
 */
export function PlaceholderText({ width = 'medium' }: { width?: PlaceholderWidth }) {
  const { t } = useTranslation();
  return (
    <>
      <span
        className={`placeholder-bar placeholder-bar--inline placeholder-bar--${width}`}
        aria-hidden="true"
      />
      <span className="visually-hidden">{t('app.loading')}</span>
    </>
  );
}

/** A table column, as the placeholder rows need it: a bar unless only screen readers hear it. */
type PlaceholderColumn = { key: string; isHidden?: boolean };

/**
 * Placeholder rows for the body of a table whose real headings are already drawn: a bar in each
 * column, the first as long as a name. `columns` is the headings, or how many there are.
 */
export function PlaceholderTableRows({
  columns,
  rows = PLACEHOLDER_ROWS,
}: {
  columns: number | readonly PlaceholderColumn[];
  rows?: number;
}) {
  const cells: readonly PlaceholderColumn[] =
    typeof columns === 'number'
      ? Array.from({ length: columns }, (_, index) => ({ key: String(index) }))
      : columns;
  return Array.from({ length: rows }, (_, row) => (
    <tr key={row} className="placeholder-table-row" aria-hidden="true">
      {cells.map((cell, index) => (
        <td key={cell.key}>
          {!cell.isHidden && <PlaceholderBar width={index === 0 ? nameWidth(row) : 'value'} />}
        </td>
      ))}
    </tr>
  ));
}

/**
 * Placeholder items for a list (<ul>) already drawn: a name, and a shorter value at the row's
 * end. `rowClassName` gives them the list's own row look, as Configurações' rows.
 */
export function PlaceholderListRows({
  rows = PLACEHOLDER_ROWS,
  rowClassName,
}: {
  rows?: number;
  rowClassName?: string;
}) {
  const className = rowClassName ? `placeholder-row ${rowClassName}` : 'placeholder-row';
  return Array.from({ length: rows }, (_, row) => (
    <li key={row} className={className} aria-hidden="true">
      <PlaceholderBar width={nameWidth(row)} />
      <PlaceholderBar width="value" />
    </li>
  ));
}

/**
 * A part of a screen still coming, on its own: placeholder rows in a list's box, busy, with the
 * one "Carregando…" for screen readers. For a part with no headings of its own to draw first
 * (a dialog's body, a task's comments, a panel).
 */
export function LoadingPlaceholder({ rows = 3 }: { rows?: number }) {
  return (
    <div className="loading-placeholder" aria-busy="true">
      <LoadingStatus />
      <ul className="loading-placeholder__rows">
        <PlaceholderListRows rows={rows} />
      </ul>
    </div>
  );
}

/**
 * A whole screen still coming, before even its code is here (components/lazyPart.ts): what the
 * router draws when a screen's file takes a while to arrive, as on a slow first visit.
 */
export function ScreenPlaceholder() {
  return (
    <div className="screen-placeholder">
      <LoadingPlaceholder rows={PLACEHOLDER_ROWS} />
    </div>
  );
}
