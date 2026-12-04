# Prototype audit: the whole front end against Fluxo (2026-11-29)

Replaces the 2026-11-28 audit. Since then the top bar (U1, V2), board (W6, U2), task screen (V1,
U3), Eu (U4), new-task form (N1), comment composer, Registro tree, Configurações panel, board
columns and board switcher all merged. This pass rechecks every screen.

## How it was checked

- The app ran from its own worktree on the e2e stack (throwaway MySQL, API, Vite on port 5293),
  seeded by the look specs (`board-look`, `task-screen-prototype`, `eu-look`, `config-panel`,
  `new-task-form`, `board-switcher.regression`, `top-bar-sections-look`). Same 1440x900 viewport,
  dark and light.
- The prototype is the static renders in `2026-11-27-fluxo/renders/`, screenshotted at 1440x900.
  States with no render (pickers, popovers, Configurações sections other than Perfis) were read
  from the `.dc.html` sources.
- Side-by-side images (app left, render right) are in `apps/web/e2e/screenshots/audit/side-*.png`
  (gitignored; made again by running the look specs).
- Seed data has no task-type colours, so type chips and stripes show their grey and default blue;
  with Runrun.it's imported types they take the type colour, as in the renders. Not a difference.

## Marks

- **Fix**: look or layout only; the data or behaviour is there.
- **Pending data**: the part is drawn like the prototype but reads from `apps/web/src/pending/*`,
  which is empty until its backend exists. OK as it is.
