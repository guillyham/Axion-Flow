// The parts of the task screen, as tabs: Descrição, Comentários, Anexos, Registro (§21, §25).
// Each tab but Descrição shows how many it holds (task.dc.html: "Comentários 4"). The counts come
// from the same lists the parts show, so they follow the task live like the parts do. At the right
// of the tabs, who else has the task open now (Presence), "Salvo há …" (SaveState, moved here from
// under the title, owner request 2026-12-09), then, on Descrição while it is read, Editar as a
// pencil. They sit at the row's right end, not inside the tab list (a tab list holds only tabs),
// Editar over the right edge of the text it edits; when the row is too narrow for all of it, that
// right end goes up onto a line of its own above the tabs (task.css). Editar's place comes from
// taskRights: a finished task's description is locked until it is reopened, so there a quiet
// "Tarefa finalizada. Reabra para editar." with Reabrir (LockedHint). Comments, files and the log
// stay as they are.
// The screen's title block comes in as `header` and sits with the tab row in one block that stays
// at the top while only the open part scrolls (owner request 2026-12-09; task.css, mini-windows.css).
// In the task's tab, the open part and its scroll come back after a visit to another tab
// (taskTabPlace.ts).
import type { TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Me } from '../api.js';
import { usePreferences } from '../preferences.js';
import { taskAttachmentsQuery, taskCommentsQuery, taskLogQuery } from '../queries.js';
import { Attachments } from './Attachments.js';
import { Comments } from './Comments.js';
import { useTaskTabPlace, type TaskPart } from './taskTabPlace.js';
import { taskRights } from './taskRights.js';
import {
  Description,
  EditDescriptionButton,
  LockedHint,
  type UnsavedEdits,
} from './Description.js';
import type { MentionedPerson } from './mentions.js';
import { Presence } from './Presence.js';
import { SaveState } from './SaveState.js';
import { TaskLog } from './TaskLog.js';
import { useDescriptionEdit } from './useDescriptionEdit.js';
import { useTopHeight } from './useTopHeight.js';

const PARTS: readonly TaskPart[] = ['description', 'comments', 'attachments', 'log'];
type Part = TaskPart;
const ARROW_STEPS: Partial<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

/** How many comments, files and log entries the task has; undefined until loaded. */
function usePartCounts(taskNumber: number): Partial<Record<Part, number>> {
  const comments = useQuery(taskCommentsQuery(taskNumber));
  const attachments = useQuery(taskAttachmentsQuery(taskNumber));
  const log = useQuery(taskLogQuery(taskNumber));
  return {
    comments: comments.data?.length,
    attachments: attachments.data?.length,
    log: log.data?.length,
  };
}

