# Changelog

## 0.1.0 — Unreleased

- Self-hosted boards, tasks, task chains and time tracking against work schedules.
- Projects, clients, teams, permissions, notifications and live updates.
- Reports, attachment exports, API documentation and resumable Runrun.it import.
- Sprint capacity, team specialities and assignment suggestions.
- Initial public-source preparation, MIT license and community contribution guidance.
- Permission reach: Editar, Excluir and Atribuir tarefas, Ver horas de outros, Editar and Desativar
  pessoas and the board lines say how far they reach (own, team, all, or the boards one
  administers). Motivos de justificativa and Horários e calendário now do something, and
  adjusting other people's hours is for administrators only. **Upgrading from an earlier
  build:** take a backup first. Migration `0020_permission_reach.sql` locks the event history
  and the permission tables while it rebuilds an index, so the app pauses for a few seconds
  (longer with millions of events): run it at a quiet time. The API converts the old profiles
  when it starts; it logs how many profiles gained or lost what the two accepted changes
  describe ([permissions.md](docs/permissions.md#the-conversion-of-old-profiles)). Run
  `pnpm report-reader` (or its Docker form, [self-hosting.md](docs/self-hosting.md#6-spreadsheets-optional))
  after migrating: the spreadsheet user has no access to the new `report_justification_reasons`
  view until then.
