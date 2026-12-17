# Company time reports

Empresa › Relatórios opens two reports implemented on `main` on 2026-12-01: **Timesheet Por
Cliente** (the catalogue card once called Planilhas, at `/relatorios/planilhas`) and **Horas por
projeto**. [Personalizados](#personalizados-custom-sql-reports) adds the company's own SQL reports
as cards beside them. Status Report Geral and Tempo por etapa are outside this request.

## Filters and access

Both reports support client, project, all selected task tags, team, user and an inclusive date
range in the company's timezone. Planilhas additionally supports board. Selecting a client
clears the selected project and restricts project choices to that client. Clear filters resets
to the last seven days. Presets cover today, yesterday, seven/thirty days, this/last week,
this/last month, and custom dates. Revisar filtros preserves the generated report's selections.
Subgroup remains visibly disabled. The unavailable custom-field control is hidden, as requested.

All endpoints require `reports.company` (Relatórios). Whose time they count depends on Ver horas
de outros (`time.see_others`): without it, only the requesting user's own entries and
justifications contribute; at "sua equipe", the user and the people who share a team with them;
at "todas", every person the user sees. The people the filters offer follow the same reach. A bot
has no team, so at "sua equipe" it reads only its own. Central visibility checks apply to tasks,
projects and people. Locked/archived boards remain available for historical reporting. Filters use SQL
before aggregation, including rows beyond the normal list screens' pagination.

## Timesheet Por Cliente

The default **Consultar na tela** format shows the same 18 columns, total filtered hours and
daily justifications without creating a file. Both tables have independent 50-row pagination;
the total includes every filtered record. **Revisar filtros** keeps the selections. Excel and
PDF remain available from the result or directly from the format selector.

`POST /api/v1/reports/timesheet` accepts the same filters as export, plus optional one-based
`page` and `justificationPage`. It returns typed table cells, headers, period/filter metadata,
totals and page counts. Dates are company calendar days (`YYYY-MM-DD`) and hours remain
numeric. Pages beyond the last page are clamped. Consultation and export share data retrieval,
visibility, authorization and column mapping. There is no new migration or dependency.

`POST /api/v1/reports/timesheet/export` accepts `from`, `to`, optional `clientId`, `projectId`,
`boardId`, `teamId`, `userId`, `tagIds` (array), `format: "xlsx" | "pdf"`, and optional `period`
(the form's choice: `today`, `yesterday`, `last7`, `last30`, `thisWeek`, `lastWeek`, `thisMonth`,
`lastMonth`, `custom`), whose name the cover lists after the filters, as the reference does.
Both endpoints also take `groupTasks` (default `false`): see [Agrupar tarefas](#agrupar-tarefas).
The export also takes `formatHours` (default `false`), the form's "Formatar coluna: Total de horas?":
the PDF then writes each line's hours as `2h 14m 50s` instead of `2,247222`, as the screen does.
Excel keeps them as numbers (`0.00`) either way, so they can be summed.
It returns a private attachment download. Excel means modern `.xlsx`, matching the reference.

The reference is `timesheet-por-cliente-2026-12-01-09h-49m-27s.xlsx` provided by the user.
Its three tabs and exact column order are preserved:

1. **Filtro aplicado**: title, date range, generation time (`dd/mm/yy hh:mm:ss`, company time
   zone) and one line per filter in the reference's order (Quadro, Cliente, Projeto, Equipe,
   Usuário, Tags when chosen, then the period's name), Arial, gridlines hidden.
2. **Timesheet Por Cliente**: Quadro, Cliente, Projeto, Tipo, Equipe, Centro de custo, Usuário,
   ID da tarefa principal, Título da tarefa principal, ID da Tarefa, Título da tarefa, Urgente,
   Data, Total de horas, Horas registradas automaticamente?, Etapa, Tags,
   Código customizado de cliente.
3. **Justificativa**: Data, Usuário, Justificativa, ID da Tarefa, Título da tarefa.

Lines are ordered by client, project, person, task number, then day, as in the reference.
One detail row is a saved time record/day. Hours are numeric decimal hours, including negative
manual corrections; dates are native Excel dates and IDs are numbers. Text remains literal,
including task titles beginning with `=`. Timers are automatic, manual adjustments are not, and
imported records have unknown origin. Running timers are split at company-local midnights
through the generation instant. The recorded stage, rather than the task's current stage, is
used; missing historical stages remain blank. Equipe names one team: the filtered team, or else
the first team the person joined (earliest membership, then team name; owner, 2026-12-10). The
reference names the task's team instead, which this database does not record. Multiple
memberships do not multiply hours. Cost centres are unavailable and remain blank (the
reference fills them from the team's cost centre). The reference's last column, Custo por hora,
is left out (owner, 2026-12-10). Main-task details are only
included when the reader can see that task. Daily justifications are user/day records, so task,
client, project, tag and board selections do not filter them; team/user/date selections do.
They have no task link, leaving the two task columns blank.

PDF retains all 18 columns on landscape A2 pages, with wrapped text and repeated headers, plus
a justification section. XLSX keeps the reference's tab order and lays both lists out as Excel
tables (`Table1`, `Table2`, style TableStyleMedium2 without stripes; an empty list keeps one
blank row so Excel opens it without repairs), with the reference's cell formats: text columns
`@`, task ids `0`, Data `d/m/yy`, Total de horas `0.00` (the stored value keeps full precision).
ExcelJS 4.4.0 and PDFKit 0.21.0 are MIT licensed; exact versions are pinned. ExcelJS is a mature
release (registry last modified 2024-12-20); PDFKit's registry update was 2026-11-20.
Upstream: <https://github.com/exceljs/exceljs>, <https://github.com/foliojs/pdfkit>.

### Agrupar tarefas

The switch right of Até, off by default, lists each task once with its hours summed over the
period, instead of one line per time entry (owner, 2026-12-11). It applies to the screen, Excel and
PDF; Revisar filtros keeps it and Limpar filtros turns it off. Filtro aplicado then says "Tarefas
agrupadas". Total de horas is the same either way: PostgreSQL groups exactly the entries the
ungrouped report lists (`apps/api/src/reports/task-groups.ts`), after visibility and filters, and
pages count tasks. Lines are ordered by client, project and task number.

The columns that can differ between the entries of a task never show one entry's value as the
whole task's:

| Column | Grouped line |
| --- | --- |
| Usuário | everyone with time on the task in the period, in alphabetical order |
| Equipe | the team of each of those people (the same rule as above), each named once |
| Data | the day, as a date, when all the time is on one day; otherwise text from the first to the last day worked (`23/11/2026 a 27/11/2026`) |
| Total de horas | the sum, negative corrections and running timers included |
| Horas registradas automaticamente? | `Sim` when all the time was, `Não` when none was, otherwise `Parcialmente` |
| Etapa | every recorded stage, in alphabetical order; entries without one add nothing |

Every other column belongs to the task, so it is the same on all its entries. Justificativa does
not change: justifications are per person and day, not per task.

## Horas por projeto

`POST /api/v1/reports/hours` takes the same filters without a format. It returns company/period
metadata, applied filter labels, total seconds, client totals, and each person's client/project
totals and useful seconds. Its form has the same Formato choice as the Timesheet: Consultar na
tela shows the report, Excel and PDF download it through `POST /api/v1/reports/hours/export`,
which takes the same body as `/reports/timesheet/export` (filters, `format`, optional `period`)
and reads exactly the data of `POST /reports/hours`.
`GET /api/v1/reports/options` supplies complete visible choices and the company-local date.

The PDF (`apps/api/src/reports/export-hours-pdf.ts`) follows Runrun.it's "Horas por projeto"
report on A4 pages, without its logo or branding: title, "Relatório gerado em Quinta, 10 de
Dezembro de 2026, 09:31 hs", Filtro aplicado with every filter on one line (Todos os quadros
included, the period's name last), company, "Período: De … Até …", the Resumo por Cliente
table (Total, then clients), then one table per person in name order with "Horas Úteis: …" and
"· Férias: N dias" when they had any, as on screen. Inside a table clients, and each client's
projects, come with the most hours first. A person's table starts on a new page when it does not
fit what is left of one; pages read "Página n/total". Durations are written `760h 39m 52s` and
shares `3,17%` (`reportDuration`/`reportPercentage` in `@rr/shared`, also used on screen).

Runrun.it has no Excel version of this report, so the XLSX (`export-hours-xlsx.ts`) has its own
plain layout built from the Timesheet workbook's pieces (`xlsx-layout.ts`): the Filtro aplicado
cover, a **Resumo por Cliente** table (Cliente, Horas Registradas, % Horas Registradas: Total,
then clients) and a **Horas por pessoa** table with one row per person, client and project
(Usuário, Horas Úteis, Férias (dias), Cliente, Projeto, Horas Registradas, Horas Registradas /
Horas Úteis). Hours are decimal numbers (`0.00`), shares percentages (`0.00%`); a person without
Horas Úteis has no share (empty cell).

All sums use signed integer seconds. Client percentages divide by report total; per-person
total, client and project percentages divide by that person's useful seconds. A denominator
of zero or below displays an em dash. Useful seconds are the configured weekday load minus
saved time off, using the shared default eight-hour Monday–Friday schedule when absent.
Today includes only the elapsed shift, excluding lunch; future days contribute no capacity.
When configured load differs from shift length, elapsed shift is scaled to that load.
Schedules/memberships are current, since the database does not retain dated versions.

No schema change or migration is required: these are read-only projections of existing data.

## Personalizados (custom SQL reports)

Custom reports are a simple list of cards on the catalogue. **Criar novo**, right of the
"Relatórios" heading, opens the editor; its (?) explains what follows (a SELECT on the views, the
WHERE conditions become filters, read-only, company-wide data). In the editor a person uploads a
`.sql` file (the file picker or a drop on the query box) or pastes the query, tries it with
**Testar** (the first 100 rows) and **Salvar**s it with a name and a description.

Each saved report is then a card like the built-in ones: its name with a pencil that renames it in
place (Enter saves, Esc cancels), its description, **Abrir**, and at the bottom right a bin that
asks "Excluir o relatório "…"?" before deleting. A save, rename or delete shows at once on the
open screens of everyone who may open custom reports ([`docs/live-updates.md`](live-updates.md)).
**Abrir** opens the report's [filter screen](#filtros), where **Editar SQL** goes back to the
editor. We ship the runner, not report content: the queries are the company's own. The editor
lists the readable views and their columns and links the data dictionary in
[`docs/database.md`](database.md#as-visões-coluna-por-coluna).

### Filtros

The filter screen looks like Timesheet Por Cliente's: one field per filter, **Restaurar filtros**,
**Formato** (Consultar na tela, Excel, CSV) and the button. The filters come from the SQL itself.
The SQL is read with PostgreSQL's own parser (`apps/api/src/reports/custom-report-sql.ts`), and
the conditions joined by `AND` at the top of the main query's `WHERE` that compare a column with
values written in the SQL become filters (`custom-report-filters.ts`). The values written are the
filters' defaults:

| In the SQL | Filter |
| --- | --- |
| `col BETWEEN a AND b`, or `col >= a` and/or `col <= b` (also `>`, `<`) | a range: dates, dates and times, numbers or text, from the casts, the values or the view column's type |
| `col = value` | a single choice |
| `col IN (a, b…)` | a multiple choice |
| `col LIKE pattern`, `col ILIKE pattern` | a text, where `%` is any text |

A choice lists the column's values from its view (read as the spreadsheet user, at most 200; with
more, or when the column's view is not clear, the value is typed). Each filter is labelled with
its column, in Portuguese for common columns (`delivered_at` is "Entregue em") and otherwise as its
words (`data_entrega` is "Data entrega").

Every other condition (an `OR`, a function of a column, `IS NULL`, a subquery, conditions inside a
`WITH`) stays in the SQL as written and is listed under **Condições fixas do script**, so nothing
the script does is hidden. A query without `WHERE`, or a `UNION`, has no filters.

Running rewrites the parse tree (`custom-report-binding.ts`): each filter's conditions are written
again with bind parameters (`$1`, `$2`…) in place of the SQL's values, the tree goes back to SQL
text through the deparser, and the person's values travel apart as parameters, never inside the
SQL. A filter emptied drops its condition (an empty range end drops that bound); a list becomes
`col = ANY($n)`. A script without filters runs exactly as written.

The report views compare text ignoring case and accents (collation `rr_ci`), and PostgreSQL 17
refuses `LIKE` and `ILIKE` there. Write `title COLLATE "C" ILIKE '%login%'`: that is still a text
filter.

The parser is [libpg-query](https://github.com/constructive-io/libpg-query-node) 17.8.3 (the
PostgreSQL 17 parser compiled to WebAssembly, so no native build) and the deparser
[pgsql-deparser](https://github.com/constructive-io/pgsql-parser) 17.19.0, both MIT, with
`@pgsql/types` 17.6.2 (MIT). Both were published days before they were added, have no open
issues, and are downloaded about 4.5 and 1.1 million times a week. The PostgreSQL 17 line matches
the oldest server an installation may run.

### Who can use it, and what they see

Only profiles with the permission **Relatórios SQL** (`reports.custom`) reach any
of it; the built-in profiles leave it to Administrador (P.O.), which has every permission. For
everyone else Criar novo and the custom cards do not show, and every route answers 404, as if the
feature did not exist. The queries read the `report_*` views as the spreadsheet user, which **sees
the whole company's data, without each person's visibility rules**. The screen, the permission's
hint and this document say so; grant it only to people who may see everything those views show.

The views are not separated by company: the spreadsheet user reads every company's rows. So an
installation with **more than one company runs no custom report** (`several_companies`), rather
than show one company another's data. Saving and editing still work there.

### Setting it up

Custom reports run as the read-only spreadsheet user, never as the app's own user. Create that user
with `pnpm report-reader` ([Criar o usuário das planilhas](database.md#criar-o-usuário-das-planilhas))
and give the API its URL:

```text
REPORT_READER_DATABASE_URL=postgresql://rr_report_reader:password@db-host:5432/rr?sslmode=verify-full
```

Without it the catalogue explains the setup and links here, and the API refuses to run with
`custom_reports_unavailable` (409, `details.reason = not_configured`). Before every run the API
also checks that the role it logged in as really is that restricted user. A role that is a
superuser, may create roles or databases, bypasses row security, replicates, may create objects in
`public`, can read the `users` or `events` tables, or has no `temp_file_limit` (a role made before
`pnpm report-reader` set its limits: run it again) is refused (`reader_too_powerful`), so a URL
pasted with the app's own user does not quietly run people's SQL with every privilege. A role that
cannot log in gives `connection_failed`, without the connection's details.

### How a query is kept read-only and bounded

Each run, on a connection of its own (`packages/db/src/custom-report-runner.ts`):

- opens `BEGIN READ ONLY` and always ends in `ROLLBACK`;
- declares the SQL as a cursor (`DECLARE … NO SCROLL CURSOR FOR <sql>`) and sends it through the
  extended protocol. Both accept exactly one statement and only a query: `INSERT`, `UPDATE`,
  `DELETE`, DDL, `SET` and a `WITH` that writes are refused by PostgreSQL itself, and two statements
  are refused before either runs. A trailing `;` and comments are fine;
- has `statement_timeout` set before every fetch to what is left of **30 seconds**, so turning it
  off inside the query does not help; a query stopped there is logged as "Tempo esgotado";
- sets `work_mem` to the spreadsheet user's 16 MB. Any role may raise its own `work_mem`, so SQL
  that names `set_config`, or a function that runs SQL written as text (`query_to_xml`,
  `query_to_xml_and_xmlschema`, `query_to_xmlschema`, `ts_stat`, `ts_rewrite`), or a Unicode-escaped
  name (`U&"…"`) is refused before it runs, with SQLSTATE `42501` ("… cannot be used in a custom
  report"). The spreadsheet user's own limits (temporary files, connections) and what they cannot
  hold are in [database.md](database.md#limites);
- fetches at most **10,000 rows** (100 for Testar), plus one to know whether more were left. The
  screen then says the result was cut. The Excel and CSV downloads run the query again with the
  same cap;
- is thrown away afterwards, so nothing the query changed in the session survives.

The spreadsheet user's grants are the last layer: SELECT on the `report_*` views only, so any other
table answers "permission denied". When PostgreSQL refuses a query, the person sees the database's
own message (and the line and column it points at), never a stack or connection details:
`report_query_failed` (422) with `details.message`, `sqlState` and `position`. A run with filters
runs the rewritten SQL, so its errors carry no position.

Before any of that, saving, Testar and every run parse the SQL. A syntax error is
`report_query_failed` with the parser's message and position. SQL that is not one query that only
reads is `custom_report_sql_refused` (422) with `details.reason`: `not_one_select` (none, several,
or not a SELECT), `writes_data` (SELECT INTO, FOR UPDATE, or a WITH that changes data) or
`has_parameters` (`$1`: the filters supply the values). That check gives an early, clear answer; the
layers above are what keep the data safe.

### Saving and the run log

Create, edit and delete are commands with events (`custom_report.created`, `.updated`,
`.deleted`, carrying name, description, SQL and author). Every run, Testar included, is a
`custom_report_run.recorded` event and a row of `custom_report_runs`: who, when, which report, how
it ended, how many rows and how long, never the rows themselves. The log keeps the SQL as saved;
filter values are not kept. People read both through
`report_custom_reports` and `report_custom_report_runs` (data dictionary in `docs/database.md`).
Deleting a report keeps its runs, with the name it had.

### Endpoints

All under `/api/v1`, all needing `reports.custom`:

| Route | What it does |
| --- | --- |
| `GET /reports/custom` | `{availability, items}`: whether this server can run them, and the saved reports without SQL |
| `GET /reports/custom/views` | the views and columns the spreadsheet user can read |
| `POST /reports/custom` | saves `{name, description, sql}` (201) |
| `POST /reports/custom/test` | runs `{sql}` without saving; first 100 rows |
| `GET /reports/custom/:id` | one saved report, with SQL |
| `GET /reports/custom/:id/filters` | `{filters, fixedConditions}`: the filter screen (see [Filtros](#filtros)) |
| `PATCH /reports/custom/:id` | changes name, description or SQL (renaming sends only `name`) |
| `DELETE /reports/custom/:id` | deletes it (204) |
| `POST /reports/custom/:id/run` | `{filters?}`; runs it; up to 10,000 rows |
| `POST /reports/custom/:id/export` | `{format: "xlsx" \| "csv", filters?}`; the same rows as a file |

`filters` maps a filter's id (`f1`, `f2`… in the order of the WHERE) to its value: `{from, to}` for
a range, a text for a choice or a text filter, a list for a multiple choice; `null`, `""` or `[]`
empties it. A filter left out keeps the SQL's value; a value of the wrong shape, or for a filter
the report lacks, is a 400.

A result is `{columns: [{name, kind}], rows, rowCount, rowLimit, isTruncated,
durationMilliseconds}`. `kind` is `number`, `boolean`, `date`, `timestamp` or `text`. Small
numbers come as JSON numbers; `bigint` and `numeric` stay text so no digit is lost; dates and times
are PostgreSQL's own text (the views already give them in the company's time zone).

The CSV is UTF-8 with a BOM, comma-separated, CRLF lines, and quotes as Excel expects. A text cell
starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so a
spreadsheet does not run it as a formula. The Excel file keeps numbers and dates as such, with
the header frozen and filters on. Files are named `relatorio-<name>-<day>.<format>`.

### Not in this version

- Filters from conditions joined by `OR`, or from `HAVING`; a filter on a column computed in the
  SELECT list.
- Scheduled runs and sharing a report outside the people with the permission.
