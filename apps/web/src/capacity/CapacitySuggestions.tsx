// The person's fitting Backlog tasks, with assignment through the normal versioned command. A
// sprint's come from its board; a week's from every board the person sees, so they name it.
// Owner's design of 2026-12-03: quiet rows, the title in text colour with its leading "[TAG]" as a
// chip (titleTag.ts), the estimate, and a bar of what the period becomes if assigned: the
// occupancy now solid, what the task adds striped, "20% → 29%" under it, in danger past 100%.
// Two icon buttons end each row: open the task in the window over this dialog (where the view
// has one: board and Equipes), so the dialog stays open behind it, and assign. The first five
// show; the rest open from one line, as "O que já tem" does.
import type { CapacitySuggestion, SprintParticipantCapacity } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { OpenWindow, PersonPlus } from '../components/icons.js';
import { keys } from '../queries.js';
import { useTaskWindowOpener } from '../task/taskOpening.js';
import { CapacityHint } from './CapacityHint.js';
import { capacityHours } from './format.js';
import { projectionBar, type ProjectionBar } from './occupancy.js';
import { tagTone, titleTag } from './titleTag.js';

/** How many suggestions show before "+ N sugestões". */
const SHOWN_SUGGESTIONS = 5;

type Person = Pick<
  SprintParticipantCapacity,
  'userId' | 'freeMinutes' | 'allocatedMinutes' | 'capacityMinutes' | 'suggestions'
>;

export function CapacitySuggestions({
  person,
  period = 'sprint',
}: {
  person: Person;
  period?: 'sprint' | 'week';
}) {
  const { t } = useTranslation();
  const [showsAll, setShowsAll] = useState(false);
  const assign = useAssign(person.userId);
  const hours = capacityHours(Math.max(0, person.freeMinutes));
  const limit = t(period === 'week' ? 'capacity.weekSuggestionLimit' : 'capacity.suggestionLimit', {
    hours,
  });
  const visible = showsAll ? person.suggestions : person.suggestions.slice(0, SHOWN_SUGGESTIONS);
  const hiddenCount = person.suggestions.length - SHOWN_SUGGESTIONS;
  return (
    <div className="capacity-suggestions">
      <div className="capacity-suggestions__heading">
        <h4>{t('capacity.suggestions')}</h4>
        <span className="capacity-limit" aria-label={limit}>
          {t('capacity.fits', { hours })}
        </span>
        <CapacityHint
          label={t('capacity.suggestions')}
          text={limit + ' ' + t('capacity.suggestionRules')}
        />
      </div>
      {assign.isError && (
        <p role="alert" className="error-text">
          {assign.error.message}
        </p>
      )}
      {person.suggestions.length === 0 ? (
        <p className="capacity-empty">{t('capacity.noSuggestions')}</p>
      ) : (
        <ul className="capacity-suggestions__list">
          {visible.map((task) => (
            <SuggestionRow
              key={task.number}
              task={task}
              person={person}
              showsBoard={period === 'week'}
              isAssigning={assign.isPending}
              onAssign={() => assign.mutate(task.number)}
            />
          ))}
        </ul>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="capacity-more"
          aria-expanded={showsAll}
          onClick={() => setShowsAll(!showsAll)}
        >
          {showsAll
            ? t('capacity.fewerSuggestions')
            : t('capacity.moreSuggestions', { count: hiddenCount })}
        </button>
      )}
    </div>
  );
}

/** Assigns a Backlog task to the person, unless someone took it since the list loaded. */
function useAssign(userId: string) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (number: number) => {
      const task = await api.task(number);
      if (task.assignees.length) throw new Error(t('capacity.noLongerAvailable'));
      return api.updateTask(number, { assigneeIds: [userId], expectedVersion: task.version });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.capacity });
      void client.invalidateQueries({ queryKey: keys.teamOverview });
    },
  });
}

function SuggestionRow({
  task,
  person,
  showsBoard,
  isAssigning,
  onAssign,
}: {
  task: CapacitySuggestion;
  person: Person;
  showsBoard: boolean;
  isAssigning: boolean;
  onAssign: () => void;
}) {
  const { t } = useTranslation();
  const openWindow = useTaskWindowOpener();
  const { tag, title } = titleTag(task.title);
  const bar = projectionBar(person.allocatedMinutes, task.estimateMinutes, person.capacityMinutes);
  return (
    <li className="capacity-suggestion">
      <div className="capacity-suggestion__task">
        <Link
          to="/tasks/$number"
          params={{ number: String(task.number) }}
          className="capacity-suggestion__title"
          title={task.title}
        >
          <span className="capacity-task-number">#{task.number}</span>
          {tag && (
            <span className="capacity-tag" data-tone={tagTone(tag)}>
              {tag}
            </span>
          )}
          <span className="capacity-suggestion__name">{title}</span>
        </Link>
        {showsBoard && <span className="capacity-task-board">{task.boardName}</span>}
      </div>
      <span className="capacity-task-duration">{capacityHours(task.estimateMinutes)}</span>
      {bar ? <Projection bar={bar} /> : <span />}
      <div className="capacity-suggestion__actions">
        {openWindow && (
          <button
            type="button"
            className="capacity-icon-button"
            aria-label={t('task.openInWindow', { number: task.number })}
            title={t('taskWindow.open')}
            onClick={() => openWindow(task.number)}
          >
            <OpenWindow size={15} />
          </button>
        )}
        {task.canAssign && (
          <button
            type="button"
            className="capacity-icon-button"
            aria-label={t('capacity.assignTask', { number: task.number })}
            title={t('capacity.assign')}
            disabled={isAssigning}
            onClick={onAssign}
          >
            <PersonPlus />
          </button>
        )}
      </div>
    </li>
  );
}

/** What the period becomes with the task: a bar, and "20% → 29%" under it. */
function Projection({ bar }: { bar: ProjectionBar }) {
  const { t } = useTranslation();
  const values = { before: bar.before, after: bar.after };
  return (
    <div
      className="capacity-projection"
      data-passes={bar.passes}
      role="img"
      aria-label={t(bar.passes ? 'capacity.projectionPasses' : 'capacity.projection', values)}
    >
      <span className="capacity-projection__bar">
        <span className="capacity-projection__now" style={{ width: `${bar.nowPercent}%` }} />
        <span className="capacity-projection__added" style={{ width: `${bar.addedPercent}%` }} />
      </span>
      <span className="capacity-projection__text">{t('capacity.projectionText', values)}</span>
    </div>
  );
}
