# Permissions: what each one allows, how it is enforced, and where it reaches too far

A review of every permission and setting that grants or limits what someone can do, made on
2026-12-10. It has three parts:

- [How permissions work](#how-permissions-work): the layers, in the order the server asks them.
- [Inventory](#inventory): every switch and rule, who has it by default, what it allows and where
  it is enforced (API, live events, web).
- [Are they working?](#are-they-working): what was checked, the gaps fixed on this branch, and
  what is still open.
- [Proposed nested limits](#proposed-nested-limits), ranked by risk, with why and what each would
  take to build. None of them is built: the owner chooses.

## How permissions work

The server asks, in this order:

1. **Can the actor see it?** Only `packages/db/src/visibility.ts` decides. Anything out of sight
   answers **404**, never 403, over REST, and is never sent over the live feed. The person's role
   (Administrador, Gestor, Membro, Convidado) is the visibility level: an administrator sees the
   whole company; a guest only their own boards, teams and themselves.
2. **May the actor do it?** The person's permission profile (Configurações › Perfis) is a set of
   32 switches (`packages/shared/src/permissions.ts`). `assertCan` in
   `apps/api/src/commands/permissions.ts` reads the profile from the database on every check, so a
   change applies to the next request. A missing switch answers **403** with
   `details.permission` naming it.
3. **Rules that are not switches** (below): what only an administrator may do, what a board admin
   may do on their board, the team rule, guest rules, bots and the setup account.

The role follows the profile: Administrador only on the Administrador profile, a built-in
profile's own role, and on a profile the company made, the role the person had.

| Actor | What it may do |
|---|---|
| A person | Their profile's switches; on a board they administer, also that board's four board switches |
| A person on **Administrador (P.O.)** | Every switch, always, also ones added later; plus the administrator-only rules |
| The installer's **setup account** (`admin`) | Only Convidar, Editar, Desativar and Vincular (people); reaches only the people routes; deleted once the company has its own administrator |
| A **bot** | Reads with its profile and normal visibility; never writes (every non-GET method refused), never logs in with a password or browser session |
| A **service token** with `write:all` | The board, task and company-list switches; never people, time or integrations. Only administrators create one |
| The importer, rules and the system | Everything |

## Inventory

Defaults: **G** Gestor, **M** Membro, **C** Convidado. Administrador has every switch. Board admins
also have the four switches marked "board admin" on their own board.

"Live" says how the live feed (`apps/api/src/realtime`) treats what the switch protects. Live
events are filtered by visibility for every recipient of every event (`relay.ts`), so a switch
that only guards an action needs nothing more there.

### Quadros

| Switch | Label | G | M | C | Allows | API | Live | Web |
|---|---|---|---|---|---|---|---|---|
| `boards.create` | Criar quadros | ✓ | | | Make a board | `boards.create` | n/a | hides Novo quadro |
| `boards.edit_settings` | Editar configurações do quadro (board admin) | | | | Name, dates, sprint participants and capacity; open the board to teams | `boards.update`, `boards.addTeam`/`removeTeam`, `boards.setSprintParticipants` | n/a | hides those sections |
| `boards.edit_stages` | Criar e editar etapas (board admin) | | | | Add, change, remove and move columns | `boards.createStage`/`updateStage`/`removeStage` | n/a | hides column settings |
| `boards.manage_members` | Gerenciar membros do quadro (board admin) | | | | Add and remove board members and board admins | `boards.addMember`/`removeMember` | `access_changed` to who gained or lost the board | hides Acesso |
| `boards.manage_rules` | Regras do quadro (board admin) | | | | Board automations, column rules, chain rules, copying rules | `boardAutomations.*`, `boards.*ColumnRule`, `boards.setChainRules`, `boards.copyAutomations` | n/a | hides or makes read-only |
| `boards.archive` | Arquivar quadros | | | | Delete an empty board | `boards.delete` | `board.deleted` | hides Apagar |

### Tarefas

| Switch | Label | G | M | C | Allows | API | Live | Web |
|---|---|---|---|---|---|---|---|---|
| `tasks.create` | Criar tarefas | ✓ | ✓ | | New tasks, clones, follow-ups; a board rule that creates a task as the person | `tasks.create`, `tasks.clone`, `followups.create` | n/a | hides Nova tarefa |
| `tasks.edit` | Editar tarefas (as próprias / sua equipe / todas; G and M: todas) | ✓ | ✓ | | Every write on a task within reach: fields, tags, assignees, move, deliver, files, chain steps and switch, Criar for a board rule that waits, bulk. Own: created by or assigned to the person; team: its creator or an assignee shares a team with them (`commands/reach.ts`). Posting a comment asks it on the task, a followed task counting as own; editing one's own comment asks it at any reach | `assertCanWriteTask` (`task-write-access.ts`) | n/a | server's `task.canEdit` |
| `tasks.delete` | Excluir tarefas (as próprias / sua equipe / todas; G and M: todas) | ✓ | ✓ | | Delete a task within reach, alone or in bulk (up to 500; bulk also needs Editar tarefas at some reach; tasks out of reach are refused one by one) | `tasks.delete`, `POST /tasks/bulk` | `task.deleted` | server's `task.canDelete` |
| `tasks.reopen` | Reabrir tarefas entregues | ✓ | ✓ | | Move a delivered task back; also needs being assigned to it (administrators need not) | `tasks.move`, `assertCanReopenTask` | n/a | hides Reabrir |
| `tasks.move_outside_membership` | Mover tarefas em quadros dos quais não participa | ✓ | ✓ | | Move tasks on a board the person sees but is not a member of | `tasks.move` | n/a | not checked: the 403 is shown |
| `tasks.move_without_requirements` | Mover tarefas sem cumprir os requisitos | | | | Move past a column rule, confirmed and recorded | `tasks.move` with `overrideColumnRules` | n/a | offered from the 403 |

Rules that are not switches:

- **Seguidores** read and comment, nothing else (`follower_only`), unless given **pode editar**
  by the task's creator, an assignee or a board admin who still sees the board.
- **Compartilhar** and adding followers other than oneself are refused to guests (by role).
- Choosing a task number, deleting someone else's comment or file: administrators only.
- A person deletes or edits their own comments and files at any time.

### Tempo

| Switch | Label | G | M | C | Allows | API | Live | Web |
|---|---|---|---|---|---|---|---|---|
| `time.adjust_own` | Ajustar os próprios registros | ✓ | ✓ | | Add or remove hours on one's own day, any past day; anyone else's hours are for administrators only (403 `administrator_only`) | `time.add`/`update`/`delete` | `time_entry.*` to who sees the task | disables Salvar in the task's Ajustar; Eu's Ajustar is always shown |
| `time.justify_days` | Justificar dias | ✓ | ✓ | | Explain one's own day (Ajustar › Justificar o dia) | `time.justifyDay` (fixed on this branch) | own events only | not checked |
| `time.see_others` | Ver o tempo de outras pessoas | ✓ | | | Read another person's time entries and timesheet; at "sua equipe" only the people of one's team (a bot has none) | `GET /time-entries`, reports, search totals | see "Still open" | not checked |

Play and pause need no switch: anyone assigned to a task (or anyone, on a task with nobody
assigned) times it.

### Pessoas

| Switch | Label | G | M | C | Allows | API | Live | Web |
|---|---|---|---|---|---|---|---|---|
| `people.invite` | Convidar pessoas | | | | Create members and guests; another role also needs Vincular perfis | `users.create` | `user.created` (no payload) | hides Adicionar |
| `people.edit` | Editar pessoas | | | | Name, e-mail, teams, work schedule, time off; company holidays | `users.update`, `users.setWorkSchedule`, `users.*TimeOff`, `holidays.*` | n/a | disables fields; shows Feriados |
| `people.deactivate` | Desativar pessoas | | | | Deactivate and reactivate anyone but oneself and the last administrator; delete the setup account | `users.update` `isActive`, `users.deleteSetupAccount` | n/a | hides the toggle |
| `people.bind_profiles` | Vincular perfis às pessoas | | | | Move other people (and new bots) to any profile but Administrador | `permissionProfiles.bindPeople`, `users.update` `profileId`, `integrations.createBot` | `permissions_changed` (no payload) | hides the profile choice |
| `people.manage_profiles` | Gerenciar perfis | | | | Create, edit and delete profiles, turning on only switches the person holds; never their own | `permissionProfiles.create`/`update`/`delete` | same | read-only editor |

Rules that are not switches: only an administrator creates an administrator, binds anyone to
Administrador, binds themself to any profile, changes their own profile, sets someone else's
password or ends their sessions. Nobody deactivates themself. **The company always keeps one
active, human Administrador**: deactivation, rebinding and deleting the setup account all stop at
the last one (bots and, since this branch, the setup account do not count).

### Cadastros

| Switch | Label | G | M | C | Allows | API | Web |
|---|---|---|---|---|---|---|---|
| `lists.task_types` | Tipos de tarefa | | | | Create and edit task types | `taskTypes.*` | tab |
| `lists.tags` | Tags | | | | Create and edit tags (setting tags on a task is a task write) | `tags.create`/`update`, `tasks.createTag` | tab; TagPicker hides Criar |
| `lists.teams` | Equipes | ✓ | | | Create, edit, delete teams; team task types; add and remove members (adding has the team rule below) | `teams.*` | tab |
| `lists.clients_and_projects` | Clientes e projetos | ✓ | | | Clients and projects, including who may see a project | `clients.*`, `projects.*` | tabs, project Configurações |
| `lists.justification_reasons` | Motivos de justificativa | | | | Create, rename, archive, restore and order the reasons everyone picks from in Ajustar › Justificar o dia | `justificationReasons.*`; `GET /justification-reasons?includeArchived=true` | tab |
| `lists.schedules_and_calendar` | Horários e calendário | | | | Nothing: holidays and schedules check Editar pessoas | — | — |

**The team rule** (`assertMayPutInTeam`, `teams.ts`): putting someone in a team opens to them
every board and project the team opens. So an administrator may put anybody anywhere; nobody else
puts themself in a team; anybody else needs to administer every board the team opens and see
every project it opens. The same rule applies to teams chosen in Usuários. Taking someone out of
a team needs only Equipes.

### Relatórios, integrações e automações

| Switch | Label | G | M | C | Allows | API | Live | Web |
|---|---|---|---|---|---|---|---|---|
| `reports.company` | Relatórios da equipe e da empresa | ✓ | | | Relatórios: hours, timesheet, exports | `/reports/*` (403) | no report events | forbidden message |
| `reports.custom` | Relatórios personalizados (SQL) | | | | Write and run SQL over every `report_*` view: the whole company's data, out of anyone's visibility | `/reports/custom*` (404 without) | `custom_report.*` only to holders | hidden |
| `integrations.api_tokens` | Tokens de API | | | | Bots: create, list, remove; their credentials once | `/integrations/bots*` | not sent | hidden section |
| `integrations.webhooks` | Webhooks | | | | Webhooks and their deliveries | `/integrations/webhooks*` (404 without) | `webhook.*` only to holders | hidden section |
| `automations.company_rules` | Regras de automação da empresa | | | | Nothing yet: there are no company-wide rules | — | — | — |

### Administrators only, with no switch

| What | Where enforced | Answer to others |
|---|---|---|
| Configurações › E-mail (SMTP) | `canManageEmailSettings` (visibility) + `company.save_email_settings` | 404 |
| Configurações › Erros | `errorRegistryScope` (visibility) + `error_groups.update_status` | 404 |
| Configurações › Importar (Runrun.it) | `routes/imports.ts` | 404 |
| Service tokens; every token and session of the company | `auth/tokens.ts`, `auth/sessions.ts` | own only |
| Choosing a task number; deleting someone else's comment or file | `tasks.ts`, `comments.ts`, `attachments.ts` | 403 `administrator_only` |

### Company settings

There are no company switches that turn features on or off: `companies` holds the name and time
zone only, set when the company is made. Bots and webhooks are gated by their own profile switches
(`integrations.*`); e-mail by administrators. The Runrun.it settings the owner showed (who creates
tags, boards, users; bulk actions; delete rights; time windows) are mostly profile switches here,
and the rest are among the proposals below.

### The read-only spreadsheet role

`rr_report_reader` (`packages/db/sql/report-reader.sql`) can `SELECT` only the 45 `report_*`
views, in read-only transactions with a connection limit. No view holds password or token
hashes, bot credentials, webhook URLs or secrets, or the SMTP password. It ignores visibility by
design: whoever has its password, or `reports.custom`, reads the whole company.

## Are they working?

### What was checked

- **Every switch is enforced on the server.** The permission matrix
  (`apps/api/src/routes/permission-matrix.test.ts`) now has a row for each of the 31 switches
  that guard an action: a profile with every switch but that one is refused (403 naming it, or
  404 where the screen is hidden), and with it the same request goes through. Board switches are
  also tried as a board admin with no switch. It also covers followers, "pode editar", project
  changes, and what only an administrator may do with every switch on. The two switches with
  no action (`lists.schedules_and_calendar`, `automations.company_rules`) have no row.
- **404 never 403** for what the actor cannot see: visibility is asked before every switch; the
  matrix and `hidden-items.regression.test.ts` cover the cases.
- **Live:** every event is filtered for each recipient at send time (`relay.ts` `sendToAllowed`),
  and profile changes apply to the next event. Integration events, custom reports and the error
  registry are gated by the same rules as REST.
- **Bots stay read-only:** password login, browser sessions and every non-GET method are refused
  (`auth/passwords.ts`, `auth/sessions.ts`, `auth/plugin.ts`); the only exception is the
  read-only MCP transport. A bot opens a live socket with its token, read-only, like REST.
- **The last human administrator** cannot be deactivated, rebound or replaced through any path
  (deactivation, Perfis, Usuários, deleting the setup account; the Administrador profile itself
  cannot be edited or deleted).

### Gaps found and fixed on this branch

Each has a test that failed before the fix.

| Gap | Fix | Commit |
|---|---|---|
| **Justificar dias did nothing.** Saving a day's justification checked Ajustar os próprios registros, so switching Justificar dias off changed nothing. | The command checks `time.justify_days`. Built-in profiles grant both, so nobody on them notices. | `dc736ba` |
| **The setup account counted as the administrator who remains.** The company's only real Administrador could be deactivated or moved to another profile while the installer's `admin` existed, by that account among others, leaving only `admin` (with its installer password) to run the company. | The last-administrator guard leaves out the setup account, as it leaves out bots. | `f25500b` |
| **A live clone named a source task out of sight.** `task.cloned` carries the number of the task it was cloned from; the Registro hid it from readers who do not see that task, the live message did not. | The relay sends the number only to who sees the source task, as it already did for a pause by a switch (`realtime/named-task.ts`). | `0450d52` |
| **Time could be logged for a bot, or for someone out of sight.** Ajustar with another person's id took any user of the company. | Bots are never found for time, and the person must be visible to the actor. | `0450d52` |

### Still open: needs a decision, not a bug fix

- **Two switches do nothing.** `automations.company_rules` (no company rules exist) and
  `lists.schedules_and_calendar`. The last one's hint says "Jornadas, feriados, férias", but
  holidays, schedules and time off check Editar pessoas, whose hint says "Nome, equipe, horário".
  Either Horários e calendário takes them over (see P7) or both are hidden from Perfis until
  their features exist.
- **Other people's time on a task is visible without Ver o tempo de outras pessoas.** Anyone who
  sees a task reads each person's total and running timer (`GET /tasks/:n/time`), and the
  Registro and live `time_entry.*` events include manual-entry notes. The switch guards only the
  timesheet list and reports. Is a note private to its author and those with the switch?
- **The web shows some actions the server refuses** (the server is safe; the person sees a
  refusal): Eu's Ajustar and Justificar for everyone, the comment box for people with neither
  task switch, bulk move and edit without a task switch, moving onto boards one is not a member
  of, and another person's time page without Ver o tempo de outras pessoas.
- **Live catalogue events reach everyone.** `user.*` and `permission_profile.*` go to every
  connection, guests included, with no payload: a guest learns that someone's id changed. Low.
- **Custom reports read every company.** The `report_*` views are not filtered by company. An
  installation has one company today, so nothing leaks now; it would matter if one ever held two.

### The activity log

Configurações › Log de atividades reads the company's whole history, boards out of anyone's sight
included, so it is gated like Erros and E-mail: administrators only (`canSeeActivityLog`, 404 to
everyone else). If the owner wants to delegate it, it needs a switch of its own in Integrações e
relatórios whose hint says it shows the whole company, as `reports.custom` does; no existing
switch fits.

## Proposed nested limits

Ranked by risk: what a wrong or careless holder could do today, and how many people hold it by
default. Effort: **S** a day or less, **M** a few days, **L** a week or more. Each new switch
ships with its default per built-in profile and a migration, so nobody gains or loses anything
until the owner chooses.

### High

**P1. Vincular perfis only up to one's own switches.** *Why:* binding has no ceiling. Two people
with Vincular perfis can each move the other to a custom profile with every switch, Administrador
excepted, and someone with Tokens de API and Vincular perfis can make a bot on a richer profile
and take its credentials (it reads more; it cannot write). Gerenciar perfis already has this
ceiling; binding is the same power by another door. *Limit:* binding to a profile with a switch
the actor lacks needs an administrator, for people and bots. *Cost:* someone with only Vincular
perfis could no longer give Gestor. *Build:* S: the same check as `assertMayGrant` in
`assertMayBind` and `createBot`, matrix rows.

**P2. Only administrators change administrators.** *Why:* anyone with Desativar pessoas can
deactivate every administrator but the last, and anyone with Vincular perfis can move them to
another profile. *Limit:* deactivating, reactivating or rebinding someone on Administrador needs
an administrator, as making one already does. *Build:* S: `assertAdministrator` in `users.update`
and `bindPeople` when the person is on Administrador.

**P3. Deleting tasks, split.** *Why:* every Membro may delete any task they may edit, one at a time
or 500 in bulk. Deleting cascades the task's time entries (`ON DELETE CASCADE`), so it also
erases colleagues' logged hours from timesheets, besides comments and files. Runrun.it's choice
is "only admins delete tasks". *Limit:* Excluir tarefas covers tasks the person created that
nobody else has logged time on; a new **Excluir tarefas de outras pessoas** for the rest (Gestor
on, Membro off); a task with other people's hours needs Ajustar registros de outras pessoas too,
or an administrator. *Build:* M: new switch and migration, checks in `task-delete.ts` (the bulk
path reuses it), matrix rows, the web's Excluir.

**P4. Bulk actions as a switch, with a smaller delete.** *Why:* the bulk bar applies any action to
up to 500 tasks, so a mistake or a grudge spreads at once; Runrun.it has "everyone runs bulk
actions" as a setting. *Limit:* a new **Ações em massa** switch (Gestor on, Membro on to keep
today's behaviour, owner decides); bulk delete capped at 50 or administrators only. *Build:* S–M:
switch and migration, check in `bulk.ts`, web gate on the selection bar.

### Medium

**P5. Time adjustments: a window and a scope.** *Why:* Ajustar os próprios registros reaches any
past day, so a closed month's timesheet can change after it was sent; Ajustar registros de
outras pessoas reaches everyone in the company, including people whose time the holder cannot
read (it does not need Ver o tempo de outras pessoas). *Limit:* a company setting "ajustes até N
dias úteis atrás" (Runrun.it's "limit hour adjustments"), administrators exempt; adjusting other
people's time only for people in one's own teams, and only with Ver o tempo de outras pessoas.
*Build:* M: a company settings row (none exists yet: `companies` has name and time zone only), a
working-day count from the company calendar and holidays, the check in `assertCanAdjust`.

**P6. Editar tarefas de outras pessoas, scoped.** *Why:* it reaches every task the person sees,
on every board, also boards they only see through a team. Runrun.it scopes this per team member
("pode criar e receber tarefas de todos da equipe"). *Limit:* a choice on the switch: every task
seen, or only tasks on boards the person is a member of, or of their teams' people. *Build:* L: a
second visibility-like predicate for writes, reused by single and bulk writes and `task.canEdit`.

**P7. Holidays and schedules under Horários e calendário.** *Why:* Editar pessoas also edits the
whole company's holidays, so whoever may fix a name may also add a day off for everyone; and the
existing Horários e calendário switch does nothing. *Limit:* company holidays need Horários e
calendário; a person's schedule and time off need either. *Build:* S: the check in `holidays.ts`
and `work-schedules.ts`, the Feriados tab, matrix rows.

**P8. Taking people out of teams follows the team rule.** *Why:* adding someone to a team needs
administering what it opens, but taking them out needs only Equipes, and closes those boards and
projects to them. *Limit:* the same rule for removing as for adding. *Build:* S.

**P9. Project visibility.** *Why:* Clientes e projetos lets its holder hide any project from
everyone else, or open a restricted one to the whole company. *Limit:* restricting or opening a
project needs an administrator or being one of its chosen people; or projects get admins, like
boards. *Build:* S for the first, L for project admins.

**P10. A window for editing comments and files.** *Why:* authors edit or delete their comments
and files at any time, so a past discussion can be rewritten (the history keeps the change).
Runrun.it offers "any time" or a window, 15 minutes by default, up to 24 hours. *Limit:* a
company setting with those choices; administrators exempt. *Build:* M (needs the company
settings row of P5).

### Low

**P11. Private time notes.** Decide whether a manual entry's note is shown only to its author and
holders of Ver o tempo de outras pessoas (see "Still open"). *Build:* S–M, in the task log,
`GET /tasks/:n/time` and the live relay, like the share note.

**P12. Hide the switches that do nothing** (or build them): Regras de automação da empresa.
*Build:* S to hide.

**P13. A password policy.** Runrun.it's "expire every 90 days, no reuse of the last 5". *Build:*
M: password history table, expiry at login, a company setting. Modern guidance (NIST 800-63B)
advises against forced expiry; a minimum length and a breached-password check give more.

**P14. Team leaders.** Teams have an `isManager` flag that grants nothing. Runrun.it lets team
leaders manage clients, projects and task types, and create users. If wanted, a profile could
grant a switch "only for my teams" instead of company-wide. *Build:* L.

Runrun.it settings with nothing to build: who creates tags (Tags), who creates boards (Criar
quadros), who creates users (Convidar pessoas) and sharing with external people (Compartilhar,
refused to guests) are already switches or rules. Photos are always the person's own to change;
a switch for that is possible but low value. Auto-delivery of a parent task, forms-only task
creation, moving dependents' due dates, Smart Time Tracking, delivery reminders and locking
access until hours are justified are features, not permissions, and are left out here.
