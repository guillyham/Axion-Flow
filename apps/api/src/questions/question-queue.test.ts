import { describe, expect, test } from 'vitest';
import { QuestionQueue } from './question-queue.js';

/** Work that ends only when the test says so. */
function controlledWork<T>(result: T) {
  let finish!: () => void;
  let hasStarted = false;
  const done = new Promise<T>((resolve) => {
    finish = () => resolve(result);
  });
  return {
    work: () => {
      hasStarted = true;
      return done;
    },
    finish,
    hasStarted: () => hasStarted,
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function queueOf(options: Partial<ConstructorParameters<typeof QuestionQueue>[0]> = {}) {
  return new QuestionQueue({
    atOnce: 1,
    maxWaiting: 10,
    maxWaitingPerPerson: 5,
    maxWaitMs: 60_000,
    ...options,
  });
}

describe('taking turns', () => {
  test('only so many questions run at once; the next starts when one ends', async () => {
    const queue = queueOf({ atOnce: 1 });
    const first = controlledWork('a');
    const second = controlledWork('b');
    const firstAnswer = queue.run('ana', first.work);
    const secondAnswer = queue.run('bia', second.work);
    await settled();
    expect([first.hasStarted(), second.hasStarted()]).toEqual([true, false]);

    first.finish();
    expect(await firstAnswer).toBe('a');
    await settled();
    expect(second.hasStarted()).toBe(true);
    second.finish();
    expect(await secondAnswer).toBe('b');
  });

  test('someone with many questions waits behind someone who has asked one', async () => {
    const queue = queueOf();
    const order: string[] = [];
    const ask = (person: string, question: string) =>
      queue.run(person, async () => void order.push(question));
    await Promise.all([
      ask('ana', 'ana 1'),
      ask('ana', 'ana 2'),
      ask('ana', 'ana 3'),
      ask('bia', 'bia 1'),
    ]);
    expect(order).toEqual(['ana 1', 'bia 1', 'ana 2', 'ana 3']);
  });

  test('one person never runs two questions at once, even with room for two', async () => {
    const queue = queueOf({ atOnce: 2 });
    const first = controlledWork('a');
    const second = controlledWork('b');
    const other = controlledWork('c');
    const answers = [
      queue.run('ana', first.work),
      queue.run('ana', second.work),
      queue.run('bia', other.work),
    ];
    await settled();
    expect([first.hasStarted(), second.hasStarted(), other.hasStarted()]).toEqual([
      true,
      false,
      true,
    ]);
    for (const { finish } of [first, second, other]) finish();
    expect(await Promise.all(answers)).toEqual(['a', 'b', 'c']);
  });

  test('a question that fails lets the next one run', async () => {
    const queue = queueOf();
    const failing = queue.run('ana', async () => {
      throw new Error('broken');
    });
    const next = queue.run('bia', async () => 'answered');
    await expect(failing).rejects.toThrow('broken');
    expect(await next).toBe('answered');
  });
});

describe('a full queue says so at once', () => {
  test('past the waiting limit a question is refused, not left hanging', async () => {
    const queue = queueOf({ maxWaiting: 1 });
    const running = controlledWork('a');
    const answers = [queue.run('ana', running.work), queue.run('bia', async () => 'b')];
    await expect(queue.run('caio', async () => 'c')).rejects.toMatchObject({
      code: 'questions_busy',
      status: 503,
    });
    running.finish();
    expect(await Promise.all(answers)).toEqual(['a', 'b']);
  });

  test('one person cannot fill the line', async () => {
    const queue = queueOf({ maxWaitingPerPerson: 1 });
    const running = controlledWork('a');
    const answers = [queue.run('ana', running.work), queue.run('ana', async () => 'b')];
    await expect(queue.run('ana', async () => 'c')).rejects.toMatchObject({
      code: 'questions_busy',
    });
    const other = queue.run('bia', async () => 'd');
    running.finish();
    expect(await Promise.all([...answers, other])).toEqual(['a', 'b', 'd']);
  });

  test('a question that waited too long is refused and never runs', async () => {
    const queue = queueOf({ maxWaitMs: 20 });
    const running = controlledWork('a');
    const late = controlledWork('b');
    const first = queue.run('ana', running.work);
    await expect(queue.run('bia', late.work)).rejects.toMatchObject({ code: 'questions_busy' });
    running.finish();
    await first;
    await settled();
    expect(late.hasStarted()).toBe(false);
  });
});

test('a question whose asker left before its turn never runs', async () => {
  const queue = queueOf();
  const running = controlledWork('a');
  const left = controlledWork('b');
  const leaving = new AbortController();
  const first = queue.run('ana', running.work);
  const abandoned = queue.run('bia', left.work, leaving.signal);
  leaving.abort();
  await expect(abandoned).rejects.toMatchObject({ code: 'questions_busy' });
  running.finish();
  await first;
  expect(await queue.run('bia', async () => 'asked again')).toBe('asked again');
  expect(left.hasStarted()).toBe(false);
});
