// Registro as a tree (Árvore): the task's chain drawn like a git graph, newest at the top. The
// main task is the trunk; each follow-up branches off the delivery that offered it and runs in a
// lane of its own; the follow-up still to be created is a dashed stub with "Criar" (spec §22).
// Read from `GET /tasks/:number/history?chain=true`, which leaves out the chain tasks the person
// cannot see. Where each row and line goes is treeLayout.ts; what is drawn, treeCommits.ts.
import type { TaskHistoryResponse, TaskResponse } from '@rr/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { ApiError, api } from '../api.js';
import { formatDue } from '../components/TaskMeta.js';
import { projectsQuery, taskChainHistoryQuery, taskTypesQuery, usersQuery } from '../queries.js';
import type { LogFilter } from './logKinds.js';
import { LogSentenceText } from './LogSentenceText.js';
import type { LogSentence } from './logSentences.js';
import { treeCommits, type TreeCommit } from './treeCommits.js';
import { layoutTree, type TreeLane, type TreeLayout, type TreeRow } from './treeLayout.js';
import { treeSentence, type TreeContext } from './treeSentences.js';
import { useWhenText } from './useWhenText.js';
import { DescriptionLogChange } from './DescriptionLogChange.js';
import { mergeDescriptionSessions } from './descriptionSessions.js';
import { useTreeRowPositions } from './useTreeRowPositions.js';

/** Header sizes in px; expanded diffs are measured separately to keep lanes aligned. */
const ROW_HEIGHT = 40;
const LANE_WIDTH = 20;
const GRAPH_PADDING = 12;
/** Lane colours in tokens.css (`--color-lane-1` …); a seventh lane takes the first again. */
const LANE_COLOURS = 6;

type Pending = TaskHistoryResponse['pending'][number];
type Layout = TreeLayout<TreeCommit, Pending>;

const laneX = (lane: number) => GRAPH_PADDING + lane * LANE_WIDTH + LANE_WIDTH / 2;
const laneColour = (lane: number) => String((lane % LANE_COLOURS) + 1);

export function TaskLogTree({ task, filter }: { task: TaskResponse; filter: LogFilter }) {
  const { t } = useTranslation();
  const history = useQuery(taskChainHistoryQuery(task.number));

  if (history.isPending) return <LoadingPlaceholder />;
  if (history.isError) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  return <ChainTree task={task} history={history.data} filter={filter} />;
}

/** Names for the ids in the chain's entries: stages and boards from the history, the rest from the lists the screen loads. */
function useTreeContext(history: TaskHistoryResponse): TreeContext {
  const { t } = useTranslation();
  const users = useQuery(usersQuery);
  const types = useQuery(taskTypesQuery);
  const projects = useQuery(projectsQuery);
  const nameIn =
    (list: readonly { id: string; name: string }[] | undefined, unknown: string) => (id: string) =>
      list?.find((item) => item.id === id)?.name ?? t(unknown);

  return {
    mainNumber: history.mainNumber,
    titleOf: (number) => history.tasks.find((task) => task.number === number)?.title ?? '',
    stageName: (id) => {
      const stage = history.stages.find((candidate) => candidate.id === id);
      if (!stage) return t('taskLog.unknownStage');
      return stage.name ?? t('taskLog.hiddenStage');
    },
    boardName: (id) =>
      history.boards.find((board) => board.id === id)?.name ?? t('taskLog.hiddenBoard'),
    personName: nameIn(users.data, 'taskLog.unknownPerson'),
    typeName: nameIn(types.data, 'taskLog.unknownType'),
    projectName: nameIn(projects.data, 'taskLog.unknownProject'),
    reopenReasonName: (reason) => t(`reopen.reasons.${reason}`),
    day: formatDue,
  };
}

function ChainTree({
  task,
  history,
  filter,
}: {
  task: TaskResponse;
  history: TaskHistoryResponse;
  filter: LogFilter;
}) {
  const { t } = useTranslation();
  const context = useTreeContext(history);
  const stageOf = (id: string) => history.stages.find((stage) => stage.id === id);
  const layout: Layout = layoutTree({
    mainNumber: history.mainNumber,
    tasks: history.tasks,
    // The history lists the oldest first; one editing session of a description is one commit.
    commits: treeCommits(mergeDescriptionSessions(history.items, 'oldest-first'), stageOf, filter),
    pending: history.pending,
  });
  const graphWidth = GRAPH_PADDING * 2 + layout.laneCount * LANE_WIDTH;
  const style = { '--tree-graph-width': `${graphWidth}px` } as CSSProperties;
  const positions = useTreeRowPositions(
    layout.rows.map((row) => (row.kind === 'commit' ? row.commit.key : row.pending.id)),
    ROW_HEIGHT,
  );

  return (
    <div className="task-tree">
      <div className="task-tree__canvas" style={style}>
        <TreeGraph
          layout={layout}
          width={graphWidth}
          centres={positions.centres}
          height={positions.height}
        />
        <ol ref={positions.ref} className="task-tree__rows" aria-label={t('taskLog.tree.label')}>
          {layout.rows.map((row) =>
            row.kind === 'commit' ? (
              <CommitRow
                key={row.commit.key}
                row={row}
                sentence={treeSentence(row.commit, context)}
                name={row.commit.entry.actor?.name ?? t('taskLog.system')}
                isCurrent={row.commit.taskNumber === task.number}
              />
            ) : (
              <StubRow key={row.pending.id} pending={row.pending} lane={row.lane} />
            ),
          )}
        </ol>
      </div>
    </div>
  );
}