export function TaskParts({
  header,
  task,
  me,
  mentionable,
  isSaving,
  onSaveDescription,
  onReopen,
  unsavedEdits,
  isTab = false,
}: {
  /** The title block above the tabs (TaskScreen). */
  header: ReactNode;
  task: TaskResponse;
  me: Me;
  /** Who a comment can @ mention: the people who see the task. */
  mentionable: readonly MentionedPerson[];
  /** A change to the task is on its way ("Salvando…"). */
  isSaving: boolean;
  onSaveDescription: (
    description: string | null,
    version?: string,
    leaseId?: string,
  ) => void | Promise<boolean>;
  /** Reabrir, for a finished task whose board's stages are known; null otherwise. */
  onReopen: (() => void) | null;
  /** Descrição's changes not saved yet, for the question before a delivery (useDeliveryCheck). */
  unsavedEdits?: RefObject<UnsavedEdits | null>;
  /** Shown in the task's tab, which keeps the person's place (taskTabPlace.ts). */
  isTab?: boolean;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  const place = useTaskTabPlace(task.number, isTab, panel);
  const [current, setCurrent] = useState<Part>(place.firstPart);
  const rights = taskRights(task);
  const { descriptionAutosaveMinutes } = usePreferences().preferences;
  const editing = useDescriptionEdit(
    task.number,
    onSaveDescription,
    rights.canEditContent,
    current === 'description',
  );
  const setIsEditingDescription = (value: boolean) => {
    if (value) void editing.start();
    else void editing.finish();
  };
  // Losing the right (a live change: "pode editar" taken away, the task delivered) closes it.
  const isEditingDescription = editing.isEditing && rights.canEditContent;
  const baseId = useId();
  const tabId = (part: Part) => `${baseId}-tab-${part}`;
  const panelId = (part: Part) => `${baseId}-panel-${part}`;
  const counts = usePartCounts(task.number);
  const top = useRef<HTMLDivElement>(null);
  useTopHeight(top);

  // Leaving Descrição ends editing (the editor saves as it goes), so it opens for reading again.
  const open = (part: Part) => {
    setCurrent(part);
    place.rememberPart(part);
    if (part !== 'description') setIsEditingDescription(false);
  };

  // Arrow keys move between the tabs (WAI-ARIA tabs pattern); Tab goes into the open part.
  const onKeyDown = (event: KeyboardEvent) => {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    const next = PARTS[(PARTS.indexOf(current) + step + PARTS.length) % PARTS.length]!;
    open(next);
    document.getElementById(tabId(next))?.focus();
  };

  return (
    <>
      <div className="task-screen__top" ref={top}>
        {header}
        <div className="task-parts-row">
          <div
            className="task-parts"
            role="tablist"
            aria-label={t('taskScreen.parts')}
            onKeyDown={onKeyDown}
          >
            {PARTS.map((part) => (
              <button
                key={part}
                type="button"
                role="tab"
                id={tabId(part)}
                className="task-parts__tab"
                aria-selected={part === current}
                aria-controls={panelId(part)}
                tabIndex={part === current ? 0 : -1}
                onClick={() => open(part)}
              >
                {t(`taskScreen.part.${part}`)}
                {/* Like the prototype, no pill for nothing. */}
                {Boolean(counts[part]) && <span className="task-parts__count">{counts[part]}</span>}
              </button>
            ))}
          </div>
          <div className="task-parts-row__end">
            <Presence taskNumber={task.number} />
            <SaveState updatedAt={task.updatedAt} isSaving={isSaving} />
            {current === 'description' && rights.canEditContent && !isEditingDescription && (
              <>
                {editing.blockedBy && (
                  <span className="task-description__editing" role="status">
                    {t('descriptionEdit.occupied', { name: editing.blockedBy.name })}
                  </span>
                )}
                <EditDescriptionButton
                  onClick={() => setIsEditingDescription(true)}
                  disabled={Boolean(editing.blockedBy) || editing.isStarting || !editing.isReady}
                />
              </>
            )}
            {current === 'description' && rights.isLockedUntilReopened && (
              <LockedHint onReopen={onReopen} />
            )}
          </div>
        </div>
      </div>
      <div
        className="task-parts__panel"
        ref={panel}
        onScroll={() => place.rememberScroll(current)}
        role="tabpanel"
        id={panelId(current)}
        aria-labelledby={tabId(current)}
      >
        {editing.problem && (
          <p className="error-text" role="alert">
            {editing.problem}
          </p>
        )}
        {current === 'description' && (
          <Description
            // Made again when the right to edit changes: the editor reads it once.
            key={`${rights.canEditContent}:${Boolean(editing.blockedBy)}`}
            canEdit={rights.canEditContent && !editing.blockedBy}
            description={task.description}
            taskNumber={task.number}
            title={task.title}
            updatedAt={task.updatedAt}
            isSaving={isSaving}
            version={task.version}
            boardId={task.boardId}
            isEditing={isEditingDescription}
            onEditingChange={setIsEditingDescription}
            onSave={editing.save}
            isFinishing={editing.isFinishing}
            autosaveMinutes={descriptionAutosaveMinutes}
            unsavedEdits={unsavedEdits}
          />
        )}
        {current === 'comments' && <Comments task={task} me={me} people={mentionable} />}
        {current === 'attachments' && (
          <Attachments task={task} me={me} onShowComments={() => open('comments')} />
        )}
        {current === 'log' && <TaskLog task={task} />}
      </div>
    </>
  );
}
