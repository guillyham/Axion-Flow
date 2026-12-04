// Description revisions expand in place in either log view; no modal or navigation is needed.
import type { TaskLogEntryResponse } from '@rr/shared';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DescriptionHistoryDiff } from './DescriptionHistoryDiff.js';
import { descriptionRevision, savesWrittenAtCreation } from './descriptionHistory.js';

export function DescriptionLogChange({
  entry,
  children,
  leading,
  trailing,
}: {
  entry: TaskLogEntryResponse;
  children: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const revision = descriptionRevision(entry);
  const savesAtCreation = revision ? savesWrittenAtCreation(entry) : 0;
  return (
    <div className="description-history">
      <div className="description-history__header">
        {leading}
        {revision && (
          <button
            type="button"
            className="description-history__toggle"
            aria-label={t(`taskLog.descriptionHistory.${open ? 'collapse' : 'expand'}`)}
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden="true">&gt;</span>
          </button>
        )}
        <span className="description-history__sentence">
          {children}
          {savesAtCreation > 0 && (
            <span className="description-history__written">
              {' · '}
              {t('taskLog.descriptionHistory.writtenAtCreation', { count: savesAtCreation })}
            </span>
          )}
        </span>
        {trailing}
      </div>
      {open && revision && (
        <section
          id={id}
          className="description-history__detail"
          aria-label={t('taskLog.descriptionHistory.title')}
        >
          <DescriptionHistoryDiff revision={revision} />
        </section>
      )}
    </div>
  );
}
