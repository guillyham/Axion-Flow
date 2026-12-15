// Which main task an imported review belongs to, and the chain it would be a step of. Only reads:
// the dry run prints what this answers and the command (link-imported-chains.ts) asks it again
// under its locks and writes it, so the two cannot disagree.
//
// It never guesses. A review is matched only when everything says the same: the number in its title
// is a delivered development task of the same board, the rest of the title is that task's, and the
// chain that task has (or its board's rule gives it) starts with the review's type. Anything else
// is a reason for a person to look.
import {
  boards,
  boardStages,
  externalRefs,
  taskFollowups,
  tasks,
  taskTypes,
  type Db,
  type Tx,
} from '@rr/db';
import { and, asc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';
import { chainRulesOfBoard } from '../commands/chain-rule-history.js';
import { stepsUnderRule, type PendingStep } from '../commands/chain-rule-merge.js';
import { SOURCE } from '../importer/imported-rows.js';
import { isSameTitle, readStepTitle, tagMatchesType, titleWords } from './imported-step-title.js';

/** Why a review is left to a person. */
export const NOT_LINKED_REASONS = {
  left_backlog: 'it is no longer open in the Backlog of this board (with --review: not open on it)',
  not_imported: 'it was made here, not imported (--include-made-here looks at these too)',
  type_is_not_review: 'its title says review, but its type is not of kind Revisão',
  no_main_number: 'its title does not start with a tag and a task number',
  no_review_tag: 'the tag in its title is not a review tag',
  has_own_chain: 'it already has a chain of its own',
  main_not_found: 'no other task of the company has the number in its title',
  title_differs: "the rest of its title is not the main task's title",
  main_is_a_step: 'the number is of a review, a test or another chain step, not of a main task',
  main_on_other_board: 'its main task is on another board',
  main_not_delivered: 'its main task is open or aborted, not delivered',
  chain_switched_off: 'Tarefas encadeadas are switched off on its main task',
  main_has_chain_tasks: "its main task's chain already created a task",
  keeps_own_steps: "its main task does not follow the board's rule and has no steps",
  no_rule: "the board has no Tarefas seguintes rule for its main task's type",
  review_not_in_chain: "its main task's chain has no step of its type",
  step_before_review: "its main task's chain has a step before the review",
  other_review: 'another task reviews the same main task',
  next_task_uncertain:
    'a task that may be the next step exists, but it left the Backlog or is not certainly that step',
} as const;
export type NotLinkedReason = keyof typeof NOT_LINKED_REASONS;

type TaskFacts = {
  id: string;
  number: number;
  title: string;
  boardId: string;
  typeId: string | null;
  mainTaskId: string | null;
  isClosed: boolean;
  isChainEnabled: boolean;
  followsBoardChainRule: boolean;
  type: TypeFacts | null;
  stage: { timeBehaviour: string; isAborted: boolean; isFixed: boolean };
};
type TypeFacts = Pick<typeof taskTypes.$inferSelect, 'id' | 'name' | 'shortName' | 'workKind'>;

/** A step the main task's chain should have. */
export type StepToLink = {
  type: TypeFacts;
  maxDurationMinutes: number | null;
  isOngoing: boolean;
  /** The task that exists for it: the review, or a test already made. */
  task: { id: string; number: number } | null;
};

/** The review and the chain it belongs to: the first step is the review's own. */
export type ChainLink = {
  review: { id: string; number: number };
  main: { id: string; number: number };
  steps: StepToLink[];
};

const taskFacts = {
  id: tasks.id,
  number: tasks.number,
  title: tasks.title,
  boardId: tasks.boardId,
  typeId: tasks.typeId,
  mainTaskId: tasks.mainTaskId,
  isClosed: tasks.isClosed,
  isChainEnabled: tasks.isChainEnabled,
  followsBoardChainRule: tasks.followsBoardChainRule,
  type: {
    id: taskTypes.id,
    name: taskTypes.name,
    shortName: taskTypes.shortName,
    workKind: taskTypes.workKind,
  },
  stage: {
    timeBehaviour: boardStages.timeBehaviour,
    isAborted: boardStages.isAborted,
    isFixed: boardStages.isFixed,
  },
};

/** Tasks with their type and stage; the caller adds the `where`. */
function selectTasks(db: Db | Tx) {
  return db
    .select(taskFacts)
    .from(tasks)
    .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
    .leftJoin(taskTypes, eq(taskTypes.id, tasks.typeId));
}

const isOpen = (task: TaskFacts) => task.stage.timeBehaviour !== 'done' && !task.isClosed;

const isOpenInBacklog = (task: TaskFacts) => task.stage.isFixed && isOpen(task);

/** A review by its type, or by what its title says (a wrong type is for a person to see). */
function looksLikeReview(task: TaskFacts): boolean {
  if (task.type?.workKind === 'review') return true;
  return titleWords(readStepTitle(task.title)?.tag ?? '') === 'revisao';
}

/** The reviews open in the board's Backlog, by number: those in a chain already, and the others. */
export async function reviewsInBacklog(db: Db, boardId: string): Promise<ReviewsToMatch> {
  const [backlog] = await db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(eq(boardStages.boardId, boardId), eq(boardStages.isFixed, true)));
  if (!backlog) throw new Error('This board has no Backlog: it was removed');
  const rows = await selectTasks(db)
    .where(eq(tasks.stageId, backlog.id))
    .orderBy(asc(tasks.number));
  return reviewsByLink(rows.filter((task) => isOpenInBacklog(task) && looksLikeReview(task)));
}

