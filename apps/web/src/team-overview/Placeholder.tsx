// A grey bar where a part of Equipes is still coming (team-overview.css draws it, with a shimmer
// unless the person asked for less motion). Hidden from screen readers: the list around it says
// it is busy instead (aria-busy), and the page has one "Carregando…" while nothing has arrived.

/** How wide a placeholder is: a line of text, a short line, or a count's small box. */
type PlaceholderSize = 'line' | 'short' | 'count';

export function Placeholder({ size }: { size: PlaceholderSize }) {
  return (
    <span
      className={`team-overview__placeholder team-overview__placeholder--${size}`}
      aria-hidden="true"
    />
  );
}
