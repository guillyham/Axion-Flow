# Features in detail

What Axion Flow does, screen by screen, with the rules behind each feature. The UI is in
Portuguese (pt-BR) today, so screen and button names are given as they appear.

- [Boards, columns and sprints](#boards-columns-and-sprints)
- [Sprint capacity](#sprint-capacity)
- [Tasks and chained follow-ups](#tasks-and-chained-follow-ups)
- [Time tracking, schedules and holidays](#time-tracking-schedules-and-holidays)
- [Column rules](#column-rules)
- [Personal automations](#personal-automations)
- [Cross-board rules and Planejamento](#cross-board-rules-and-planejamento)
- [Reopening finished tasks](#reopening-finished-tasks)
- [Permission profiles and administrators](#permission-profiles-and-administrators)
- [Task lists, filters and export](#task-lists-filters-and-export)
- [Reports](#reports)
- [Attachments and upload limits](#attachments-and-upload-limits)
- [Teams and who may join them](#teams-and-who-may-join-them)
- [Tarefas recentes](#tarefas-recentes)
- [Live updates](#live-updates)
- [Closing windows with a click outside](#closing-windows-with-a-click-outside)
- [Importing from another system](#importing-from-another-system)

## Boards, columns and sprints

A board is a set of columns (stages). Each column has a time behaviour, chosen when it is created:
it does not count time (a Backlog), counts time (Trabalhando, Revisão), pauses it, or marks the
task as delivered; a delivered column can also be marked aborted ("Abortada": closed, but the work
was dropped). Tasks move between any two columns by drag or from the card menu, and every move is
recorded. A card is dragged only by someone who may edit that task: for anyone else it is not
picked up, and the other cards can still be dropped around it. Play on a task moves it to the
board's first counting column and starts its timer.

A board can be a **sprint**, with start and end dates. **Gráficos do sprint** draws burndown,
burnup, scope churn, cumulative flow and cycle time, all computed from the permanent event
history. Sprint boards are listed newest first.

## Sprint capacity

Boards opt into sprint capacity in the board's **Configurações › Geral**. The **Capacidade** tool
shows the participant pool, estimates, unestimated tasks and individual allocation. Participants
are chosen explicitly in **Capacidade › Editar participantes**. **Equipes › DISP.** shows free
hours across running visible sprints and opens task suggestions. Team specialities are configured
in **Configurações › Equipes › Tipos de tarefa da equipe**. The Capacidade bar shows one share per
task type in the type's own colour, with a small table that sums each type once. Types marked
Teste in **Configurações › Tipos** are summed apart, never taken from the sprint's hours; so is
everyone whose **Conta na capacidade do sprint** switch is off in Participantes do sprint: they
stay in the sprint, but their hours and work are listed À parte.

Schedules, holidays and time off reduce capacity; several assignees each use the full estimate.
Overbooking warns without blocking. Hours that a cross-board rule will create (see
[Planejamento](#cross-board-rules-and-planejamento)) count as planned work. Existing boards stay
non-sprint until enabled.

## Tasks and chained follow-ups

Tasks have comments, attachments, followers, tags, priorities, estimates, links to other tasks
and a full history (**Registro**). **Criar a partir desta** (in the task's ⋯ menu) copies a task:
the form opens with its title, description, people, type, project and tags (archived tags stay
behind, since no task may be given one anew). Cloning one is in the API only
(`POST /api/v1/tasks/{number}/clone`, where `copy` picks the assignees, files, description,
follow-ups and tags). **Compartilhar tarefa**,
in the same menu, sends it with an optional note to other people in the company: it opens in a
tab of theirs that glows until they look at it, and their bell says who shared it. Someone who
cannot see the task becomes a follower, after the sender confirms.

A task can carry an ordered list of **follow-up tasks**, for example implementação → revisão →
teste. A board's rule per task type defines the chain (**Configurações do quadro › Automações ›
Tarefas seguintes**), and every task of that type there follows it; **Seguir a automação** in Nova
tarefa starts on and can be turned off for one task. When a task is delivered and its chain has a next
step, the person who delivered it is asked "Criar a próxima tarefa?"; nothing is created without
that choice. The next task's title is `[TAG] <main task number> - <main task title>`. The tag is
the step type's Sigla (**Configurações › Tipos**); a type without one is tagged `[REVISÃO]` or
`[TESTE]` when its Tipo de trabalho is Revisão or Teste, and by its name in capitals otherwise
(imported types come without a Sigla). Its description and tags are the main task's as they
stand at that moment, inline images included (archived tags stay behind). Delivering the main task
again after it was reopened starts a new round of the same steps. A next task created
by hand before the delivery (**Criar** in Tarefas encadeadas) is not asked for again. On a
follow-up, a comment can be copied to the main task with its attachments. Tasks imported from
Runrun.it come without a chain; a command connects the imported reviews of a board's Backlog to
their main task ([self-hosting.md](self-hosting.md#repairs-after-an-update)).

#### When a board's rule changes

Creating, changing, deleting or copying a Tarefas seguintes rule also reaches the tasks the board
already has (owner decision, 2026-12-11), as Criar em outro quadro does. Salvar says how many change
("Regra salva: 12 tarefas mudam com ela"); the worker then updates them one by one, in the
background.

- **Which tasks:** the open ones of that type on that board, and the delivered ones whose latest
  round still has an open follow-up. Other finished tasks stay as they are. A reopened task follows
  the rule as it is then, and its earlier rounds do not change.
- **What changes:** only steps whose task does not exist yet. A created one is never deleted or
  created twice, and nothing is created without someone choosing it.
- **What stays:** a task whose steps were changed in its Tarefas encadeadas keeps its own list (the
  rule's list again makes it follow the rule again), and so does one created with **Seguir a
  automação** off. On the others, a step keeps the person, title, hours and Contínua set on the task,
  even one the rule no longer has. A task with Tarefas encadeadas switched off stays off.
- **A task that changes type** follows the rule of its new type. One moved to another board follows
  that board's rule when it has one for the type; otherwise its steps go with it.
- The task's Registro names who saved the rule and lists its steps now.

### Projeto obrigatório

Every task belongs to a project (owner decision, 2026-12-04), wherever it is created:

- **Nova tarefa**: the project field starts empty, orange and dashed ("Escolha o projeto"). **Criar
  tarefa** and Ctrl+Enter refuse to create the task until a project is picked and say so under
  the field ("Escolha o projeto da tarefa para criá-la."). There is no "Sem projeto" choice and no ×
  to clear it. **Criar e começar outra** keeps the project for the next task.
- **The task screen** and the bulk **Projeto** action move a task to another project; neither
  offers "Sem projeto".
- **The API**: `POST /api/v1/tasks` needs `projectId`; `PATCH /api/v1/tasks/:number` with
  `projectId: null` and the bulk `setProject` with `projectId: null` are refused. Each answers 400
  `validation` on `projectId`, "Every task belongs to a project".
- **Tasks made from another task take its project**: a follow-up takes its main task's, a task
  created by **Criar em outro quadro** takes its source task's unless the source chose another in
  its "Projeto" (see Cross-board rules below), and a clone (API) keeps the original's. **Criar a partir desta** opens the form with the task's project, which the person may
  change.
- **When that task has no project** (saved before this rule, or imported), the follow-up, the
  automation's task or the clone is still created, without a project, like the task it comes
  from. A follow-up the person asked for that never appears, or an automation that quietly stopped
  on older tasks, would surprise more than a task that keeps its source's "no project"; anyone can
  give it one from the task screen.
- **Personal automations** never create tasks or change a task's project, so nothing changes for
  them.
- **The Runrun.it importer** is the one exception: imports are history, so a task Runrun.it had
  without a project is imported without one.

Tasks saved without a project before 2026-12-04 or by the importer stay as they are: nothing
rewrites them, their other fields can still be changed, the task screen reads "Sem projeto" until
someone picks one, and reports show their project empty.

## Time tracking, schedules and holidays

People press play on a task; a person has only one task counting at a time, and starting another
pauses the first in the same instant (the database enforces it, so two tabs cannot break it) and
moves it to its board's paused column. Pausing alone leaves the task in its column; the next play on
another task moves it to the paused column then, unless a colleague's timer runs on it or someone
dragged it back on purpose.
Running timers count only the seconds inside the person's work schedule: play before the shift,
lunch and the time after the shift add no timer seconds, though the play itself is recorded.
Time added by hand (a day, a duration and a note) counts in full on top of the timers, and each
day can carry a written justification: one of the company's reasons (**Configurações › Motivos de
justificativa**, kept by whoever has that permission), "Outro" or just the details. A saved
justification keeps the reason's text, so renaming or archiving a reason changes no past day. Days
are counted in the company's time zone.

Company settings include shared holidays, and each person's editor has individual holidays and
time off. Both calendars reduce expected hours and stop timer counting on those dates; finished
time records stay unchanged. **Configurações › Feriados** and individual calendars have
month/year navigation. Choose a state and search for a city to preview local dates, then
**Adicionar selecionados** saves the reviewed year without duplicating dates. Optional dates
start unchecked; imported dates apply only to that year, while manual dates may repeat every
year.

National holidays are calculated locally. City search uses IBGE, and local holiday lookup uses
the public [NiceATC endpoint](https://feriados.niceatc.api.br/). These server-side requests need
outbound HTTPS, have an 8-second timeout, a 1 MB response cap and six-hour caches. Municipal
coverage varies: the UI shows the source and warns when no municipal dates were returned. A
failed lookup leaves saved holidays and manual editing available.

## Column rules

A board's **Automações › Regras de colunas** say what a task needs before it enters a column:
an attachment with one of some extensions ("Entregue exige anexo .sql"), or literal text in the
visible description (case-insensitive), optionally only for some task types. People with the
permission "Mover tarefas sem cumprir os requisitos" may move anyway, and that is recorded. The
board's blocked counter counts open tasks missing an applicable requirement, once per task;
finished tasks are left out. Edits, files and rule changes refresh the counter live.

## Personal automations

**Eu › Automações** holds each person's own rules, built in three steps:

- **Quando**: play, pause, task created, assigned to me, entered a column, delivered, aborted,
  reopened, mentioned, comment; by me, by others or by anyone.
- **Se**: board, project, type, column, tag, urgency, assignee, open/finished.
- **Então**: tags, move, assign/unassign, follow, urgency, due date, comment, notify me,
  play/pause my timer.

The worker runs them after the event commits, as their owner, through the app's own commands, so
permissions, visibility and column rules apply. Someone else's action reaches a rule only on
tasks the owner is assigned to, created or follows. Changes a rule makes never start rules, each
rule runs once per event, and **Simular** tries a rule on a task without changing it. The API is
`/api/v1/me/automations`.

## Cross-board rules and Planejamento

**Configurações do quadro › Automações › Criar em outro quadro** holds a board's rules that create
a task on another board when a task enters one of its columns (optionally only for one type):
either on the current sprint of a family of boards (the sprint whose dates include the delivery
day, else the highest-numbered one) or always on one board. The created task keeps the source's
title and description (its inline images become the new task's own files, so people who see only
the target board can open them; one whose file was deleted is left out) and its tags (archived
ones stay behind), has nobody assigned,
links back ("Criada a partir de") and gets the target board's follow-up chain.

When a person moves the task into the rule's column (Entregar, the board, Eu, the selection bar),
the rule asks that person first (owner, 2026-12-10): "Criar as tarefas em Sprint 161?", naming the
task it creates and the steps that follow. **Criar** runs the rule, as the person who last saved
it; **Agora não** leaves it waiting, and the task's Tarefas encadeadas say so with a Criar for
whoever may edit the task, until someone says it or the task leaves the column. A rule that would
create nothing (no board today, "não criar" with hours missing) asks nothing: it is logged and
the mover told, as before. Tasks created in the column, and moves another rule made, still run the
rule by themselves. A main task can switch its Tarefas encadeadas off, and then its rule creates
nothing from it.

Its estimate, and each follow-up's, come from the source task's **Planejamento**: the hours
agreed per type, shown on the task panel only where a rule applies. Planejamento's "Vai para" lets
one task go to another board than the rule's; the rule's target stays the default. Beside it,
"Projeto" (owner request 2026-12-06) lets the task put the created task in another project than
its own, for example a specification in project "123" whose Dev work belongs to "web build 01". It
starts at the task's own project and lists the projects the task screen's Projeto picker offers,
under their client, without "Sem projeto". The created task's follow-ups (Revisão, Teste) copy
their main task's project, so they follow the choice. Whoever may edit the task may change both;
anyone else reads them as text ("Vai para o projeto web build 01, escolhido nesta tarefa"). Each
change goes to the Registro. The rule runs as its saver, so a project chosen that the saver cannot
see makes the run create nothing and warn, as a board they may not create on does ("quem a salvou
não pode criar tarefas lá"). Once the rule
has created the task, those fields become a record of where it went ("Foi para o projeto web build
01"), in which project and with what estimate, and changing them answers 409. A missing estimate
either creates anyway and warns, or creates nothing and warns.

The worker runs each rule as the person who last saved it; a rule never runs for an event it
caused, and a chain of rules stops at 3. The API is `/api/v1/boards/:id/automations`,
`/api/v1/board-automations/:id`, `/api/v1/tasks/:number/planning`, `…/planned-estimates/:typeId`
`…/planned-targets/:automationId` and `…/planned-projects/:automationId`. The design is in
[cross-board-chain.md](design/automations/cross-board-chain.md).

## Reopening finished tasks

Only assigned people with the reopening permission and company administrators may reopen finished
tasks. A locked board (including one locked by its team) requires choosing an open destination
board. Delivered and aborted tasks keep their recorded clocks, without play controls.
Their title cannot be edited until they are reopened, but it can be selected with the mouse and
copied like any text; a click on it still shows a long title in full.

## Permission profiles and administrators

Each person has one permission profile (Configurações › Perfis), which decides what they may do.
Some of its lines also say **how far** they reach: Editar tarefas and Excluir tarefas, "as
próprias", "da equipe" or "todas"; Atribuir tarefas, "só a si", "sua equipe" or "todos"; Ver horas
de outros, Editar pessoas and Desativar pessoas, "sua equipe" or "todas"; the board lines
(Configurar quadros, Etapas, Membros do quadro, Regras do quadro, Excluir quadros), "os que
administra" or "todos". "Da equipe" and "sua equipe" mean the people who share a team with the
person, and the person themself; someone in no team reaches only themself. A task is "própria"
when the person created it or is assigned to it. Being a board's admin gives nothing by itself: the
profile's line at "os que administra" does, and a company may turn it off. Gestor and Membro start
with the task lines at "todas" and "todos" and the board lines at "os que administra": what they
could do before reaches. Nothing is narrowed until someone does it.

A company administrator is a person on the built-in Administrador (P.O.) profile: moving someone
to another profile takes away everything only administrators see and do, such as every board,
E-mail, Importar, Erros and Log de atividades, on their very next request. The person's role (Administrador, Gestor, Membro,
Convidado) follows the profile: Administrador only on that profile, a built-in profile's own role,
and on a profile the company made, the role they had, with Membro for a former Administrador.

The people switches can be given to anyone, and none of them leads to Administrador:

- **Convidar pessoas** alone invites members and guests; another role needs **Vincular perfis**
  too, and only an administrator creates an administrator.
- **Vincular perfis** binds other people, and new bots, to the profiles that hold nothing beyond the
  person's own: no switch they lack, none that reaches further than theirs. The pickers show the
  other profiles disabled, with the reason. Binding anyone to one of those or to Administrador, or
  oneself to any profile, is for administrators.
- **Gerenciar perfis** turns on only switches the person holds, and never changes their own
  profile. Anything more is for administrators.

[permissions.md](permissions.md) lists every switch and rule, who has it by default and where it
is enforced.

Task sidebars use `GET /api/v1/tasks/filter-options` to offer values from the current visible
task scope across all pages. **Eu** scopes by person, relation and situation; project pages and
boards keep their fixed scope. Other selected fields narrow the options, while each field keeps
its own alternatives for multiple selection. Choices refresh live on task and catalogue changes.

In a project's **Tarefas** tab, select rows or export all matching tasks to XLSX with the seven
displayed columns. Current filters and ordering apply to either export.

**Buscar em tudo** searches tasks by number, words and, with pgvector, meaning; see
[history-search.md](history-search.md).

## Log de atividades

Configurações › Log de atividades shows administrators what was done to the company, like
Runrun.it's log: who (a person, a bot, an integration's token or Sistema), when in the company's
time zone, the Ação and a sentence such as `Criou a etapa "Aguardando Estimativa" no quadro
"Especificação"` or `A tarefa "#64246 - título" foi apagada.`, by name even when the thing is gone.
It lists administrative and destructive actions (people, profiles, teams, deleted tasks, boards,
stages, rules, company lists, settings, integrations and custom reports), never the daily work on
tasks, which stays in each task's Registro, nor what a Runrun.it import wrote. It reads the permanent
history, 25 a page, newest first, with filters by person, Ação and period. The list of events it
shows is `packages/shared/src/activity-log.ts`; spreadsheets read it as `report_activity_log`
([database.md](database.md)).

## Reports

**Empresa › Relatórios** has time reports (**Timesheet Por Cliente**, **Horas por projeto**) with
filters by client, project, tags, team, person and date range; see [reports.md](reports.md). The
timesheet can list each task once with its hours summed (**Agrupar tarefas**, off by default). For
anything else, people build their own spreadsheets from the `report_*` views; see
[database.md](database.md).

## Attachments and upload limits

Each file is limited to 10 MB for images, 5 MB for text and data files (including TXT, CSV, JSON,
XML and SQL), or 25 MB for other files (including documents, archives, audio and video). The
filename extension and the MIME type both apply; a disagreement uses the smaller limit. The
browser checks before uploading, and the API enforces the limit while streaming and removes
partial files on rejection. Profile photos have their own 5 MB limit. Here MB means
1024 × 1024 bytes.

Two more limits keep one account from filling the server's disk. One person may upload 60 files
an hour (`RR_UPLOADS_PER_HOUR`); past that the upload answers `429 rate_limited` and the screen
says to wait. The company's attachments may take 20 GB in all (`RR_UPLOADS_COMPANY_MAX_MB`, in MB;
`0` for no limit); a file that would go over is refused with `413 upload_quota_exceeded` and not
kept. Copies of one file (a comment copied to the main task, a cloned task) count once.

A project's **Anexos** tab downloads its files as one .zip (`GET /api/v1/projects/:id/attachments/zip`,
a read like a single file's download, so read-only bots may use it too). With no row checked,
**Baixar todos (.zip)** takes every file that matches the search, not only the page shown. **Tipo**
lists the project's file types with how many files each has (`.sql 21`); with one or more chosen,
the list and **Baixar N (.zip)** keep only those (`extensions=sql,png` in the API). With rows checked, **Baixar N (.zip)** takes those (at most 200 per download). Files the person cannot
see are left out, never refused. The archive is written while it downloads and is named after the
project and the day (`Anexos - <projeto> - <data>.zip`). Inside it, names hold no folders or
characters Windows refuses, and a repeated name is numbered (`relatorio.pdf`,
`relatorio (2).pdf`). One .zip holds at most 1000 files and 1 GB before compression; past that
the answer is `413 zip_too_large`, and the screen asks for fewer files.

## Teams and who may join them

A team opens its boards (Quadros › ⋯ › Configurações › Geral › Acesso) and its chosen projects
("Apenas pessoas selecionadas", in the project's Configurações) to everyone in it. So putting a
person in a team, from **Configurações › Equipes** (needs the **Equipes** switch) or from a
person's teams in **Configurações › Usuários** (needs **Editar pessoas**), decides who sees those
boards and projects, and the switch alone is not enough:

- An **Administrador** may put anybody in any team, themself included.
- Nobody else may put themself in a team: `403 cannot_add_self_to_team`.
- Anybody else may put a person in a team only when they are a board admin of every board the
  team opens and, if the team opens any project, may manage projects (the **Clientes e
  projetos** switch: projects have no admins of their own, and whoever manages them chooses who
  sees each one). Otherwise `403 team_opens_unadministered_work`.
- Whoever has any permission at "da equipe" or "sua equipe" puts nobody in a team they are in
  themself, since that would widen what they reach: `403 team_widens_own_reach`. An administrator
  does it.
- Nobody else lets somebody in the team act, through a permission at "da equipe" or "sua equipe", on
  people they may not act on themself: `403 team_widens_others_reach`. The details are in
  [permissions.md](permissions.md#cadastros) (the team rule).

The screen says why in each case; a team the person cannot see at all is a 404. Taking people
off a team is not limited this way. Opening a board to a team stays with the board's admins (or
the **Editar configurações do quadro** switch), on a board they already see.

## Screens in tabs

With **Abrir telas em abas** on (Meu perfil › Preferências; off until the person turns it on),
every screen the person opens gets a tab on the strip, after the board tab and before the task
tabs: Quadros, Equipes, a person, Eu, Projetos and a project, Tarefas, Clientes and a client,
Relatórios and each report, and the API's wiki, one tab per page, in the order opened, at most 30.
The board keeps its one tab and switcher; Configurações, Meu perfil and the board's settings stay
windows over the screen. A tab shows the screen's name, or the person's, project's, client's or
report's, and goes back to the screen with the filters it had in this browser tab (only the list
of open screens is saved on the server, with the person's preferences, so changing a filter
saves nothing). The top bar's sections go to their tab the same way. The × and the middle-click
choice close a tab; closing the one shown goes to its neighbour, else the board. A screen the app
opens by itself (the landing after signing in, where closing a task goes) gets no tab, so a tab
the person closed stays closed. A tab of something deleted or no longer visible hides; report
tabs show only while the person may open Relatórios. Turning the switch off closes the screen
tabs and keeps the task tabs.

## Tarefas recentes

The clock in the top bar, after the bell and the gear, opens **Tarefas recentes**: the last 30
tasks the person opened, newest first, each once, as Runrun.it's "Atividades recentes" did. Each
entry shows the task's number, its title as it is today, its board and stage, when it was opened,
and its type's colour as a bar on the left; a delivered task is dimmed. The panel is five entries
high and the rest scroll. A click opens the task as
every task link does, so **Abrir tarefas em** applies and a task open already is not opened twice.
↑ and ↓ walk the entries and Esc closes the panel. **Limpar tudo** empties the list.

- What counts as opening: the task's page or tab once it is on screen, the task window over a
  view, and a mini window when the person opens it. Hovering, the search's results, a tab added by
  "Continuar aqui" that was not looked at, a browser tab opened in the background (until it is
  looked at) and the mini windows a reload brings back do not count. Opening a task again moves it
  back to the top.
- Each person's own, kept on the server so it follows them to any computer. Nobody else reads it,
  administrators included; it has no report view.
- A task the person can no longer see, or that was deleted, leaves the list without its title
  ever being sent; it comes back if access does.
- The list is read only when the panel opens, fresh each time.
- Recording never slows down or fails the opening of a task, writes no history (`events`) row and
  sends no live update: it is bookkeeping about one person, like the error registry
  (`apps/api/src/recent-tasks/recent-tasks.ts` says why). Table: `recent_tasks`
  ([database.md](database.md)).

The theme button and **?** (keyboard shortcuts) are at the right end of the account menu's first
row, beside the person's name. The theme changes with the menu still open; **?** closes the menu
and opens the shortcuts, which the ? key still opens from anywhere.

## Live updates

Every screen shows current data without a reload, whoever made the change: the API sends events
to open browsers over a WebSocket (`/api/v1/live`), and every reload still applies the same
visibility rules. How it works, and which events refresh which screens:
[live-updates.md](live-updates.md).

## Closing windows with a click outside

**Meu perfil › Preferências › Fechar janelas ao clicar fora** is each person's own choice, off until
they turn it on, and follows them to any browser. With it on, a click on the dimmed area around a
window (a modal) does what its × or Esc does; a question such as "Criar a próxima tarefa?" takes
it as Esc, never as a yes.

- The click must start and end on the dimmed area: selecting text and letting go outside, a right
  click, or a click on a list or calendar drawn outside the window closes nothing.
- With a list open, the first click closes only the list. With windows stacked, each click closes
  the top one.
- A window holding typed text that is not saved stays open (Configurações do quadro asks, as its ×
  does), and so do a new task or Meu perfil with anything changed, and a comment with files
  attached. In the other windows a choice alone, such as a date or an item of a list, does not
  hold the window open.
- The expanded description editor collapses, as Recolher does. Mini windows and the history
  assistant dim nothing and do not change. The panel **Personalizar cards** closes on a click
  outside for everybody, as it always did.

For developers: every modal opens through `useModal` (`apps/web/src/components/useModal.ts`),
which does all of this. A form whose text fields do not tell whether something is unsaved says it
with `data-unsaved` (`unsavedText.ts`).

## Importing from another system

**Configurações › Importar** (administrators only) brings a company's data over from another
system. It lists the systems it reads; **Runrun.it** is the only one today, and each opens in
place of the list, with **← Importar** to go back. See
[importing-from-runrunit.md](importing-from-runrunit.md).

- **App Key** and **Token do usuário** are a Runrun.it administrator's. They go with **Importar**
  only and stay in the server's memory for that run: never saved, logged or shown again, so no
  `RR_SECRETS_KEY` is needed. Importar first checks them with one small request and says plainly
  when Runrun.it refuses them.
- **O que importar** has a switch per stage, in five groups (Pessoas, Clientes e projetos,
  Quadros, Tarefas, Arquivos), all on at first. A stage needs others first (a team needs its people; a task
  its people, project, type and board; descriptions, comments and files their tasks): switching it on
  switches those on too and says so, unless an earlier run imported them, and a needed stage
  cannot be switched off. Each switch shows how many records earlier runs brought in.
- **Quadros**: all, or only some, named as `--boards` takes them (a name, a Runrun.it number, or a
  range such as `Sprint 150..161`). **Buscar tudo de novo no Runrun.it** is `--refresh`.
- **Senha inicial** (optional, with Pessoas on): given to every imported person without a password,
  who must change it at the first sign-in; people with a password keep theirs. It is held for the
  run only, like the credentials, and each one given is recorded as a password reset by the
  administrator. The finished run says how many people got it.
- The form fills the left; on the right, in view while the form scrolls, **Importar agora** (what
  the run will bring, Buscar tudo de novo, Importar) and the run going now or the last one. On a
  narrow window it is one column: the run above the form, Importar below.
  What each part is for is behind its **?**, as in the other Configurações sections.
- One import runs at a time on the server, in the API process. While it runs the panel shows the
  stage, the tasks done of the task-by-task stages, the requests made and the most time left (from
  the half second between requests), with **Parar**. A 429 from Runrun.it stops it and says that
  importing again continues where it stopped; so do Parar and a server restart (the credentials
  are typed again then). A finished run shows a summary per stage.
