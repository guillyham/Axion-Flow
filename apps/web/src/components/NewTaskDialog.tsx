// "Nova tarefa": the new-task form, built around the board's automations (docs/design/new-task/
// new-task.html, approved by the owner 2026-12-04; spec §22 and §26). The header says where the
// task goes, its type and its project (NewTaskHeader); the left column, what it is (NewTaskWrite); the right column, Fluxo,
// the flow its type follows, with this task as step 1 (NewTaskFlow); the footer creates it
// (NewTaskFooter). Picking the Tipo picks the flow and fills this task's hours from the type's
// standard effort (`withType`).
// Reusable: the column's "+" opens it with a board and stage `preset`; "Criar a partir desta"
// opens it with `prefillFrom`, filled from that task and linked to it (`createdFromNumber`). After
// Criar tarefa a notice ("Tarefa #12 criada", Abrir) says it worked, wherever the form was opened
// from (Notice.tsx). Ctrl+Enter creates from any field; × and Esc close.
import type { TaskResponse, TaskTypeResponse, TaskWriteResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  boardAutomationsQuery,
  boardChainRulesQuery,
  boardPeopleQuery,
  boardQuery,
  followablePeopleQuery,
  taskQuery,
  taskTypesQuery,
} from '../queries.js';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';
import { pasteClipboardImages } from '../task/clipboardImages.js';
import { assignableAmong, useAssignReach } from '../task/useAssigning.js';
import { fileLimitLabel, isTooLarge } from '../task/fileSize.js';
import { useShowNotice } from './Notice.js';
import { newTaskErrorText } from './newTaskBoards.js';
import { NewTaskFlow } from './NewTaskFlow.js';
import { NewTaskFooter } from './NewTaskFooter.js';
import {
  canSave,
  createBody,
  emptyForm,
  formFromTask,
  isDraft,
  nextForm,
  withBoard,
  withoutPeople,
  withStage,
  withType,
  type NewTaskForm,
  type NewTaskPreset,
} from './newTaskForm.js';
import { NewTaskHeader } from './NewTaskHeader.js';
import { NewTaskWrite } from './NewTaskWrite.js';
import { chainOfType } from './ruleChain.js';
import { useDraftInlineImages } from './useDraftInlineImages.js';
import { useModal } from './useModal.js';
import { useSaveNewTask, type SavedTask } from './useSaveNewTask.js';

type Props = {
  /** Where the task goes. Ignored with `prefillFrom` (the task's board, Backlog). */
  preset?: NewTaskPreset;
  /** "Criar a partir desta": the number of the task to fill the form from. */
  prefillFrom?: number;
  onClose: () => void;
  /** After Criar tarefa; Criar e começar outra keeps the form open instead. */
  onCreated: (task: TaskWriteResponse) => void;
};

/**
 * Waits for what the form starts from: the task types, the task when filling from one, and, for
 * someone who may not assign everybody, which of the people it would start with they may.
 */
