import type { Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { AppError, newId, type Actor } from '@rr/shared';
import { z } from 'zod';
import { defineCommand, executeCommand } from './bus.js';
import { isLostRace } from './lost-race.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

const actor: Actor = { kind: 'system', id: 'system', companyId: newId(), userId: null, role: null };
const ctx = { actor, now: new Date() };

/** An error as Drizzle throws it: the PostgreSQL error is the `cause`. */
function postgresError(code: string, message: string): Error {
  return new Error('Failed query', { cause: Object.assign(new Error(message), { code }) });
}

const deadlock = () =>
  postgresError('40P01', 'Deadlock found when trying to get lock; try restarting transaction');
const samePosition = () =>
  postgresError('23505', "Duplicate entry 'X-a1' for key 'tasks.tasks_stage_position_unique'");
const sameNumber = () =>
  postgresError('23505', "Duplicate entry 'X-7' for key 'tasks.tasks_company_number_unique'");

/** A command that fails with `errors` in turn, then succeeds; `runs` counts its attempts. */
function failing(errors: Error[]) {
  const state = { runs: 0 };
  const command = defineCommand({
    name: 'test.failing',
    input: z.strictObject({}),
    async run() {
      const error = errors[state.runs++];
      if (error) throw error;
      return state.runs;
    },
  });
  return { command, state };
}

test('a deadlock and any unique key filled by somebody else are lost races; other errors are not', () => {
  expect(isLostRace(deadlock())).toBe(true);
  expect(isLostRace(postgresError('40001', 'serialization failure'))).toBe(true);
  expect(isLostRace(samePosition())).toBe(true);
  expect(isLostRace(sameNumber())).toBe(true);
  expect(
    isLostRace(
      postgresError(
        '23505',
        "Duplicate entry 'X-a1' for key 'board_stages.board_stages_board_position_unique'",
      ),
    ),
  ).toBe(true);
  expect(isLostRace(new AppError('conflict', 409))).toBe(false);
  expect(isLostRace(new Error('boom'))).toBe(false);
  expect(isLostRace('boom')).toBe(false);
});

test('any command that lost a race is run again and its result returned', async () => {
  const { command, state } = failing([deadlock(), samePosition()]);
  const { result, flags } = await executeCommand(db, ctx, command, {});
  expect(result).toBe(3);
  expect(state.runs).toBe(3);
  expect(flags).toEqual([]);
});

test('it gives up after three more attempts and throws the last error', async () => {
  const errors = [deadlock(), deadlock(), deadlock(), samePosition(), deadlock()];
  const { command, state } = failing(errors);
  await expect(executeCommand(db, ctx, command, {})).rejects.toBe(errors[3]);
  expect(state.runs).toBe(4);
});

test('any other error is thrown at once', async () => {
  for (const error of [new AppError('not_found', 404), new Error('boom')]) {
    const { command, state } = failing([error]);
    await expect(executeCommand(db, ctx, command, {})).rejects.toBe(error);
    expect(state.runs).toBe(1);
  }
  const { command, state } = failing([]);
  await expect(executeCommand(db, ctx, command, { extra: 1 })).rejects.toMatchObject({
    code: 'validation',
  });
  expect(state.runs).toBe(0);
});
