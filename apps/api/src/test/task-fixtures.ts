// A small company to test deletes, locks and rollback against: a board with a `done` stage, two
// chainable types, an admin and a member of the board. Everything is created through commands, like the app
// does, except the chainable types (there is no command for `is_chainable` yet).
import { taskTypes, type Db } from '@rr/db';
import { type Actor } from '@rr/shared';
import { executeCommand, type CommandDef } from '../commands/bus.js';
import { addBoardMember, createBoard, createStage } from '../commands/boards.js';
import { createComment } from '../commands/comments.js';
import { createFollowup } from '../commands/followups.js';
import { createTask, moveTask } from '../commands/tasks.js';
import { actorFor, createTestProject, seedCompany, type TestUser } from './helpers.js';

export type TaskWorld = {
  db: Db;
  admin: TestUser;
  member: TestUser;
  boardId: string;
  /** The project `newTask` puts tasks in: every task belongs to one. */
  projectId: string;
  backlogId: string;
  doneId: string;
  revisaoTypeId: string;
  testeTypeId: string;
  /** Runs a command as `who` (the admin by default) at a fixed moment; returns its result. */
  run<I, O>(def: CommandDef<I, O>, input: unknown, who?: TestUser | Actor): Promise<O>;
  newTask(input?: Record<string, unknown>): Promise<{ id: string; number: number }>;
  /** A main task with the chain Revisão then Teste. */
  chainedTask(title?: string): Promise<{ id: string; number: number }>;
  /** Delivers `number` and creates the follow-up the delivery offers. */
  deliverAndCreateFollowup(number: number): Promise<{ id: string; number: number }>;
  comment(number: number, body?: string, extra?: Record<string, unknown>): Promise<string>;
};

export async function createTaskWorld(db: Db): Promise<TaskWorld> {
  const { admin, member } = await seedCompany(db);
  const now = new Date();
  const actorOf = (who: TestUser | Actor) => ('kind' in who ? who : actorFor(who));
  const run = async <I, O>(def: CommandDef<I, O>, input: unknown, who: TestUser | Actor = admin) =>
    (await executeCommand(db, { actor: actorOf(who), now }, def, input)).result;

  const { board, stages } = await run(createBoard, { name: 'Produto' });
  await run(addBoardMember, { boardId: board.id, userId: member.id });
  const done = await run(createStage, {
    boardId: board.id,
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const typeRows = await db
    .insert(taskTypes)
    .values([
      { companyId: admin.companyId, name: 'Revisão', shortName: 'REVISÃO', isChainable: true },
      { companyId: admin.companyId, name: 'Teste', shortName: 'TESTE', isChainable: true },
    ])
    .returning();
  const revisaoTypeId = typeRows[0]!.id;
  const testeTypeId = typeRows[1]!.id;

  const projectId = await createTestProject(db, admin);

  const newTask = (input: Record<string, unknown> = {}) =>
    run(createTask, { boardId: board.id, projectId, title: 'Uma tarefa', ...input });

  return {
    db,
    admin,
    member,
    boardId: board.id,
    projectId,
    backlogId: stages[0]!.id,
    doneId: done.id,
    revisaoTypeId,
    testeTypeId,
    run,
    newTask,
    chainedTask: (title = 'Principal') =>
      newTask({
        title,
        followups: [{ typeId: revisaoTypeId, maxDurationMinutes: 60 }, { typeId: testeTypeId }],
      }),
    async deliverAndCreateFollowup(number) {
      const delivered = await run(moveTask, { number, stageId: done.id });
      if (!delivered.nextFollowup) throw new Error(`Delivering #${number} offered no follow-up`);
      return run(createFollowup, { id: delivered.nextFollowup.id });
    },
    async comment(number, body = 'Um comentário', extra = {}) {
      const { comment } = await run(createComment, { number, body, ...extra });
      return comment.id;
    },
  };
}
