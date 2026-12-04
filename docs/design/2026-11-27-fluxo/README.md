# Chosen interface: Fluxo (round 6)

Picked by the user on 2026-11-27 from the design canvas
(https://claude.ai/artifact/Gtt7rfaS7CHSrpWzjUeY1M, boards "Fluxo — a coluna diz se o tempo conta"
and "Fluxo — tarefas abertas em abas").

- `board.dc.html` — the board: open boards and tasks as tabs, fixed Backlog list, one card format,
  per-column search, urgent flag and red border, play rule with undo, board switcher, filters,
  notifications and board settings; updated to canvas version 84 with the top bar
  (Empresa, Equipes, Eu), the collapsible filter sidebar, per-user card fields and the new-task form
  with chained follow-ups.
- `task.dc.html` — a task opened in a tab: editor with co-editing presence, stage stepper,
  time worked against estimate, manual time adjustment with its history; updated with the
  Comentários (chat layout, attachments, copy to the main task), Anexos and Registro tabs and the
  chained-tasks panel.
- `eu.dc.html` — the Eu screen: your tasks with the open-task tabs kept, sub-tabs (para mim, que
  criei, que sigo, Tempo), the Tempo week against the daily goal and the Ajustar dialog
  (adjust hours, justify the day).
- `profiles.dc.html` — Configurações › Perfis de permissão: profiles built once and bound to many
  people, permissions as grouped switches, the fixed Administrador (P.O.) profile.

All four mockups switch between a dark and a light theme from the button next to the notifications
(canvas version 98). The board also has the task window ("Abrir em janela" on a card; it is the
same screen as `task.dc.html`, generated from it), card alert
badges and the collapsible Entregue column.

These are mockups exported from the canvas (they need the canvas runtime to be interactive). They are
the visual reference for the web app; spec sections 19 to 25 hold the rules behind them.
