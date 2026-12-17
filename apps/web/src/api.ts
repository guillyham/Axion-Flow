import type {
  CreateJustificationReasonBody,
  JustificationReasonListResponse,
  JustificationReasonOrderBody,
  JustificationReasonResponse,
  UpdateJustificationReasonBody,
  CurrentImportResponse,
  ImportRunResponse,
  RunrunitImportStateResponse,
  StartRunrunitImportBody,
  BotResponse,
  CreateCustomReportBody,
  CreatedBotResponse,
  CustomReportExportFormat,
  CustomReportFilterValues,
  CustomReportFilters,
  CustomReportList,
  CustomReportResponse,
  CustomReportResult,
  CustomReportViews,
  UpdateCustomReportBody,
  WebhookResponse,
  CreatedWebhookResponse,
  UpdatedWebhookResponse,
  WebhookDeliveryResponse,
  WebhookBotChoicesResponse,
  SharedTabResponse,
  SharePersonResponse,
  ShareTaskBody,
  ShareTaskResponse,
} from '@rr/shared';
// The web app's only way to the server: `fetch` on the public `/api/v1`, with the session cookie.
// Every failure is thrown as `ApiError`, built from the API's error body
// `{ error: { code, message, details? } }` (apps/api/src/http/errors.ts); its `message` is the
// pt-BR text for people (errors/apiErrorText.ts), the server's English kept as `serverMessage`. A
// `FormData` body goes as multipart (file uploads), a `Blob` as its bytes; any other body as JSON.
import type { ColumnKey } from './board/columnTasks.js';
import type {
  PersonalAutomationBody,
  PersonalAutomationResponse,
  PersonalAutomationListResponse,
  PersonalAutomationSimulateResponse,
  BoardAutomationBody,
  BoardAutomationListResponse,
  BoardAutomationPreviewResponse,
  BoardAutomationPreviewRule,
  BoardAutomationResponse,
  RuleTasksCreateResponse,
  TaskPlanningResponse,
} from '@rr/shared';

import type { BoardCapacityResponse, UserCapacityResponse } from '@rr/shared';
import type { OpenApiDocument } from './api-wiki/openApi.js';
import type { DescriptionEditResponse } from '@rr/shared';
import type { ActivityLogQuery, ActivityLogResponse, BackupProblem } from '@rr/shared';
import type {
  AdoptBackupInstallationResponse,
  BackupDestinationResponse,
  BackupOverview,
  BackupRunResponse,
  BackupSettingsResponse,
  SaveBackupDestinationBody,
  SaveBackupSettingsBody,
  TestBackupDestinationBody,
  TestBackupDestinationResponse,
} from '@rr/shared';
import type {
  HoursReport,
  ReportFilters,
  ReportOptions,
  ReportPeriod,
  TimesheetExportChoices,
  TimesheetFilters,
  TimesheetReport,
} from '@rr/shared';
import type {
  CheckRestoreBody,
  CurrentRestoreResponse,
  RestoreStateResponse,
  StartedRestoreResponse,
  StartRestoreBody,
  StartRestoreUploadBody,
} from '@rr/shared';
import { apiErrorText } from './errors/apiErrorText.js';
import { restoring } from './restoring/restoring.js';
import { attachmentLimitBytes } from '@rr/shared';
import type { TaskFilterOptions, TaskFilterOptionsRequest } from '@rr/shared';
import type { ProjectTaskExportBody } from '@rr/shared';
import type {
  HolidayLookupQuery,
  HolidayLookupResponse,
  HolidayLocation,
  ImportHolidaysBody,
} from '@rr/shared';
import type { TaskReopenOptions } from '@rr/shared';
import type { CreateHolidayBody, UpdateHolidayBody, HolidayResponse } from '@rr/shared';
import type {
  ProfileApiCredentialsResponse,
  BoardChartsResponse,
  EmailSettingsResponse,
  ErrorExportResponse,
  ErrorGroupDetailResponse,
  ErrorGroupListResponse,
  ErrorGroupResponse,
  ErrorGroupStatus,
  SaveEmailSettingsBody,
  TestEmailResponse,
  ProblemReportBody,
  ProblemReportResponse,
  SetWorkScheduleBody,
  TimeOffBody,
  TimeOffListResponse,
  TimeOffResponse,
  UpdateTimeOffBody,
  WorkScheduleResponse,
  AddTimeEntryBody,
  AppErrorCode,
  BoardTimeResponse,
  TasksTimeResponse,
  MyTimerResponse,
  TaskTimeResponse,
  TaskDailyTimeResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
  TimerPauseResponse,
  TimerStartResponse,
  UpdateTimeEntryBody,
  AttachmentListResponse,
  AttachmentResponse,
  BoardDetailResponse,
  BoardFavouritesResponse,
  MyTaskPrioritiesResponse,
  BoardPeopleResponse,
  BoardListItemResponse,
  BoardResponse,
  BoardBlockedTasksResponse,
  BoardTaskCountsResponse,
  BulkTaskBody,
  BulkTaskResponse,
  AutomationCopyReport,
  ChainRuleListResponse,
  SavedChainRulesResponse,
  ColumnRuleBody,
  ColumnRuleListResponse,
  CopyAutomationsBody,
  CreatedBoardResponse,
  ClientResponse,
  CloneTaskBody,
  CommentResponse,
  CreateBoardBody,
  CreateClientBody,
  CreatePermissionProfileBody,
  CreateCommentBody,
  CreateProjectBody,
  CreateTagBody,
  CreateTeamBody,
  CreateStageBody,
  CreateTaskBody,
  CreateTaskTypeBody,
  CreateUserBody,
  MoveTaskBody,
  NotificationListResponse,
  NotificationResponse,
  OwnProfileResponse,
  Page,
  PermissionProfileListResponse,
  PermissionProfileResponse,
  ProjectResponse,
  RecentTasksResponse,
  SearchResponse,
  AskResponse,
  StageResponse,
  UpdateStageBody,
  OrganizeStageBody,
  OrganizeStageResponse,
  PutChainRulesBody,
  SetTaskTagsBody,
  TagListResponse,
  TagResponse,
  TaskFilterParams,
  TaskListDirection,
  TaskListOrder,
  TaskFollowerResponse,
  TaskFollowersResponse,
  OverviewList,
  OverviewTaskListResponse,
  TeamOverviewCapacityResponse,
  TeamOverviewPeopleResponse,
  TeamOverviewTasksResponse,
  TeamResponse,
  TaskHistoryResponse,
  TaskLinkFilters,
  TaskLinkListResponse,
  TaskLogEntryResponse,
  TaskMoveResponse,
  TaskCardResponse,
  TaskListRowResponse,
  TaskResponse,
  TaskTypeListResponse,
  TaskTypeResponse,
  TaskWriteResponse,
  UpdateBoardBody,
  UpdateClientBody,
  UpdateCommentBody,
  UpdatePermissionProfileBody,
  UpdatePreferencesBody,
  UpdateProjectBody,
  UpdateTagBody,
  UpdateTeamBody,
  UpdateTaskBody,
  UpdateTaskTypeBody,
  UpdateUserBody,
  ChangePasswordBody,
  TemporaryPasswordBody,
  MyProfileResponse,
  UpdateMyProfileBody,
  UserPreferences,
  UserResponse,
  ProjectDetailResponse,
  ProjectFilePage,
  ProjectFileZipQuery,
  ProjectFileQuery,
  ProjectSummaryPage,
  ProjectSummaryQuery,
  TaskTableQuery,
  TaskTablePage,
  ClientSummaryQuery,
  ClientSummaryPage,
  ClientDetailResponse,
  ProjectTaskPage,
  ProjectTaskQuery,
} from '@rr/shared';
import { TASK_LINK_NUMBERS_MAX, TASK_TIME_NUMBERS_MAX } from '@rr/shared';

export const API_BASE = '/api/v1';

/** `internal`: a 5xx or a body that is not an error body. `network`: no answer at all. */
export type ApiErrorCode = AppErrorCode | 'internal' | 'network';

