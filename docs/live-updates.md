# Live updates

Sprint capacity uses `['sprint-capacity']` for board panels, person panels and assignee badges.
Task estimates/assignments/stages/deletes, board membership/teams/dates, team specialities and
membership, user schedules/time off, holidays and access changes invalidate that prefix.
Equipes' availability summaries reload with those calendar and membership changes as well.
The company feed delivers team-speciality and holiday events as payload-free invalidations;
every reload still enforces REST visibility. Assigning suggestions uses the existing versioned
task update, so a competing assignment is not overwritten.

Every screen shows current data without a reload, whoever made the change. This page says how,
and records the audit of every screen against the server's events (2026-11-29).

## How it works

1. Every domain write stores an `events` row (`executeCommand`). Each api process tails the table
   (`apps/api/src/realtime/feed.ts`) and hands each event to the relay (`relay.ts`).
2. The web app opens **one** WebSocket, `/api/v1/live`, for as long as someone is signed in
   (`apps/web/src/live/LiveConnection.tsx`, mounted by the signed-in layout in `router.tsx`). It
   subscribes to the **`company`** topic (`apps/api/src/realtime/company-topic.ts`): every event of
   the company the person may see, with its type, entity and `subject` (task number, board ids).
   The payload is always `{}`; the screens read the data again through the REST API, where
   `visibility.ts` decides what each person sees.
3. `apps/web/src/live/eventKeys.ts` maps each event to the TanStack Query keys it makes stale,
   only those the event can change (a task's title does not reload its comments, its board's
   people or rules); `liveRefresher.ts` invalidates them. Only queries on screen refetch; the rest
   reload when they next appear.
4. Because events keep the cache fresh, an answer counts as fresh for five minutes
   (`apps/web/src/queryClient.ts`): a screen opened again (board → task → back) reads from the
   cache unless an event made it stale meanwhile.
5. Events that arrive together (a bulk action sends one per task) are gathered for 150 ms and
   reload each query once.
