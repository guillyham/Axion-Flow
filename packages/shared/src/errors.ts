export const appErrorCodes = [
  'not_found',
  'forbidden',
  'token_scope_missing',
  'session_required',
  'password_change_required',
  'cross_origin_request',
  'validation',
  'conflict',
  'blocked',
  'unauthenticated',
  'stage_fixed',
  'invalid_assignee',
  'invalid_followup',
  'already_created',
  'invalid_mention',
  'no_main_task',
  'empty_file',
  'file_too_large',
  'invalid_attachment',
  'invalid_comment',
  'already_delivered',
  'no_done_stage',
  'invalid_tag',
  'board_locked',
  'team_locked',
  'profile_locked',
  'profile_in_use',
  'last_administrator',
  'cannot_deactivate_self',
  'not_setup_account',
  'setup_account_in_use',
  'merge_same_person',
  'merge_person_not_found',
  'merge_duplicate_active',
  'merge_duplicate_running',
  'merge_duplicate_has_credentials',
  'cannot_add_self_to_team',
  'team_opens_unadministered_work',
  'team_widens_own_reach',
  'team_widens_others_reach',
  'cannot_track_time',
  'time_below_zero',
  'not_manual_entry',
  'invalid_follower',
  'task_finished',
  'task_editing',
  'task_edit_expired',
  'rate_limited',
  'column_requirements_unmet',
  'wrong_current_password',
  'password_unchanged',
  'not_an_image',
  'secrets_key_missing',
  'no_target_board',
  'target_not_allowed',
  'too_many_automations',
  'invalid_planned_type',
  'invalid_planned_target',
  'planned_target_locked',
  'invalid_planned_project',
  'planned_project_locked',
  'invalid_planned_title',
  'planned_title_locked',
  'invalid_share_person',
  'needs_followers',
  'planned_estimate_locked',
  'custom_reports_unavailable',
  'report_query_failed',
  'custom_report_sql_refused',
  'password_required',
  'public_key_required',
  'public_key_invalid',
  'secret_required',
  'destination_exists',
  'backups_paused',
  'upload_quota_exceeded',
  'import_running',
  'import_not_running',
  'import_source_refused',
  'import_prerequisites_missing',
  'zip_too_large',
  'questions_busy',
  'questions_unavailable',
  'restoring',
  'restore_unavailable',
  'restore_piece_misplaced',
  'restore_no_space',
  'backup_running',
] as const;

export type AppErrorCode = (typeof appErrorCodes)[number];