export function NewTaskDialog({ preset, prefillFrom, onClose, onCreated }: Props) {
  const types = useQuery(taskTypesQuery);
  const source = useQuery({ ...taskQuery(prefillFrom ?? 0), enabled: prefillFrom !== undefined });
  const isFilled = prefillFrom === undefined || source.data !== undefined;
  const filled = isFilled ? initialForm(source.data ?? null, preset) : null;
  const mustCheckPeople =
    useAssignReach() !== 'everyone' && filled !== null && filled.assigneeIds.length > 0;
  const people = useQuery({
    ...boardPeopleQuery(filled?.boardId ?? ''),
    enabled: mustCheckPeople && filled.boardId !== null,
  });
  // Settled once: the form open reads these same queries, and must not close while one loads again.
  const [start, setStart] = useState<NewTaskForm | null>(null);
  if (start === null && filled !== null && !(mustCheckPeople && people.isLoading)) {
    setStart(
      mustCheckPeople
        ? { ...filled, assigneeIds: assignableAmong(filled.assigneeIds, people.data) }
        : filled,
    );
  }
  if (!types.data || start === null) return null;
  return (
    <NewTaskFormDialog
      types={types.data}
      source={source.data ?? null}
      start={start}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}

function initialForm(source: TaskResponse | null, preset: NewTaskPreset | undefined): NewTaskForm {
  if (source) return formFromTask(source);
  if (!preset) throw new Error('NewTaskDialog needs a preset or prefillFrom');
  return emptyForm(preset);
}

/** What the board offers the form: its columns, chain rules and "Criar em outro quadro" rules. */
function useBoardFlow(boardId: string | null) {
  const isOn = boardId !== null;
  const board = useQuery({ ...boardQuery(boardId ?? ''), enabled: isOn });
  const rules = useQuery({ ...boardChainRulesQuery(boardId ?? ''), enabled: isOn });
  const automations = useQuery({ ...boardAutomationsQuery(boardId ?? ''), enabled: isOn });
  return {
    board: isOn ? board.data : undefined,
    rules: isOn ? (rules.data ?? []) : [],
    automations: isOn ? (automations.data ?? []) : [],
  };
}

function NewTaskFormDialog({
  types,
  source,
  start,
  onClose,
  onCreated,
}: {
  types: readonly TaskTypeResponse[];
  source: TaskResponse | null;
  /** What the fields open with. */
  start: NewTaskForm;
  onClose: () => void;
  onCreated: (task: TaskWriteResponse) => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const titleInput = useRef<HTMLInputElement>(null);
  const [filled, setForm] = useState(start);
  // What the fields held before anything was filled in: `start`, then each next task's own start.
  const [untouched, setUntouched] = useState(start);
  // Asked at every render: the switch may go off while the form is open.
  const form = useAssignReach() === 'none' ? withoutPeople(filled) : filled;
  const flow = useBoardFlow(form.boardId);
  const followable = useQuery({ ...followablePeopleQuery, enabled: form.followerIds.length > 0 });
  const [files, setFiles] = useState<File[]>([]);
  const inlineImages = useDraftInlineImages();
  const [imagesPending, setImagesPending] = useState(false);
  // Only the first task saved from "Criar a partir desta" is linked to the source.
  const [createdFrom, setCreatedFrom] = useState(source?.number);
  // "Tarefa #12 criada." after Criar e começar outra, or what failed after the task was created.
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Creating was refused for want of a project; the project field says so until one is picked.
  const [isMissingProject, setIsMissingProject] = useState(false);
  const saving = useSaveNewTask();
  const showNotice = useShowNotice();

  // The title first. Opening the modal focuses its first control, so this runs after showModal.
  // A title that comes filled in ("Criar a partir desta") is read and changed from its start: a
  // browser puts the cursor at its end, out of sight of how a long one begins (owner, 2026-12-11).
  useEffect(() => {
    const title = titleInput.current;
    if (!title) return;
    title.focus();
    title.setSelectionRange(0, 0);
    title.scrollLeft = 0;
  }, []);

  const change = (changes: Partial<NewTaskForm>) =>
    setForm((current) => ({ ...current, ...changes }));
  // Stable: the board picker drops a locked preset board from an effect.
  const changeBoard = useCallback(
    (boardId: string | null) => setForm((current) => withBoard(current, boardId)),
    [],
  );
  const changeType = (typeId: string) => setForm((current) => withType(current, typeId, types));
  const refuseTooLarge = (file: File) =>
    setProblem(t('attachments.tooLarge', { name: file.name, limit: fileLimitLabel(file) }));

  const isReady = canSave(form) && !saving.isPending && !imagesPending;

  /** Clears the form for the next task, on the same board and type, and says what was saved. */
  const startNext = ({ task, problems }: SavedTask) => {
    const next = nextForm(form);
    setForm(next);
    setUntouched(next);
    setFiles([]);
    inlineImages.clear();
    setCreatedFrom(undefined);
    setProblem(null);
    if (problems.length > 0) {
      setNotice(t('newTask.filesFailed', { number: task.number, problem: problems.join(' ') }));
    } else {
      setNotice(t('newTask.created', { number: task.number }));
    }
    titleInput.current?.focus();
  };

  /**
   * After Criar tarefa the form closes, and on a long board the new card is often off screen, so a
   * notice says it worked and offers to open it. "Criar a partir desta" opens the new task in a
   * window itself (CardMenu), so it needs none.
   */
  const announceCreated = (task: TaskWriteResponse) => {
    if (source !== null) return;
    showNotice({ message: t('newTask.created', { number: task.number }), taskNumber: task.number });
  };

  const save = (andNew: boolean) => {
    if (!isReady) return;
    setNotice(null);
    // Every task belongs to a project (docs/features.md "Projeto obrigatório").
    if (form.projectId === null) {
      setIsMissingProject(true);
      return;
    }
    const chain = chainOfType(flow.rules, form.typeId);
    const followers = form.followerIds.map((id) => ({
      id,
      name: followable.data?.find((person) => person.id === id)?.name ?? '',
    }));
    saving.mutate(
      {
        body: createBody(form, createdFrom, chain),
        files,
        inlineImages: inlineImages.images,
        tagIds: form.tagIds,
        followers,
      },
      {
        onSuccess: (saved) => {
          // What failed after the task was created is said here: the form stays open to say it.
          if (andNew || saved.problems.length > 0) startNext(saved);
          else {
            announceCreated(saved.task);
            onCreated(saved.task);
          }
        },
      },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!matchesAppShortcut(event, 'saveTask')) return;
    event.preventDefault();
    save(false);
  };

  const onPaste = (event: ClipboardEvent) =>
    pasteClipboardImages(event, (pasted) => {
      const accepted = pasted.filter((file) => {
        if (!isTooLarge(file.size, file.name, file.type)) return true;
        refuseTooLarge(file);
        return false;
      });
      setFiles((current) => [...current, ...accepted]);
    });

  const heading =
    createdFrom === undefined
      ? t('newTask.heading')
      : t('newTask.headingFrom', { number: createdFrom });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--new-task"
      aria-label={heading}
      onCancel={modal.onCancel}
    >
      <form
        className="modal__form"
        data-unsaved={isDraft(filled, untouched) || files.length > 0}
        onSubmit={submit}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      >
        <NewTaskHeader
          createdFromNumber={createdFrom}
          onClose={onClose}
          form={form}
          types={types}
          onBoardChange={changeBoard}
          onStageChange={(stageId) => setForm((current) => withStage(current, stageId))}
          onTypeChange={changeType}
          onProjectChange={(projectId) => change({ projectId })}
          isMissingProject={isMissingProject}
        />
        <div className="new-task__body">
          <NewTaskWrite
            form={form}
            titleInput={titleInput}
            onChange={change}
            files={files}
            onFilesChange={setFiles}
            onTooLarge={refuseTooLarge}
            onUploadImage={inlineImages.add}
            onImagesPendingChange={setImagesPending}
          />
          <NewTaskFlow
            form={form}
            onChange={change}
            onTypeChange={changeType}
            types={types}
            rules={flow.rules}
            automations={flow.automations}
            board={flow.board}
          />
        </div>
        <div className="new-task__messages" aria-live="polite">
          {notice && <p className="new-task__notice">{notice}</p>}
          {problem && (
            <p className="error-text" role="alert">
              {problem}
            </p>
          )}
          {saving.isError && (
            <p className="error-text" role="alert">
              {newTaskErrorText(t, saving.error)}
            </p>
          )}
        </div>
        <NewTaskFooter canSave={isReady} onSaveAndNew={() => save(true)} />
      </form>
    </dialog>
  );
}
