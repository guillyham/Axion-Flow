// Configurações › Backup's destinations in one line (owner's layout, 2026-12-13): Este servidor,
// always green (every backup stays here); S3 and SFTP, green when saved and switched on (they get a
// copy of each backup), grey otherwise; Google Drive grey, "Em breve", not clickable (a later
// step). A click opens that destination's settings in place of the tab (BackupsTab.tsx). Each
// button says its state in words too, so the colour is never the only sign. At the right end of the
// line, Restaurar backup (owner, 2026-12-16): an action, so it has no state.
import type { BackupDestinationKind, BackupOverview } from '@rr/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CloudIcon,
  DriveIcon,
  RemoteServerIcon,
  Restore,
  ServerIcon,
} from '../../components/icons.js';
import { destinationStateOf, type DestinationState } from './backupForm.js';

/** What a destination button opens: this server's page or a destination's settings. */
export type OpenedDestination = 'server' | BackupDestinationKind;

type ButtonState = DestinationState | 'soon';

export function DestinationButtons({
  overview,
  onOpen,
  onRestore,
}: {
  overview: BackupOverview;
  onOpen: (destination: OpenedDestination) => void;
  onRestore: () => void;
}) {
  const { t } = useTranslation();
  const stateOf = (kind: BackupDestinationKind) => destinationStateOf(kind, overview.destinations);

  return (
    <ul className="backup-destinations" aria-label={t('settings.backups.destinations.label')}>
      <DestinationButton
        name={t('settings.backups.destinations.server')}
        opener="server"
        icon={<ServerIcon />}
        state="on"
        stateText={t('settings.backups.destinations.states.server')}
        onClick={() => onOpen('server')}
      />
      <DestinationButton
        name={t('settings.backups.destinations.s3')}
        opener="s3"
        icon={<CloudIcon />}
        state={stateOf('s3')}
        stateText={t(`settings.backups.destinations.states.${stateOf('s3')}`)}
        onClick={() => onOpen('s3')}
      />
      <DestinationButton
        name={t('settings.backups.destinations.sftp')}
        opener="sftp"
        icon={<RemoteServerIcon />}
        state={stateOf('sftp')}
        stateText={t(`settings.backups.destinations.states.${stateOf('sftp')}`)}
        onClick={() => onOpen('sftp')}
      />
      <DestinationButton
        name={t('settings.backups.destinations.googleDrive')}
        icon={<DriveIcon />}
        state="soon"
        stateText={t('settings.backups.destinations.states.soon')}
      />
      {overview.canRestore && (
        <li className="backup-destinations__restore">
          <button
            type="button"
            className="backup-destination backup-destination--action"
            data-opener="restore"
            onClick={onRestore}
          >
            <span className="backup-destination__name">{t('settings.backups.restore.title')}</span>
            <span className="backup-destination__icon" aria-hidden="true">
              <Restore />
            </span>
          </button>
        </li>
      )}
    </ul>
  );
}

function DestinationButton({
  name,
  opener,
  icon,
  state,
  stateText,
  onClick,
}: {
  name: string;
  /** Marks the button that gets the focus back when its page closes (BackupsTab.tsx). */
  opener?: OpenedDestination;
  icon: ReactNode;
  state: ButtonState;
  stateText: string;
  /** None: not ready yet, the button is disabled. */
  onClick?: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="backup-destination"
        data-state={state}
        data-opener={opener}
        disabled={onClick === undefined}
        onClick={onClick}
      >
        <span className="backup-destination__name">{name}</span>
        <span className="backup-destination__icon" aria-hidden="true">
          {icon}
        </span>
        <span className="backup-destination__state">
          <span className="backup-destination__dot" aria-hidden="true" />
          {stateText}
        </span>
      </button>
    </li>
  );
}
