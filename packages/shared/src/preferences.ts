// Per-person settings that follow the person across browsers (spec §20, §25, §27): the theme, the
// board of the board tab, the open task tabs, the done columns the person opened, whether the
// board shows only their own tasks and, per board, the card fields they hid ("Personalizar
// cards", which says it applies to this board's cards and only for this person) and whether new
// notifications also show as the system's own (Windows) notifications. Stored as one JSON value
// on `users` (`NULL` = defaults). Also the columns each Empresa list shows (the eye, "Escolher
// colunas"), whether a click on a task goes to its tab or stays on the screen ("Ao abrir uma
// tarefa", Meu perfil), how often the description editor saves by itself ("Salvar descrição
// automaticamente", Meu perfil), what a middle-button click on a task tab does ("Botão do meio
// numa aba", Meu perfil), whether a click outside a modal closes it ("Fechar janelas ao
// clicar fora", Meu perfil), and whether every screen the person opens also gets a tab on the
// strip, with the screens open as tabs ("Abrir telas em abas", Meu perfil).
// Changed through `PATCH /api/v1/me/preferences`, read in `GET /auth/me`.
import { z } from 'zod';
import { hasAnyField, idInput, NO_FIELDS_MESSAGE } from './schemas/common.js';
import { TASK_NUMBER_MAX } from './schemas/task.js';
import { projectSortKeys } from './schemas/project-pages.js';
import { clientSortKeys } from './schemas/client-pages.js';

