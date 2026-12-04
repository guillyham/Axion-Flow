// Why this server cannot run custom reports, in plain words, and for a setup problem a link to the
// guide that explains it. Commands and variable names stay in that guide: the owner found them
// unfriendly on screen (2026-12-04).
import type { CustomReportAvailability } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Warning } from '../../components/icons.js';
import { REPORT_READER_SETUP_URL } from './links.js';

export function Unavailable({ availability }: { availability: CustomReportAvailability }) {
  const { t } = useTranslation();
  if (availability === 'ready') return null;
  return (
    <div className="custom-report__notice custom-report__notice--paused" role="note">
      <Warning />
      <p>
        {t(`reports.custom.unavailable.${availability}`)}{' '}
        {availability !== 'several_companies' && (
          <a href={REPORT_READER_SETUP_URL} target="_blank" rel="noreferrer">
            {t('reports.custom.setupLink')}
          </a>
        )}
      </p>
    </div>
  );
}