- **Missing**: not in the app at all.
- **Decided**: differs from the prototype on purpose (the user's choice or an agreed brief). Not
  a gap; listed so nobody "fixes" it back.

A **Done** note means the row was fixed on branch `claude/prototype-audit`.

## Summary

| Mark         | Rows | Done on this branch | Left                               |
| ------------ | ---- | ------------------- | ---------------------------------- |
| Fix          | 6    | 5                   | 1 ("Nova tarefa" before any board) |
| Missing      | 7    | 2                   | 5 (all need backend)               |
| Pending data | 26   | –                   | 26 (backend)                       |
| Decided      | 12   | –                   | –                                  |

So: the front end matches the prototype's look and layout on every screen, apart from one small
Fix left. What still differs is data the backend does not have yet (time, tags on tasks,
followers, presence, alerts, profiles) and five features that need a backend first.

## Top bar and tab strip (`tab-dark.html`, `l-dark.html`, `eu.html`)

| Prototype                                                                 | App                                                                                             | Mark                                                                        |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| On Eu the first tab is "Eu" (person icon), in the board tab's place, no + | board tab and + on Eu                                                                           | Missing. **Done**: `TabStrip` shows an Eu tab on /eu                        |
| "Nova tarefa" always in the top bar                                       | hidden until the person has opened a board, since the form is preset with the board tab's board | Fix. Left: the form needs a board (`NewTaskDialog` preset); small follow-up |
| ‹ › scroll arrows; count pill always                                      | count pill only when the tabs overflow, no arrows                                               | Decided (tab-strip-overflow branch, user's choice)                          |
| tab dot "Rascunho não salvo"                                              | none                                                                                            | Decided (descriptions save when left, so no tab holds a draft)              |
| task tab timer dot (green, orange)                                        | drawn, never shows                                                                              | Pending data (`pending/top-bar.ts` `taskTimer`)                             |
| ⚠ 6 with Urgentes / Atrasadas / Bloqueadas                                | ⚠ 0                                                                                             | Pending data (`boardAlerts`)                                                |
| Gráficos do sprint with charts                                            | dialog with empty charts                                                                        | Pending data (`sprintCharts`)                                               |
| Buscar em tudo with results                                               | opens, "Nada encontrado"                                                                        | Pending data (`searchEverything`)                                           |

## Board (`l-dark.html`, `l-board.html`, `blk-*.html`, `done-*.html`)

Columns, headers, column search, cards, urgent/late cards, Backlog rows, filter sidebar (open,
collapsed, chips), Entregue open and closed, Nova coluna: match the renders.

| Prototype                                                        | App                          | Mark                                                                                                       |
| ---------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| card time bar "0:00:14 · 0h00 de 4h", green/red fill, play/pause | "▶ 0h00", no fill            | Pending data (`pending/board.ts` `taskTime`, timer)                                                        |
| card tag chips "parceiro", "+1"                                  | none                         | Pending data (`taskTags`). The tags API exists (Configurações › Tags, `PUT /tasks/:n/tags`): ready to wire |
| card checklist "1/3"                                             | "0/0"                        | Pending data (`taskChecklist`)                                                                             |
| card ⚠ 1, "Não pode sair daqui", "Pausou sozinha"                | none                         | Pending data (`taskAlerts`, `taskAutoPauseReason`)                                                         |
| Backlog row "4h estimadas"                                       | no line                      | Pending data (estimates)                                                                                   |
| Entregue row "entregue 25/11 · 5h45 de 6h"                       | "0h00"                       | Pending data (`taskDeliveredAt`, time)                                                                     |
| filter choices for Revisor, Seguidores, Tags, Tempo              | lists without people/tags    | Pending data (`filterChoices`)                                                                             |
| "Visualização salva…" with views                                 | "Nenhuma visualização salva" | Pending data (`savedViews`)                                                                                |

## Board switcher (`board.dc.html`)

| Prototype                               | App                                               | Mark                                                                                                   |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| "+ Novo quadro" at the foot of the list | none                                              | Missing. **Done**: `NewBoardRow` (admins and managers), name form, `POST /boards`, opens the new board |
| plain list                              | adds Buscar quadro, ★ favourites, visibility icon | Decided (board-switcher branch, for 130+ imported boards)                                              |

## Task screen, tab and window (`tab-*.html`, `t-*.html`, `win-*.html`)

Title, meta line, "Salvo há", part tabs with counts, stepper, client heading, project and type,
Entrega, chain timeline, comments (mine left, others right, image preview, "Também em Anexos",
"Também na #n (principal)"), Anexos drop box and rows, window frame and "Abrir em aba": match.

| Prototype                                                                                                        | App                                                                         | Mark                                                            |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Registro chips: outlined 28px pills, the chosen one filled                                                       | short blue-tinted pills (the board sidebar's `.filter-chip` rule leaked in) | Fix. **Done**: own class per chip; regression e2e               |
| Anexos "do comentário de Ana Lima, hoje às 10:40"; older "28/10"                                                 | "28/11/2026, 20:53"                                                         | Fix. **Done**: task screen when-text; e2e                       |
| timer pill 1:42:07 running                                                                                       | 0:00:00, play opens "ainda não funciona"                                    | Pending data (`pending/task.ts` `useTaskTimer`)                 |
| Tempo trabalhado 4h10 de 8h, bar, Restam 3h50                                                                    | 0h00 sem estimativa                                                         | Pending data (`useTaskTimeWorked`)                              |
| Registro time entries (play, ajustes ±)                                                                          | none                                                                        | Pending data (`useTaskTimeLog`)                                 |
| Ajustar tempo history                                                                                            | empty                                                                       | Pending data (`useTaskTimeAdjustments`)                         |
| "Ana e Rafael aqui agora"                                                                                        | none                                                                        | Pending data (`useTaskPresence`)                                |
| Tags chips on the task                                                                                           | "+" only                                                                    | Pending data (`useTaskTags`); tags API ready to wire            |
| Seguidores avatars                                                                                               | "+" only                                                                    | Pending data (`useTaskFollowers`)                               |
| chain main line "Entregue em 03/11"                                                                              | "Entregue"                                                                  | Pending data (no delivery date in the chain API)                |
| Descrição: required-section box "Esta seção está vazia. O quadro … só deixa entregar com o Changelog preenchido" | none                                                                        | Missing (board rule for required description sections; backend) |
| Descrição: live co-editing marks ("Ana", "Rafael" on the text)                                                   | none                                                                        | Missing (real-time co-editing; backend)                         |
| top row: timer, URGENTE, link, "Abrir lado a lado"                                                               | timer, URGENTE, link, open in window, ⋯                                     | Decided (U3 brief)                                              |
| Responsável (one avatar)                                                                                         | Alocados (avatars and +)                                                    | Decided (several assignees per task)                            |
| "Definir início" blue link                                                                                       | muted until hovered                                                         | Decided (calm empty states)                                     |
| composer: attach and Enviar beside the box                                                                       | buttons under the box                                                       | Decided (comment-composer branch)                               |
| "Também comentar na tarefa principal"                                                                            | "Adicionar comentário à tarefa principal"                                   | Decided (spec wording)                                          |
| Registro list only                                                                                               | Lista / Árvore toggle                                                       | Decided (Registro tree branch)                                  |
| pending follow-up line only                                                                                      | "Criar" button on the pending follow-up                                     | Decided (chain rules)                                           |
| description toolbar inside the box, "Digite / para comandos"                                                     | Runrun.it-style toolbar above the box (Tiptap)                              | Decided (N1)                                                    |

## New-task form (`b-new2.html`, `l-new.html`; reference `2026-11-28-runrunit-new-task.png`)

The form follows Runrun.it's layout by the user's choice (Decided), in our theme.

| Reference                                          | App                               | Mark                                                                  |
| -------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- |
| white dialog in the light theme                    | the board columns' grey (#eaecf0) | Fix. **Done**: panel colour (white in light); regression e2e          |
| bottom icons: followers, subtasks, checklist, tags | 📎, 📅, ↪ only                    | Missing (followers, subtasks, checklist need backend; tags API ready) |
| Alocados team toggle (person / team)               | person only                       | Missing (assigning a team; backend)                                   |

## Eu (`eu.html`, `eu-time.html`, `eu-adj.html`, `eu-just.html`)

Header, sub-tabs, pickers, task table, week view, day records and the Ajustar dialog: match.

| Prototype                                                        | App                                  | Mark                           |
| ---------------------------------------------------------------- | ------------------------------------ | ------------------------------ |
| Eu tab in the strip                                              | see Top bar                          | (counted there)                |
| 4h52 hoje · 26h10 na semana; "Contando agora: #63880"            | "—", "Nenhuma tarefa contando agora" | Pending data (`pending/eu.ts`) |
| rows: time counted, "Contínua / sem entrega", running row tinted | 0h00:00, "—"                         | Pending data                   |
| Que sigo list                                                    | 0                                    | Pending data (followers)       |
| week bars, Meta diária, "Justificado: Médico"                    | empty days                           | Pending data                   |
| Justificar o dia reasons                                         | empty                                | Pending data                   |

## Configurações and Perfis (`perfis.html`, `perfis-admin.html`, `l-perfis.html`)

| Prototype                                                                      | App                                     | Mark                                                                   |
| ------------------------------------------------------------------------------ | --------------------------------------- | ---------------------------------------------------------------------- |
| sections in a left column headed "CONFIGURAÇÕES DA EMPRESA"                    | a row of tabs across the top            | Fix. **Done**: vertical section column, still a modal (user rule); e2e |
| sections Pessoas, Motivos de justificativa, Horários e calendário, Integrações | not there                               | Missing (no backend; the prototype draws only their names)             |
| "Tipos e tags", "Clientes e projetos" as two sections                          | Tipos, Tags, Clientes, Projetos as four | Decided (C1 panel)                                                     |
| profiles list, 14 pessoas, switches, "alterado", Salvar perfil                 | "Nenhum perfil ainda", switches off     | Pending data (`pending/perfis.ts`)                                     |

## Screens without a prototype

| Screen              | Finding                                                                 | Mark                                                              |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| /equipes            | an archived team's long name wrapped and ran under the "Arquivada" pill | Fix. **Done**: one line with ellipsis and tooltip; regression e2e |
| Login, Quadros list | same top bar, type and spacing                                          | OK                                                                |