/** The call that failed, for the error registry (errors/reporter.ts). */
export type ApiCall = { method: string; path: string };

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;
  readonly call?: ApiCall;
  /** What the server said, in English: for the error registry, never for the screen. */
  readonly serverMessage: string;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: unknown,
    call?: ApiCall,
    serverMessage: string = message,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.serverMessage = serverMessage;
    if (details !== undefined) this.details = details;
    if (call !== undefined) this.call = call;
  }
}

/** The ApiError for a failure: its message in pt-BR, the server's own words kept beside it. */
function failure(
  status: number,
  code: ApiErrorCode,
  serverMessage: string,
  details: unknown,
  call: ApiCall,
) {
  const text = apiErrorText(code, details);
  return new ApiError(status, code, text, details, call, serverMessage);
}

function isErrorBody(
  body: unknown,
): body is { error: { code: ApiErrorCode; message: string; details?: unknown } } {
  if (typeof body !== 'object' || body === null || !('error' in body)) return false;
  const error = (body as { error: unknown }).error;
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

/** `keepalive`: the browser finishes the request even when the page goes away meanwhile. */
type RequestOptions = {
  keepalive?: boolean;
  download?: boolean;
  /** Aborts the request when its answer is no longer wanted. */
  signal?: AbortSignal | undefined;
};

/**
 * The name a download is saved under: the exact UTF-8 one (`filename*`, RFC 6266) when the answer
 * gives it, else its ASCII stand-in, where accents became `_`.
 */
export function downloadName(disposition: string | null): string | null {
  const exact = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (exact) {
    try {
      return decodeURIComponent(exact);
    } catch {
      // A broken encoding: the ASCII name below is still a name.
    }
  }
  return disposition?.match(/filename="([^"]+)"/)?.[1] ?? null;
}

function contentType(isJson: boolean, isBytes: boolean): Record<string, string> {
  if (isJson) return { 'content-type': 'application/json' };
  return isBytes ? { 'content-type': 'application/octet-stream' } : {};
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  let res: Response;
  const isBytes = body instanceof Blob;
  const isJson = body !== undefined && !isBytes && !(body instanceof FormData);
  // The path without its query, which can hold a search the person typed.
  const call: ApiCall = { method, path: path.split('?', 1)[0] ?? path };
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      // The browser writes a multipart body's content type itself, with its boundary.
      headers: contentType(isJson, isBytes),
      ...(body === undefined
        ? {}
        : { body: isJson ? JSON.stringify(body) : (body as FormData | Blob) }),
      ...(options.keepalive ? { keepalive: true } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    // Cancelled by the screen itself: not a failure to report.
    if (options.signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw failure(0, 'network', message, undefined, call);
  }

  if (res.status === 204) return undefined as T;
  if (res.ok && options.download) {
    return {
      blob: await res.blob(),
      filename: downloadName(res.headers.get('content-disposition')) ?? 'timesheet.xlsx',
    } as T;
  }
  const text = await res.text();
  let parsed: unknown = undefined;
  try {
    parsed = text === '' ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }

  if (!res.ok) {
    if (isErrorBody(parsed)) {
      const { code, message, details } = parsed.error;
      // The app is closed for everyone: the whole screen says so (restoring/RestoringGate.tsx).
      if (code === 'restoring') restoring.notice();
      throw failure(res.status, code, message, details, call);
    }
    throw failure(res.status, 'internal', `HTTP ${res.status}`, undefined, call);
  }
  return parsed as T;
}

/**
 * Where Baixar points: the browser streams the backup to disk itself (it can be gigabytes), so it
 * is a link, not a request whose answer would be held in memory.
 */
export function backupDownloadUrl(runId: string): string {
  return `${API_BASE}/company/backups/runs/${encodeURIComponent(runId)}/download`;
}

/** A task's follower, and a person who may be made one (followers see the task without its board). */
export type TaskFollower = TaskFollowerResponse;
export type FollowablePerson = { id: string; name: string };

export type Me = {
  id: string;
  name: string;
  /** What the person logs in with. */
  username: string;
  email: string | null;
  role: string;
  /** Their permission profile and everything it lets them do (spec §23); see permissions/can.ts. */
  profile: OwnProfileResponse;
  preferences: UserPreferences;
  /** Meu perfil's photo; null: the avatar shows the initials. */
  photoUrl: string | null;
  /** install.sh's `admin` setup account still exists: the top bar's "!" (InitialAdminAlert). */
  setupAccountExists: boolean;
  /** This is that setup account: the app shows only Usuários (setup/SetupAccountScreen.tsx). */
  isSetupAccount: boolean;
  /**
   * An administrator gave a temporary password: the person must choose their own first
   * (routes/password-change.tsx); until then the server refuses everything else.
   */
  mustChangePassword: boolean;
  /**
   * What is wrong with the backups, for administrators (the top bar's alert, BackupAlert.tsx); null
   * otherwise. Left out by test fixtures.
   */
  backupProblem?: BackupProblem | null;
  /**
   * Tabs someone shared with the person that they have not opened yet (Compartilhar): they glow
   * in the tab strip. Left out by test fixtures that do not need it.
   */
  sharedTabs?: SharedTabResponse[];
};

/**
 * How many cards a column loads: 30 first, then 20 for each "Carregar mais" (the user's numbers).
 * A tall screen (1440×900) shows about 8 cards or 18 Backlog rows, so the first 30 fill any
 * column with some to scroll, while the board and the drag work with a few hundred cards at most
 * whatever the board holds.
 */
export const COLUMN_FIRST_PAGE = 30;
export const COLUMN_NEXT_PAGE = 20;

/** `?a=1&b=2` of these values (none left out is empty), for a path. */
function queryString(values: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values))
    if (value !== undefined) params.set(name, value);
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/** Follows `nextCursor` until the list ends. */
/** `queryString` of a list's paging, sorting and search; an empty search is left out. */
function listQueryString(query: Record<string, string | number | undefined>): string {
  const values: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(query)) {
    values[name] = value === undefined || value === '' ? undefined : String(value);
  }
  return queryString(values);
}