/** The lines and dots, behind the rows' text. Drawn, not read: each row says what it is. */
function TreeGraph({
  layout,
  width,
  centres,
  height,
}: {
  layout: Layout;
  width: number;
  centres: number[];
  height: number;
}) {
  return (
    <svg className="task-tree__graph" width={width} height={height} aria-hidden="true">
      {layout.lanes.map((lane) => (
        <LaneLines key={lane.lane} lane={lane} centres={centres} />
      ))}
      {layout.rows.map((row, index) => (
        <RowDot
          key={row.kind === 'commit' ? row.commit.key : row.pending.id}
          row={row}
          centre={centres[index]!}
        />
      ))}
    </svg>
  );
}

/**
 * A lane's line from its oldest commit to its newest, and the curve that brings it out of its
 * parent's lane at the fork. A stub's is dashed: that follow-up does not exist yet.
 */
function LaneLines({ lane, centres }: { lane: TreeLane; centres: number[] }) {
  const x = laneX(lane.lane);
  const isStub = lane.pendingId !== null;
  const className = isStub ? 'task-tree__line task-tree__line--stub' : 'task-tree__line';
  let fork = null;
  if (lane.fork) {
    const fromX = laneX(lane.fork.lane);
    const fromY = centres[lane.fork.row]!;
    const toY = centres[Math.max(0, lane.fork.row - 1)]!;
    const bendY = (fromY + toY) / 2;
    const path = `M ${fromX} ${fromY} C ${fromX} ${bendY} ${x} ${bendY} ${x} ${toY} L ${x} ${centres[lane.bottomRow]}`;
    fork = <path className={className} d={path} />;
  }
  return (
    <g data-lane={laneColour(lane.lane)}>
      {fork}
      {lane.topRow !== lane.bottomRow && (
        <line
          className={className}
          x1={x}
          y1={centres[lane.topRow]}
          x2={x}
          y2={centres[lane.bottomRow]}
        />
      )}
    </g>
  );
}

function RowDot({ row, centre }: { row: TreeRow<TreeCommit, Pending>; centre: number }) {
  const kind = row.kind === 'stub' ? 'stub' : row.commit.kind;
  return (
    <circle
      className={`task-tree__dot task-tree__dot--${kind}`}
      data-lane={laneColour(row.lane)}
      cx={laneX(row.lane)}
      cy={centre}
      r={kind === 'delivered' ? 6 : 5}
    />
  );
}

function CommitRow({
  row,
  sentence,
  name,
  isCurrent,
}: {
  row: Extract<TreeRow<TreeCommit, Pending>, { kind: 'commit' }>;
  sentence: LogSentence;
  name: string;
  isCurrent: boolean;
}) {
  const whenText = useWhenText('log');
  const { commit } = row;
  return (
    <li className="task-tree__row task-tree__row--commit" data-kind={commit.kind}>
      <DescriptionLogChange
        entry={commit.entry}
        leading={
          <TaskNumberLink number={commit.taskNumber} lane={row.lane} isCurrent={isCurrent} />
        }
        trailing={
          <time className="task-tree__when" dateTime={commit.entry.at}>
            {whenText(commit.entry.at)}
          </time>
        }
      >
        <span className="task-tree__what">
          <LogSentenceText sentence={sentence} name={name} />
        </span>
      </DescriptionLogChange>
    </li>
  );
}

/** The task's number in its lane's colour; a link that opens the task in a tab. */
function TaskNumberLink({
  number,
  lane,
  isCurrent,
}: {
  number: number;
  lane: number;
  isCurrent: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/tasks/$number"
      params={{ number: String(number) }}
      className="task-tree__task"
      data-lane={laneColour(lane)}
      aria-current={isCurrent ? 'page' : undefined}
      aria-label={t('taskLog.tree.open', { number })}
    >
      #{number}
    </Link>
  );
}

/** The follow-up still to be created, offered at its parent's delivery: "Criar" makes it. */
function StubRow({ pending, lane }: { pending: Pending; lane: number }) {
  const { t } = useTranslation();
  // Nothing to reload here: the follow-up's live event (or the other person's) reloads the chain
  // (live/eventKeys.ts), which turns this row into a branch.
  const create = useMutation({ mutationFn: () => api.createFollowup(pending.id) });
  // Someone else created it first: the reload shows it as a branch, so say nothing more.
  const failed =
    create.isError &&
    !(create.error instanceof ApiError && create.error.code === 'already_created');

  return (
    <li className="task-tree__row task-tree__row--stub" data-lane={laneColour(lane)}>
      <span className="task-tree__what">{t('taskLog.tree.pending', { title: pending.title })}</span>
      {failed && (
        <span className="error-text" role="alert">
          {t('app.error')}
        </span>
      )}
      <button
        type="button"
        className="task-tree__create"
        aria-label={t('taskLog.tree.createLabel', { title: pending.title })}
        disabled={create.isPending}
        onClick={() => create.mutate()}
      >
        {t('taskLog.tree.create')}
      </button>
    </li>
  );
}
