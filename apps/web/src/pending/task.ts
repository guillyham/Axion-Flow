// Task data that the screen already shows but that has no backend yet: who has the task open
// right now. (Tags and followers are real: TaskTags.tsx, TaskFollowers.tsx; so are the timer and
// time worked: src/time/; the estimate is the task's own, from the API.) This data arrives later
// from our API; connecting it means replacing this module (each hook becomes a query), and the
// components stay as they are.
//
// Until then every task reads as empty: nobody here.
// Never put sample data here, and never write anything made up to the database.

export type PendingPerson = { id: string; name: string };

/** Someone with the task open now; what they are doing shows in their avatar's title. */
export type PresentPerson = PendingPerson & { activity: 'viewing' | 'typing' | 'selecting' };

const NONE: readonly never[] = [];

// The task number is unused today; the hooks take it so their callers already say which task
// they mean when the real queries replace them.

export function useTaskPresence(_taskNumber: number): readonly PresentPerson[] {
  return NONE;
}
