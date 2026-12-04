// A task named in a Registro sentence ("… ao iniciar a #N Título"), as the description's task
// links show it (TaskLinkView.tsx): `#number Title`, opening the task in the app's own tabs. A task
// the reader cannot see, or still loading, shows `#number` alone.
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { keys } from '../queries.js';

export function LogTaskLink({ number }: { number: number }) {
  const { data } = useQuery({
    queryKey: keys.taskLinks(String(number)),
    queryFn: () => api.visibleTaskLinks([number]),
  });
  const task = data?.items.find((item) => item.number === number);
  if (!task) {
    return <span className="task-log__task task-log__task--unknown">#{number}</span>;
  }
  return (
    <Link
      to="/tasks/$number"
      params={{ number: String(number) }}
      className="task-log__task"
      data-closed={task.isClosed || undefined}
    >
      <span className="task-log__task-number">#{number}</span> {task.title}
    </Link>
  );
}
