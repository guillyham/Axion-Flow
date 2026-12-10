// Grey rows where Eu's tasks will be, while the list's first page is on its way (owner, 2026-12-09:
// Eu took long to show anything, and said "Nenhuma tarefa aqui." meanwhile). Each is a row of the
// list's own grid (eu.css) with grey bars where its number, title, time, estimate, stage and due
// day go, so the list keeps its shape when the tasks come in. The bars are the board's
// (board.css `.skeleton`): they pulse only when motion is welcome. Screen readers hear the list
// is busy (aria-busy on it) and one "Carregando as tarefas…" from TaskListView instead.

/** About a screen's worth: the real number is not known yet. */
const PLACEHOLDER_ROWS = 5;

function Bar({ width }: { width: 'short' | 'medium' | 'full' }) {
  return <span className={`skeleton skeleton--line skeleton--${width}`} />;
}

function PlaceholderRow() {
  return (
    <div className="eu-row eu-row--placeholder" aria-hidden="true">
      <div className="eu-row__priority">
        <span className="skeleton skeleton--count" />
      </div>
      <div className="eu-row__task skeleton-stack">
        <Bar width="medium" />
        <Bar width="short" />
      </div>
      <Bar width="medium" />
      <Bar width="full" />
      <Bar width="medium" />
      <Bar width="short" />
      <span />
      <span />
    </div>
  );
}

export function TaskListPlaceholders() {
  return (
    <>
      {Array.from({ length: PLACEHOLDER_ROWS }, (_, index) => (
        <PlaceholderRow key={index} />
      ))}
    </>
  );
}
