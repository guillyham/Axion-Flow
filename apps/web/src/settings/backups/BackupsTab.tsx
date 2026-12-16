// Configurações › Backup (backups design, "Screen"; the owner's layout, 2026-12-13). Administrators
// only, with no profile switch (settings/permissions.ts; the server answers 404 to everyone else).
// Top to bottom: on a database restored or copied from another server, the notice that backups
// are paused here (RestoredCopyNotice.tsx); the destinations as buttons in one line
// (DestinationButtons.tsx), the settings with the last backup's status and Fazer backup agora
// (BackupSettingsForm.tsx), and the backups kept on this server (BackupList.tsx). A
// destination's settings, the key step and Restaurar backup open in place of the tab, with Voltar: Configurações is
// already a modal, so nothing opens over it.
import type { BackupDestinationKind } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { backupOverviewQuery } from '../../queries.js';
import { HelpButton, SectionHeader } from '../SectionHeader.js';
import { TabState } from '../TabState.js';
import { BackupList } from './BackupList.js';
import { BackupSettingsForm } from './BackupSettingsForm.js';
import { DestinationButtons, type OpenedDestination } from './DestinationButtons.js';
import { DestinationEditor } from './DestinationEditor.js';
import { KeyStep } from './KeyStep.js';
import { RestorePage } from './restore/RestorePage.js';
import { RestoredCopyNotice } from './RestoredCopyNotice.js';
import { ServerDestination } from './ServerDestination.js';
import './backups.css';

/** What fills the tab: the tab itself, or a page opened in place of it. */
type Page =
  | { kind: 'tab' }
  | { kind: 'key' }
  | { kind: 'restore' }
  | { kind: 'destination'; destination: OpenedDestination };

export function BackupsTab() {
  const { t } = useTranslation();
  const overview = useQuery(backupOverviewQuery);
  const [page, setPage] = useState<Page>({ kind: 'tab' });
  const backToTab = () => setPage({ kind: 'tab' });
  const tabRoot = useRef<HTMLDivElement>(null);
  // What opened the page in place (`data-opener` of a destination button or Trocar chave): the
  // tab unmounts under the page, so its control gets the focus back once the tab is drawn again.
  const [returnFocusTo, setReturnFocusTo] = useState<string | null>(null);
  const open = (next: Page, opener: string) => {
    setReturnFocusTo(opener);
    setPage(next);
  };
  useEffect(() => {
    if (page.kind !== 'tab' || returnFocusTo === null) return;
    tabRoot.current?.querySelector<HTMLElement>(`[data-opener="${returnFocusTo}"]`)?.focus();
    setReturnFocusTo(null);
  }, [page, returnFocusTo]);

  if (!overview.data) {
    return (
      <div className="settings-list backups">
        <SectionHeader title={t('settings.tabs.backups')} help={t('settings.backups.hint')} />
        <TabState error={overview.error} />
      </div>
    );
  }
  const data = overview.data;

  if (page.kind === 'key') {
    return <KeyStep settings={data.settings} onBack={backToTab} onDone={backToTab} />;
  }
  if (page.kind === 'restore') return <RestorePage onBack={backToTab} />;
  if (page.kind === 'destination') {
    if (page.destination === 'server') {
      return <ServerDestination overview={data} onBack={backToTab} />;
    }
    const kind: BackupDestinationKind = page.destination;
    return (
      <DestinationEditor
        kind={kind}
        saved={data.destinations.find((destination) => destination.kind === kind)}
        onBack={backToTab}
      />
    );
  }

  const destinationsTitle = t('settings.backups.destinations.title');
  return (
    <div className="settings-list backups" ref={tabRoot}>
      <SectionHeader title={t('settings.tabs.backups')} help={t('settings.backups.hint')} />
      {data.isRestoredCopy && <RestoredCopyNotice />}
      <section className="backup-section" aria-label={destinationsTitle}>
        <div className="backup-section__header">
          <h4 className="backup-section__title">{destinationsTitle}</h4>
          <HelpButton topic={destinationsTitle}>
            {t('settings.backups.destinations.help')}
          </HelpButton>
        </div>
        <DestinationButtons
          overview={data}
          onOpen={(destination) => open({ kind: 'destination', destination }, destination)}
          onRestore={() => open({ kind: 'restore' }, 'restore')}
        />
      </section>
      <BackupSettingsForm overview={data} onChangeKey={() => open({ kind: 'key' }, 'key')} />
      <BackupList overview={data} />
    </div>
  );
}