async function all<T>(path: string, query: Record<string, string> = {}): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ ...query, limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const page: Page<T> = await request<Page<T>>('GET', `${path}?${params}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export const api = {
  personalAutomations: () => request<PersonalAutomationListResponse>('GET', '/me/automations'),
  createPersonalAutomation: (body: PersonalAutomationBody) =>
    request<PersonalAutomationResponse>('POST', '/me/automations', body),
  updatePersonalAutomation: (id: string, body: PersonalAutomationBody) =>
    request<PersonalAutomationResponse>('PUT', `/me/automations/${id}`, body),
  deletePersonalAutomation: (id: string) =>
    request<{ ok: true }>('DELETE', `/me/automations/${id}`),
  /** Runs a rule, saved or not, against one task in a transaction that is always rolled back. */
  simulatePersonalAutomation: (rule: PersonalAutomationBody, taskNumber: number) =>
    request<PersonalAutomationSimulateResponse>('POST', '/me/automations/simulate', {
      rule,
      taskNumber,
    }),
  /** The board's "Criar em outro quadro" rules, oldest first (everyone who sees the board). */
  boardAutomations: async (boardId: string) =>
    (
      await request<BoardAutomationListResponse>(
        'GET',
        `/boards/${encodeURIComponent(boardId)}/automations`,
      )
    ).items,
  createBoardAutomation: (boardId: string, body: BoardAutomationBody) =>
    request<BoardAutomationResponse>(
      'POST',
      `/boards/${encodeURIComponent(boardId)}/automations`,
      body,
    ),
  updateBoardAutomation: (id: string, body: BoardAutomationBody) =>
    request<BoardAutomationResponse>('PUT', `/board-automations/${encodeURIComponent(id)}`, body),
  /** The card's switch, without saving the rest (the rule keeps acting as who saved it). */
  setBoardAutomationEnabled: (id: string, isEnabled: boolean) =>
    request<BoardAutomationResponse>(
      'PUT',
      `/board-automations/${encodeURIComponent(id)}/enabled`,
      { isEnabled },
    ),
  deleteBoardAutomation: (id: string) =>
    request<{ ok: true }>('DELETE', `/board-automations/${encodeURIComponent(id)}`),
  /**
   * Where a rule, saved or not, would create today and, with a task, what Simular finds. With the
   * saved rule's id, a board the task chose in its Planejamento counts.
   */
  previewBoardAutomation: (
    boardId: string,
    rule: BoardAutomationPreviewRule,
    taskNumber?: number,
    automationId?: string,
  ) =>
    request<BoardAutomationPreviewResponse>(
      'POST',
      `/boards/${encodeURIComponent(boardId)}/automations/preview`,
      {
        rule,
        ...(taskNumber === undefined ? {} : { taskNumber }),
        ...(automationId === undefined ? {} : { automationId }),
      },
    ),
  /** The task's Planejamento: empty groups when no board rule applies to it. */
  taskPlanning: (number: number) =>
    request<TaskPlanningResponse>('GET', `/tasks/${number}/planning`),
  setPlannedEstimate: (number: number, taskTypeId: string, estimateMinutes: number | null) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-estimates/${encodeURIComponent(taskTypeId)}`,
      { estimateMinutes },
    ),
  /** One row made Contínua (no hours; its task created as Contínua), or not. */
  setPlannedOngoing: (number: number, taskTypeId: string, isOngoing: boolean) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-estimates/${encodeURIComponent(taskTypeId)}`,
      { estimateMinutes: null, isOngoing },
    ),
  /** The steps one rule creates after its own task, for this task only, in order. */
  setPlannedSteps: (number: number, automationId: string, typeIds: string[]) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-steps/${encodeURIComponent(automationId)}`,
      { typeIds },
    ),
  /** The main task's steps still to be created, in order (Tarefas encadeadas). */
  setChainSteps: (number: number, steps: { typeId: string; isOngoing: boolean }[]) =>
    request<void>('PUT', `/tasks/${number}/chain-steps`, { steps }),
  /** Criar for a board rule that waits on the task (asked of the person who moved it). */
  createRuleTasks: (number: number, automationId: string) =>
    request<RuleTasksCreateResponse>(
      'POST',
      `/tasks/${number}/rule-tasks/${encodeURIComponent(automationId)}`,
    ),
  /** Tarefas encadeadas on or off on the main task: off, its delivery offers and creates none. */
  setChainEnabled: (number: number, isEnabled: boolean) =>
    request<void>('PUT', `/tasks/${number}/chain-enabled`, { isEnabled }),
  /** The person planning picked for one row; null leaves it to nobody yet. */
  setPlannedAssignee: (number: number, taskTypeId: string, userId: string | null) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-assignees/${encodeURIComponent(taskTypeId)}`,
      { userId },
    ),
  /** Who a chain step's task goes to when it is created; null leaves it to nobody. */
  setFollowupPlannedAssignee: (followupId: string, userId: string | null) =>
    request<void>('PUT', `/followups/${encodeURIComponent(followupId)}/planned-assignee`, {
      userId,
    }),
  /** The board one rule creates on for this task only; null gives it back to the rule. */
  setPlannedTarget: (number: number, automationId: string, boardId: string | null) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-targets/${encodeURIComponent(automationId)}`,
      { boardId },
    ),
  /** The project of the task one rule creates, for this task only; null gives it back to its own. */
  setPlannedProject: (number: number, automationId: string, projectId: string | null) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-projects/${encodeURIComponent(automationId)}`,
      { projectId },
    ),
  /** The title of the task one rule creates, for this task only; null gives it back to its own. */
  setPlannedTitle: (number: number, automationId: string, title: string | null) =>
    request<TaskPlanningResponse>(
      'PUT',
      `/tasks/${number}/planned-titles/${encodeURIComponent(automationId)}`,
      { title },
    ),
  integrationBots: () => request<{ items: BotResponse[] }>('GET', '/integrations/bots'),
  createIntegrationBot: (body: { name: string; profileId?: string }) =>
    request<CreatedBotResponse>('POST', '/integrations/bots', body),
  removeIntegrationBot: (id: string) =>
    request<void>('DELETE', `/integrations/bots/${encodeURIComponent(id)}`),
  integrationWebhooks: () => request<{ items: WebhookResponse[] }>('GET', '/integrations/webhooks'),
  /** The active bots the person may have a webhook deliver as. */
  integrationWebhookBots: () =>
    request<WebhookBotChoicesResponse>('GET', '/integrations/webhooks/bots'),
  createIntegrationWebhook: (body: {
    name: string;
    url: string;
    botUserId: string;
    eventTypes: string[];
  }) => request<CreatedWebhookResponse>('POST', '/integrations/webhooks', body),
  updateIntegrationWebhook: (
    id: string,
    body: Partial<Pick<WebhookResponse, 'name' | 'url' | 'botUserId' | 'eventTypes' | 'isActive'>>,
  ) =>
    request<UpdatedWebhookResponse>(
      'PATCH',
      `/integrations/webhooks/${encodeURIComponent(id)}`,
      body,
    ),
  webhookDeliveries: (id: string, cursor?: string) =>
    request<Page<WebhookDeliveryResponse>>(
      'GET',
      `/integrations/webhooks/${encodeURIComponent(id)}/deliveries?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  retryWebhookDelivery: (id: string, deliveryId: string) =>
    request<void>(
      'POST',
      `/integrations/webhooks/${encodeURIComponent(id)}/deliveries/${encodeURIComponent(deliveryId)}/retry`,
      {},
    ),
  exportProjectTasks: (projectId: string, body: ProjectTaskExportBody) =>
    request<{ blob: Blob; filename: string }>(
      'POST',
      `/projects/${encodeURIComponent(projectId)}/tasks/export`,
      body,
      { download: true },
    ),
  taskFilterOptions: (requestOptions: TaskFilterOptionsRequest) => {
    const { scope = {}, filters = {}, ...table } = requestOptions;
    const params = new URLSearchParams({
      scope: JSON.stringify(scope),
      filters: JSON.stringify(filters),
      ...table,
    });
    return request<TaskFilterOptions>('GET', `/tasks/filter-options?${params}`);
  },
  openApi: () => request<OpenApiDocument>('GET', '/openapi.json'),
  reportOptions: () => request<ReportOptions>('GET', '/reports/options'),
  timesheetReport: (filters: TimesheetFilters, page = 1, justificationPage = 1) =>
    request<TimesheetReport>('POST', '/reports/timesheet', { ...filters, page, justificationPage }),
  hoursReport: (filters: ReportFilters) => request<HoursReport>('POST', '/reports/hours', filters),
  exportHoursReport: (filters: ReportFilters, format: 'xlsx' | 'pdf', period: ReportPeriod) =>
    request<{ blob: Blob; filename: string }>(
      'POST',
      '/reports/hours/export',
      { ...filters, format, period },
      { download: true },
    ),
  exportTimesheet: (
    choices: TimesheetExportChoices,
    format: 'xlsx' | 'pdf',
    period: ReportPeriod,
  ) =>
    request<{ blob: Blob; filename: string }>(
      'POST',
      '/reports/timesheet/export',
      { ...choices, format, period },
      { download: true },
    ),
  customReports: () => request<CustomReportList>('GET', '/reports/custom'),
  customReportViews: () => request<CustomReportViews>('GET', '/reports/custom/views'),
  customReport: (id: string) =>
    request<CustomReportResponse>('GET', `/reports/custom/${encodeURIComponent(id)}`),
  createCustomReport: (body: CreateCustomReportBody) =>
    request<CustomReportResponse>('POST', '/reports/custom', body),
  updateCustomReport: (id: string, body: UpdateCustomReportBody) =>
    request<CustomReportResponse>('PATCH', `/reports/custom/${encodeURIComponent(id)}`, body),
  deleteCustomReport: (id: string) =>
    request<void>('DELETE', `/reports/custom/${encodeURIComponent(id)}`),
  testCustomReport: (sql: string) =>
    request<CustomReportResult>('POST', '/reports/custom/test', { sql }),
  customReportFilters: (id: string) =>
    request<CustomReportFilters>('GET', `/reports/custom/${encodeURIComponent(id)}/filters`),
  runCustomReport: (id: string, filters: CustomReportFilterValues) =>
    request<CustomReportResult>('POST', `/reports/custom/${encodeURIComponent(id)}/run`, {
      filters,
    }),
  exportCustomReport: (
    id: string,
    format: CustomReportExportFormat,
    filters: CustomReportFilterValues,
  ) =>
    request<{ blob: Blob; filename: string }>(
      'POST',
      `/reports/custom/${encodeURIComponent(id)}/export`,
      { format, filters },
      { download: true },
    ),
  login: (username: string, password: string) =>
    request<void>('POST', '/auth/login', { username, password }),
  logout: () => request<void>('POST', '/auth/logout'),
  me: () => request<Me>('GET', '/auth/me'),
  /** Answers the stored, normalised preferences. */
  updatePreferences: (changes: Partial<UserPreferences>, options?: RequestOptions) =>
    request<UserPreferences>(
      'PATCH',
      '/me/preferences',
      changes satisfies UpdatePreferencesBody,
      options,
    ),
  /** The boards the person can see, each saying whether they administer it (Quadros' cards). */
  boards: () => all<BoardListItemResponse>('/boards'),
  /** "Novo quadro" on Quadros (admins and managers): the creator becomes its admin. */
  createBoard: (body: CreateBoardBody) => request<CreatedBoardResponse>('POST', '/boards', body),
  /** Locks or unlocks a board (Configurar quadros). */
  updateBoard: (id: string, body: UpdateBoardBody) =>
    request<BoardResponse>('PATCH', `/boards/${encodeURIComponent(id)}`, body),
  /** Deletes a board with no tasks (Excluir quadros); 409 while it holds any. */
  deleteBoard: (id: string) => request<void>('DELETE', `/boards/${encodeURIComponent(id)}`),
  addBoardMember: (boardId: string, userId: string) =>
    request<unknown>('POST', `/boards/${encodeURIComponent(boardId)}/members`, { userId }),
  /** 409 for the board's last admin. */
  removeBoardMember: (boardId: string, userId: string) =>
    request<void>(
      'DELETE',
      `/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`,
    ),
  /** The active people who see the board: who its tasks can be assigned to. */
  boardPeople: (id: string) =>
    request<BoardPeopleResponse>('GET', `/boards/${encodeURIComponent(id)}/people`),
  /** Opens the board to one more team (Acesso › Equipes, a tick); 409 if it already is. */
  addBoardTeam: (boardId: string, teamId: string) =>
    request<unknown>('POST', `/boards/${encodeURIComponent(boardId)}/teams`, { teamId }),
  /** Closes the board to a team (an untick). */
  removeBoardTeam: (boardId: string, teamId: string) =>
    request<void>(
      'DELETE',
      `/boards/${encodeURIComponent(boardId)}/teams/${encodeURIComponent(teamId)}`,
    ),
  /** The person's own order of their tasks (Eu › Tarefas para mim › Por prioridade). */
  myTaskPriorities: () => request<MyTaskPrioritiesResponse>('GET', '/me/task-priorities'),
  /** Replaces the person's order; the answer is the order as stored (hidden tasks dropped). */
  saveMyTaskPriorities: (taskNumbers: readonly number[]) =>
    request<MyTaskPrioritiesResponse>('PUT', '/me/task-priorities', { taskNumbers }),
  /** The boards the person starred in the board switcher. */
  boardFavourites: () => request<BoardFavouritesResponse>('GET', '/me/board-favourites'),
  favouriteBoard: (boardId: string) =>
    request<void>('PUT', `/me/board-favourites/${encodeURIComponent(boardId)}`),
  unfavouriteBoard: (boardId: string) =>
    request<void>('DELETE', `/me/board-favourites/${encodeURIComponent(boardId)}`),
  /** "Buscar em tudo": tasks, boards, projects, clients and people the person can see. */
  search: (query: string) =>
    request<SearchResponse>('GET', `/search?${new URLSearchParams({ q: query })}`),
  /** A history question; `topic` is the previous answer's topic, so follow-ups keep it. */
  /** `offset`: the previous page's `nextOffset`, for the answer's next tasks ("Ver mais"). */
  /** `signal`: the panel was closed, so the question leaves the line (questions run in turns). */
  ask: (query: string, topic?: string, offset = 0, signal?: AbortSignal) => {
    const params = new URLSearchParams({ q: query, ...(topic ? { topic } : {}) });
    if (offset > 0) params.set('offset', String(offset));
    return request<AskResponse>('GET', `/ask?${params}`, undefined, { signal });
  },
  taskLogPage: (number: number, cursor?: string) =>
    request<Page<TaskLogEntryResponse>>(
      'GET',
      `/tasks/${number}/log?${new URLSearchParams({ limit: '20', ...(cursor ? { cursor } : {}) })}`,
    ),
  board: (id: string) => request<BoardDetailResponse>('GET', `/boards/${encodeURIComponent(id)}`),
  filterStages: () =>
    request<{ id: string; boardId: string; name: string; boardName: string }[]>('GET', '/stages'),
  /** A new column on the board (Etapas); with neither `after` nor `before`, at the end. */
  createStage: (boardId: string, body: CreateStageBody) =>
    request<StageResponse>('POST', `/boards/${encodeURIComponent(boardId)}/stages`, body),
  /** Renames or moves a column (Etapas); `after` / `before` give its new neighbour. */
  updateStage: (stageId: string, body: UpdateStageBody) =>
    request<StageResponse>('PATCH', `/stages/${encodeURIComponent(stageId)}`, body),
  /** Organizar coluna: puts the column's tasks in this order (`urgent` and task type ids). */
  organizeStage: (stageId: string, body: OrganizeStageBody) =>
    request<OrganizeStageResponse>('POST', `/stages/${encodeURIComponent(stageId)}/organize`, body),
  /** Removes an empty column (Etapas); 409 while any task is still in it. */
  deleteStage: (stageId: string) =>
    request<void>('DELETE', `/stages/${encodeURIComponent(stageId)}`),
  /**
   * One page of a board column, in its order, with the board's filters and the column's search
   * (board/columnTasks.ts), as cards: what a card shows, nothing from inside the task.
   */
  columnPage: (column: ColumnKey, cursor: string | null, limit: number) =>
    request<Page<TaskCardResponse>>(
      'GET',
      `/tasks/cards${queryString({
        ...column.filters,
        stageId: column.stageId,
        order: column.order,
        limit: String(limit),
        cursor: cursor ?? undefined,
      })}`,
    ),
  /** How many tasks each column holds, with the board's filters (the column headers). */
  boardTaskCounts: (boardId: string, filters: TaskFilterParams) =>
    request<BoardTaskCountsResponse>(
      'GET',
      `/boards/${encodeURIComponent(boardId)}/task-counts${queryString(filters)}`,
    ),
  /** Every task that matches, across the boards the person sees (Eu: their open tasks). */
  tasksWhere: (filters: TaskFilterParams) =>
    all<TaskResponse>('/tasks', filters as Record<string, string>),
  taskCount: async (filters: TaskFilterParams) =>
    (await request<{ count: number }>('GET', `/tasks/count${queryString(filters)}`)).count,
  /**
   * The same page as `taskPage`, as Eu's list rows: only what a row shows, never the description
   * or comments (GET /tasks/rows).
   */
  taskRowPage: (
    filters: TaskFilterParams,
    order: TaskListOrder,
    cursor: string | null,
    limit: number,
    direction?: TaskListDirection,
  ) =>
    request<Page<TaskListRowResponse>>(
      'GET',
      `/tasks/rows${queryString({ ...filters, order, direction, cursor: cursor ?? undefined, limit: String(limit) })}`,
    ),
  taskPage: (
    filters: TaskFilterParams,
    order: TaskListOrder,
    cursor: string | null,
    limit: number,
    direction?: TaskListDirection,
  ) =>
    request<Page<TaskResponse>>(
      'GET',
      `/tasks${queryString({ ...filters, order, direction, cursor: cursor ?? undefined, limit: String(limit) })}`,
    ),
  /** A page of the delivered tasks matching `filters`, newest delivered first (Eu). */
  deliveredPage: (filters: TaskFilterParams, cursor: string | null, limit: number) =>
    request<Page<TaskResponse>>(
      'GET',
      `/tasks${queryString({
        ...filters,
        stageKind: 'done',
        order: 'newestInStage',
        limit: String(limit),
        cursor: cursor ?? undefined,
      })}`,
    ),
  task: (number: number) => request<TaskResponse>('GET', `/tasks/${number}`),
  /** The # picker: visible tasks by number or words of the title, most recently changed first. */
  searchTaskLinks: (search: string, filters: TaskLinkFilters) => {
    const params = new URLSearchParams({ search });
    if (filters.boardId !== undefined) params.set('boardId', filters.boardId);
    if (filters.isOpen) params.set('isOpen', 'true');
    if (filters.isMine) params.set('isMine', 'true');
    return request<TaskLinkListResponse>('GET', `/task-links?${params}`);
  },
  /** Which of these linked tasks the person sees (the rest are hidden or deleted). */
  visibleTaskLinks: async (numbers: number[]): Promise<TaskLinkListResponse> => {
    // The API answers up to TASK_LINK_NUMBERS_MAX numbers at a time; a longer list goes in parts.
    const items: TaskLinkListResponse['items'] = [];
    for (let start = 0; start < numbers.length; start += TASK_LINK_NUMBERS_MAX) {
      const part = numbers.slice(start, start + TASK_LINK_NUMBERS_MAX);
      const answer = await request<TaskLinkListResponse>(
        'GET',
        `/task-links?numbers=${part.join(',')}`,
      );
      items.push(...answer.items);
    }
    return { items };
  },
  projects: () => all<ProjectResponse>('/projects'),
  /** The company's clients; 404 for someone who sees none (a guest). */
  clients: () => all<ClientResponse>('/clients'),
  createTask: (body: CreateTaskBody) => request<TaskWriteResponse>('POST', '/tasks', body),
  updateTask: (number: number, body: UpdateTaskBody) =>
    request<TaskWriteResponse>('PATCH', `/tasks/${number}`, body),
  descriptionEditor: (number: number) =>
    request<DescriptionEditResponse>('GET', `/tasks/${number}/description-edit`),
  acquireDescriptionEdit: (number: number, leaseId: string) =>
    request<DescriptionEditResponse>('POST', `/tasks/${number}/description-edit`, { leaseId }),
  renewDescriptionEdit: (number: number, leaseId: string) =>
    request<DescriptionEditResponse>('POST', `/tasks/${number}/description-edit/heartbeat`, {
      leaseId,
    }),
  releaseDescriptionEdit: (number: number, leaseId: string) =>
    request<void>(
      'POST',
      `/tasks/${number}/description-edit/release`,
      { leaseId },
      { keepalive: true },
    ),
  moveTask: (number: number, body: MoveTaskBody) =>
    request<TaskMoveResponse>('POST', `/tasks/${number}/move`, body),
  taskReopenOptions: (number: number) =>
    request<TaskReopenOptions>('GET', `/tasks/${number}/reopen-options`),
  /** The board's blocked open tasks and the column rules each misses (board/blockedTasks.ts). */
  boardBlockedTasks: (boardId: string) =>
    request<BoardBlockedTasksResponse>(
      'GET',
      `/boards/${encodeURIComponent(boardId)}/blocked-tasks`,
    ),
  /** One action on many tasks (spec §27); each task changes or is refused on its own. */
  bulkTasks: (body: BulkTaskBody) => request<BulkTaskResponse>('POST', '/tasks/bulk', body),
  /** Soft delete: the task leaves every list; its history stays. */
  deleteTask: (number: number) => request<void>('DELETE', `/tasks/${number}`),
  /** Clone (spec §26): a new task made from this one. The menus no longer offer it (owner, 2026-12-09). */
  cloneTask: (number: number, body: CloneTaskBody) =>
    request<TaskWriteResponse>('POST', `/tasks/${number}/clone`, body),
  /** Creates a chain's follow-up that is still to be created; 409 when it already exists. */
  createFollowup: (id: string) =>
    request<TaskWriteResponse>('POST', `/followups/${encodeURIComponent(id)}/create`),
  users: () => all<UserResponse>('/users'),
  user: (id: string) => request<UserResponse>('GET', `/users/${encodeURIComponent(id)}`),
  /** Meu perfil: the person's own profile. */
  myProfile: () => request<MyProfileResponse>('GET', '/me/profile'),
  ensureMyApiCredentials: () =>
    request<ProfileApiCredentialsResponse>('POST', '/me/api-credentials', {}),
  regenerateMyApiCredentials: () =>
    request<ProfileApiCredentialsResponse>('POST', '/me/api-credentials/regenerate', {}),
  updateMyProfile: (body: UpdateMyProfileBody) =>
    request<MyProfileResponse>('PATCH', '/me/profile', body),
  /** PNG, JPEG, WebP or GIF, at most 5 MB (422 `not_an_image`, 413 `file_too_large`). */
  uploadMyPhoto: (file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return request<MyProfileResponse>('PUT', '/me/photo', form);
  },
  removeMyPhoto: () => request<MyProfileResponse>('DELETE', '/me/photo'),
  /** 422 `wrong_current_password` when the current one is not right. */
  changeMyPassword: (body: ChangePasswordBody) => request<void>('POST', '/me/password', body),
  /** Configurações › Usuários: a new person (`people.invite`). */
  createUser: (body: CreateUserBody) => request<UserResponse>('POST', '/users', body),
  /** Name, username, email, profile, teams, or deactivated / reactivated (`isActive`). */
  updateUser: (id: string, body: UpdateUserBody) =>
    request<UserResponse>('PATCH', `/users/${encodeURIComponent(id)}`, body),
  /** Excluir: only install.sh's `admin` setup account is ever deleted (204). */
  deleteSetupAccount: (id: string) => request<void>('DELETE', `/users/${encodeURIComponent(id)}`),
  /**
   * Redefinir senha (administrators): a temporary password the person must change at their next
   * login; every session of theirs ends.
   */
  setTemporaryPassword: (id: string, body: TemporaryPasswordBody) =>
    request<void>('POST', `/users/${encodeURIComponent(id)}/temporary-password`, body),
  /** Encerrar sessões (administrators): signs the person out everywhere, password unchanged. */
  endUserSessions: (id: string) =>
    request<void>('DELETE', `/users/${encodeURIComponent(id)}/sessions`),
  /** The person's week, Monday first (`isDefault`: never set, 8 hours Monday to Friday). */
  workSchedule: (userId: string) =>
    request<WorkScheduleResponse>('GET', `/users/${encodeURIComponent(userId)}/work-schedule`),
  holidays: (userId?: string) =>
    request<{ items: HolidayResponse[] }>(
      'GET',
      `/holidays${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`,
    ),
  addHoliday: (body: CreateHolidayBody) => request<HolidayResponse>('POST', '/holidays', body),
  holidayLocations: (state: string, search: string) =>
    request<{ items: HolidayLocation[] }>(
      'GET',
      `/holidays/locations?${new URLSearchParams({ state, search })}`,
    ),
  lookupHolidays: (query: HolidayLookupQuery) =>
    request<HolidayLookupResponse>(
      'GET',
      `/holidays/lookup?${new URLSearchParams({ year: String(query.year), ...(query.state ? { state: query.state } : {}), ...(query.cityId ? { cityId: query.cityId } : {}) })}`,
    ),
  importHolidays: (body: ImportHolidaysBody) =>
    request<{ added: number; skipped: number }>('POST', '/holidays/import', body),
  updateHoliday: (id: string, body: UpdateHolidayBody) =>
    request<HolidayResponse>('PATCH', `/holidays/${encodeURIComponent(id)}`, body),
  removeHoliday: (id: string) => request<void>('DELETE', `/holidays/${encodeURIComponent(id)}`),
  /** The whole week at once (`people.edit`). */
  setWorkSchedule: (userId: string, body: SetWorkScheduleBody) =>
    request<WorkScheduleResponse>(
      'PUT',
      `/users/${encodeURIComponent(userId)}/work-schedule`,
      body,
    ),
  /** Férias / folgas, latest first, past ones too. */
  timeOff: (userId: string) =>
    request<TimeOffListResponse>('GET', `/users/${encodeURIComponent(userId)}/time-off`),
  addTimeOff: (userId: string, body: TimeOffBody) =>
    request<TimeOffResponse>('POST', `/users/${encodeURIComponent(userId)}/time-off`, body),
  updateTimeOff: (userId: string, timeOffId: string, body: UpdateTimeOffBody) =>
    request<TimeOffResponse>(
      'PATCH',
      `/users/${encodeURIComponent(userId)}/time-off/${encodeURIComponent(timeOffId)}`,
      body,
    ),
  removeTimeOff: (userId: string, timeOffId: string) =>
    request<void>(
      'DELETE',
      `/users/${encodeURIComponent(userId)}/time-off/${encodeURIComponent(timeOffId)}`,
    ),
  /** The teams the person can see, by name (a guest only its own). */
  teams: () => all<TeamResponse>('/teams'),
  /**
   * The top bar's Equipes, in three parts so the teams draw at once: the teams and their people,
   * then each person's Capacidade, and their counts (what they are on, Abertas, Entregues).
   */
  teamOverviewPeople: () => request<TeamOverviewPeopleResponse>('GET', '/teams/overview/people'),
  teamOverviewCapacity: () =>
    request<TeamOverviewCapacityResponse>('GET', '/teams/overview/capacity'),
  teamOverviewTasks: () => request<TeamOverviewTasksResponse>('GET', '/teams/overview/tasks'),
  /** The tasks under one of a person's counts on Equipes, asked for when it opens. */
  teamOverviewList: (userId: string, list: OverviewList) =>
    request<OverviewTaskListResponse>(
      'GET',
      `/teams/overview/people/${encodeURIComponent(userId)}/${list}`,
    ),
  boardCapacity: (id: string) =>
    request<BoardCapacityResponse>('GET', `/boards/${encodeURIComponent(id)}/capacity`),
  setSprintParticipants: (id: string, userIds: string[]) =>
    request<{ userIds: string[] }>('PUT', `/boards/${encodeURIComponent(id)}/sprint-participants`, {
      userIds,
    }),
  setSprintParticipantCapacity: (boardId: string, userId: string, isCountedInCapacity: boolean) =>
    request<{ userId: string; isCountedInCapacity: boolean }>(
      'PUT',
      `/boards/${encodeURIComponent(boardId)}/sprint-participants/${encodeURIComponent(userId)}`,
      { isCountedInCapacity },
    ),
  userCapacity: (id: string) =>
    request<UserCapacityResponse>('GET', `/users/${encodeURIComponent(id)}/capacity`),
  teamTaskTypes: (id: string) =>
    request<{ taskTypeIds: string[] }>('GET', `/teams/${encodeURIComponent(id)}/task-types`),
  setTeamTaskTypes: (id: string, taskTypeIds: string[]) =>
    request<{ taskTypeIds: string[] }>('PUT', `/teams/${encodeURIComponent(id)}/task-types`, {
      taskTypeIds,
    }),
  /** Oldest first. */
  comments: (number: number) => all<CommentResponse>(`/tasks/${number}/comments`),
  createComment: (number: number, body: CreateCommentBody) =>
    request<CommentResponse>('POST', `/tasks/${number}/comments`, body),
  updateComment: (id: string, body: UpdateCommentBody) =>
    request<CommentResponse>('PATCH', `/comments/${encodeURIComponent(id)}`, body),
  deleteComment: (id: string, scope: 'here' | 'both' = 'here') =>
    request<void>('DELETE', `/comments/${encodeURIComponent(id)}?scope=${scope}`),
  /** Every file of the task, also those on its comments, newest first. */
  attachments: async (number: number) =>
    (await request<AttachmentListResponse>('GET', `/tasks/${number}/attachments`)).items,
  /** Refuse oversized files locally too, including upload paths without their own picker. */
  uploadAttachment: async (number: number, file: File) => {
    const maxBytes = attachmentLimitBytes(file.name, file.type);
    if (file.size > maxBytes) {
      const details = { maxBytes };
      throw new ApiError(413, 'file_too_large', apiErrorText('file_too_large', details), details);
    }
    const form = new FormData();
    form.append('file', file, file.name);
    return request<AttachmentResponse>('POST', `/tasks/${number}/attachments`, form);
  },
  deleteAttachment: (id: string) =>
    request<void>('DELETE', `/attachments/${encodeURIComponent(id)}`),
  /** The Registro, newest first. */
  taskLog: (number: number) => all<TaskLogEntryResponse>(`/tasks/${number}/log`),
  /** Play (spec §15): pauses the person's other running task in the same instant. */
  startTimer: (number: number) =>
    request<TimerStartResponse>('POST', `/tasks/${number}/timer/start`),
  /** Play after confirming a move into a working column whose rules the task does not meet. */
  startTimerAnyway: (number: number) =>
    request<TimerStartResponse>('POST', `/tasks/${number}/timer/start`, {
      overrideColumnRules: true,
    }),
  /** Pause the person's own timer on the task. */
  pauseTimer: (number: number) =>
    request<TimerPauseResponse>('POST', `/tasks/${number}/timer/pause`),
  /** What everyone worked on the task, and whose timer runs on it now. */
  taskTime: (number: number) => request<TaskTimeResponse>('GET', `/tasks/${number}/time`),
  taskDailyTime: (number: number) =>
    request<TaskDailyTimeResponse>('GET', `/tasks/${number}/time/days`),
  /** Each card's time on the board; tasks without time are left out. */
  boardTime: (boardId: string) =>
    request<BoardTimeResponse>('GET', `/boards/${encodeURIComponent(boardId)}/time`),
  /** Eu's tasks' time, whatever their boards; tasks without time are left out. */
  tasksTime: async (numbers: readonly number[]): Promise<TasksTimeResponse> => {
    // The API answers up to TASK_TIME_NUMBERS_MAX numbers at a time; a longer list goes in parts.
    const items: TasksTimeResponse['items'] = [];
    for (let start = 0; start < numbers.length; start += TASK_TIME_NUMBERS_MAX) {
      const part = numbers.slice(start, start + TASK_TIME_NUMBERS_MAX);
      const answer = await request<TasksTimeResponse>(
        'GET',
        `/tasks/time?numbers=${part.join(',')}`,
      );
      items.push(...answer.items);
    }
    return { items };
  },
  /** The board's sprint charts: burndown, burnup, scope churn, cumulative flow, cycle time. */
  boardCharts: (boardId: string) =>
    request<BoardChartsResponse>('GET', `/boards/${encodeURIComponent(boardId)}/charts`),
  /** The person's running timer, if any. */
  myTimer: () => request<MyTimerResponse>('GET', '/me/timer'),
  /** One person's time entries from `from` to `to` (`YYYY-MM-DD`); without `userId`, one's own. */
  timeEntries: (from: string, to: string, userId?: string) =>
    request<TimeEntryListResponse>(
      'GET',
      `/time-entries?${new URLSearchParams({ from, to, ...(userId ? { userId } : {}) })}`,
    ),
  /** Ajustar (spec §24): time added, or with a negative duration removed, on a day. */
  addTimeEntry: (number: number, body: AddTimeEntryBody) =>
    request<TimeEntryResponse>('POST', `/tasks/${number}/time-entries`, body),
  saveDayJustification: (body: import('@rr/shared').DayJustificationBody) =>
    request<import('@rr/shared').DayJustificationResponse>('POST', '/me/time-justifications', body),
  dayJustifications: (from: string, to: string) =>
    request<{ items: import('@rr/shared').DayJustificationResponse[] }>(
      'GET',
      `/me/time-justifications?${new URLSearchParams({ from, to })}`,
    ),
  updateTimeEntry: (id: string, body: UpdateTimeEntryBody) =>
    request<TimeEntryResponse>('PATCH', `/time-entries/${encodeURIComponent(id)}`, body),
  deleteTimeEntry: (id: string) =>
    request<void>('DELETE', `/time-entries/${encodeURIComponent(id)}`),
  /** Registro's tree: the log of every chain task the person sees, oldest first. */
  taskChainHistory: (number: number) =>
    request<TaskHistoryResponse>('GET', `/tasks/${number}/history?chain=true`),
  taskTypes: () => request<TaskTypeListResponse>('GET', '/task-types'),
  /** The bell's list: the newest notifications, with how many of all of them are unread. */
  notifications: () => request<NotificationListResponse>('GET', '/notifications?limit=30'),
  readNotification: (id: string) =>
    request<NotificationResponse>('POST', `/notifications/${encodeURIComponent(id)}/read`),
  readAllNotifications: () => request<void>('POST', '/notifications/read-all'),
  // The company lists of the Configurações panel; writes are for company admins (projects and
  // clients and teams also for managers). Archiving is a field of the PATCH; only an empty team
  // is ever deleted.
  createTaskType: (body: CreateTaskTypeBody) =>
    request<TaskTypeResponse>('POST', '/task-types', body),
  updateTaskType: (id: string, body: UpdateTaskTypeBody) =>
    request<TaskTypeResponse>('PATCH', `/task-types/${encodeURIComponent(id)}`, body),
  createProject: (body: CreateProjectBody) => request<ProjectResponse>('POST', '/projects', body),
  updateProject: (id: string, body: UpdateProjectBody) =>
    request<ProjectResponse>('PATCH', `/projects/${encodeURIComponent(id)}`, body),
  // Empresa › Projetos: the list and one project's page. 404 for a project the person cannot see.
  projectSummaries: (query: ProjectSummaryQuery) =>
    request<ProjectSummaryPage>('GET', `/projects/summaries${listQueryString(query)}`),
  taskTable: (query: TaskTableQuery) =>
    request<TaskTablePage>('GET', `/tasks/table${listQueryString(query)}`),
  clientSummaries: (query: ClientSummaryQuery) =>
    request<ClientSummaryPage>('GET', `/clients/summaries${listQueryString(query)}`),
  client: (id: string) =>
    request<ClientDetailResponse>('GET', `/clients/${encodeURIComponent(id)}`),
  project: (id: string) =>
    request<ProjectDetailResponse>('GET', `/projects/${encodeURIComponent(id)}`),
  projectTasks: (id: string, query: ProjectTaskQuery) =>
    request<ProjectTaskPage>(
      'GET',
      `/projects/${encodeURIComponent(id)}/tasks${listQueryString(query)}`,
    ),
  projectFiles: (id: string, query: ProjectFileQuery) =>
    request<ProjectFilePage>(
      'GET',
      `/projects/${encodeURIComponent(id)}/attachments${listQueryString(query)}`,
    ),
  /** Anexos › Baixar: the files as one .zip (every match, or the checked `ids`). */
  projectFilesZip: (id: string, query: ProjectFileZipQuery) =>
    request<{ blob: Blob; filename: string }>(
      'GET',
      `/projects/${encodeURIComponent(id)}/attachments/zip${listQueryString(query)}`,
      undefined,
      { download: true },
    ),
  createClient: (body: CreateClientBody) => request<ClientResponse>('POST', '/clients', body),
  updateClient: (id: string, body: UpdateClientBody) =>
    request<ClientResponse>('PATCH', `/clients/${encodeURIComponent(id)}`, body),
  tags: async () => (await request<TagListResponse>('GET', '/tags')).items,
  /** Motivos de justificativa: the active reasons, in the order to offer them. */
  justificationReasons: async () =>
    (await request<JustificationReasonListResponse>('GET', '/justification-reasons')).items,
  /** The archived ones too, last; only for whoever keeps the list. */
  allJustificationReasons: async () =>
    (
      await request<JustificationReasonListResponse>(
        'GET',
        '/justification-reasons?includeArchived=true',
      )
    ).items,
  createJustificationReason: (body: CreateJustificationReasonBody) =>
    request<JustificationReasonResponse>('POST', '/justification-reasons', body),
  updateJustificationReason: (id: string, body: UpdateJustificationReasonBody) =>
    request<JustificationReasonResponse>(
      'PATCH',
      `/justification-reasons/${encodeURIComponent(id)}`,
      body,
    ),
  /** Every active reason in its new order; 409 when the list changed meanwhile. */
  setJustificationReasonOrder: (body: JustificationReasonOrderBody) =>
    request<JustificationReasonListResponse>('PUT', '/justification-reasons/order', body),
  createTag: (body: CreateTagBody) => request<TagResponse>('POST', '/tags', body),
  createTaskTag: (number: number, body: CreateTagBody) =>
    request<TagResponse>('POST', `/tasks/${number}/tags`, body),
  setTaskTags: (number: number, body: SetTaskTagsBody) =>
    request<TaskResponse>('PUT', `/tasks/${number}/tags`, body),
  /** The task's followers, oldest follow first, and whether the reader may give "pode editar". */
  taskFollowers: (number: number) =>
    request<TaskFollowersResponse>('GET', `/tasks/${number}/followers`),
  /** Gives one follower "pode editar", or takes it back. */
  setTaskFollowerEdit: (number: number, userId: string, canEdit: boolean) =>
    request<TaskFollower>('PATCH', `/tasks/${number}/followers/${encodeURIComponent(userId)}`, {
      canEdit,
    }),
  addTaskFollower: (number: number, userId: string) =>
    request<TaskFollower>('POST', `/tasks/${number}/followers`, { userId }),
  removeTaskFollower: (number: number, userId: string) =>
    request<void>('DELETE', `/tasks/${number}/followers/${encodeURIComponent(userId)}`),
  /** Who the task may be shared with: every active person but the reader, and who sees it now. */
  sharePeople: async (number: number) =>
    (await request<{ items: SharePersonResponse[] }>('GET', `/tasks/${number}/share-people`)).items,
  /** Shares the task (Compartilhar); 409 `needs_followers` names who cannot see it. */
  shareTask: (number: number, body: ShareTaskBody) =>
    request<ShareTaskResponse>('POST', `/tasks/${number}/shares`, body),
  /** The person opened (or closed) the tab of a task shared with them: it stops glowing. */
  markShareOpened: (number: number) => request<void>('POST', `/tasks/${number}/shares/opened`),
  // Tarefas recentes: the person's own list, newest first; an opening; "Limpar tudo".
  recentTasks: async () => (await request<RecentTasksResponse>('GET', '/me/recent-tasks')).items,
  recordTaskOpened: (number: number) => request<void>('POST', `/tasks/${number}/opened`),
  clearRecentTasks: () => request<void>('DELETE', '/me/recent-tasks'),
  /** The company's active people, by name (a guest gets only themselves). */
  followablePeople: async () =>
    (await request<{ items: FollowablePerson[] }>('GET', '/people/followable')).items,
  updateTag: (id: string, body: UpdateTagBody) =>
    request<TagResponse>('PATCH', `/tags/${encodeURIComponent(id)}`, body),
  createTeam: (body: CreateTeamBody) => request<TeamResponse>('POST', '/teams', body),
  updateTeam: (id: string, body: UpdateTeamBody) =>
    request<TeamResponse>('PATCH', `/teams/${encodeURIComponent(id)}`, body),
  /** Deletes a team with no task on its boards (409 otherwise); its boards stay, closed to it. */
  deleteTeam: (id: string) => request<void>('DELETE', `/teams/${encodeURIComponent(id)}`),
  addTeamMember: (teamId: string, userId: string) =>
    request<unknown>('POST', `/teams/${encodeURIComponent(teamId)}/members`, { userId }),
  removeTeamMember: (teamId: string, userId: string) =>
    request<void>(
      'DELETE',
      `/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    ),
  /** The board's chain rules (spec §22), by trigger type name. */
  chainRules: async (boardId: string) =>
    (
      await request<ChainRuleListResponse>(
        'GET',
        `/boards/${encodeURIComponent(boardId)}/chain-rules`,
      )
    ).items,
  /** Replaces every chain rule of the board (Regras do quadro); says how many tasks it changes. */
  putChainRules: (boardId: string, body: PutChainRulesBody) =>
    request<SavedChainRulesResponse>(
      'PUT',
      `/boards/${encodeURIComponent(boardId)}/chain-rules`,
      body,
    ),

  /** Regras de colunas of the board, in column order (everyone who sees the board). */
  columnRules: async (boardId: string) =>
    (
      await request<ColumnRuleListResponse>(
        'GET',
        `/boards/${encodeURIComponent(boardId)}/column-rules`,
      )
    ).items,
  /** Adds a column rule (Regras do quadro); answers every rule of the board. */
  createColumnRule: async (boardId: string, body: ColumnRuleBody) =>
    (
      await request<ColumnRuleListResponse>(
        'POST',
        `/boards/${encodeURIComponent(boardId)}/column-rules`,
        body,
      )
    ).items,
  updateColumnRule: async (ruleId: string, body: ColumnRuleBody) =>
    (
      await request<ColumnRuleListResponse>(
        'PUT',
        `/column-rules/${encodeURIComponent(ruleId)}`,
        body,
      )
    ).items,
  deleteColumnRule: async (ruleId: string) =>
    (await request<ColumnRuleListResponse>('DELETE', `/column-rules/${encodeURIComponent(ruleId)}`))
      .items,
  /** "Copiar de outro quadro…": another board's chain and column rules into this one. */
  copyAutomations: (boardId: string, body: CopyAutomationsBody) =>
    request<AutomationCopyReport>(
      'POST',
      `/boards/${encodeURIComponent(boardId)}/automations/copy`,
      body,
    ),

  /** Configurações › Erros (admins only; 404 for everyone else). */
  errorGroups: async (sort: 'recent' | 'frequent', status: ErrorGroupStatus | null) => {
    const params = new URLSearchParams({ sort });
    if (status !== null) params.set('status', status);
    const page = await request<ErrorGroupListResponse>('GET', `/error-groups?${params}`);
    return page.items;
  },
  /** Erros › Exportar: the same groups as the list, each with all its occurrences. */
  exportErrorGroups: (sort: 'recent' | 'frequent', status: ErrorGroupStatus | null) => {
    const params = new URLSearchParams({ sort });
    if (status !== null) params.set('status', status);
    return request<ErrorExportResponse>('GET', `/error-groups/export?${params}`);
  },
  errorGroup: (id: string) =>
    request<ErrorGroupDetailResponse>('GET', `/error-groups/${encodeURIComponent(id)}`),
  updateErrorGroup: (id: string, status: ErrorGroupStatus) =>
    request<ErrorGroupResponse>('PATCH', `/error-groups/${encodeURIComponent(id)}`, { status }),
  /** Configurações › Log de atividades (admins only; 404 for everyone else): one page. */
  activityLog: (query: ActivityLogQuery) => {
    const params = new URLSearchParams({ page: String(query.page), sort: query.sort });
    for (const key of ['action', 'actor', 'from', 'to'] as const) {
      const value = query[key];
      if (value !== undefined) params.set(key, value);
    }
    return request<ActivityLogResponse>('GET', `/activity-log?${params}`);
  },
  /** Configurações › E-mail (admins only; 404 for everyone else). Never the password. */
  emailSettings: () => request<EmailSettingsResponse>('GET', '/company/email-settings'),
  /** `password` left out keeps the saved one. */
  saveEmailSettings: (body: SaveEmailSettingsBody) =>
    request<EmailSettingsResponse>('PUT', '/company/email-settings', body),
  /** Enviar e-mail de teste: `{ sent: false, problem }` when the mail server refused. */
  sendTestEmail: (to: string) =>
    request<TestEmailResponse>('POST', '/company/email-settings/test', { to }),
  // Configurações › Backup (administrators with a browser session only; 404 for everyone else).
  // A destination's secret goes one way: sent on save or test, never answered.
  backupOverview: () => request<BackupOverview>('GET', '/company/backups'),
  /** `publicKey` left out keeps the saved key; only the key step sends one. */
  saveBackupSettings: (body: SaveBackupSettingsBody) =>
    request<BackupSettingsResponse>('PUT', '/company/backups/settings', body),
  createBackupDestination: (body: SaveBackupDestinationBody) =>
    request<BackupDestinationResponse>('POST', '/company/backups/destinations', body),
  /** `secret` left out keeps the saved one. */
  updateBackupDestination: (id: string, body: SaveBackupDestinationBody) =>
    request<BackupDestinationResponse>(
      'PUT',
      `/company/backups/destinations/${encodeURIComponent(id)}`,
      body,
    ),
  removeBackupDestination: (id: string) =>
    request<void>('DELETE', `/company/backups/destinations/${encodeURIComponent(id)}`),
  /** Testar conexão with what the form holds; answered 200 however the test went. */
  testBackupDestination: (body: TestBackupDestinationBody) =>
    request<TestBackupDestinationResponse>('POST', '/company/backups/destinations/test', body),
  /** Restaurar backup, in the order of its steps (settings/backups/restore/). */
  beginRestoreUpload: (body: StartRestoreUploadBody, signal: AbortSignal) =>
    request<RestoreStateResponse>('POST', '/company/backups/restore', body, { signal }),
  sendRestorePiece: (id: string, offset: number, piece: Blob, signal: AbortSignal) =>
    request<RestoreStateResponse>(
      'PUT',
      `/company/backups/restore/${encodeURIComponent(id)}/pieces?offset=${offset}`,
      piece,
      { signal },
    ),
  checkRestore: (id: string, body: CheckRestoreBody, signal: AbortSignal) =>
    request<RestoreStateResponse>(
      'POST',
      `/company/backups/restore/${encodeURIComponent(id)}/check`,
      body,
      { signal },
    ),
  currentRestore: (signal: AbortSignal) =>
    request<CurrentRestoreResponse>('GET', '/company/backups/restore', undefined, { signal }),
  startRestore: (id: string, body: StartRestoreBody) =>
    request<StartedRestoreResponse>(
      'POST',
      `/company/backups/restore/${encodeURIComponent(id)}/start`,
      body,
    ),
  /** Also as the page goes away, so the file does not stay on the server. */
  discardRestore: (id: string) =>
    request<void>('DELETE', `/company/backups/restore/${encodeURIComponent(id)}`, undefined, {
      keepalive: true,
    }),
  /** Fazer backup agora: the worker makes it; the overview shows it queued, then running. */
  requestBackupRun: () => request<BackupRunResponse>('POST', '/company/backups/runs'),
  /** Excluir: the file leaves this server only; copies at the destinations stay. */
  deleteBackupRun: (id: string) =>
    request<void>('DELETE', `/company/backups/runs/${encodeURIComponent(id)}`),
  /** Ativar backups neste servidor, on a database restored or copied from another server. */
  adoptBackupInstallation: () =>
    request<AdoptBackupInstallationResponse>('POST', '/company/backups/installation'),
  // Configurações › Importar (administrators only; 404 for everyone else).
  /** The company's import going now, or its last one since the server started. */
  currentImport: () => request<CurrentImportResponse>('GET', '/company/imports'),
  /** How many records earlier Runrun.it runs brought in, and whether one stopped halfway. */
  runrunitImportState: () =>
    request<RunrunitImportStateResponse>('GET', '/company/imports/runrunit'),
  /** Importar: the credentials are checked first, then the run starts in the background. */
  startRunrunitImport: (body: StartRunrunitImportBody) =>
    request<{ run: ImportRunResponse }>('POST', '/company/imports/runrunit', body),
  /** Parar: the run stops once the request in flight comes back. */
  stopImport: () => request<{ run: ImportRunResponse }>('POST', '/company/imports/stop'),
  /** "Reportar problema": attaches to the person's latest error, or stands alone. */
  reportProblem: (body: ProblemReportBody) =>
    request<ProblemReportResponse>('POST', '/error-reports/problem', body),
  // Perfis de permissão (spec §23). The list is a 404 for whoever neither manages nor binds
  // profiles; every change applies at once to the people bound to the profile.
  permissionProfiles: async () =>
    (await request<PermissionProfileListResponse>('GET', '/permission-profiles')).items,
  /** "+ Novo perfil", or "Copiar" with `copyOfProfileId`. */
  createPermissionProfile: (body: CreatePermissionProfileBody) =>
    request<PermissionProfileResponse>('POST', '/permission-profiles', body),
  updatePermissionProfile: (id: string, body: UpdatePermissionProfileBody) =>
    request<PermissionProfileResponse>(
      'PATCH',
      `/permission-profiles/${encodeURIComponent(id)}`,
      body,
    ),
  /** Refused (409) while anybody is bound to it; built-in profiles are never deleted. */
  deletePermissionProfile: (id: string) =>
    request<void>('DELETE', `/permission-profiles/${encodeURIComponent(id)}`),
  /** Binds these people to the profile (each person has exactly one). */
  bindProfilePeople: (id: string, userIds: readonly string[]) =>
    request<PermissionProfileResponse>(
      'PUT',
      `/permission-profiles/${encodeURIComponent(id)}/people`,
      { userIds: [...userIds] },
    ),
};
