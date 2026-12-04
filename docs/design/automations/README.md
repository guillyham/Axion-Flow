# Automações: redesign proposal (2026-12-03)

Owner, 2026-12-03: "the automações screen is kinda meh and the automation possibilities are very much
limited." This folder holds the phase 1 proposal: what exists, a wider catalogue, and three screen
directions to pick from. No implementation yet.

Mocks (open in a browser; add `#light` to the URL or use the button top right for the light theme):

| Direction | File | Renders |
|---|---|---|
| A. Regras que se leem como frases | `a-frases.html` | `renders/a-frases-{dark,light}.png` |
| B. Construtor guiado | `b-construtor.html` | `renders/b-construtor-{dark,light}.png` |
| C. Comece de um modelo | `c-modelos.html` | `renders/c-modelos-{dark,light}.png` |

## 1. What exists today

**Personal automations** (Eu › Automações; `packages/shared/src/schemas/personal-automation.ts`,
`apps/api/src/commands/run-personal-automations.ts`):

- 4 triggers: `timer_started`, `timer_paused` (pause or switch), `task_delivered`, `task_aborted`.
- Conditions: board, project, task type (each one value or none; all must match).
- Actions: `add_tags`, `remove_tags` (up to 10 per rule, 50 rules per person).
- How they run: inside the command bus (`bus.ts`), in the same transaction as the person's own
  command, as that person, after checking `assertCanWriteTask`. Only the actor's own rules run, so
  **nothing someone else does, and nothing time-based, can trigger a personal rule.** Loop guard:
  tag changes never trigger rules. Each change emits `task.tags_set` with `automationId` and
  `automationName`, so Registro shows which rule did it. There is no run log or run count.

**Board automations** (Configurações do quadro › Automações):

- Tarefas seguintes por tipo (chain rules, spec §22): When a task of type X is created → its chain of
  follow-ups. Opt-in per task in the new-task form.
- Regras de colunas: a guard on `tasks.move`: a column requires an attachment with extension X, for
  all or chosen types; refuses the move (422), or lets an admin bypass with
  `task.column_rules_bypassed`.
- No general When/Then rules for boards yet (spec §7 plans them).

**What the event bus offers** (`packages/shared/src/events.ts`): `task.created`, `task.updated`
(title, project, type, dates, urgent, description, estimate, ongoing, with before/after),
`task.tags_set`, `task.moved` (stages and boards), `task.reopened`, `task.assigned`/`unassigned`,
`task.follower_added`/`removed`, `task.cloned`, `followup.created`, `comment.created`/`edited`,
`attachment.created`, `time_entry.started`/`stopped` (with reason)/`added`, `notification.created`.

**Missing pieces the wider catalogue needs:**

- **A reactive runner in the worker.** Rules triggered by someone else (assigned to me, mentioned,
  commented) or by a board must run after commit, as the rule's owner, from the outbox; the current
  in-transaction runner only sees the actor's own events. Spec §7 already plans this ("reactive
  rules: evaluated by the worker after commit, from the outbox").
- **A scheduler loop in the worker** for time-based triggers (due date near or passed, play running
  for N hours, estimate exceeded while counting, idle in a column). The worker has no timer loop today.
- **A run log** (`rule_runs` in spec §7) for the run count on each card, "não pôde agir" reasons, and
  a `report_automation_runs` view.
- **Checklists** don't exist yet, so "add a checklist from a template" waits for that feature.

## 2. Proposed catalogue

Scope: **P** personal (Eu), **B** board (Configurações do quadro), **P+B** both.
Needs: **ok** works with today's events and runner pattern; **worker** needs the reactive runner;
**sched** needs the scheduler loop; **feature** needs something that doesn't exist yet.

### Triggers (Quando)

| Trigger | Scope | Event | Needs | Risks and notes |
|---|---|---|---|---|
| Eu der play / pausar | P | `time_entry.started` / `stopped` | ok (exists) | Exists. |
| Eu entregar / abortar | P | `task.moved` to `done` | ok (exists) | Exists. For B: "uma tarefa for entregue", whoever did it. |
| Uma tarefa for criada (por mim, para mim, no quadro) | P+B | `task.created` | ok / worker | "Para mim" is created by someone else → worker. Not on imported tasks. |
| For movida para a coluna X / um tipo de etapa | P+B | `task.moved` | ok / worker | P rules span boards, so offer stage kinds (conta tempo, pausada, entregue) unless a board is chosen. A rule's own move must not re-trigger it. |
| For reaberta | P+B | `task.reopened` | ok | |
| For atribuída a mim | P | `task.assigned` (userId = me) | worker | Done by another person: runs as me, after commit. |
| Me mencionarem | P | `comment.created` (`mentions`) | worker | Same `mentions` list the notifications handler uses, so both agree. |
| Comentarem numa tarefa minha / do quadro | P+B | `comment.created` | worker | A rule's own comment never triggers comment rules (loop). |
| Me adicionarem como seguidor | P | `task.follower_added` | worker | |
| Anexo adicionado | B | `attachment.created` | worker | Pairs with Regras de colunas. |
| Campo mudou (tipo, projeto, urgente, prazo, estimativa) | P+B | `task.updated` before/after | ok / worker | Condition on which field changed. |
| Faltar N horas/dias úteis para o prazo | P+B | none: time | sched | Working days from the person's schedule and holidays. Fires once per task per due date (moving the date re-arms it). |
| O prazo vencer | P+B | none: time | sched | Same once-per-date rule. |
| Tempo passar da estimativa (ou de X%) | P+B | `time_entry.stopped` + time | sched | Check on stop and periodically while counting. Once per task per estimate. |
| Meu play passar de N horas seguidas | P | none: time | sched | Complements the schedule pause (§15), doesn't replace it. |
| Ficar parada na coluna X por N dias úteis | B | none: time | sched | Once per stay in the column. |

