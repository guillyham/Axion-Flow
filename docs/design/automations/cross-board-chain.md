# Especificação → Sprint: cross-board chain with planning estimates (proposal)

Status: **approved by the owner, 2026-12-03: questions 1–5 go with the recommendations.** Not built yet.
Mocks: `d-quadro-outros.html` (the board rule) and `e-fluxo-planejamento.html` (the flow), with
renders in `renders/d-quadro-outros-*.png` and `renders/e-fluxo-planejamento-*.png`.

## The process it automates (owner, 2026-12-03)

1. Product writes a task on **Especificação**. It has its own time and estimate.
2. In sprint planning, the team reads it and planning poker agrees hours for the work that follows,
   for example development 2h, review 1h, test 1h. Today the Scrum Master types these hours in a
   comment.
3. Then someone creates the tasks on the sprint board by hand, looks the comment up again and
   types each estimate in.

The goal: the hours are written once, in a proper place. When the spec task is delivered, the
sprint tasks are created with those hours already set.

## What exists today (and is reused)

- **Tarefas seguintes** (spec §22, `board_chain_rules`, `task_followups`). A board says that a type
  is followed by other types, in order, each with a "Duração máxima". On a task, each step's
  duration becomes the created follow-up's **estimate** (`followups.ts`: "the chain step's most it
  should take is the follow-up's estimate"). Follow-ups are offered one at a time: when one is
  delivered, the person delivering chooses Criar or Agora não. Today they always land on the
  **same board**.
- **Sprint capacity** already counts the steps not yet created as planned hours on the board.
- **"Criada a partir de #…"** (`created_from_task_id`) already links a task to the one it came from.
- Sprint boards have `is_sprint` and start and end dates. "Newest" today is only the number at
  the end of the board name.

So the request is the existing chain, made to (a) start automatically on delivery, (b) land on
another board, and (c) take each step's hours from the source task instead of the rule.

## 1. Where the planning estimates live

A **Planejamento** section on the spec task, below Estimativa (mock `e-fluxo-planejamento`,
frame 1):

- It has one row per task that will be created: the task the rule creates (Implementação Web),
  then the **Tarefas seguintes** the target board has for that type (Revisar o código, Testar
  funcionalidade). The rows come from the rule and the target board's chain, never free text.
- It appears only on tasks that a board rule of this kind could act on: right board and right type.
- Anyone who can edit the task can fill it in, the same as Estimativa. Every change goes to the
  Registro ("Rafael pôs Revisar o código em 1h").
- Storage: a new table, `task_planned_estimates` (task_id, task_type_id, estimate_minutes,
  set_by, set_at), with one row per **type**. Keying by type, not by board or step position, means
  the hours still apply if the current sprint changes before delivery. A report view shows planned
  hours next to the hours actually spent.
- The spec task's own Estimativa stays as it is. Planejamento is about the work that follows.

## 2. How the rule picks the target board

There are three options in the rule (mock `d-quadro-outros`):

| Option | Meaning |
| --- | --- |
| **A sprint atual dos quadros "Sprint …"** (recommended) | The board with `is_sprint` whose dates include the delivery day, among boards whose names start with the chosen stem. If none has dates covering today, it takes the highest-numbered board of that stem, the same rule the board switcher uses. If there is no such board, nothing is created and the deliverer and rule author are told why. |
| **Sempre o quadro X** | A fixed board, such as Sustentação. |
| **Quem entregar escolhe** | On delivery, the deliverer gets a question like today's "Criar a próxima". It could come in a later batch. |

The builder always shows what "sprint atual" resolves to today ("Hoje: Sprint 161 · 01/12 a
12/12"), and Simular shows it for a chosen task.

## 3. How each step becomes a task with its estimate

When a task of the rule's type enters the trigger column, for example a Especificação entering
Entregue:

1. A task of the rule's type is created on the target board, at the end of its first column:
   - type: Implementação Web;
   - title: the source's title, or the one planned on the source in Tarefas encadeadas ("Título",
     owner request 2026-12-08: "[ESPECIFICAR] Tratar RG…" may become "Tratar RG…");
   - nobody assigned;
   - **estimate**: Planejamento's hours for that type;
   - link: "Criada a partir de #64000".
2. The target board's **Tarefas seguintes** for that type are attached to the new task, as when
   someone creates a task there with the chain on. Each step's Duração máxima is the Planejamento
   hours for that step's type, which overrides the board default for that step on that task only.
3. The follow-ups are then created as they are today: each one when the previous one is
   delivered, with its hours already set. Sprint capacity counts them as planned hours from the
   start.

The deliverer sees a notice with links (frame 2). Both tasks' Registro shows who did what. The
board rule's card counts its runs and problems, the same as personal rules.

## 4. When an estimate is missing

This is chosen per rule (mock `d-quadro-outros`):

- **Criar mesmo assim e avisar** (recommended). The task or step is created without an estimate.
  It shows "sem estimativa do planejamento", and the deliverer and the source's followers are
  notified with a link to complete it. Delivery is never blocked, and planning can fill the gap
  later on the sprint task.
- **Não criar e avisar.** Nothing is created. The notice asks someone to complete Planejamento and
  move the task again.

Before delivery, the spec task already warns "Falta a estimativa de …" (frame 1). Blocking the move
itself would need guard rules (spec §7), which are not built, so it is not proposed.