/** The one review with this number on the board, as `reviewsInBacklog` gives the others. */
export async function reviewByNumber(
  db: Db,
  boardId: string,
  number: number,
): Promise<ReviewsToMatch> {
  const rows = await selectTasks(db).where(
    and(eq(tasks.boardId, boardId), eq(tasks.number, number)),
  );
  if (rows.length === 0) throw new Error(`No task #${number} on this board`);
  return reviewsByLink(rows);
}

/** Reviews in a chain already, counted, and the others. */
export type ReviewsToMatch = { linked: number; unlinked: { id: string; number: number }[] };

function reviewsByLink(reviews: TaskFacts[]): ReviewsToMatch {
  const unlinked = reviews.filter((task) => task.mainTaskId === null);
  return {
    linked: reviews.length - unlinked.length,
    unlinked: unlinked.map(({ id, number }) => ({ id, number })),
  };
}

/** Which reviews a run looks at, besides the imported ones. */
export type MatchScope = {
  /**
   * Reviews people made in the app by hand too (owner, 2026-12-15): before the boards had their
   * rules, or beside a chain, they were tied to nothing just like the imported ones.
   */
  includesMadeHere: boolean;
  /** Reviews somebody already started too: asked for one by one, by number (`--review`). */
  includesStarted: boolean;
};

/** The chain this review belongs to, or why it takes a person to say. */
export async function matchReview(
  db: Db | Tx,
  boardId: string,
  reviewId: string,
  { includesMadeHere, includesStarted }: MatchScope,
): Promise<ChainLink | NotLinkedReason> {
  const [review] = await selectTasks(db).where(eq(tasks.id, reviewId));
  if (!review || review.boardId !== boardId) return 'left_backlog';
  if (!(includesStarted ? isOpen(review) : isOpenInBacklog(review))) return 'left_backlog';
  if (!includesMadeHere && !(await isImported(db, review.id))) return 'not_imported';
  if (review.type?.workKind !== 'review') return 'type_is_not_review';
  const title = readStepTitle(review.title);
  if (!title || title.mainNumber === null) return 'no_main_number';
  if (!tagMatchesType(title.tag, review.type)) return 'no_review_tag';
  if ((await chainItemsOf(db, review.id)).length > 0) return 'has_own_chain';

  const main = await taskOfCompany(db, boardId, title.mainNumber);
  if (!main || main.id === review.id) return 'main_not_found';
  const mainProblem = problemWithMain(main, review, title.mainTitle);
  if (mainProblem) return mainProblem;

  const steps = await stepsOfMain(db, main);
  if (typeof steps === 'string') return steps;
  const place = steps.findIndex((step) => step.type.id === review.typeId);
  if (place === -1) return 'review_not_in_chain';
  // A chain is made in order, so a step before the review would have to exist already.
  if (place > 0) return 'step_before_review';

  const [reviewStep, ...later] = steps;
  const existing = await existingLaterTasks(db, main, review, later);
  if (typeof existing === 'string') return existing;
  return {
    review: { id: review.id, number: review.number },
    main: { id: main.id, number: main.number },
    steps: [
      { ...reviewStep!, task: { id: review.id, number: review.number } },
      ...later.map((step) => ({ ...step, task: existing.get(step.type.id) ?? null })),
    ],
  };
}

async function isImported(db: Db | Tx, taskId: string): Promise<boolean> {
  const [ref] = await db
    .select({ id: externalRefs.id })
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.source, SOURCE),
        eq(externalRefs.entityType, 'task'),
        eq(externalRefs.internalId, taskId),
      ),
    )
    .limit(1);
  return ref !== undefined;
}

/** The task with this number in the company that has the board. */
async function taskOfCompany(
  db: Db | Tx,
  boardId: string,
  number: number,
): Promise<TaskFacts | undefined> {
  const [found] = await selectTasks(db).where(
    and(eq(tasks.number, number), eq(tasks.companyId, companyOfBoard(db, boardId))),
  );
  return found;
}

const companyOfBoard = (db: Db | Tx, boardId: string) =>
  sql`(${db.select({ id: boards.companyId }).from(boards).where(eq(boards.id, boardId))})`;

function problemWithMain(
  main: TaskFacts,
  review: TaskFacts,
  titleInReview: string,
): NotLinkedReason | null {
  if (!isSameTitle(titleInReview, main.title)) return 'title_differs';
  const isStepKind = main.type?.workKind === 'review' || main.type?.workKind === 'test';
  if (main.mainTaskId !== null || isStepKind) return 'main_is_a_step';
  if (main.boardId !== review.boardId) return 'main_on_other_board';
  if (main.stage.timeBehaviour !== 'done' || main.stage.isAborted) return 'main_not_delivered';
  if (!main.isChainEnabled) return 'chain_switched_off';
  return null;
}

