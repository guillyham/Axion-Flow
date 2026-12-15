// The task screen before it can show the task: its title and parts in placeholders. Drawn while
// the task's data comes (TaskScreen.tsx), and before that while the task screen's own code comes
// (LazyTaskScreen.tsx), so both waits look the same and nothing jumps between them.
import { LoadingPlaceholder, PlaceholderText } from '../components/LoadingPlaceholder.js';

export function TaskScreenPlaceholder() {
  return (
    <div className="task-screen__state">
      <h1 className="page-title">
        <PlaceholderText width="wide" />
      </h1>
      <LoadingPlaceholder rows={6} />
    </div>
  );
}
