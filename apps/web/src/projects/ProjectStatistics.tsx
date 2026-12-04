// The project page's Estatísticas: the dates on the left, then Tarefas
// (delivered of all) and Horas (worked of estimated) with their bars, Envolvidos (the people
// assigned to its tasks) and the small Burnup. Everything counts the tasks the person can see.
import type { ProjectDetailResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../task/Avatar.js';
import { ShareBar } from '../lists/Bars.js';
import { Burnup } from './Burnup.js';
import { formatDay } from '../lists/listDates.js';
import { sharePercent, wholeHours } from '../lists/listNumbers.js';

function DateField({ label, day }: { label: string; day: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="project-stats__date">
      <dt>{label}</dt>
      <dd>{day ? formatDay(day) : t('projects.page.none')}</dd>
    </div>
  );
}

export function ProjectStatistics({ project }: { project: ProjectDetailResponse }) {
  const { t } = useTranslation();
  const estimateSeconds = project.estimateMinutes * 60;
  return (
    <div className="project-stats">
      <section className="project-stats__about">
        <dl className="project-stats__dates">
          <DateField label={t('projects.page.startsOn')} day={project.startsOn} />
          <DateField label={t('projects.page.desiredDueOn')} day={project.desiredDueOn} />
        </dl>
        <div className="project-stats__people">
          <h2 className="project-stats__heading" title={t('projects.page.peopleHint')}>
            {t('projects.page.people')}
          </h2>
          {project.people.length === 0 ? (
            <span className="list-muted">{t('projects.page.nobody')}</span>
          ) : (
            <ul className="project-stats__avatars">
              {project.people.map((person) => (
                <li key={person.id} title={person.name}>
                  <Avatar personId={person.id} name={person.name} size="comment" />
                  <span className="visually-hidden">{person.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <section className="project-stats__bars">
        <ShareBar
          label={t('projects.page.tasks')}
          hint={t('projects.page.tasksHint')}
          amount={`${project.deliveredTaskCount}/${project.taskCount}`}
          percent={sharePercent(project.deliveredTaskCount, project.taskCount)}
        />
        <ShareBar
          label={t('projects.page.hours')}
          hint={t('projects.page.hoursHint')}
          amount={`${wholeHours(project.workedSeconds)}/${wholeHours(estimateSeconds)}h`}
          percent={sharePercent(project.workedSeconds, estimateSeconds)}
        />
      </section>
      <section className="project-stats__burnup">
        <h2 className="project-stats__heading">{t('projects.page.burnup')}</h2>
        <Burnup points={project.burnup} />
      </section>
    </div>
  );
}