export const THEME_NAMES = ['dark', 'light'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** The most task tabs a person keeps open. */
export const MAX_TASK_TABS = 30;

/**
 * The most screen tabs a person keeps open ("Abrir telas em abas", owner idea 2026-12-21): a
 * screen tab is a page of the app other than a board or a task (Equipes, a person, a project…).
 */
export const MAX_SCREEN_TABS = 30;

/** The longest address a screen tab keeps: a page's path, without its query string. */
export const MAX_SCREEN_TAB_PATH_LENGTH = 200;

/** The most done columns remembered as open (one per board is the usual case). */
export const MAX_OPEN_DONE_STAGES = 50;

/** What a board card can show besides its title (board.dc.html "Personalizar cards"). */
export const CARD_FIELDS = [
  'assignee',
  'dueDate',
  'number',
  'project',
  'type',
  'tags',
  'counts',
  'play',
] as const;
export type CardField = (typeof CARD_FIELDS)[number];

/**
 * What a plain click on a task does (owner decision 2026-12-03, "Abrir tarefas em" in Meu perfil).
 * The click always opens the task as a tab; the person chooses whether to go to that tab
 * (`goToTab`, the default and the app's behaviour before the choice existed) or to stay on the
 * current screen while the tab joins the strip (`stayHere`). The task window over a view is not a
 * choice here: only the "Abrir em janela" buttons open it.
 */
export const TASK_OPENING_CHOICES = ['goToTab', 'stayHere'] as const;
export type TaskOpeningChoice = (typeof TASK_OPENING_CHOICES)[number];

/**
 * What play does to the person's own order on Eu › Tarefas para mim › Por prioridade (owner,
 * 2026-12-10). "staysFirst" (Fica em primeiro): play puts the task at the top of the saved order,
 * so it stays first after pause. "returnsToPlace" (Volta ao lugar): the running task shows first
 * only while it runs; pause puts it back where the person had placed it.
 */
export const PRIORITY_ON_PLAY_CHOICES = ['staysFirst', 'returnsToPlace'] as const;
export type PriorityOnPlayChoice = (typeof PRIORITY_ON_PLAY_CHOICES)[number];

/**
 * What a middle-button click (the wheel) on a task tab does (owner request 2026-12-10, "Botão do
 * meio numa aba" in Meu perfil). `closeTab` (Fecha a aba, the default, the owner's first choice):
 * the tab closes as its × closes it. `openInBrowserTab` (Abre numa nova aba do navegador): the
 * browser opens the task in a new browser tab, as it did before the choice existed (a tab is a
 * link to its task).
 */
export const TAB_MIDDLE_CLICK_CHOICES = ['closeTab', 'openInBrowserTab'] as const;
export type TabMiddleClickChoice = (typeof TAB_MIDDLE_CLICK_CHOICES)[number];

/**
 * The choices of the first version of the preference (2026-12-03): the task's page or the task
 * window. Stored preferences holding them read as the default; `user.preferences_updated` events,
 * which are permanent history, still accept them.
 */
export const FORMER_TASK_OPENING_PLACES = ['page', 'window'] as const;

/**
 * "Salvar descrição automaticamente" (user request 2026-12-03): while someone edits a task's
 * description, it saves by itself this many minutes after the first change not yet saved; null
 * saves only on Concluir (and on leaving the task or closing the browser tab, so nothing is lost).
 * Every save is a "mudou a descrição" in Registro, so the default is a few minutes, not seconds.
 */
export const DESCRIPTION_AUTOSAVE_MINUTES = [1, 2, 5, 10, 15, 30] as const;
export type DescriptionAutosaveMinutes = (typeof DESCRIPTION_AUTOSAVE_MINUTES)[number] | null;
export const DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES = 5;

/** The most boards whose card fields are remembered. */
export const MAX_CARD_FIELD_BOARDS = 50;

const themeName = z.enum(THEME_NAMES);
const descriptionAutosaveMinutes = z.literal(DESCRIPTION_AUTOSAVE_MINUTES).nullable();
const boardId = idInput.nullable();
const taskNumber = z.number().int().positive().max(TASK_NUMBER_MAX);
/**
 * A screen tab's page, as its path within the app (`/equipes`, `/pessoas/<id>`). Only the path is
 * stored: the filters in its query string change often and stay in the browser, so they write no
 * event. Which paths are screens is the web app's to say (screen-tabs/screenTabs.ts).
 */
export const screenTabPathSchema = z
  .string()
  .max(MAX_SCREEN_TAB_PATH_LENGTH)
  .regex(/^\/[^\s?#]*$/);
const hiddenCardFields = z.array(z.enum(CARD_FIELDS)).max(CARD_FIELDS.length);
/** Board id → the card fields hidden on that board; a board left out shows every field. */
const hiddenCardFieldsByBoard = z
  .record(idInput, hiddenCardFields)
  .refine((byBoard) => Object.keys(byBoard).length <= MAX_CARD_FIELD_BOARDS, {
    error: `At most ${MAX_CARD_FIELD_BOARDS} boards`,
  });

/**
 * The columns Todos os projetos shows when the person chose none: Runrun.it's, and Horas
 * investidas beside Atividade, whose hours are only the last 7 days' (owner, 2026-12-14: projects
 * with hours read 00h00). The name always shows (a row must be openable), so it is in no choice.
 */
export const DEFAULT_PROJECT_LIST_COLUMNS = [
  'visibility',
  'activity',
  'workedHours',
  'isOpen',
  'client',
  'createdAt',
  'startsOn',
  'closedAt',
] as const satisfies readonly (typeof projectSortKeys)[number][];

/** The columns Todos os clientes shows besides the name when the person chose none: Runrun.it's. */
export const DEFAULT_CLIENT_LIST_COLUMNS = [
  'code',
  'activity',
  'isActive',
  'projectCount',
  'workedHours',
  'remainingHours',
  'totalHours',
  'hoursProgress',
] as const satisfies readonly (typeof clientSortKeys)[number][];

/** A list's chosen columns, in the list's own order; null = its default columns. */
const projectListColumns = z.array(z.enum(projectSortKeys)).max(projectSortKeys.length).nullable();
const clientListColumns = z.array(z.enum(clientSortKeys)).max(clientSortKeys.length).nullable();

export const userPreferencesSchema = z.object({
  theme: themeName.default('dark'),
  /** The board of the board tab, or null for none chosen. */
  boardId: boardId.default(null),
  /** Task numbers of the open task tabs, in strip order. */
  taskTabs: z.array(taskNumber).default([]),
  /** Done stages (Entregue) shown open; the others start collapsed (spec §27). */
  openDoneStages: z.array(idInput).default([]),
  /** "Só as minhas": the board shows only the tasks the person is assigned to. */
  onlyMyTasks: z.boolean().default(false),
  /**
   * "Notificações do sistema": new notifications also show as the operating system's own while
   * the app's tab is hidden or unfocused. Off until the person turns it on (the browser asks).
   */
  systemNotifications: z.boolean().default(false),
  /** "Personalizar cards": per board, the fields its cards do not show. */
  hiddenCardFieldsByBoard: hiddenCardFieldsByBoard.default({}),
  /** The columns of Todos os projetos (and of a client's page); null for the default ones. */
  projectListColumns: projectListColumns.default(null),
  /** The columns of Todos os clientes; null for the default ones. */
  clientListColumns: clientListColumns.default(null),
  /** "Ao abrir uma tarefa": a click on a task goes to its new tab, or stays on the screen. */
  openTasksIn: z.enum(TASK_OPENING_CHOICES).default('goToTab'),
  /** "Salvar descrição automaticamente": minutes, or null for only on Concluir. */
  descriptionAutosaveMinutes: descriptionAutosaveMinutes.default(
    DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES,
  ),
  /** "Ao dar play em Por prioridade": what play does to the person's own order. */
  priorityOnPlay: z.enum(PRIORITY_ON_PLAY_CHOICES).default('staysFirst'),
  /** "Botão do meio numa aba": a middle-button click on a task tab closes it, or opens it. */
  tabMiddleClick: z.enum(TAB_MIDDLE_CLICK_CHOICES).default('closeTab'),
  /**
   * "Fechar janelas ao clicar fora" (owner request 2026-12-11): a click on the dimmed area around
   * a modal closes it, as its × or Esc does. Off until the person turns it on.
   */
  closeModalsOnOutsideClick: z.boolean().default(false),
  /** "Abrir telas em abas": every screen the person opens also gets a tab. Off until turned on. */
  openScreensInTabs: z.boolean().default(false),
  /** The paths of the open screen tabs, in strip order. */
  screenTabs: z.array(screenTabPathSchema).default([]),
});

export type UserPreferences = z.output<typeof userPreferencesSchema>;

/** `PATCH /me/preferences`: any of the fields, at least one. */
export const updatePreferencesBody = z
  .strictObject({
    theme: themeName.optional(),
    boardId: boardId.optional(),
    taskTabs: z.array(taskNumber).max(MAX_TASK_TABS).optional(),
    openDoneStages: z.array(idInput).max(MAX_OPEN_DONE_STAGES).optional(),
    onlyMyTasks: z.boolean().optional(),
    systemNotifications: z.boolean().optional(),
    hiddenCardFieldsByBoard: hiddenCardFieldsByBoard.optional(),
    projectListColumns: projectListColumns.optional(),
    clientListColumns: clientListColumns.optional(),
    openTasksIn: z.enum(TASK_OPENING_CHOICES).optional(),
    descriptionAutosaveMinutes: descriptionAutosaveMinutes.optional(),
    priorityOnPlay: z.enum(PRIORITY_ON_PLAY_CHOICES).optional(),
    tabMiddleClick: z.enum(TAB_MIDDLE_CLICK_CHOICES).optional(),
    closeModalsOnOutsideClick: z.boolean().optional(),
    openScreensInTabs: z.boolean().optional(),
    screenTabs: z.array(screenTabPathSchema).max(MAX_SCREEN_TABS).optional(),
  })
  .refine(hasAnyField, { error: NO_FIELDS_MESSAGE });

export type UpdatePreferencesBody = z.infer<typeof updatePreferencesBody>;

const fields = userPreferencesSchema.shape;

/**
 * A stored or sent value as a valid `UserPreferences`: each field that does not parse falls back
 * to its default (so `null`, a string or a broken field never fails); task tabs, screen tabs and
 * open done stages lose duplicates (the first one stays) and keep at most their maximum; a board whose
 * cards hide nothing is dropped from the hidden card fields, so only real choices take room.
 */
export function normalisePreferences(raw: unknown): UserPreferences {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const field = <K extends keyof typeof fields>(key: K): z.output<(typeof fields)[K]> => {
    const parsed = fields[key].safeParse(source[key]);
    return (parsed.success ? parsed.data : fields[key].parse(undefined)) as z.output<
      (typeof fields)[K]
    >;
  };
  return {
    theme: field('theme'),
    boardId: field('boardId'),
    taskTabs: [...new Set(field('taskTabs'))].slice(0, MAX_TASK_TABS),
    openDoneStages: [...new Set(field('openDoneStages'))].slice(0, MAX_OPEN_DONE_STAGES),
    onlyMyTasks: field('onlyMyTasks'),
    systemNotifications: field('systemNotifications'),
    hiddenCardFieldsByBoard: withoutEmptyBoards(field('hiddenCardFieldsByBoard')),
    projectListColumns: withoutRepeats(field('projectListColumns')),
    clientListColumns: withoutRepeats(field('clientListColumns')),
    openTasksIn: field('openTasksIn'),
    descriptionAutosaveMinutes: field('descriptionAutosaveMinutes'),
    priorityOnPlay: field('priorityOnPlay'),
    tabMiddleClick: field('tabMiddleClick'),
    closeModalsOnOutsideClick: field('closeModalsOnOutsideClick'),
    openScreensInTabs: field('openScreensInTabs'),
    screenTabs: [...new Set(field('screenTabs'))].slice(0, MAX_SCREEN_TABS),
  };
}

function withoutEmptyBoards(byBoard: Record<string, CardField[]>): Record<string, CardField[]> {
  const kept: Record<string, CardField[]> = {};
  for (const [boardId, hidden] of Object.entries(byBoard)) {
    if (hidden.length > 0) kept[boardId] = [...new Set(hidden)];
  }
  return kept;
}

function withoutRepeats<Column>(columns: Column[] | null): Column[] | null {
  return columns === null ? null : [...new Set(columns)];
}
