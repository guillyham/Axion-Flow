# Permissions: what each one allows, how far it reaches, how it is enforced

A review of every permission and setting that grants or limits what someone can do, made on
2026-12-10, and what was built from it. It has four parts:

- [How permissions work](#how-permissions-work): the layers, in the order the server asks them;
  what a reach is; what the API says; webhooks; the conversion of old profiles.
- [Inventory](#inventory): the 30 switches and the rules that are not switches, with who has them
  by default and where they are enforced.
- [Are they working?](#are-they-working): what was checked, what was fixed, what is still open,
  and the decisions taken.
- [Proposed nested limits](#proposed-nested-limits), ranked by risk, with why and what each would
  take to build. None of them is built: the owner chooses.

## How permissions work

The server asks, in this order:

1. **Can the actor see it?** Only `packages/db/src/visibility.ts` decides. Anything out of sight
   answers **404**, never 403, over REST, and is never sent over the live feed. The person's role
   (Administrador, Gestor, Membro, Convidado) is the visibility level: an administrator sees the
   whole company; a guest only their own boards, teams and themselves. A reach never shows
   anything new: it narrows what one may _do_ among what one already sees.
2. **May the actor do it?** The person's permission profile (Configurações › Perfis) is a set of
   30 switches (`packages/shared/src/permissions.ts`), and 11 of them also have a reach.
   `assertCan` in `apps/api/src/commands/permissions.ts` reads the profile from the database on
   every check, so a change applies to the next request. A switch that is off answers **403** with
   `details.permission` naming it. A switch that is on, but whose reach stops short of the task,
   person or board, answers **403** with `details.permission` and `details.reach`.
3. **Rules that are not switches** (below): what only an administrator may do, the team rule,
   guest rules, bots and the setup account.

The role follows the profile: Administrador only on the Administrador profile, a built-in
profile's own role, and on a profile the company made, the role the person had.

| Actor                                       | What it may do                                                                                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A person                                    | Their profile's switches, each as far as its reach goes                                                                                                                                                                                    |
| A person on **Administrador (P.O.)**        | Every switch at its widest reach, always, also ones added later; plus the administrator-only rules                                                                                                                                         |
| The installer's **setup account** (`admin`) | Only Convidar, Editar, Desativar and Vincular (people), at their widest reach; reaches only the people routes, and no longer edits the company's holidays (Horários e calendário does); deleted once the company has its own administrator |
| A **bot**                                   | Reads with its profile and normal visibility; never writes (every non-GET method refused), never logs in with a password or browser session                                                                                                |
| A **service token** with `write:all`        | The board, task and company-list switches at their widest reach, except Horários e calendário; never people, time or integrations. A service token has no team. Only administrators create one                                             |
| The importer, rules and the system          | Everything                                                                                                                                                                                                                                 |

### Reaches

A reach says how far a switch goes. It is chosen in Perfis, on the switch's own line, and shown
only while the switch is on. These switches have one (`REACHES` in `permissions.ts`), narrowest
first:

| Switch                                                                           | Reaches, in the words of Perfis |
| -------------------------------------------------------------------------------- | ------------------------------- |
| Configurar quadros, Etapas, Membros do quadro, Regras do quadro, Excluir quadros | os que administra, todos        |
| Editar tarefas, Excluir tarefas                                                  | as próprias, da equipe, todas   |
| Atribuir tarefas                                                                 | só a si, sua equipe, todos      |
| Ver horas de outros                                                              | sua equipe, todas               |
| Editar pessoas, Desativar pessoas                                                | sua equipe, todas               |

The other 20 switches are on or off. Under the words are four stored values: `own`, `team`,
`all` and `administered`.

What each reach means (`apps/api/src/commands/reach.ts`):

- **Equipe means people.** Someone is of my team when we share at least one team. I am always of
  my own team, also when I am in no team: for a person in no team, "sua equipe" is only
  themselves, so it reaches what "só a si" or "as próprias" reaches. A team that is empty never
  means everyone. A bot cannot be in a team, so for a bot "sua equipe" is only itself.
- **A task is "própria"** when the person created it or is assigned to it. It is **"da equipe"**
  when it is theirs, or its creator or one of its assignees is of their team. A task with no
  creator (one imported without it) is theirs only if they are assigned to it, and the team's
  only if an assignee is of their team.
- **A person is "só a si"** when it is the actor; **"da equipe"** when they share a team.
- **Todas, todos:** every task, person or board the actor sees. Visibility is asked first.
- **Os que administra:** the boards where the actor is a board admin (`board_members.is_admin`).
  Being a board's admin gives no action by itself: the profile's line at "os que administra" does,
  and a profile may turn the line off.
- **Ver horas de outros:** whose hours the actor reads beyond their own. It guards the hours list
  (`GET /time-entries`), the timesheets and hours reports, and the totals the search answers
  with (see the decision under "Decisions").
- **Atribuir tarefas** asks about the person put on, or taken off, a task, wherever a person
  chooses assignees: a new task, editing assignees (alone or in bulk), cloning, choosing or
  changing the person planned for a follow-up or a chain step. On an existing task the actor also
  needs Editar tarefas on that task. Not asked: Play on a task nobody has (it assigns the person
  who starts it), creating a step's task for the person already planned for it, and board rules
  (they act as the rule, not as a person). Removing a chain step, the task's own or one a board
  rule will create, takes off the person planned for it, so that does ask. A clone keeps only the
  people its maker may assign, on the task and on its steps.
- **Service tokens, the importer, rules and the system** have no team and no tasks of their own:
  for them everything is someone else's, and their switches reach everything.

Where a switch is on but the target is out of reach, the answer is the 403 with `permission` and
`reach` (the reach the person has). A bulk action first refuses someone who has the switch at no
reach at all, with `permission` alone; then it checks each task with its own reach and lists the
refused ones one by one, each with the same `details`.

### What the API says and takes

- **Profiles.** A profile in `/permission-profiles` has `grants` (the switches that are on, in
  catalogue order) and `reaches` (for each switch that is on and has reaches, how far). A switch
  stored without a reach is answered at its widest, and one stored with a reach it does not offer
  at its narrowest, so `reaches` always names one. `POST` and `PATCH` take `grants` and `reaches`;
  a reach must be one the switch offers (400 otherwise). `GET /auth/me` has the person's own
  profile with `permissions` and `reaches` the same way.
- **A client that sends only `grants`** keeps working. On `PATCH`, a switch that is already on keeps
  the reach it has, and one newly turned on gets the reach of the person making the change
  (Administrador: the widest). On `POST` every switch with reaches gets that reach as well. A
  `POST` with no `grants` starts with the four board lines at "os que administra", less any the
  person making it does not hold.
- **The ceiling.** Someone who is not an administrator gives away only what they hold: the switches
  they have, each no further than their own reach. It is one rule (`assertHoldsGrants`, which asks
  `firstGrantBeyond` in `permissions.ts`) on both doors:
  - **Gerenciar perfis:** the switches and reaches one turns on in a profile;
  - **Vincular perfis:** every switch and reach of the profile one gives, by any way of giving it
    (`assertMayBind`): Vincular pessoas in Perfis, the profile of a person in Usuários, the profile
    chosen for a new person, and a new bot's.

  More is a 403 with `details.reason` `administrator_only`, `details.permission` naming the first
  switch that goes beyond, and `details.reach` (how far the person's own reaches) when they have
  the switch but not that far. The same answer when a switch at "sua equipe" would go to somebody
  in whose teams there are people the one giving it does not reach (the team rule, below). The
  pickers cannot know that one: the server says it on saving. Administrador itself, and one's own profile, are for administrators
  whatever one holds: `administrator_only` alone.

  Perfis disables what the person may not give. The profile pickers (Usuários, a new person, a new
  bot) show the profiles beyond one's own disabled, with the reason, and Perfis disables Vincular
  pessoas on them, naming the switch (`perfis/bindCeiling.ts`).

  Two things the ceiling leaves as they were. Convidar pessoas alone still makes a **Membro** or a
  **Convidado** (a `role` with no `profileId`), whatever the person inviting holds: no profile was
  chosen. And the installer's setup account gives any profile, since it exists to make the
  company's first administrator.
- **What each answer says about the person asking.** The server adds what the web cannot work
  out, because it does not know who is on whose team:
  - a task has `canEdit` and `canDelete` (also on a card);
  - the people already on a task, or planned for a step, have `canUnassign`;
  - `GET /boards/:id/people` marks each person `assignable`;
  - a board has `allowedBoardActions`, the board lines that hold for the person on it (also on
    each board of `GET /boards`). `canAdmin` is gone from `GET /boards`.

  For a **bot** these flags tell what its profile allows, not that it may write: a bot only reads.

- **Time.** `GET /time-entries?userId=` of another person answers 403 with the reach when it
  stops short of them. The reports, the timesheets, the report people options and the search
  totals keep to the people the reach allows; the totals of `GET /ask` say whose time they count
  (`timeReach`).
- **403 and 404.** A thing out of sight is a 404 before any switch is asked. A follower of a task
  who may only read it gets `follower_only` before any switch.

### Webhooks

A webhook's body is built when it is sent, not when the event happened
(`apps/api/src/webhooks/project-entity.ts`). For each attempt the worker asks the API for the task,
board, project or client as the webhook's bot, with its stored credentials, so the body has what
the bot's profile sees and tells at that moment, flags included. A comment or a file is read from
the database without an API call, after the same check that this bot sees it. A bot that no longer
sees the thing, or has lost its credentials, gets no delivery: it is skipped as `not_visible`
(`apps/worker/src/webhooks.ts`). Webhooks carry no time events (`time_entry.*` is not in
`WEBHOOK_EVENT_TYPES`), so the reach of Ver horas de outros changes no webhook, only the bot's own
reads over REST.

### The conversion of old profiles

Profiles stored before reaches (migration `0020_permission_reach.sql`) are converted when the
**API starts**, not by the migration: `convertProfilesOfEveryCompany`
(`apps/api/src/maintenance/convert-profiles-to-reaches.ts`), called from `apps/api/src/server.ts`
before the API listens. The migration adds the `reach` column, the `has_reaches` flag and the
list of justification reasons, and rebuilds the views; the flag is `false` on every profile that
was there.

- It converts a profile once: `has_reaches` is set in the same transaction as its new grants. A
  second start finds nothing to do.
- It leaves Administrador and read-only profiles (the bots') alone.
- The port, switch by switch: the four board lines (Configurar quadros, Etapas, Membros do quadro,
  Regras do quadro) that a profile lacked are turned on at "os que administra", because board
  admins always had them; the ones it had keep their reach, or "todos". Editar tarefas is "todas"
  for a profile that edited others' tasks and "as próprias" for one that only worked on its own.
  Atribuir tarefas is "todos" for a profile that could do either, or create tasks. Ver horas de
  outros, Editar pessoas and Desativar pessoas become "todas". Horários e calendário is on exactly
  where Editar pessoas was, and Justificar dias exactly where Ajustar horas was: those were the
  switches asked before, and the two did nothing. The old keys `tasks.work_on_own`,
  `tasks.edit_others`, `time.adjust_others`, `automations.company_rules` and
  `tasks.move_outside_membership` are dropped.
- **Three accepted changes**, the only ones in what a profile allows: a profile that edited only
  others' tasks may now edit its own too, and a profile that adjusted others' hours no longer does
  (only administrators do) (owner, 2026-12-10; the API logs each as a count, without names); and a
  profile without "Mover em quadros dos quais não participa" may now move tasks on every board it
  sees (owner, 2026-12-11). Gestor and Membro always had that one, so it changes only profiles
  where the company had turned it off.
- Each profile that changes gets one `permission_profile.updated` event by the system with
  `reason: 'reach_conversion'`, with what it held before and after; it shows in Configurações ›
  Log de atividades.

**If it is interrupted.** `convertProfilesToReaches` runs in one transaction for each company
(`executeCommand`, called in the loop of `convertProfilesOfEveryCompany`, oldest company first). It
picks the profiles with `has_reaches = false` and sets the flag in the same transaction as the
grants and the event (`convertProfile`). A stop in the middle of a company rolls the whole company
back: no grants changed, no event, no flag. Companies already done keep their result. The next
start calls it again and converts what is still `false`, so a restart finishes the job. If the
conversion throws, the API does not start (`server.ts` rethrows, which ends the process). Until it
has run, a profile still holds its old rows, and code that reads them skips the keys it does not
know (`grantsOfProfile`), so the old Membro would hold no Editar tarefas: start the API once before
anything else reads the profiles. Docker Compose does (the worker waits until the API is healthy).

**Going back.** Once this version has started, the previous one cannot run on the same database: it
ignores reaches (a board line at "os que administra" reads as every board) and no longer finds the
task switches it knows. Going back is restoring the backup taken before the update, and the two
versions never run side by side
([self-hosting.md](self-hosting.md#updating-to-the-release-with-permission-reach)). If an older API
wrote to a converted database, the next start logs an error with the names of the profiles that hold
old switches again (`maintenance/replaced-permission-keys.ts`). It cannot tell a profile the older
API saved without any of them: that one lost its reaches (it reads as the widest) and the switches
the older API did not know, so every profile needs a look in Perfis.

## Inventory

Defaults, in a new company: **G** Gestor, **M** Membro, **C** Convidado (`DEFAULT_GRANTS` in
`permissions.ts`). A switch shown with a reach has it set there. "Todas" and "todos" are stored as
such, as the conversion stores them. Administrador has every switch, always.

The "Perfis" column is the line's name on the Perfis screen, in `apps/web/src/i18n/pt-BR.json`.
The (?) beside the name says what the line allows and what its reaches mean (`perfis.help` and
`perfis.reachHelp` in the same file): change it whenever what a switch allows changes here.
The commands named are the ones that ask for the switch.

Live events are filtered by visibility for every recipient (`relay.ts`), and a reach decides
actions only, so no switch changes who hears an event. The few that are more than visibility:
`permissions_changed` (nothing else) to the company when a profile changes, `access_changed` to
whoever gains or loses a board or a team, `board.deleted` to everyone, `webhook.*` and
`custom_report.*` only to holders of their switch.

### Quadros

| Switch                  | Perfis             | G                 | M                 | C   | Allows                                                                                    | API                                                                                                           | Web                      |
| ----------------------- | ------------------ | ----------------- | ----------------- | --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `boards.create`         | Criar quadros      | ✓                 |                   |     | Make a board                                                                              | `boards.create`                                                                                               | hides Novo quadro        |
| `boards.edit_settings`  | Configurar quadros | os que administra | os que administra |     | Name, dates, sprint participants and capacity; open the board to teams and close it again | `boards.update`, `boards.addTeam`/`removeTeam`, `boards.setSprintParticipants`/`setSprintParticipantCapacity` | hides those sections     |
| `boards.edit_stages`    | Etapas             | os que administra | os que administra |     | Add, change, remove and move columns                                                      | `boards.createStage`/`updateStage`/`removeStage`                                                              | hides column settings    |
| `boards.manage_members` | Membros do quadro  | os que administra | os que administra |     | Add and remove board members. Making someone a board admin also needs being one there (the board admin rule below)                                             | `boards.addMember`/`removeMember`                                                                             | hides Acesso             |
| `boards.manage_rules`   | Regras do quadro   | os que administra | os que administra |     | Board automations, column rules, chain rules, copying rules                               | `boardAutomations.*`, `boards.*ColumnRule`, `boards.setChainRules`, `boards.copyAutomations`                  | hides or makes read-only |
| `boards.archive`        | Excluir quadros    |                   |                   |     | Delete an empty board                                                                     | `boards.delete`                                                                                               | hides Apagar             |

The four lines at "os que administra" work on the boards the person administers. At "todos" they
work on every board the person sees. Off, not even a board's admin has them.

**The board admin rule** (`assertMayMakeBoardAdmin`, `boards.ts`): being a board's admin is what "os
que administra" reaches, so Membros do quadro alone does not give it away. Who makes somebody an
admin of a board (`isAdmin` in `POST /boards/:id/members`) already administers that board (an
administrator administers them all), else 403 with `details.reason` `board_admin_only`: so nobody
makes themself one. And they have there every switch the new admin has at "os que administra", else
403 `administrator_only` naming it. Whoever creates a board is its first admin. Nothing changes the
`isAdmin` of someone already on the board: they are taken off and put back, by the same rule.

### Tarefas

| Switch                            | Perfis                                   | G     | M     | C   | Allows                                                                                                                                                                                                                                  | API                                               | Web                               |
| --------------------------------- | ---------------------------------------- | ----- | ----- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------- |
| `tasks.create`                    | Criar tarefas                            | ✓     | ✓     |     | New tasks, clones and follow-ups. A board rule that would create a task on another board asks it too (`mayCreateOn`)                                                                                                                    | `tasks.create`, `tasks.clone`, `followups.create` | hides Nova tarefa                 |
| `tasks.edit`                      | Editar tarefas                           | todas | todas |     | Every write on a task within reach: fields, tags, assignees, move, deliver, files, chain steps and switch, bulk. Posting a comment asks it on the task, a followed task counting as own; editing one's own comment asks it at any reach | `assertCanWriteTask` (`task-write-access.ts`)     | the task's and card's `canEdit`   |
| `tasks.assign`                    | Atribuir tarefas                         | todos | todos |     | Put people on a task, or take them off, wherever assignees are chosen, within reach. On an existing task it needs Editar tarefas on that task too                                                                                       | `assertMayAssign` (`tasks.ts`)                    | `assignable`, `canUnassign`       |
| `tasks.delete`                    | Excluir tarefas                          | todas | todas |     | Delete a task within reach, alone or in bulk (up to 500; Editar tarefas is not asked; tasks out of reach are refused one by one)                                                                                       | `tasks.delete`, `POST /tasks/bulk`                | the task's and card's `canDelete` |
| `tasks.reopen`                    | Reabrir entregues                        | ✓     | ✓     |     | Move a delivered task back; also needs being assigned to it (administrators need not)                                                                                                                                                   | `tasks.move`, `assertCanReopenTask`               | not checked: the 403 is shown     |
| `tasks.move_without_requirements` | Mover sem cumprir os requisitos          |       |       |     | Move past a column rule, confirmed and recorded                                                                                                                                                                                         | `tasks.move` with `overrideColumnRules`           | offered from the refusal          |

Editar and Excluir tarefas, and Atribuir tarefas, are "todas" and "todos" for Gestor and
Membro: nothing is narrowed until the company does it in Perfis.

Starting or pausing a timer asks for no switch of its own. The stage moves Play makes are
ordinary moves and ask what any move asks; Play's assigning of a task nobody has asks no Atribuir.

Rules that are not switches:

- **Access to a board is enough to act on it** (owner, 2026-12-11). Whoever sees a board moves its
  tasks, one of its people or not (a board open to one's team): what one may do there is decided by
  the switches above. "Mover em quadros dos quais não participa" used to ask for more and is gone.
  **Organizar coluna** asks Editar tarefas at "todas": the order and the "Automático" it saves
  are the whole board's, for everybody's cards.
- **Seguidores** read and comment, nothing else (`follower_only`), unless given **pode editar**
  by the task's creator, a board admin or a company administrator who still sees the board.
- **Compartilhar** and adding followers other than oneself are refused to guests (by role).
- Choosing a task number, deleting someone else's comment or file: administrators only.
- A person deletes or edits their own comments and files at any time.

### Tempo

| Switch              | Perfis              | G     | M   | C   | Allows                                                                                                                                                        | API                                                                | Web                                             |
| ------------------- | ------------------- | ----- | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| `time.adjust_own`   | Ajustar horas       | ✓     | ✓   |     | Add, change or remove hours on one's own day, any past day. Anyone else's hours are for administrators only (403 `administrator_only`), whatever the switches | `time.add`/`update`/`delete`                                       | Eu's Ajustar tabs; Salvar in the task's Ajustar |
| `time.justify_days` | Justificar dias     | ✓     | ✓   |     | Explain one's own day (Ajustar › Justificar o dia)                                                                                                            | `time.justifyDay`                                                  | Eu's Ajustar tabs                               |
| `time.see_others`   | Ver horas de outros | todas |     |     | Read another person's hours: the list, timesheets, reports and search totals. At "sua equipe" only the people of one's team (a bot has none)                  | `GET /time-entries`, `/reports/*` people and totals, search totals | not checked                                     |

### Pessoas

| Switch                   | Perfis            | G   | M   | C   | Allows                                                                                                                                               | API                                                                                   | Web                      |
| ------------------------ | ----------------- | --- | --- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------ |
| `people.invite`          | Convidar pessoas  |     |     |     | Create members and guests; another role also needs Vincular perfis, and stops at one's own switches. No reach: a new person cannot be put in the inviter's team without the team rule | `users.create`                                                                        | hides Adicionar          |
| `people.edit`            | Editar pessoas    |     |     |     | Name, e-mail, teams, and, within reach, a person's work schedule, time off and personal holidays. Horários e calendário also gives the last three    | `users.update`, `users.setWorkSchedule`, `users.*TimeOff`, `holidays.*`               | disables fields          |
| `people.deactivate`      | Desativar pessoas |     |     |     | Deactivate and reactivate anyone but oneself and the last administrator; delete the setup account                                                    | `users.update` `isActive`, `users.deleteSetupAccount`                                 | hides the toggle         |
| `people.bind_profiles`   | Vincular perfis   |     |     |     | Move other people (and new bots) to any profile within one's own switches and reaches (the ceiling), never Administrador                                                                                    | `permissionProfiles.bindPeople`, `users.update` `profileId`, `users.create`, `integrations.createBot` | hides the profile choice; disables the profiles beyond one's own |
| `people.manage_profiles` | Gerenciar perfis  |     |     |     | Create, edit and delete profiles, turning on only switches the person holds, each no further than their own reach; never their own profile           | `permissionProfiles.create`/`update`/`delete`                                         | read-only editor         |

Rules that are not switches: only an administrator creates an administrator, binds anyone to
Administrador or to a profile beyond their own switches (the ceiling), binds themself to any
profile, changes their own profile, sets someone else's password or ends their sessions. Nobody deactivates themself. **The company always keeps one
active, human Administrador**: deactivation, rebinding and deleting the setup account all stop at
the last one (bots and the setup account do not count).

### Cadastros

| Switch                         | Perfis                   | G   | M   | C   | Allows                                                                                                                             | API                                                                                                 | Web                         |
| ------------------------------ | ------------------------ | --- | --- | --- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
| `lists.task_types`             | Tipos de tarefa          |     |     |     | Create and edit task types                                                                                                         | `taskTypes.*`                                                                                       | tab                         |
| `lists.tags`                   | Tags                     |     |     |     | Create and edit tags (setting tags on a task is a task write)                                                                      | `tags.create`/`update`, `tasks.createTag`                                                           | tab; TagPicker hides Criar  |
| `lists.teams`                  | Equipes                  | ✓   |     |     | Create, edit, delete teams; team task types; add and remove members (adding has the team rule below)                               | `teams.*`                                                                                           | tab                         |
| `lists.clients_and_projects`   | Clientes e projetos      | ✓   |     |     | Clients and projects, including who may see a project                                                                              | `clients.*`, `projects.*`                                                                           | tabs, project Configurações |
| `lists.justification_reasons`  | Motivos de justificativa |     |     |     | Create, rename, archive, restore and order the reasons everyone picks from in Ajustar › Justificar o dia                           | `justificationReasons.create`/`update`/`reorder`; `GET /justification-reasons?includeArchived=true` | tab                         |
| `lists.schedules_and_calendar` | Horários e calendário    |     |     |     | The company's holidays. Also a person's work schedule, time off and personal holidays, as Editar pessoas reaching that person does | `holidays.*`, `users.setWorkSchedule`, `users.*TimeOff`                                             | the Feriados tab            |

**The team rule** (`assertMayPutInTeam`, `teams.ts`): putting someone in a team opens to them
every board and project the team opens, and puts their tasks, hours and account within reach of
whoever in the team holds a switch at "da equipe". So an administrator may put anybody anywhere;
nobody else puts themself in a team; anybody else needs to administer every board the team opens
and, if it opens any project, to hold Clientes e projetos. And whoever holds **any** switch at "da equipe" or "sua equipe"
puts nobody in a team they are in themself: 403 `team_widens_own_reach` (owner, 2026-12-10), since
that would widen their own reach. The same rule applies to teams chosen in Usuários, when inviting
or editing. Taking someone out of a team needs only Equipes, and so does renaming, archiving or
restoring one.

A switch at "sua equipe" grows with its holder's teams, whoever makes them grow. So, for everyone
but an administrator, **nobody brings a person within somebody's switch at "sua equipe" unless they
reach that person with that switch themself** (`team-reach.ts`). It is asked in the three places
where such a switch comes to reach somebody new:

- **Somebody joins a team.** The one adding them reaches them with every switch at "sua equipe" of
  the people in the team, and reaches the people in the team with every one of theirs. Otherwise
  403 `team_widens_others_reach`, with `details.permission`.
- **Somebody is given a profile** with such a switch: the one giving it reaches everybody in that
  person's teams with it. Otherwise 403 `administrator_only`, as in the ceiling.
- **Such a switch is turned on, or widened to the team, in a profile** people have: the same.

Only what is new counts: people who share a team already, and a switch the person has that far
already, widen nothing. A save in Usuários that changes the profile and the teams together counts
the teams the person ends up in, not those they leave. Deactivated people count like the others. A
Gestor, on the default profile, has Editar, Excluir and Atribuir tarefas and Ver horas de outros at "todas", so they still put
anybody in the team of someone who has those at "sua equipe"; for someone with Editar or Desativar
pessoas at "sua equipe", an administrator does it. A service token has no people or time switch, so
it puts nobody in the team of someone who has one at "sua equipe".

### Relatórios e integrações

| Switch                    | Perfis         | G   | M   | C   | Allows                                                                                                                                  | API                                     | Web               |
| ------------------------- | -------------- | --- | --- | --- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------- |
| `reports.company`         | Relatórios     | ✓   |     |     | Relatórios: hours, timesheet, exports                                                                                                   | `/reports/*` (403)                      | Empresa › Relatórios is there with this or Relatórios SQL |
| `reports.custom`          | Relatórios SQL |     |     |     | Write and run SQL over every `report_*` view: the whole company's data, out of anyone's visibility and any reach of Ver horas de outros | `/reports/custom*` (404 without)        | hidden            |
| `integrations.api_tokens` | Bots e tokens  |     |     |     | Bots: create, list, remove; their credentials once                                                                                      | `/integrations/bots*`                   | hidden section    |
| `integrations.webhooks`   | Webhooks       |     |     |     | Webhooks and their deliveries                                                                                                           | `/integrations/webhooks*` (404 without) | hidden section    |

### Administrators only, with no switch

| What                                                            | Where enforced                                                        | Answer to others           |
| --------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------- |
| Configurações › E-mail (SMTP)                                   | `canManageEmailSettings` (visibility) + `company.save_email_settings` | 404                        |
| Configurações › Backup (and the top bar's backup "!")           | `canManageBackups` (visibility) + `backups.*` commands; browser only  | 404 (403 for tokens, bots) |
| Configurações › Erros                                           | `errorRegistryScope` (visibility) + `error_groups.update_status`      | 404                        |
| Configurações › Importar (Runrun.it)                            | `routes/imports.ts`                                                   | 404                        |
| Service tokens; every token and session of the company          | `auth/tokens.ts`, `auth/sessions.ts`                                  | own only                   |
| Choosing a task number; deleting someone else's comment or file | `tasks.ts`, `comments.ts`, `attachments.ts`                           | 403 `administrator_only`   |
| Adding, changing or removing another person's hours             | `commands/time.ts` (`assertCanAdjust`)                                | 403 `administrator_only`   |

### Company settings

There are no company switches that turn features on or off: `companies` holds the name and time
zone only, set when the company is made. Bots and webhooks are gated by their own profile switches
(`integrations.*`); e-mail by administrators. The Runrun.it settings the owner showed (who creates
tags, boards, users; bulk actions; delete rights; time windows) are mostly profile switches here,
and the rest are among the proposals below.

### The read-only spreadsheet role

`rr_report_reader` (`packages/db/sql/report-reader.sql`) can `SELECT` only the 47 `report_*`
views, in read-only transactions with a connection limit. No view holds password or token
hashes, bot credentials, webhook URLs or secrets, or the SMTP password. It ignores visibility and
every reach by design: whoever has its password, or Relatórios SQL, reads the whole company.
Run `pnpm report-reader` after a migration that adds a view: until then the role has no access to
it.

## Are they working?

### What was checked

- **Every switch is enforced on the server, at every reach.** The permission matrix
  (`apps/api/src/routes/permission-matrix.test.ts`) has a row for each of the 30 switches: a
  profile with every switch but that one is refused (403 naming it, or 404 where the screen is
  hidden), and with it the same request goes through. It also has a row for each reach of the 11
  switches that have reaches, with a request inside the reach that goes through and one outside it
  that answers 403 with the permission and the reach, and the coverage test fails if a switch or
  a reach has no row. Board lines are also tried as a board admin and not. The ceiling of Vincular
  perfis has its own block: each way of giving a profile, with a switch missing, a reach too
  narrow, nothing beyond one's own, and as an administrator. Excluir tarefas at "todas" is tried
  with Editar tarefas narrower and off. It also covers
  followers, "pode editar", project changes, whose time one reads, and what only an administrator
  may do with every switch on.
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

### Fixed

Each has a test that failed before the fix.

| Gap                                                                                                                                                                                                                                                                  | Fix                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Justificar dias did nothing.** Saving a day's justification checked Ajustar horas, so switching Justificar dias off changed nothing.                                                                                                                               | The command checks `time.justify_days`. Built-in profiles grant both, so nobody on them notices.                                                                                                                                      |
| **The setup account counted as the administrator who remains.** The company's only real Administrador could be deactivated or moved to another profile while the installer's `admin` existed, leaving only `admin` (with its installer password) to run the company. | The last-administrator guard leaves out the setup account, as it leaves out bots.                                                                                                                                                     |
| **A live clone named a source task out of sight.** `task.cloned` carries the number of the task it was cloned from; the Registro hid it from readers who do not see that task, the live message did not.                                                             | The relay sends the number only to who sees the source task, as it already did for a pause by a switch (`realtime/named-task.ts`).                                                                                                    |
| **Time could be logged for a bot, or for someone out of sight.** Ajustar with another person's id took any user of the company.                                                                                                                                      | Bots are never found for time, and the person must be visible to the actor.                                                                                                                                                           |
| **Switches reached too far, with no way to narrow them:** deleting, editing or assigning anyone's task, and reading anyone's hours.                                                                                                                                  | Reaches (see above): each of those lines says how far it goes, on the server first.                                                                                                                                                   |
| **Switches that did nothing.** Horários e calendário, Motivos de justificativa and company automation rules.                                                                                                                                                         | Horários e calendário owns the company's holidays and, with Editar pessoas, a person's calendar and schedule. Motivos de justificativa has its own list and tab. Company automation rules are gone: there was no feature behind them. |
| **The web showed what the server refused:** Eu's Ajustar and Justificar to everyone, bulk actions without a task switch, the drag handle of a card one may not edit, the people one may not assign.                                                                  | Each follows the switch or the server's `canEdit`, `canDelete`, `canUnassign` and `assignable`.                                                                                                                                       |
| **Vincular perfis had no ceiling.** Two people with it could each move the other to a profile with every switch but Administrador's own rules, and someone with Bots e tokens too could make a bot on a richer profile and take its credentials. | The ceiling of Gerenciar perfis, on every way of giving a profile (2026-12-11). Someone with only Vincular perfis no longer gives Gestor or Membro. |
| **"Sua equipe" could be widened by the person it limits.** The team rule looked only at whether the one adding was in the team: a second account of one's own, or a willing colleague, could end up with the whole company in "sua equipe". | Nobody brings a person within somebody's switch at "sua equipe" beyond their own reach with it, by a team or by a profile (2026-12-11, the team rule above). |
| **"Os que administra" could be turned into every board.** With Membros do quadro at "todos" a person added themself, or anybody, as a board's admin. | The board admin rule above (2026-12-11). |
| **Excluir tarefas stopped where Editar tarefas did.** The command asked Editar of the task first, while the screens offered Excluir; bulk asked Editar too. | Deleting asks only Excluir tarefas, and that the person sees the task's board (2026-12-11). |
| **Editar tarefas at "as próprias" set the whole board's order,** and saving a chain without a step took off the person planned for it without Atribuir tarefas. | Organizar coluna asks Editar at "todas"; removing a step, the task's own or a board rule's, asks Atribuir for its person (2026-12-11). |

### Still open: needs a decision, not a bug fix

- **The web shows some actions the server refuses** (the server is safe; the person sees a
  refusal): the comment box, to people whose Editar tarefas is off or does not reach the task;
  moving onto a board one is not a member of; reopening a task. The web does not look at those
  switches.
- **Play makes a task nobody has one's own.** It assigns whoever starts the timer, which the owner
  approved as outside Atribuir tarefas (2026-12-10). For someone with Editar or Excluir tarefas at
  "as próprias" it also opens both on that task. Only where the task may stay in its column: the
  move Play makes into the working column asks Editar first. Closing it means refusing Play on an
  unassigned task one may not edit.
- **Changing a task's type may take off a planned person.** A chain that is still the board's rule
  for the old type is set again for the new one, without the people planned for its steps, and
  Atribuir tarefas is not asked. Choosing another board in "Vai para" is the same for the steps a
  board rule will create: those the new board's chain does not have are not created, nor their
  people assigned.
- **`board.deleted` can be picked for a webhook but is never delivered.** The board is gone when
  the body is built, so the delivery is skipped as `not_visible`.
- **Live catalogue events reach everyone.** `user.*`, `team.*` and `permission_profile.*` go to
  every connection, guests included, with no payload: a guest learns that someone's id changed.
  Low.
- **Custom reports read every company.** The `report_*` views are not filtered by company. An
  installation has one company today, so nothing leaks now; it would matter if one ever held two.

### Decisions

- **2026-12-10, owner: hours need no switch beyond Ver horas de outros.** Hours on tasks (a task's
  time and its people's totals), boards, capacity, the Registro, with each entry's note, and the
  summaries need no switch of their own: whoever sees the task sees them. **Ver horas de outros**
  guards the hours list (`GET /time-entries` of another person), timesheets, reports and the totals
  of search.
- **2026-12-10, owner: only administrators add people to one's own team.** For whoever holds a
  switch at "da equipe" or "sua equipe" (the team rule above). Profiles with no switch there keep
  managing teams as before.
- **2026-12-10, owner: no switch for bulk actions.** A bulk action follows the permission and the
  reach of the single action, one task at a time.
- **2026-12-10, owner: others' hours are for administrators.** Ajustar horas is only for one's own
  hours.

### The activity log

Configurações › Log de atividades reads the company's whole history, boards out of anyone's sight
included, so it is gated like Erros and E-mail: administrators only (`canSeeActivityLog`, 404 to
everyone else). If the owner wants to delegate it, it needs a switch of its own in Relatórios e
integrações whose hint says it shows the whole company, as Relatórios SQL does; no existing
switch fits.

## Proposed nested limits

Ranked by risk: what a wrong or careless holder could do today, and how many people hold it by
default. Effort: **S** a day or less, **M** a few days, **L** a week or more. Each new switch
ships with its default per built-in profile and a migration, so nobody gains or loses anything
until the owner chooses. The numbers are kept as other notes may point to them; the ones that were
built or settled (P1, P4, P6, P7, P11, P12) are gone, and P3 and P5 keep what is still open.

### High

**P2. Only administrators change administrators.** _Why:_ anyone with Desativar pessoas (at a
reach that includes them) can deactivate every administrator but the last, and anyone with
Vincular perfis can move them to another profile. _Limit:_ deactivating, reactivating or
rebinding someone on Administrador needs an administrator, as making one already does. _Build:_ S:
`assertAdministrator` in `users.update` and `bindPeople` when the person is on Administrador.

**P3. Deleting a task erases colleagues' hours.** _Why:_ deleting a task cascades its time entries
(`ON DELETE CASCADE`), so it also erases colleagues' logged hours from timesheets, besides comments
and files. Excluir tarefas now has a reach, but a task one may delete may still carry other
people's hours. _Limit:_ a task with other people's hours needs an administrator, or a switch for
it. _Build:_ M: the check in `task-delete.ts` (the bulk path reuses it), matrix rows, the web's
Excluir.

### Medium

**P5. A window for time adjustments.** _Why:_ Ajustar horas reaches any past day, so a closed
month's timesheet can change after it was sent. _Limit:_ a company setting "ajustes até N dias
úteis atrás" (Runrun.it's "limit hour adjustments"), administrators exempt. _Build:_ M: a company
settings row (none exists yet: `companies` has name and time zone only), a working-day count from
the company calendar and holidays, the check in `assertCanAdjust`.

**P8. Taking people out of teams follows the team rule.** _Why:_ adding someone to a team needs
administering what it opens, but taking them out needs only Equipes, and closes those boards and
projects to them. _Limit:_ the same rule for removing as for adding. _Build:_ S.

**P9. Project visibility.** _Why:_ Clientes e projetos lets its holder hide any project from
everyone else, or open a restricted one to the whole company. _Limit:_ restricting or opening a
project needs an administrator or being one of its chosen people; or projects get admins, like
boards. _Build:_ S for the first, L for project admins.

**P10. A window for editing comments and files.** _Why:_ authors edit or delete their comments
and files at any time, so a past discussion can be rewritten (the history keeps the change).
Runrun.it offers "any time" or a window, 15 minutes by default, up to 24 hours. _Limit:_ a
company setting with those choices; administrators exempt. _Build:_ M (needs the company
settings row of P5).

### Low

**P13. A password policy.** Runrun.it's "expire every 90 days, no reuse of the last 5". _Build:_
M: password history table, expiry at login, a company setting. Modern guidance (NIST 800-63B)
advises against forced expiry; a minimum length and a breached-password check give more.

**P14. Team leaders.** Teams have an `isManager` flag that grants nothing. Runrun.it lets team
leaders manage clients, projects and task types, and create users. If wanted, a profile could
grant a switch "only for my teams" instead of company-wide; the reach "sua equipe" already says
who a team is made of. _Build:_ L.

Runrun.it settings with nothing to build: who creates tags (Tags), who creates boards (Criar
quadros), who creates users (Convidar pessoas) and sharing with external people (Compartilhar,
refused to guests) are already switches or rules. Photos are always the person's own to change;
a switch for that is possible but low value. Auto-delivery of a parent task, forms-only task
creation, moving dependents' due dates, Smart Time Tracking, delivery reminders and locking
access until hours are justified are features, not permissions, and are left out here.
