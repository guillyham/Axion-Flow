// A person's capacity block in a sprint or, with no sprint, their week (owner's design "B",
// 2026-12-03): the occupancy ring and
// beside it "O que já tem", the tasks behind the allocated hours, biggest first. Each says how much
// of it is worked and how much is left (taskProgress.ts), and its bar is the task itself: the
// worked part solid, the part still to do striped. The hours on the right are what it takes from
// the period. The top three show; the rest open from one summary line that gives the same split.
// A task's title opens it as a tab, going there or staying as the person chose
// (task/taskNavigation.ts).
//
// A step of Tarefas encadeadas not created yet that the person was picked for counts here too
// (owner, 2026-12-03, option A), marked "prevista" and drawn outlined, as previstas are in the
// sprint's balance: its name, the task whose plan holds it (which its link opens) and its hours,
// all still to do.
import type { CapacityTaskLoad, SprintParticipantCapacity } from '@rr/shared';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CapacityHint } from './CapacityHint.js';
import { capacityHours } from './format.js';
import { OccupancyRing } from './OccupancyRing.js';
import { taskProgressParts, topTasks } from './occupancy.js';
import { taskProgressLabel } from './taskProgress.js';

/** What the block shows: a sprint participant, or a person's week with their name. */
type Occupancy = Pick<
  SprintParticipantCapacity,
  'name' | 'capacityMinutes' | 'allocatedMinutes' | 'tasks'
>;

export function PersonOccupancy({
  person,
  period = 'sprint',
}: {
  person: Occupancy;
  /** Which rule counted the hours, for the hint: the sprint's or the week's. */
  period?: 'sprint' | 'week';
}) {
  const { t } = useTranslation();
  const [showsAll, setShowsAll] = useState(false);
  const { shown, rest } = topTasks(person.tasks);
  const visibleTasks = showsAll ? person.tasks : shown;
  const heading = t('capacity.alreadyHas');
  return (
    <div className="person-occupancy">
      <OccupancyRing
        name={person.name}
        allocatedMinutes={person.allocatedMinutes}
        capacityMinutes={person.capacityMinutes}
      />
      <div className="person-occupancy__load">
        <div className="person-occupancy__heading">
          <h4>
            {heading}
            <span className="person-occupancy__count">
              {' · '}
              {t('capacity.taskCount', { count: person.tasks.length })}
            </span>
          </h4>
          <CapacityHint
            label={heading}
            text={t(period === 'week' ? 'capacity.weekLoadHint' : 'capacity.loadHint')}
          />
        </div>
        {person.tasks.length === 0 ? (
          <p className="capacity-empty">{t('capacity.nothingYet')}</p>
        ) : (
          <ul className="person-occupancy__tasks">
            {visibleTasks.map((task) => (
              <TaskShare key={shareKey(task)} task={task} period={period} />
            ))}
          </ul>
        )}
        {rest.count > 0 && (
          <button
            type="button"
            className="person-occupancy__more"
            aria-expanded={showsAll}
            onClick={() => setShowsAll(!showsAll)}
          >
            {showsAll
              ? t('capacity.fewerTasks')
              : t('capacity.moreTasks', {
                  count: rest.count,
                  hours: capacityHours(rest.minutes),
                  worked: capacityHours(rest.workedMinutes),
                  remaining: capacityHours(rest.remainingMinutes),
                })}
          </button>
        )}
      </div>
    </div>
  );
}

/** A task is in the list once; a task's planned steps are one row each. */
function shareKey(task: CapacityTaskLoad): string {
  return task.isPlanned ? `planned-${task.number}-${task.title}` : `task-${task.number}`;
}

function TaskShare({ task, period }: { task: CapacityTaskLoad; period: 'sprint' | 'week' }) {
  const { t } = useTranslation();
  const parts = taskProgressParts(task);
  return (
    <li className="task-share" data-planned={task.isPlanned || undefined}>
      <Link
        to="/tasks/$number"
        params={{ number: String(task.number) }}
        className="task-share__title"
      >
        {task.isPlanned ? (
          <>
            {task.title}{' '}
            <span className="capacity-task-number">
              {t('capacity.plannedFrom', { number: task.number })}
            </span>
          </>
        ) : (
          <>
            <span className="capacity-task-number">#{task.number}</span> {task.title}
          </>
        )}
      </Link>
      <span className="task-share__hours">{capacityHours(task.allocatedMinutes)}</span>
      <span className="task-share__progress" data-over={task.isOverEstimate || undefined}>
        {task.isPlanned ? <PlannedProgress task={task} /> : taskProgressLabel(task, period, t)}
        {!task.isOnThisBoard && (
          <span className="task-share__note">
            {' · '}
            {t('capacity.onOtherSprint', { board: task.boardName })}
          </span>
        )}
      </span>
      {/* The line above says the same in words, so the bar is only a picture of it. */}
      <span
        className="task-share__bar"
        aria-hidden="true"
        data-over={task.isOverEstimate || undefined}
      >
        <span className="task-share__worked" style={{ width: `${parts.workedPercent}%` }} />
        <span className="task-share__remaining" style={{ width: `${parts.remainingPercent}%` }} />
      </span>
    </li>
  );
}

/** "prevista · ainda não criada, 2h30 planejadas": nothing of it can be worked yet. */
function PlannedProgress({ task }: { task: CapacityTaskLoad }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="task-share__planned">{t('capacity.planned')}</span>
      {' · '}
      {t('capacity.plannedProgress', { hours: capacityHours(task.estimateMinutes ?? 0) })}
    </>
  );
}