/**
 * The HTTP status each code normally goes out with:
 * validation 400, unauthenticated 401, forbidden 403, token_scope_missing 403 (the API token's
 * scopes do not allow the request: `read:all` for GET and HEAD, `write:all` for the other methods;
 * `details.scope` names the one it lacks), session_required 403 (only a person signed in through
 * the browser may do this, such as managing API tokens: no token or App-Key / User-Token pair),
 * not_found 404, conflict 409, blocked 422 (a
 * guard rule refused the change), stage_fixed 422 (the change would move the board's Backlog or
 * change its type, move a stage across the done stages that end the board, or remove its last done
 * stage or make it open, or its last open stage or make it done; `details.reason` says which:
 * `backlog_fixed`, `done_stages_last`, `last_done_stage`, `last_open_stage`),
 * invalid_assignee 422 (someone who cannot be assigned to the task: not an active person of the
 * company who sees its board), invalid_followup 422 (a follow-up type that is not a chainable type
 * of the company), already_created 409 (the follow-up was created already), invalid_mention 422 (an
 * @ mention of someone who does not see the task), no_main_task 422 (a comment asked to go to the
 * main task too, on a task that has no main task, or whose main task was deleted), empty_file 422
 * (an upload of 0 bytes), file_too_large 413 (an upload over its type limit), invalid_attachment 422 (a
 * comment given a file that is not the author's own, not on the same task, or already on a
 * comment), invalid_comment 422 (a file uploaded onto a comment that is not on that task),
 * already_delivered 409 (delivering a task that is in a `done` stage already), no_done_stage 422
 * (delivering a task whose board has no `done` stage), invalid_tag 422 (an archived tag put on a
 * task that did not carry it), board_locked 422 (a task, a column or a moved-in task for a board
 * that was locked: Quadros › ⋯ › Bloquear), team_locked 422 (the same for a board of a locked team,
 * or a new board for it: Configurações › Equipes › Bloquear),
 * profile_locked 422 (a change to the Administrador profile, which
 * cannot be edited or deleted), profile_in_use 409 (deleting a profile people are bound to),
 * last_administrator 422 (moving the company's last active Administrador to another profile, or
 * deactivating them), cannot_deactivate_self 422 (Configurações › Usuários: nobody deactivates
 * their own account), not_setup_account 422 (deleting anyone but install.sh's `admin`: people are
 * deactivated), setup_account_in_use 409 (that `admin` has rows of its own beyond its sign-ins and
 * schedule, so deleting it would break them), merge_same_person 422, merge_person_not_found 404,
 * merge_duplicate_active 422, merge_duplicate_running 422 and merge_duplicate_has_credentials 422
 * (pnpm db:merge-people: a person merged into themselves, either one not in the company, a
 * duplicate still active, with a timer running, or with API credentials or a bot's identity),
 * cannot_add_self_to_team 403 (putting oneself in a team: only an
 * Administrador may), team_opens_unadministered_work 403 (putting a person in a team that opens a
 * board the actor is not board admin of, or a project while the actor does not manage projects),
 * team_widens_own_reach 403 (putting a person in one of the actor's own teams while a switch of
 * theirs reaches only their team: they would choose whom it reaches; an Administrador does it),
 * team_widens_others_reach 403 (putting a person in a team where that would bring somebody within a
 * switch at "sua equipe", of the person or of someone in the team, whom the actor does not reach
 * with that switch, `details.permission`; an Administrador does it),
 * cannot_track_time 422 (play on a task assigned only to other people), time_below_zero 422 (an
 * adjustment that would take someone's time on a task below zero for the day, spec §24),
 * not_manual_entry 422 (editing or deleting time the timer or the importer recorded),
 * invalid_follower 422 (someone who cannot follow the task: not an active person of the company),
 * task_finished 409 (a change to a finished task's content: its title, description, type, project,
 * estimate or dates while it is in a `done` stage; reopening it first lets the change through),
 * rate_limited 429 (too many requests of one kind in a short time, such as error reports),
 * column_requirements_unmet 422 (a move into a column whose rules the task does not meet, such as
 * "an attachment .sql"; `details` is `ColumnRequirementsUnmetDetails`: the column, what is missing
 * and whether the actor may send `overrideColumnRules` to move anyway),
 * wrong_current_password 422 (Meu perfil › Redefinir senha: the current password given is not the
 * person's), not_an_image 422 (Meu perfil › Foto: the file is not a PNG, JPEG or WebP image),
 * secrets_key_missing 503 (a secret, like the SMTP password, cannot be saved: the server has no
 * RR_SECRETS_KEY to encrypt it with),
 * no_target_board 422 (a board rule "Criar em outro quadro" whose target is no board today: no
 * board of that name, or the fixed board is locked), target_not_allowed 422 (the person saving such
 * a rule may not create tasks on its target board; `details.boardId`), too_many_automations 422 (a
 * board has as many rules as it may), invalid_planned_type 422 (Planejamento hours for a type that
 * no board rule of the task creates; `details.taskTypeId`), invalid_planned_target 422 (a board
 * chosen in Planejamento for a rule that does not apply to the task, or the rule's own board),
 * planned_target_locked 409 (the rule already created its task from this one: where it went is a
 * record now), invalid_planned_project 422 (a project chosen in Planejamento for a rule that does
 * not apply to the task), planned_project_locked 409 (the same lock for the project chosen there),
 * invalid_planned_title 422 (a title planned for a rule that does not apply to the task),
 * planned_title_locked 409 (the same lock for the title planned there),
 * invalid_share_person 422 (someone a task cannot be shared with: not an active person of the
 * company, a bot, or the sender; `details.userId`), needs_followers 409 (some of the people chosen
 * cannot see the task and the sender has not agreed they become followers; `details.userIds`),
 * planned_estimate_locked 409 (the same for the Planejamento hours of a type that rule
 * created: the created task's estimate came from them; `details.taskTypeId`),
 * custom_reports_unavailable 409 (Relatórios › Personalizados cannot run SQL on this server;
 * `details.reason`: `not_configured`, no REPORT_READER_DATABASE_URL; `several_companies`, the
 * report views are not separated by company; `reader_too_powerful`, the URL logs in as a role that
 * can do more than read the report views; `connection_failed`, the reporting role could not
 * connect), report_query_failed 422 (PostgreSQL refused a custom report's SQL, or stopped it at
 * the time limit; `details` is `{ message, sqlState, position? }`, the database's own words, shown
 * to the person who ran it), custom_report_sql_refused 422 (a custom report's SQL is not one plain
 * query: `details.reason` is `not_one_select` (none, several, or not a SELECT), `writes_data`
 * (SELECT INTO, FOR UPDATE, or a WITH part that changes data) or `has_parameters` (`$1`: the
 * filters supply the values)), password_required 422 (Configurações › E-mail: the gateway moves to
 * another host, port or Segurança and its saved password must be typed again for the new server),
 * public_key_required 422 (Configurações › Backup: backups switched on, or Fazer backup agora, with
 * no age public key saved to encrypt them with), public_key_invalid 422 (the age public key saved
 * cannot be encrypted to: its checksum fails, as a mistyped letter makes it), secret_required 422 (a backup destination moves to
 * another S3 endpoint or bucket, or another SFTP host, port or login, and its saved secret must be
 * typed again for the new place), destination_exists 409 (a second backup destination of a kind
 * the company has already: one S3 and one SFTP at most), backups_paused 409 (Fazer backup agora
 * on a database restored or copied from another server: backups wait for "Ativar backups neste
 * servidor", ruling R21),
 * upload_quota_exceeded 413 (the company's files would go over RR_UPLOAD_COMPANY_MAX_BYTES),
 * import_running 409 (Configurações › Importar: an import is running on this server already; one
 * at a time), import_not_running 409 (Parar with no import of the company running),
 * import_source_refused 422 (the source answered the credentials check with a refusal;
 * `details.reason` is one of `importRefusalReasons`), import_prerequisites_missing 422 (a chosen
 * stage needs another that is neither chosen nor imported before; `details.missing` lists
 * `{ stage, neededBy }`), zip_too_large 413 (Anexos › Baixar: more files or bytes than one .zip
 * holds; `details` is `{ maxFiles, maxBytes }`).
 */