## 5. The created tasks follow the target board's automations

Board rules belong to their board and act only on its tasks. The new task is created on Sprint 161,
so from then on Sprint 161's rules apply to it:

- its Tarefas seguintes;
- its column rules;
- the personal automations of the people on it.

Especificação's rules do not travel with it. The two boards never need to be mixed. The rule on
Especificação only says what to create and where.

## 6. Loop protection

- Every event a rule writes carries the rule's id (`events.automation_id`, already built for
  personal rules).
- Board rules may react to events another board's rule caused, because that is what lets the
  created task follow Sprint 161's rules. Two limits apply:
  - a rule never runs for an event that it caused itself, directly or through other rules;
  - a chain of rules stops after 3 steps.
  So a rule on Sprint 161 that creates something back on Especificação runs once and stops.
- Personal rules keep their current limit: they never react to rule-made events.
- Each rule runs at most once per event and task. This is the existing run log.

## Who the rule acts as

A board rule acts with the permissions of the person who last saved it. When saving, that person
must be able to create tasks on the target board, and this is checked again at every run. The
Registro names both: "Automação 'Especificação pronta → Sprint' (salva por Ana)".

## The mover says Criar (owner, 2026-12-10)

"The prompt has to show up to the user that moves the task to the stage that procs the events";
asked whether before or after creating, the owner chose before. A person's own move into the
column (an event with a user actor and no automation behind it) no longer creates by itself: the
worker runs the rule with `waitsForPerson`, which logs and tells only a run that would create
nothing. The move's answer (`ruleOffers`, also in the bulk answer) lists each rule that would
create, and the prompt's Criar sends `POST /tasks/:number/rule-tasks/:automationId`, which runs
`boardAutomations.apply` as the saver, caused by that move; `board_automation.ran` gains
`confirmedBy`. While nobody has said it, the planning group has `isAwaitingCreation` and the
panel keeps a Criar (`apps/api/src/commands/board-automation-offers.ts`). A client that never asks
(a script with a person's API credentials) leaves the rule waiting the same way.

## Questions for the owner (answered 2026-12-03: all as recommended)

1. **Create one at a time or all at once?** Recommended: as today. The development task is created
   on delivery. Review and test follow when the previous one is delivered, with their hours
   already set, and capacity counts them from the start. Alternative: create all three at once,
   each waiting on the previous.
2. **Missing estimate:** create and warn (recommended), or create nothing?
3. **"Sprint atual":** by the sprint's dates, falling back to the newest number (recommended), or
   always the newest number?
4. **People on the created task:** nobody, so planning distributes the work (recommended), or copy
   the source's assignees?
5. **Rows in Planejamento:** they come from the rule and the target board's chain (recommended),
   not from a free list. Is that right for your process?

## Out of scope until answered

- No schema, API or UI work for this.
- The board Automações tab now has the guided-builder layout (owner request, 2026-12-03): the
  rules as cards on the left, the editor of the open one on the right, in Tarefas seguintes and
  Regras de colunas. `d-quadro-outros` shows the new "Criar em outro quadro" subtab in that layout.

## Owner's question: is Planejamento per type? (2026-12-03)

Yes, in two ways, and nobody sets it up per type by hand:

- **When the section shows** depends on the board rule's conditions. A rule on Especificação with
  "tipo é Especificação" makes Planejamento appear on Especificação tasks of that board and on no
  others.
- **Its rows are the types that will be created**: the rule's type, then that type's Tarefas
  seguintes on the target board. Implementação Web gives Revisar o código and Testar
  funcionalidade. A rule that creates Implementação Mobile would list Mobile's own chain. If two
  rules apply to the same task, for example web and mobile, the section shows one group per rule.
- **Hours are stored per type of the task to be created**, on that one spec task. Two spec tasks
  have their own hours. If the current sprint changes before delivery, the hours still apply to the
  same types.

## Planejamento merged into Tarefas encadeadas (owner, 2026-12-03)

The separate Planejamento section is gone. Its content lives in Tarefas encadeadas, as one list:

- The heading's hint becomes "quem faz e horas da planning · criadas ao entregar esta tarefa" on a
  task a "Criar em outro quadro" rule acts on. "Vai para" sits under the heading, with the same
  choice and lock as before.
- The main task's row comes first. On a task a rule created, Planejamento's "do Planejamento de #N"
  line moves into it.
- One row per step: the task's own chain steps first, then the rule's steps that chain does not
  list. Each row says where it is created and who does it ("nasce na Sprint 161 · Rafael", or
  "ninguém ainda"), and ends with the person's avatar button (a dashed + while nobody is picked)
  and the hours box. A step of the task's own chain that the rule does not create keeps Criar, with
  the person picker beside it.
- Under the list: "Combinado em 03/12 por Felipe", the total, and which steps still lack hours.
- Once the rule has created its task, the steps are a record: the created task as a link with its
  stage and real assignees, the other steps' person and hours as text.
- A task no rule acts on looks as before, with the person picker added to each pending step.

The person is stored next to the hours, on `task_planned_estimates.planned_assignee_id`, so one row
holds a step's whole plan and who agreed it; for the task's own chain, on
`task_followups.planned_assignee_id`. The created task is assigned that person; a picked person
wins over the rule's Responsáveis.
