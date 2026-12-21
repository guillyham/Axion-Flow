# Changelog

## 0.1.0 — Unreleased

- Self-hosted boards, tasks, task chains and time tracking against work schedules.
- Projects, clients, teams, permissions, notifications and live updates.
- Reports, attachment exports, API documentation and resumable Runrun.it import.
- Sprint capacity, team specialities and assignment suggestions.
- Initial public-source preparation, MIT license and community contribution guidance.
- Faster first visit: the web app is no longer one 2.9 MB file. Each screen and the big parts few
  people open on a visit (the task screen and its editor, the sprint charts, the settings tabs,
  the board automations) load the first time they are used, the shared libraries are a
  long-cached file of their own, and nginx sends gzipped copies made at build time. Opening a
  board on a cold browser downloads about 374 KB of script instead of 845 KB (gzipped).
- A tab left open across an update opens its next screen again, with no error shown first.
- **Erros**: a lost connection is one row, not one per call it took down, and the same error is the same
  row after an update, so one marked as resolved only comes back if it happens again.
- Configurações › Backup › **Restaurar backup**: choose the key file and a downloaded backup; the
  server checks the whole file, shows what is in it beside what is here, and puts it in place of
  the current data. What was here is backed up first, the app is closed to everyone meanwhile,
  and either everything is replaced or nothing is. New `restore` container (the worker's image).
- Configurações › Backup: while a backup is made, a bar shows how much is done, the step it is at
  (database, attachments, putting the file together) and how much of it is written.
- **Ajustar tempo**: time still on a running timer can be subtracted without pausing it first, the total
  after the adjustment keeps up with the timer, and a day with no time to subtract says so.
- **Timesheet Por Cliente**: a switch, **Formatar coluna: Total de horas?**, writes each line's hours as
  2h 14m 50s instead of 2,247222, on screen and in the PDF.
- **Eu › Tempo** and **Ajustar registros**: a timer left running overnight counts on each day it ran,
  not all on the day it was started, and the day's total goes on while the page is open.
- Running timers count, up to now, in every total that left them out until they were paused: the
  project's page, the project and client lists, Capacidade, the order of the task table, the hours
  in Perguntar, and the `report_daily_hours` and `report_sprint_capacity` views.
- The search boxes of **Eu** and of the boards also look in the tasks' descriptions and comments, not
  only in the number and title. Eu still lists only the person's own tasks.
- A project's **Anexos**: **Tipo** lists the file types with how many files each has. Choosing one or
  more (only the .sql, say) keeps those in the list and in **Baixar (.zip)**.
- Selecting text with the mouse in a dialog opened from a card (**Criar a partir desta**, for one) no
  longer drags the card and closes the dialog.
- **Equipes**: every team starts folded, only its bar with the summary. A click anywhere on the bar
  opens its list and folds it again, with a clear arrow, and the page remembers which are open.
- The task screen's details: play and Entregar are filled square buttons at the top, and **Tempo nesta
  tarefa** under the stage puts the time worked, its bar and the estimate on one line. Pressing a
  number changes it. The bar turns orange from 80% of the estimate and red past it.
- A task a "Criar em outro quadro" rule creates takes its source's tags, as chain steps do.
- The IBM Plex fonts come from the app's own files instead of Google Fonts: a first visit opens no
  connection to another site, and Google no longer learns who opens the app.
- Configurações › Backup: the app makes its own encrypted backups. Administrators make the key pair
  in the browser (keep `axion-flow-backup-key.txt` in the password manager: without it no backup
  opens), choose days, hour and how many to keep, and add S3-compatible and SFTP destinations. The
  worker writes one `axion-flow-backup-YYYY-MM-DD-HHmm.tar` (`-2`, `-3`… when two backups start in
  the same minute; the time is the company's time zone) per backup to the new `rr-backups`
  volume, copies it to each destination, e-mails the administrators when a backup or copy fails and
  raises a **!** in the top bar when backups are not set up, overdue or failed. Browser session
  only, administrators only; downloads are recorded in the activity log. A database restored or
  copied to another server, or a backups folder made again or moved, pauses its backups until an
  administrator presses **Ativar backups neste servidor** (`./install.sh backup` exits with 3
  meanwhile), and an S3 upload never replaces an object. New variables
  `RR_BACKUPS_DIR`, `RR_BACKUPS_ALLOW_LOCAL`, `RR_BACKUPS_PG_BIN_DIR` and `RR_APP_VERSION`;
  migration `0023_backups.sql`; the worker image now carries the PostgreSQL 17 and 18 clients.
  **Upgrading:** `./install.sh upgrade` backs up through the worker once the new version runs (the
  first upgrade falls back to the old script if it is installed). Then open Configurações › Backup,
  generate the key, set the destinations and press Fazer backup agora. `--backup-recipient` is
  gone and `install.sh` no longer writes root's cron or script; an old
  `/usr/local/sbin/axion-flow-backup` and `/etc/cron.d/axion-flow-backup` stay until you remove them
  by hand
  ([self-hosting.md](docs/self-hosting.md#moving-from-the-old-nightly-script)). Restoring:
  [self-hosting.md](docs/self-hosting.md#restoring-a-backup).
- Meu perfil › Preferências › **Fechar janelas ao clicar fora**: each person may have a click on the
  dimmed area around a window close it, as × or Esc does. Off by default; typed text that is not
  saved is never lost to it ([features.md](docs/features.md#closing-windows-with-a-click-outside)).
- Tarefas seguintes rules reach the tasks that exist already: saving, deleting or copying one updates
  the board's open tasks, and "Seguir a automação" starts on in Nova tarefa. Over the API,
  `applyChainRule` left out now means the rule applies; send `false` to refuse it. **Upgrading:** the
  first start applies each board's current rules to its open tasks
  ([self-hosting.md](docs/self-hosting.md#updating-to-the-release-where-chain-rules-reach-existing-tasks)).
- Permission reach: Editar, Excluir and Atribuir tarefas, Ver horas de outros, Editar and Desativar
  pessoas and the board lines say how far they reach (own, team, all, or the boards one
  administers). Whoever sees a board may move its tasks: the switch "Mover em quadros dos quais não
  participa" is gone. Motivos de justificativa and Horários e calendário now do something, and
  adjusting other people's hours is for administrators only. Vincular perfis gives only profiles
  within the person's own switches and reaches; the others need an administrator. Teams, profiles and
  board admins cannot be used to widen a narrower reach, and deleting a task asks only Excluir
  tarefas. **Upgrading from an
  earlier build:** take a backup first. Migration `0020_permission_reach.sql` locks the event history
  and the permission tables while it rebuilds an index, so the app pauses for a few seconds
  (longer with millions of events): run it at a quiet time. The API converts the old profiles
  when it starts; it logs which ones changed, and how many gained or lost what the two accepted
  changes describe ([permissions.md](docs/permissions.md#the-conversion-of-old-profiles)). The
  worker starts after it; without Docker, start them in that order. **Once this version has
  started, going back means restoring the backup:** the previous version ignores reaches and no
  longer finds its task switches, so never run the two on the same database, side by side or one
  after the other. If that happened, the next start logs an error naming the profiles that hold old
  switches again; check the others in Perfis too.
  What to check after updating, and how to mend it without going back:
  [self-hosting.md](docs/self-hosting.md#updating-to-the-release-with-permission-reach). Run
  `pnpm report-reader` (or its Docker form, [self-hosting.md](docs/self-hosting.md#6-spreadsheets-optional))
  after migrating: the spreadsheet user has no access to the new `report_justification_reasons`
  view until then.
- Runrun.it import: **Anexos** (the files of tasks and comments) and **Imagens das descrições** (put
  back where they were) are two new stages, in Configurações › Importar and in `--only`, with
  `--dry-run` to count files and space first. Android installers (`.apk`) and files over the upload
  limits stay out; the run stops before it fills the disk. Once tasks were imported, the form opens
  with only these two on
  ([importing-from-runrunit.md](docs/importing-from-runrunit.md#attachments)).
- **Abrir telas em abas** (Meu perfil › Preferências, off until turned on): every screen opened
  (Equipes, a person, Projetos, a project, Clientes, Relatórios and its reports, Eu, Quadros)
  gets its own tab between the board tab and the task tabs, so moving between screens is one
  click. A tab goes back to its screen with the filters it had; the tabs follow the person to
  another machine, and turning the switch off closes them.
