// What each bulk action asks for before it runs (spec §27): a board and stage, people, dates, a
// project, a type, or urgent or not. Deliver, remove-all-people and delete ask for nothing more.
// Projeto and Tipo are searchable selects (SelectField.tsx).
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DATE_FIELDS, type BulkActionId, type BulkInput } from '../board/bulkActions.js';
import { projectsQuery, taskTypesQuery } from '../queries.js';
import { isClosedProject, isHiddenType, pickable } from '../settings/listFilter.js';
import { dateInputValue, isoFromDateInput } from '../task/dates.js';
import { BoardStageFields } from './BoardStageFields.js';
import { PeopleChecklist } from './PeopleChecklist.js';
import { SelectField, type SelectChoice } from './SelectField.js';

type FieldsProps = {
  action: BulkActionId;
  /** The board the action was started on: the people offered are its people. */
  boardId: string;
  input: BulkInput;
  onChange: (changes: Partial<BulkInput>) => void;
};

export function BulkActionFields({ action, boardId, input, onChange }: FieldsProps) {
  const { t } = useTranslation();
  switch (action) {
    case 'move':
      return <MoveFields input={input} onChange={onChange} />;
    case 'addAssignees':
    case 'removeAssignees':
      return (
        <PeopleChecklist
          label={t('assignees.title')}
          boardId={boardId}
          assigneeIds={input.userIds}
          onChange={(userIds) => onChange({ userIds })}
        />
      );
    case 'setStartDate':
    case 'setDueDate':
    case 'setBothDates':
      return <DateFields action={action} input={input} onChange={onChange} />;
    case 'setProject':
      return <ProjectField input={input} onChange={onChange} />;
    case 'setType':
      return <TypeField input={input} onChange={onChange} />;
    case 'setUrgent':
      return <UrgentField input={input} onChange={onChange} />;
    default:
      return null;
  }
}

type InputProps = Pick<FieldsProps, 'input' | 'onChange'>;

/** "Alterar etapa e quadro": the stage is the Backlog until another is picked (`stageId` ''). */
function MoveFields({ input, onChange }: InputProps) {
  return (
    <BoardStageFields
      place={{ boardId: input.boardId, stageId: input.stageId || null }}
      onChange={(place) => onChange({ boardId: place.boardId, stageId: place.stageId ?? '' })}
    />
  );
}

function DateFields({ action, input, onChange }: InputProps & { action: BulkActionId }) {
  const { t } = useTranslation();
  const fields = DATE_FIELDS[action] ?? { start: false, due: false };
  return (
    <>
      {fields.start && (
        <label className="form-field">
          {t('taskScreen.desiredStart')}
          <input
            type="date"
            className="input"
            value={dateInputValue(input.desiredStartAt)}
            onChange={(event) => onChange({ desiredStartAt: isoFromDateInput(event.target.value) })}
          />
        </label>
      )}
      {fields.due && (
        <label className="form-field">
          {t('taskScreen.desiredDue')}
          <input
            type="date"
            className="input"
            value={dateInputValue(input.desiredDueAt)}
            onChange={(event) => onChange({ desiredDueAt: isoFromDateInput(event.target.value) })}
          />
        </label>
      )}
      <p className="modal__text">{t('bulk.datesHint')}</p>
    </>
  );
}

function ProjectField({ input, onChange }: InputProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const projects = useQuery(projectsQuery);
  const label = t('taskScreen.project');
  const choices: SelectChoice[] = pickable(
    projects.data ?? [],
    isClosedProject,
    input.projectId,
  ).map((project) => ({ value: project.id, label: project.name }));
  return (
    <div className="form-field">
      <label htmlFor={fieldId}>{label}</label>
      {/* No "none" choice, only a placeholder: a task is never taken out of its project. */}
      <SelectField
        id={fieldId}
        label={label}
        value={input.projectId ?? ''}
        choices={choices}
        placeholder={t('newTask.projectPlaceholder')}
        onChange={(projectId) => onChange({ projectId: projectId || null })}
      />
    </div>
  );
}

function TypeField({ input, onChange }: InputProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const types = useQuery(taskTypesQuery);
  const label = t('taskScreen.type');
  const choices: SelectChoice[] = [
    { value: '', label: t('taskScreen.noType') },
    ...pickable(types.data ?? [], isHiddenType, input.typeId).map((type) => ({
      value: type.id,
      label: type.name,
    })),
  ];
  return (
    <div className="form-field">
      <label htmlFor={fieldId}>{label}</label>
      <SelectField
        id={fieldId}
        label={label}
        value={input.typeId ?? ''}
        choices={choices}
        onChange={(typeId) => onChange({ typeId: typeId || null })}
      />
    </div>
  );
}

function UrgentField({ input, onChange }: InputProps) {
  const { t } = useTranslation();
  return (
    <fieldset className="radio-group">
      <legend className="form-label">{t('task.urgent')}</legend>
      <label>
        <input
          type="radio"
          name="bulk-urgent"
          checked={input.isUrgent}
          onChange={() => onChange({ isUrgent: true })}
        />
        {t('bulk.setUrgent.on')}
      </label>
      <label>
        <input
          type="radio"
          name="bulk-urgent"
          checked={!input.isUrgent}
          onChange={() => onChange({ isUrgent: false })}
        />
        {t('bulk.setUrgent.off')}
      </label>
    </fieldset>
  );
}
