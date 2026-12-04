// Choosing whose recorded day Ajustar tempo changes, and limiting a deduction to its balance.
type PersonDay = { workedOn: string; recordedSeconds: number; totalSeconds: number };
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
    !own.items.find((day) => day.workedOn === workedOn)?.recordedSeconds
  ) {
    const recorded = people.filter(
      (person) =>
        person.userId !== me.id &&
        (person.items.find((day) => day.workedOn === workedOn)?.recordedSeconds ?? 0) > 0,
    );
    if (recorded.length === 1) selected = recorded[0]!;
  }
  const day = selected.items.find((item) => item.workedOn === workedOn);
  return {
    userId: selected.userId,
    userName: selected.userName,
    recordedSeconds: Math.max(0, day?.recordedSeconds ?? 0),
    totalSeconds: Math.max(0, day?.totalSeconds ?? 0),
  };
}

/** Zero is allowed; a negative adjustment never removes more than the recorded balance. */
export function boundedAdjustment(requestedSeconds: number, recordedSeconds: number): number {
  if (requestedSeconds >= 0) return requestedSeconds;
  if (recordedSeconds <= 0) return 0;
  return Math.max(requestedSeconds, -recordedSeconds);
}