/** A task's own chain items in order, every round. */
function chainItemsOf(db: Db | Tx, taskId: string) {
  return db
    .select()
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, taskId))
    .orderBy(asc(taskFollowups.round), asc(taskFollowups.position));
}

/**
 * The steps the main task's chain should have: those of its board's rule for its type as it is
 * now, keeping what somebody planned on the task, as when a rule is saved (chain-rule-follow.ts).
 * A delivered task missed the saves since, so steps it has may be of an older rule. A task that
 * keeps steps of its own, or whose board never had a rule for its type, has those it has.
 */
async function stepsOfMain(
  db: Db | Tx,
  main: TaskFacts,
): Promise<Omit<StepToLink, 'task'>[] | NotLinkedReason> {
  const items = await chainItemsOf(db, main.id);
  if (items.some((item) => item.createdTaskId !== null)) return 'main_has_chain_tasks';
  const rule =
    main.followsBoardChainRule && main.typeId !== null
      ? (await chainRulesOfBoard(db, main.boardId)).get(main.typeId)
      : undefined;
  const steps: PendingStep[] = rule ? stepsUnderRule(items, rule) : items;
  if (steps.length === 0) return main.followsBoardChainRule ? 'no_rule' : 'keeps_own_steps';

  const typeIds = steps.map((step) => step.typeId);
  const types = await db
    .select(taskFacts.type)
    .from(taskTypes)
    .where(inArray(taskTypes.id, typeIds));
  const typeOf = new Map(types.map((type) => [type.id, type]));
  return steps.map(({ typeId, maxDurationMinutes, isOngoing }) => ({
    type: typeOf.get(typeId)!,
    maxDurationMinutes,
    isOngoing,
  }));
}

/**
 * The tasks that already are the steps after the review, by type id. A reason instead when another
 * task reviews the same main task, or when one may be a later step without it being certain:
 * leaving that step to be created would offer a duplicate. Only work still in the Backlog is linked
 * (owner, 2026-12-15), so a test somebody already started is for a person too.
 */
async function existingLaterTasks(
  db: Db | Tx,
  main: TaskFacts,
  review: TaskFacts,
  later: Omit<StepToLink, 'task'>[],
): Promise<Map<string, { id: string; number: number }> | NotLinkedReason> {
  const found = new Map<string, { id: string; number: number }>();
  for (const task of await tasksNaming(db, main, review)) {
    const title = readStepTitle(task.title)!;
    if (looksLikeReview(task) || task.typeId === review.typeId) return 'other_review';
    const step = later.find(({ type }) => type.id === task.typeId);
    const mayBeLaterStep =
      step !== undefined ||
      later.some(
        ({ type }) =>
          tagMatchesType(title.tag, type) ||
          (type.workKind !== null && type.workKind === task.type?.workKind),
      );
    if (!mayBeLaterStep) continue;
    const isCertain =
      step !== undefined &&
      !found.has(step.type.id) &&
      tagMatchesType(title.tag, step.type) &&
      title.mainNumber === main.number &&
      isSameTitle(title.mainTitle, main.title) &&
      task.boardId === main.boardId &&
      task.mainTaskId === null &&
      isOpenInBacklog(task) &&
      (await chainItemsOf(db, task.id)).length === 0;
    if (!isCertain) return 'next_task_uncertain';
    found.set(step.type.id, { id: task.id, number: task.number });
  }
  // In order, like any chain: a step whose task exists has no missing step before it.
  const isInOrder = later.slice(0, found.size).every(({ type }) => found.has(type.id));
  return isInOrder ? found : 'next_task_uncertain';
}

/**
 * The company's other tasks whose tagged title names the main task (or the review) by number, or
 * the main task by its title alone.
 */
async function tasksNaming(db: Db | Tx, main: TaskFacts, review: TaskFacts): Promise<TaskFacts[]> {
  // The database narrows 60,000 titles down with the same folding; `readStepTitle` then decides.
  const words = sql`regexp_replace(${tasks}."title_folded", '[^a-z0-9]+', ' ', 'g')`;
  const contains = (text: string) => sql`strpos(${words}, ${text}) > 0`;
  const rows = await selectTasks(db)
    .where(
      and(
        eq(tasks.companyId, companyOfBoard(db, main.boardId)),
        notInArray(tasks.id, [main.id, review.id]),
        or(
          contains(String(main.number)),
          contains(String(review.number)),
          contains(titleWords(readStepTitle(review.title)!.mainTitle)),
        ),
      ),
    )
    .orderBy(asc(tasks.number));
  return rows.filter((task) => {
    const title = readStepTitle(task.title);
    if (!title) return false;
    if (title.mainNumber === main.number || title.mainNumber === review.number) return true;
    return isSameTitle(title.wholeTitle, main.title);
  });
}
