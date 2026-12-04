// The icon buttons at the end of a Configurações row (user request 2026-11-29: "these could be
// icons"): Editar, Arquivar / Restaurar, Desativar / Reativar, and a team's Bloquear /
// Desbloquear and Apagar (TeamActions.tsx). Each shows only its icon; its word is the tooltip
// (`title`) and its accessible name says whose it is ("Bloquear Produto"), so a screen reader and
// the e2e find it as before.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Pencil, PersonCheck, PersonOff, Restore } from '../components/icons.js';

/**
 * The words of the archive button and chip: Arquivar / Restaurar / Arquivado for the lists,
 * Desativar / Reativar / Inativo for people (Usuários), who are deactivated, never deleted.
 */
export const ARCHIVE_WORDS = {
  archive: {
    chip: 'settings.archived',
    archive: 'settings.archive',
    archiveOf: 'settings.archiveOf',
    restore: 'settings.restore',
    restoreOf: 'settings.restoreOf',
  },
  deactivate: {
    chip: 'settings.users.inactive',
    archive: 'settings.users.deactivate',
    archiveOf: 'settings.users.deactivateOf',
    restore: 'settings.users.reactivate',
    restoreOf: 'settings.users.reactivateOf',
  },
} as const;

export type ArchiveWording = keyof typeof ARCHIVE_WORDS;

/**
 * One icon button. `word` is the tooltip ("Apagar"); `reason`, when the button is disabled, is
 * added to it and read out as its description, so a disabled Apagar still says why.
 */
export function IconAction({
  icon,
  word,
  label,
  onClick,
  disabled = false,
  reason,
  isDanger = false,
}: {
  icon: ReactNode;
  word: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  reason?: string;
  isDanger?: boolean;
}) {
  const tooltip = reason === undefined ? word : `${word}: ${reason}`;
  return (
    <button
      type="button"
      className={isDanger ? 'icon-button row-action row-action--danger' : 'icon-button row-action'}
      aria-label={label}
      aria-description={reason}
      title={tooltip}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  );
}

export function EditAction({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <IconAction
      icon={<Pencil size={16} />}
      word={t('settings.edit')}
      label={t('settings.editOf', { name })}
      onClick={onClick}
    />
  );
}

/** Arquivar or Restaurar (Desativar or Reativar for people), whichever the item needs now. */
export function ArchiveAction({
  name,
  isArchived,
  wording,
  isSaving,
  onToggle,
}: {
  name: string;
  isArchived: boolean;
  wording: ArchiveWording;
  isSaving: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const words = ARCHIVE_WORDS[wording];
  return (
    <IconAction
      icon={archiveIcon(wording, isArchived)}
      word={t(isArchived ? words.restore : words.archive)}
      label={t(isArchived ? words.restoreOf : words.archiveOf, { name })}
      disabled={isSaving}
      onClick={onToggle}
    />
  );
}

function archiveIcon(wording: ArchiveWording, isArchived: boolean): ReactNode {
  if (wording === 'deactivate') return isArchived ? <PersonCheck /> : <PersonOff />;
  return isArchived ? <Restore /> : <Archive />;
}