### Conditions (Se), all must match; each can be "é" or "não é", with several values

| Condition | Scope | Notes |
|---|---|---|
| Quadro, Projeto, Tipo | P+B | Exist (one value today; becomes a list). Cliente comes through the project. |
| Tag tem / não tem | P+B | |
| Urgente sim / não | P+B | |
| Responsável: sou eu / inclui X / sem responsável | P+B | |
| Coluna é X / tipo de etapa | P+B | Personal: stage kind unless a board is chosen. |
| Estimativa: tem / não tem / acima de N h; tempo acima de X% da estimativa | P+B | |
| Prazo: tem / não tem / vencido | P+B | |
| Quem fez: eu / outra pessoa / qualquer | P+B | For triggers caused by an action. |
| Ainda não entregue | P+B | Default on for time triggers. |

OR groups (spec §7's condition tree) can come later; AND lists cover the examples so far.

### Actions (Então), in order

| Action | Scope | Command | Risks and notes |
|---|---|---|---|
| Adicionar / remover tags | P+B | `tasks.setTags` | Exists. |
| Mover para a coluna X / tipo de etapa | P+B | `tasks.move` | Column rules still apply: refused → skipped and logged. Moving into a counting column has time effects (§19): personal only "pausar/coluna de espera" kinds by default; never starts someone else's timer. |
| Atribuir a mim / a X; remover responsável | P+B | assign/unassign | X must see the board (visibility.ts); bots never (CLAUDE.md). Needs the actor's assign permission. |
| Seguir a tarefa / adicionar seguidor X | P+B | follower add | Following grants visibility, so adding X needs the actor's permission to share. |
| Marcar / desmarcar urgente | P+B | `tasks.update` | |
| Definir prazo / início: em N dias úteis, ou deslocar N dias | P+B | `tasks.update` | Working-day math from schedules and holidays. |
| Definir estimativa | B | `tasks.update` | E.g. default estimate per type. |
| Comentar (texto com {tarefa}, {pessoa}) | P+B | `comments.create` | Posted as the owner (P) or as the board (B), marked "via automação X". Mentions in it notify. Never triggers comment rules. |
| Avisar a mim / a X / a quem administra o quadro | P+B | new notification kind `automation` | Only people who can see the task; uses the OS notifications work in progress. |
| Iniciar / pausar o play | P | time commands | Personal only: the owner's own time. Start pauses the current task (§15). A play rule never triggers play rules. |
| Adicionar checklist de modelo | P+B | feature | Waits for checklists. |
| Criar tarefa seguinte / de modelo | B | chain | Later: fold Tarefas seguintes into the same list. |
| Bloquear / avisar antes de mover ou entregar | B | guard | Later: fold Regras de colunas into the same list as guard rules (§7). |

### Safety, for every rule

- **Events through commands.** Every action calls the same command the UI calls, so it writes its
  events in the same transaction; events carry `automationId`/`automationName` and a causation id.
- **Permissions and visibility.** Personal rules act as their owner; anything the owner cannot see or
  change is skipped, never forced, and the run says why ("não pôde agir: você não edita mais #63877").
  Board rules act as the board (a rule actor) and can only touch tasks on that board. Removed or
  former people's rules stop.
- **Loops.** A rule never triggers itself on the same task; rule-caused events trigger other rules at
  most to a fixed depth (spec §7: 5), then stop and log; time triggers fire once per task per
  armed value.
- **Run log.** One row per run: rule, task, trigger event, matched or not, actions done or skipped
  with reason. Feeds the card's run count and a `report_automation_runs` view.

## 3. Screen directions

- **A. Frases** (`a-frases.html`): each rule is one card that reads as a sentence, coloured chips for
  Quando (blue), Se (grey) and Então (green), a switch, a run count and the last run. Editing happens
  in place: the same sentence, each chip opens its picker. Templates sit below the list. The board
  modal gets the same cards in a new "Regras" tab next to Tarefas seguintes and Regras de colunas.
- **B. Construtor guiado** (`b-construtor.html`): rules listed on the left; a three-step builder on
  the right with trigger tiles grouped by kind, condition chips, ordered actions with drag handles, a
  plain-language summary, and "Simular" against a real task (changes nothing).
- **C. Modelos** (`c-modelos.html`): starts from "O que você quer que aconteça sozinho?", a gallery
  of templates by category; a template opens in place as a sentence with blanks to fill. Your rules
  are listed below.

Suggested mix: A as the screen, with C's templates for "Nova automação" and B's "Simular" inside the
editor. Recommended first batch: the reactive runner and run log, with triggers criada, atribuída a
mim, movida para coluna, me mencionarem, comentarem; conditions tag, urgente, responsável, coluna;
actions mover, atribuir, seguir, urgente, prazo, comentar, avisar, play. The scheduler triggers
(prazo, estimativa, play longo, parada) come in a second batch.
