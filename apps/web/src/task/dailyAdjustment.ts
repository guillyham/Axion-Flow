// Choosing whose day Ajustar tempo changes, and limiting a deduction to the time on it, a running
// timer's included, as the server does.
type PersonDay = { workedOn: string; totalSeconds: number };
type PersonTime = { userId: string; userName: string; items: readonly PersonDay[] };

export function adjustmentPerson(
  people: readonly PersonTime[],
  me: { id: string; name: string },
  workedOn: string,
  chosenId: string | null,
  mayAdjustOthers: boolean,
) {
  const own = people.find((person) => person.userId === me.id) ?? {
    userId: me.id,
    userName: me.name,
    items: [],
  };
  let selected = own;
  if (mayAdjustOthers && chosenId !== null)
    selected = people.find((person) => person.userId === chosenId) ?? own;
  if (
    mayAdjustOthers &&
    chosenId === null &&
    !own.items.find((day) => day.workedOn === workedOn)?.totalSeconds
  ) {
    const withTime = people.filter(
      (person) =>
        person.userId !== me.id &&
        (person.items.find((day) => day.workedOn === workedOn)?.totalSeconds ?? 0) > 0,
    );
    if (withTime.length === 1) selected = withTime[0]!;
  }
  const day = selected.items.find((item) => item.workedOn === workedOn);
  return {
    userId: selected.userId,
    userName: selected.userName,
    totalSeconds: Math.max(0, day?.totalSeconds ?? 0),
  };
}

/** Zero is allowed; a negative adjustment never removes more than the day has. */
export function boundedAdjustment(requestedSeconds: number, daySeconds: number): number {
  if (requestedSeconds >= 0) return requestedSeconds;
  if (daySeconds <= 0) return 0;
  return Math.max(requestedSeconds, -daySeconds);
}