6. The echo of the person's own write skips what the write's answer already put in the cache
   (`live/ownWrites.ts`: the saved task, the board's cards reloaded at once, the comments or files
   a comment or file changed, the time play, pause or Ajustar reloaded). Only the tab that wrote remembers
   it, for 5 s, and only for events with that person as actor and that task; the echo still
   reloads everything else, and the person's other tabs reload all of it. A write reloads at once
   only what it changed (a comment reloads the comments, not the task's time or Planejamento);
   creating a chain's follow-up reloads nothing itself, since its `followup.created` event reloads
   every chain panel and the board it went to.
7. When the socket subscribes again after a disconnect, everything on screen but `/auth/me` is
   read again (nothing is replayed, so a change made meanwhile is not missed). The first
   subscription reads again only what was read before the connection began: the opening screen
   is still being read, and reading it twice cost a request per query. `/auth/me` is never
   refetched: its cache holds preference changes still to be saved.
8. While a card or column is dragged on the board, reloads wait for the drop
   (`useLiveConnection().hold()` in `routes/board.tsx`).

The same socket also carries three messages that are not events: `notification` (the bell),
`permissions_changed` (`permissions/refresh.ts`) and `access_changed`
(`board-list/accessRefresh.ts`). A `notification` of kind `shared` (Compartilhar) also puts the task
among the receiver's tabs at once, glowing (`task/useSharedTabs.ts`): the server already saved it
there, so the web app only merges it into its `/auth/me` cache. On `permissions_changed` it reads
the person's profile again, with each switch's reach, and refetches the profiles, the teams, the boards
(their `allowedBoardActions`), the tasks (`canEdit`, `canDelete`) and the capacity answers.

The person's own changes reach their screens the same way: their mutations still invalidate what
they know about at once, and the event that follows reloads everything else (play on Eu moving two
tasks between Trabalhando and Pausada, for example).

`board:<id>` and `task:<number>` topics stay for API clients; the web app no longer uses them.

## Who hears which event on `company`

| Events                                                                                                  | Heard by                                     |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `task.*`, `followup.created`, `time_entry.*`, `comment.*`, `attachment.*`                               | who sees the task now (`canSeeTask`)         |
| `task.deleted`                                                                                          | who sees its board (payload's `boardId`)     |
| `board.*`                                                                                               | who sees the board; `board.deleted`: everyone |
| `user.*` (not preferences or password), `team.*`, `client.*`, `project.*`, `task_type.*`, `tag.*`, `justification_reason.*`, `permission_profile.*`, `company.updated` | everyone in the company                      |
| `user.board_favourited` / `_unfavourited`                                                               | that person                                  |
| `user.task_priorities_set`                                                                             | that person                                  |
| `notification.read`                                                                                     | the notification's person                    |
| `error_group.updated`                                                                                   | who may open Configurações › Erros           |
| `custom_report.*` (created, updated, deleted)                                                           | who may open custom reports (`reports.custom`) |
| `*.imported`, `session.*`, `api_token.*`, `user.password_set`, `user.password_reset`, `user.preferences_updated`, `notification.created` (comes as `notification`), `custom_report_run.recorded` | nobody                                       |

## Which keys each event refreshes

| Event                                                                                    | Query keys made stale                                                                                                                                                       |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task.*` (created, updated, moved, assigned, tags, …)                                    | `['task', n]` itself, its Registro, chain and Planejamento; `['task','links']`, `['task','link-search']`, `['board', id, 'tasks']` and `['board', id, 'charts']` for each board, `['eu','tasks']`, `['teams','overview']`, `['search']`, `['project-pages']`, `['task-filter-options']`, `['sprint-capacity']` |
| `task.created`, `task.moved`, `task.reopened`, `task.deleted`, `task.cloned`, `followup.created` | also `['board', id]` itself (which columns hold tasks) and `['board', id, 'time']`                                                                    |
| `task.assigned`, `task.unassigned`, `task.moved`, `task.reopened`, `task.follower_*`     | every part of the task's screen (what the reader may do there may change), never the description lock                                                                      |
| `task.follower_*`                                                                        | the task's screen, links, Eu, search and filter choices only: no card, count or capacity                                                                                    |
| `task.shared`                                                                            | the task's Registro only (`['task', n, 'log']`)                                                                                                                             |
| `task.share_opened`                                                                      | nothing                                                                                                                                                                     |
| `task.deleted`, `task.chain_set`, `task.chain_linked`, `task.chain_round_started`, `task.cloned`, `task.link_cut`, `followup.created` | also every task's summary and chain (`['task', any, 'chain-history']`): other tasks link to it                                                    |
| `time_entry.*`                                                                           | the task's time and Registro, `['board', id, 'time']`, Eu's `['tasks-time', numbers]` that list the task, `['my-timer']`, `['time-entries']`, `['teams','overview']`, `['project-pages']` |
| `comment.*`                                                                              | the task's comments, summary (its count) and Registro, `['search']`, `['project-pages']`                                                                                   |
| `attachment.*`                                                                           | the task's files and Registro, `['board', id, 'tasks']` (the cards' clip), `['search']`, `['project-pages']`                                                               |
| `board.*`                                                                                | `['boards']`, `['me','board-favourites']`, `['board', id]`, `['eu','tasks']`, `['teams','overview']`                                                                       |
| `user.*`                                                                                 | `['users']`, `['people','followable']`, `['teams']`, `['permission-profiles']`, every `['board', id, 'people']`                                                            |
| `permission_profile.*`                                                                   | `['permission-profiles']`, `['users']`                                                                                                                                      |
| `team.*` | `['teams']` (Equipes too), `['users']`, `['boards']`, every `['board', id, 'people']`. People joining or leaving a team (`team.member_added`, `team.member_removed`) and a deleted team (`team.deleted`) also refetch every open task's summary and Planejamento and the boards' column pages, only for a reader whose own Editar, Excluir or Atribuir tarefas is at "da equipe", because who is of whose team changes what it reaches (`canEdit`, `canDelete`, `canUnassign`, `assignable`); renaming a team adds nothing |
| `client.*`                                                                               | `['clients']`, `['projects']`, `['teams','overview']`                                                                                                                       |
| `project.*`                                                                              | `['projects']`, `['boards']`, `['teams','overview']`                                                                                                                        |
| `task_type.*`                                                                            | `['task-types']`, every `['board', id, 'chain-rules']`, `['board', id, 'column-rules']` and `['board', id, 'automations']`                                                  |
| `board_automation.ran` (sent to who sees the task that started the rule)                 | that task's Registro and Planejamento (`['task', n, 'log' / 'planning']`), `['board', id, 'automations']` of its board (the rule card's counts)                             |
| `board.automation_*`                                                                     | `['board', id, 'automations']`, every task's Planejamento, `['sprint-capacity']`; not the board's cards, columns or people                                                  |
| `task.planned_estimate_set`, `task.planned_target_set`, `task.planned_project_set`, `task.planned_title_set` | the task's Planejamento and Registro, `['sprint-capacity']`, `['teams','overview']` (the hours count as previstas)                                                          |
| `tag.*`                                                                                  | `['tags']`, every task's summary, every `['board', id, 'tasks']`                                                                                                            |
| `justification_reason.*`                                                                 | `['justification-reasons']` only: Justificar o dia's choices and the Configurações tab |
| `user.board_favourited` / `_unfavourited`                                                | `['me','board-favourites']`, `['boards']`                                                                                                                                   |
| `user.task_priorities_set`                                                              | `['eu','priorities']`                                                                                                                                                       |
| `notification.read`                                                                      | `['notifications']`                                                                                                                                                         |
| `error_group.updated`                                                                    | `['error-groups']`                                                                                                                                                          |
| `custom_report.*`                                                                        | the list `['reports','custom']` (exact), and that report's `['reports','custom','report', id]` and `['reports','custom','filters', id]`; the person's own save skips them in its own tab |
| `company.updated`                                                                        | nothing: the company's name and time zone come with `/auth/me`, which is never refetched                                                                                    |

`eventKeys.test.ts` checks this table against every key the screens use.

## Audit: screens and their queries

Before this change only the board (`board:<id>`) and the task screen and window (`task:<number>`)
listened; Eu, Quadros, Equipes, Buscar em tudo and the settings modals heard only access and
permission changes, and a person's own play on Eu reloaded only time (the bug that started this:
the Coluna chips kept their old stage).

| Screen                          | Queries (keys)                                                                                                        | Before                                      | Now                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------- |
| Quadros (and board Configurações › Geral › Acesso) | `['boards']`, `['me','board-favourites']`, `['board', id]`, `['teams']`, `['users']`                                               | access changes only                         | every board, team, project, favourite change |
| Board                           | `['board', id]` (+ `tasks` columns and counts, `time`, `people`, `chain-rules`), projects, types, clients, tags, users | board topic                                 | same, plus catalogue changes (names in filters and cards) |
| Task screen and window          | `['task', n]` (+ comments, attachments, log, followers, chain-history, time), users, types, tags, projects, clients   | task topic; other tasks' links not refreshed | same, plus links, chains and catalogue    |
| Eu › three lists                | `['eu','tasks', …]`, `['eu','priorities']` (own order), `['board', id]` (stage names), `['tasks-time', numbers]` (one `GET /tasks/time` for the listed tasks) | own mutations only                          | every task and board change, time        |
| Eu › Tempo                      | `['time-entries', from, to]`, `['my-timer']`                                                                          | own mutations only                          | every time change                        |
| Top-bar task tabs               | `['task', n]`, `['my-timer']`, `['board', id]`                                                                        | only while that task's screen was open      | always                                    |
| Notifications                   | `['notifications']`                                                                                                   | new ones only                               | new ones, and read in another tab        |
| Equipes                         | `['teams','overview']`                                                                                                | access changes only                         | task, time, team, people, client, project changes |
| Buscar em tudo                  | `['search', text]`                                                                                                    | never                                       | task, comment and file changes           |
| Relatórios › custom reports      | `['reports','custom']` (the cards), `['reports','custom','report', id]`, `['reports','custom','filters', id]`          | own saves only                              | every save, rename and delete            |
| Configurações (people, teams, profiles, types, projects, clients, tags, justification reasons, errors) | `['users']`, `['work-schedule', id]`, `['time-off', id]`, `['teams']`, `['permission-profiles']`, `['task-types']`, `['projects']`, `['clients']`, `['tags']`, `['justification-reasons']`, `['error-groups']` | own saves only (profiles: permission changes) | every change in the company              |

## Known limits

- Imports (`*.imported`) are not sent: an import writes thousands of events. Screens open during
  an import show its results on their next reconnect or reload.
- `company.updated` changes nothing on screen until the next sign-in (see above).
- Each task event costs one visibility query per person connected to the company (cached per
  person per event). Fine for the company's size; a busy bulk action sends one per task.
- Delivery is at most once: an event lost while a socket reconnects is covered by the full
  reload after it subscribes again.
- On the first subscription, a change made between a screen's first read and the moment the
  socket subscribed (a fraction of a second at sign-in) is not read again: it shows with the next
  event about the same thing, or when the screen is opened after its answer is five minutes old.
- Running timers are asked for again only at their next working-window boundary (lunch, the end
  of the shift) and once an hour; the snapshot ticks by itself in between
  (`apps/web/src/time/runningTime.ts`). The daily history (Ajustar tempo) does the same: its
  answer carries each running timer's snapshot and the day it counts on
  (`apps/web/src/task/dailyTimeRunning.ts`).


Integrações usa a chave `['integrations']`. Eventos de bot (`user.*`), perfil e `webhook.*`
invalidam suas consultas; o tópico company só entrega eventos de webhook a quem tem
`integrations.webhooks`, sempre com payload vazio. Segredos exibidos uma vez ficam apenas no
estado local do formulário, sem entrar no cache de consultas ou nas mensagens ao vivo.
