// The pieces of the person editors' form (PersonEditor.tsx and NewPersonEditor.tsx): a labelled
// field of the two-column grid, and the person's teams as chips.
import type { TeamResponse } from '@rr/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChipPicker } from '../components/ChipPicker.js';

/**
 * A field of the grid: its visible label over the box. `section` marks it as a part the editor
 * can open at (PersonEditorFrame.tsx).
 */
export function Field({
  label,
  section,
  children,
}: {
  label: string;
  section?: string;
  children: ReactNode;
}) {
  return (
    <label className="form-field" data-person-section={section}>
      {label}
      {children}
    </label>
  );
}

/** The person's teams as chips, and "+ Equipe" for the rest (ChipPicker.tsx). */
export function PersonTeams({
  teams,
  chosenIds,
  disabled,
  onChange,
}: {
  teams: readonly TeamResponse[];
  chosenIds: readonly string[];
  disabled: boolean;
  onChange: (teamIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const chips = teams
    .filter((team) => chosenIds.includes(team.id))
    .map((team) => ({
      id: team.id,
      name: team.name,
      note: team.isArchived ? t('boardList.teams.archived') : undefined,
      canRemove: true,
    }));
  const options = teams
    .filter((team) => !chosenIds.includes(team.id))
    .map((team) => ({ id: team.id, name: team.name }));

  return (
    <ChipPicker
      label={t('settings.users.teams')}
      chips={chips}
      options={disabled ? [] : options}
      addLabel={t('boardList.teams.add')}
      addText={t('boardList.teams.addShort')}
      removeLabel={(chip) => t('settings.users.removeTeam', { name: chip.name })}
      emptyText={
        teams.length === 0 ? t('settings.users.noTeamsToOffer') : t('settings.users.noTeamsYet')
      }
      disabled={disabled}
      onAdd={(teamId) => onChange([...chosenIds, teamId])}
      onRemove={(teamId) => onChange(chosenIds.filter((id) => id !== teamId))}
    />
  );
}

/**
 * One group of the person editor (Dados, Jornada): a raised card with its heading. `section` marks
 * it as a part the editor can open at (PersonEditorFrame.tsx).
 */
export function PersonCard({
  title,
  section,
  children,
}: {
  title?: string;
  section?: string;
  children: ReactNode;
}) {
  return (
    <section className="person-card" data-person-section={section}>
      {title && <h4 className="person-card__title">{title}</h4>}
      {children}
    </section>
  );
}
