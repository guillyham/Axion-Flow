// The generated report keeps the reference's summary, person totals, client rows and project rows.
// Next to each person's Horas Úteis it says how many workdays were Férias (owner, 2026-12-10).
import type { HoursReport } from '@rr/shared';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { PersonPhoto } from '../components/PersonPhoto.js';
import { reportDuration, reportPercentage } from './period.js';

const dateText = (day: string) => day.split('-').reverse().join('/');

export function HoursReportView({
  report,
  onReview,
}: {
  report: HoursReport;
  onReview: () => void;
}) {
  const { t } = useTranslation();
  const cells = (seconds: number, denominator: number) => (
    <>
      <td>{reportDuration(seconds)}</td>
      <td>{reportPercentage(seconds, denominator)}</td>
    </>
  );
  return (
    <>
      <section className="reports__result" aria-label={t('reports.hours')}>
        <div className="reports__applied">
          <p>
            {t('reports.applied')}: {report.filterLabels.join(', ')}
          </p>
          <button className="button button--quiet" onClick={onReview}>
            {t('reports.review')}
          </button>
        </div>
        <p>{t('reports.range', { from: dateText(report.from), to: dateText(report.to) })}</p>
        <div className="reports__table-scroll">
          <table className="reports__table" aria-label={t('reports.clientSummary')}>
            <thead>
              <tr>
                <th scope="col">{t('reports.clientSummary')}</th>
                <th scope="col" title={t('reports.recordedHint')}>
                  {t('reports.recorded')}
                </th>
                <th scope="col">{t('reports.recordedPercent')}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="reports__total">
                <th scope="row">{t('reports.total')}</th>
                {cells(report.totalSeconds, report.totalSeconds)}
              </tr>
              {report.clients.map((client) => (
                <tr key={client.id}>
                  <th scope="row">{client.name}</th>
                  {cells(client.seconds, report.totalSeconds)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.people.map((person) => (
          <div className="reports__table-scroll" key={person.id}>
            <table className="reports__table" aria-label={person.name}>
              <thead>
                <tr>
                  <th scope="col">
                    <div className="reports__person">
                      <span className="avatar">
                        <PersonPhoto url={person.photoUrl} fallback={person.name.slice(0, 2)} />
                      </span>
                      <span>
                        {person.name}
                        <small>
                          {t('reports.useful')}: {reportDuration(person.usefulSeconds)}
                          {person.timeOffDays > 0 &&
                            ` · ${t('reports.timeOffDays', { count: person.timeOffDays })}`}
                        </small>
                      </span>
                    </div>
                  </th>
                  <th scope="col" title={t('reports.recordedHint')}>
                    {t('reports.recorded')}
                  </th>
                  <th scope="col" title={t('reports.usefulHint')}>
                    {t('reports.usefulRatio')}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="reports__total">
                  <th scope="row">{t('reports.total')}</th>
                  {cells(person.seconds, person.usefulSeconds)}
                </tr>
                {person.clients.map((client) => (
                  <Fragment key={client.id}>
                    <tr>
                      <th scope="row">{client.name}</th>
                      {cells(client.seconds, person.usefulSeconds)}
                    </tr>
                    {client.projects.map((project) => (
                      <tr key={project.id}>
                        <th scope="row" className="reports__project">
                          {project.name}
                        </th>
                        {cells(project.seconds, person.usefulSeconds)}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!report.people.length && (
          <p className="reports__empty" role="status">
            {t('reports.empty')}
          </p>
        )}
      </section>
    </>
  );
}
