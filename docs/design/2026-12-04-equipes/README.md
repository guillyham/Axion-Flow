# Equipes: redesign mocks (2026-12-04)

Owner, 2026-12-04: Equipes has to become our own; we now have things the old screen did not
(Capacidade, late and urgent marks, Entregues, Abrir em janela), so what was brought over can go.
These mocks came before any change, so the result is no surprise.

**Owner pick (2026-12-04): direction B**, built in `apps/web/src/team-overview/` and
`apps/web/src/styles/team-overview.css`.

Open in a browser; add `#light` to the URL, or use the Tema button, for the light theme. They
share the Fluxo tokens of `../automations/mock.css`.

| Direction | File | Renders |
| --- | --- | --- |
| A. Um cartão por pessoa | `a-cartoes.html` | `renders/a-cartoes-{dark,light}.png` |
| B. Lista no estilo do Eu | `b-lista.html` | `renders/b-lista-{dark,light}.png` |

Both directions:

- **Leave:** the RR / RR-Rating column (never ported), @ Seguindo (no data, always "–"),
  ↑ Abertas para outros, the ↓ ↑ @ icons as column headings, the green "Líder" badge with a star,
  "Sem indicação", and the "Editar usuários" link.
- **Stay, redrawn:** the task in progress (number, title, client · project, since when it is in
  its stage, Abrir em janela), the Capacidade bar (week or running sprint), open tasks with their
  late and urgent counts, delivered in the last 7 days, each count opening its tasks, "+ Tarefa"
  for the person, the person's page from their name, folding a team.
- **New:** a one-line summary per team beside its name, and a "Gerenciar equipes" button (for
  people who may edit teams) that opens Configurações › Equipes.

A moves furthest from the old table: each person is a card, like the board's and Eu's. B keeps a
list, with text column headings, the Eu list's rows and a green edge for whoever has a task in
progress.
