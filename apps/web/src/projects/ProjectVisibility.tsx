// The Visibilidade section of a project's Configurações: "Visível para todos" or "Apenas usuários
// selecionados", and for the second the people and teams who see the project, picked with the
// same dual list as a team's people (Configurações › Equipes). Nothing is sent until Salvar, then
// as one change (one `project.updated` event). Who sees what is decided on the server only
// (packages/db/src/visibility.ts): besides the chosen, those who manage projects see it, and the
// tasks in it stay on the boards of whoever sees them.
import type { ProjectDetailResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DualList } from '../components/DualList.js';
import { teamsQuery, usersQuery } from '../queries.js';
import { hasChanges } from '../settings/changes.js';
import { peopleSides, teamSides, visibilityChoices } from './visibilityChoices.js';
import { useProjectChange } from './useProjectChange.js';

const added = (ids: readonly string[], more: string[]) => [...new Set([...ids, ...more])];
const removed = (ids: readonly string[], less: string[]) => ids.filter((id) => !less.includes(id));

export function ProjectVisibility({
  project,
  pickerContainer,
}: {
  project: ProjectDetailResponse;
  pickerContainer: HTMLDivElement | null;
}) {
  const { t } = useTranslation();
  const save = useProjectChange(project.id);
  const users = useQuery(usersQuery);
  const teams = useQuery(teamsQuery);
  const [isVisibleToEveryone, setIsVisibleToEveryone] = useState(project.isVisibleToEveryone);
  const [viewerUserIds, setViewerUserIds] = useState<readonly string[]>(project.viewerUserIds);
  const [viewerTeamIds, setViewerTeamIds] = useState<readonly string[]>(project.viewerTeamIds);

  const changes = visibilityChoices(project, {
    isVisibleToEveryone,
    viewerUserIds,
    viewerTeamIds,
  });
  const canSave = hasChanges(changes) && !save.isPending;
  const people = peopleSides(users.data ?? [], viewerUserIds);
  const chosenTeams = teamSides(teams.data ?? [], viewerTeamIds);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) save.mutate(changes);
  };

  return (
    <section className="project-settings__section" aria-labelledby="project-settings-visibility">
      <h2 className="project-settings__heading" id="project-settings-visibility">
        {t('projects.settings.visibility')}
      </h2>
      <form className="project-settings__form" onSubmit={submit}>
        <fieldset className="project-visibility__choices">
          <legend className="visually-hidden">{t('projects.settings.visibility')}</legend>
          <VisibilityOption
            checked={isVisibleToEveryone}
            onChoose={() => setIsVisibleToEveryone(true)}
            label={t('projects.settings.visibleToEveryone')}
            hint={t('projects.settings.visibleToEveryoneHint')}
          />
          <VisibilityOption
            checked={!isVisibleToEveryone}
            onChoose={() => setIsVisibleToEveryone(false)}
            label={t('projects.settings.selectedPeople')}
            hint={t('projects.settings.selectedPeopleHint')}
          />
        </fieldset>
        {!isVisibleToEveryone &&
          pickerContainer &&
          createPortal(
            <div
              className="project-visibility__pickers"
              role="group"
              aria-labelledby="project-settings-visibility"
            >
              <h3 className="project-visibility__subheading">
                {t('projects.settings.viewerTeams')}
              </h3>
              <DualList
                outsideLabel={t('projects.settings.teamsOutside')}
                insideLabel={t('projects.settings.teamsInside')}
                outside={chosenTeams.outside}
                inside={chosenTeams.inside}
                moveInLabel={t('projects.settings.teamsMoveIn')}
                moveOutLabel={t('projects.settings.teamsMoveOut')}
                emptyLabel={t('projects.settings.noTeams')}
                onMoveIn={(ids) => setViewerTeamIds(added(viewerTeamIds, ids))}
                onMoveOut={(ids) => setViewerTeamIds(removed(viewerTeamIds, ids))}
              />
              <h3 className="project-visibility__subheading">
                {t('projects.settings.viewerPeople')}
              </h3>
              <DualList
                outsideLabel={t('projects.settings.peopleOutside')}
                insideLabel={t('projects.settings.peopleInside')}
                outside={people.outside}
                inside={people.inside}
                moveInLabel={t('projects.settings.peopleMoveIn')}
                moveOutLabel={t('projects.settings.peopleMoveOut')}
                onMoveIn={(ids) => setViewerUserIds(added(viewerUserIds, ids))}
                onMoveOut={(ids) => setViewerUserIds(removed(viewerUserIds, ids))}
              />
            </div>,
            pickerContainer,
          )}
        {save.isError && (
          <p className="error-text" role="alert">
            {t('projects.settings.saveFailed', { message: save.error.message })}
          </p>
        )}
        <div className="project-settings__actions">
          {save.isSuccess && !hasChanges(changes) && (
            <span className="project-settings__saved" role="status">
              {t('projects.settings.saved')}
            </span>
          )}
          <button type="submit" className="button" disabled={!canSave}>
            {t('projects.settings.saveVisibility')}
          </button>
        </div>
      </form>
    </section>
  );
}

/**
 * One of the two choices: a radio with its name and, under it, what it means. The whole card is
 * the click target; screen readers hear the name as the radio's name and the hint as its
 * description, not one long name.
 */
function VisibilityOption(props: {
  checked: boolean;
  onChoose: () => void;
  label: string;
  hint: string;
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <label className="project-visibility__option">
      <input
        type="radio"
        name="project-visibility"
        checked={props.checked}
        onChange={props.onChoose}
        aria-labelledby={labelId}
        aria-describedby={hintId}
      />
      <span className="project-visibility__option-text">
        <span className="project-visibility__option-label" id={labelId}>
          {props.label}
        </span>
        <span className="project-settings__hint" id={hintId}>
          {props.hint}
        </span>
      </span>
    </label>
  );
}