export const appErrorStatus = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  token_scope_missing: 403,
  session_required: 403,
  password_change_required: 403,
  cross_origin_request: 403,
  not_found: 404,
  conflict: 409,
  blocked: 422,
  stage_fixed: 422,
  invalid_assignee: 422,
  invalid_followup: 422,
  already_created: 409,
  invalid_mention: 422,
  no_main_task: 422,
  empty_file: 422,
  file_too_large: 413,
  invalid_attachment: 422,
  invalid_comment: 422,
  already_delivered: 409,
  no_done_stage: 422,
  invalid_tag: 422,
  board_locked: 422,
  team_locked: 422,
  profile_locked: 422,
  profile_in_use: 409,
  last_administrator: 422,
  cannot_deactivate_self: 422,
  not_setup_account: 422,
  setup_account_in_use: 409,
  merge_same_person: 422,
  merge_person_not_found: 404,
  merge_duplicate_active: 422,
  merge_duplicate_running: 422,
  merge_duplicate_has_credentials: 422,
  cannot_add_self_to_team: 403,
  team_opens_unadministered_work: 403,
  team_widens_own_reach: 403,
  team_widens_others_reach: 403,
  cannot_track_time: 422,
  time_below_zero: 422,
  not_manual_entry: 422,
  invalid_follower: 422,
  task_finished: 409,
  task_editing: 409,
  task_edit_expired: 409,
  rate_limited: 429,
  column_requirements_unmet: 422,
  wrong_current_password: 422,
  password_unchanged: 422,
  not_an_image: 422,
  secrets_key_missing: 503,
  no_target_board: 422,
  target_not_allowed: 422,
  too_many_automations: 422,
  invalid_planned_type: 422,
  invalid_planned_target: 422,
  planned_target_locked: 409,
  invalid_planned_project: 422,
  planned_project_locked: 409,
  invalid_planned_title: 422,
  planned_title_locked: 409,
  invalid_share_person: 422,
  needs_followers: 409,
  planned_estimate_locked: 409,
  custom_reports_unavailable: 409,
  report_query_failed: 422,
  custom_report_sql_refused: 422,
  password_required: 422,
  public_key_required: 422,
  public_key_invalid: 422,
  secret_required: 422,
  destination_exists: 409,
  backups_paused: 409,
  upload_quota_exceeded: 413,
  import_running: 409,
  import_not_running: 409,
  import_source_refused: 422,
  import_prerequisites_missing: 422,
  zip_too_large: 413,
  questions_busy: 503,
  questions_unavailable: 503,
  restoring: 503,
  restore_unavailable: 503,
  restore_piece_misplaced: 409,
  restore_no_space: 409,
  backup_running: 409,
} as const satisfies Record<AppErrorCode, number>;

