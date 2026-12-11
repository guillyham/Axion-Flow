// What a spec puts back at its end, for the specs that run after it on the same database.

/** Runs every step, in order; one that fails does not skip the rest, and all failures are told. */
export async function everyStep(steps: readonly (() => Promise<unknown>)[]): Promise<void> {
  const failures: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    const messages = failures.map((each) => (each instanceof Error ? each.message : String(each)));
    throw new AggregateError(failures, messages.join('\n'));
  }
}
