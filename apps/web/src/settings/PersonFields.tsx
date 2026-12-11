// The pieces of the person editors' form (PersonEditor.tsx and NewPersonEditor.tsx): a labelled
// field of the two-column grid, and the person's teams as chips.
import type { TeamResponse } from '@rr/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChipPicker } from '../components/ChipPicker.js';
import { teamsToOffer } from './people.js';

/** A field of the grid: its visible label over the box. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="form-field">
      {label}
      {children}
    </label>
  );
}

/**
 * The person's teams as chips, and "+ Equipe" for the rest (ChipPicker.tsx): the ones
 * `teamsToOffer` keeps. When it leaves out teams of the reader's own, a sentence says why.
 */
export function PersonTeams({
  teams: everyTeam,
  currentTeamIds,
  chosenIds,
  disabled,
  onChange,
}: {
  /** The company's teams. */
  teams: readonly TeamResponse[];
  /** The teams the person is in now, as saved. */
  currentTeamIds: readonly string[];
  chosenIds: readonly string[];
  disabled: boolean;
  onChange: (teamIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const teams = teamsToOffer(everyTeam, currentTeamIds);
  const leavesOutOwnTeams = everyTeam.some(
    (team) => team.addingPeopleWidensOwnReach && !team.isArchived && !teams.includes(team),
  );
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
      hint={!disabled && leavesOutOwnTeams ? t('settings.users.ownTeamsLeftOut') : undefined}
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