const defaultMessages: Record<AppErrorCode, string> = {
  validation: 'Invalid input',
  unauthenticated: 'Authentication required',
  forbidden: 'Not allowed',
  token_scope_missing: 'The API token does not have the scope for this',
  session_required: 'Only a person signed in through the browser can do this',
  password_change_required: 'Choose a new password before doing anything else',
  cross_origin_request: "Requests that change data must come from the app's own pages",
  not_found: 'Not found',
  conflict: 'Conflict',
  blocked: 'Blocked by a rule',
  stage_fixed: 'The board keeps its columns in this order',
  invalid_assignee: 'This person cannot be assigned to the task',
  invalid_followup: 'This type cannot be a follow-up',
  already_created: 'This follow-up was already created',
  invalid_mention: 'This person cannot be mentioned on the task',
  no_main_task: 'This task has no main task to copy the comment to',
  empty_file: 'The file is empty',
  file_too_large: 'The file exceeds the size limit for its type',
  invalid_attachment: 'This file cannot go on the comment',
  invalid_comment: 'This comment is not on the task',
  already_delivered: 'The task is delivered already',
  no_done_stage: 'The task’s board has no delivery stage',
  invalid_tag: 'This tag is archived',
  board_locked: 'This board is locked: nothing new can be created in it',
  team_locked: 'This team is locked: nothing new can be created on its boards',
  profile_locked: 'The Administrador profile cannot be changed',
  profile_in_use: 'People are bound to this profile',
  last_administrator: 'The company must keep at least one Administrador',
  cannot_deactivate_self: 'You cannot deactivate your own account',
  not_setup_account: 'Only the installation account is deleted; deactivate people instead',
  setup_account_in_use: 'The installation account has work of its own; deactivate it instead',
  merge_same_person: 'A person cannot be merged into themselves',
  merge_person_not_found: 'Both people must exist in the same company',
  merge_duplicate_active: 'The duplicate is still active; deactivate it first',
  merge_duplicate_running: 'The duplicate has a timer running; stop it first',
  merge_duplicate_has_credentials:
    'The duplicate has API credentials or is a bot; it cannot be merged',
  cannot_add_self_to_team: 'Only an Administrador can add themself to a team',
  team_opens_unadministered_work:
    'Adding people to this team needs being admin of all its boards and managing projects',
  team_widens_own_reach:
    'Only an Administrador adds people to your own team while your permissions reach your team',
  team_widens_others_reach:
    'This would let somebody in the team act on people you may not act on yourself',
  cannot_track_time: 'Only the task’s assignees can track time on it',
  time_below_zero: 'This would take the time on the task below zero for the day',
  not_manual_entry: 'Only time added by hand can be changed; adjust it instead',
  invalid_follower: 'This person cannot follow the task',
  task_finished: 'The task is finished: reopen it to change it',
  task_editing: 'Another editor owns this task description',
  task_edit_expired: 'The task description editing session expired',
  rate_limited: 'Too many requests; try again in a minute',
  column_requirements_unmet: 'The task does not meet the column’s requirements',
  wrong_current_password: 'The current password is not right',
  password_unchanged: 'The new password must differ from the current one',
  not_an_image: 'The photo must be a PNG, JPEG or WebP image',
  secrets_key_missing: 'The server has no RR_SECRETS_KEY, so it cannot store secrets',
  no_target_board: 'The rule has no board to create the task on today',
  target_not_allowed: 'You cannot create tasks on the rule’s target board',
  too_many_automations: 'This board has as many rules as it may',
  invalid_planned_type: 'No rule of this task creates a task of this type',
  invalid_planned_target: 'This board cannot be chosen for this rule on this task',
  planned_target_locked: 'The rule already created its task from this one',
  invalid_planned_project: 'No rule of this task creates a task whose project could be chosen',
  planned_project_locked: 'The rule already created its task in its project',
  invalid_planned_title: 'No rule of this task creates a task whose title could be planned',
  planned_title_locked: 'The rule already created its task with its title',
  invalid_share_person: 'The task cannot be shared with this person',
  needs_followers: 'Some of these people cannot see the task: they would become its followers',
  planned_estimate_locked: 'The rule already created its task with these hours',
  custom_reports_unavailable: 'Custom reports cannot run SQL on this server',
  report_query_failed: 'The database refused the report’s SQL',
  custom_report_sql_refused: 'A custom report is one SELECT query',
  password_required: 'Type the password again: the e-mail server changed',
  public_key_required: 'Save an encryption key first: backups are encrypted with it',
  public_key_invalid: 'This is not a valid age public key: check it was copied whole',
  secret_required: 'Type the secret again: the destination changed',
  destination_exists: 'The company has a destination of this kind already',
  backups_paused: 'Backups are paused: this database came from another server',
  upload_quota_exceeded: 'The company has no room left for more files',
  import_running: 'An import is running on this server already',
  import_not_running: 'No import of the company is running',
  import_source_refused: 'The source refused the credentials check',
  import_prerequisites_missing: 'A chosen stage needs another that was not imported yet',
  zip_too_large: 'More files or bytes than one .zip holds: pick fewer files',
  questions_busy: 'Too many questions now; try again shortly',
  questions_unavailable: 'Questions cannot be answered now; everything else works',
  restoring: 'A backup is being restored; the app opens again when it ends',
  restore_unavailable: 'The restore program is not answering',
  restore_piece_misplaced: 'This piece does not follow what has already arrived',
  restore_no_space: 'There is not enough free space on the server for this file',
  backup_running: 'A backup is being made now',
};

/**
 * An error the caller caused and may be told about. The HTTP layer turns it into
 * `{ error: { code, message, details? } }` with `status`. Anything else that is thrown is a bug
 * (500) and its message is not shown.
 *
 *     throw new AppError('not_found', 404);
 *     throw new AppError('blocked', 422, { ruleId, message }, message);
 */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: AppErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: AppErrorCode, status: number, details?: unknown, message?: string) {
    super(message ?? defaultMessages[code]);
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}
