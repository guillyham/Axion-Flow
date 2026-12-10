// Grey rows in a list table while its first page is on its way (owner, 2026-12-10: Todos os
// projetos took long to show anything). One grey bar per column, so the table keeps its shape and
// headers when the rows come in. The bars are the board's (board.css `.skeleton`): they pulse only
// when motion is welcome. The rows are hidden from screen readers; the table says it is busy
// (aria-busy) and the list announces its own "Carregando…".

/** About a page's worth on a laptop screen: the real number is not known yet. */
const PLACEHOLDER_ROWS = 8;

/** Widths that vary from row to row, so the grey reads as text rather than a grid of boxes. */
const WIDTHS = ['medium', 'full', 'short'] as const;

export function ListPlaceholderRows({ columnCount }: { columnCount: number }) {
  return (
    <>
      {Array.from({ length: PLACEHOLDER_ROWS }, (_, row) => (
        <tr key={row} className="list-table__row list-table__row--placeholder" aria-hidden="true">
          {Array.from({ length: columnCount }, (_, column) => (
            <td key={column}>
              <span
                className={`skeleton skeleton--line skeleton--${WIDTHS[(row + column) % WIDTHS.length]}`}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
