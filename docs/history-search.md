# Search and "Perguntar": asking the task history

Axion Flow searches tasks by their words and, when the PostgreSQL server has `pgvector`, by
meaning too. On top of that search, **Perguntar** answers questions about the task history with
evidence from the records: no language model writes the answers, and no task text leaves the
server.

- [Asking the history](#asking-the-history)
- [How answers are picked](#how-answers-are-picked)
- [The shared search signal](#the-shared-search-signal)
- [Local meaning search](#local-meaning-search)
- [Tests and benchmarks](#tests-and-benchmarks)

## Asking the history

Click the Axion Flow mark in the top bar (or **Perguntar ao assistente** in **Buscar em tudo**,
which hands it what you typed) and ask, for example, "quais foram as melhorias recentes no
relatório de vendas?". `GET /api/v1/ask?q=...&topic=...&offset=...` returns deterministic evidence
from the task records the asker can see.

- **Lists and single answers.** "Quais…" and plural questions list up to eight matching tasks with
  a count ("Encontrei 7 tarefas."); "quando…"/"quem…" questions show one task with its recorded
  dates, people and at most five related tasks.
- **Follow-ups.** Conversational words ("teve", "somente", "essa", "melhorias") never drive
  matching; "recente(s)"/"último(s)" sort newest first. A question with no topic of its own
  ("teve somente essa?") is a follow-up: the client sends back the previous answer's
  `topic.text`, and the answer says which topic it kept.
- **People, boards, projects, clients, types.** Names the asker can see filter the tasks instead
  of being searched for: a person by any part of their name, a board by its full name ("quais
  tarefas a Maria fez na Sprint 12?"; a one-word board name counts after "quadro"). A person's
  tasks are those they are assigned to or logged visible time on, newest first, and the answer
  says how it read the names. Projects, clients and task types filter the same way ("do projeto
  Portal", "do cliente Acme", "do tipo Bug"; one-word names after their kind word). A person's
  name of five or more letters is still found with one letter wrong.
- **Status and period.** A status ("entregues", "em aberto"/"abertas", "em andamento",
  "atrasadas") and a period ("hoje", "ontem", "esta semana", "semana passada", "em novembro",
  "março de 2025", "em 2025", "últimos 30 dias") narrow the tasks: calendar days in the company's
  time zone, weeks from Monday, a delivered task dated by its delivery and an open one by its
  start. A follow-up that says only a status or period ("só as entregues") refines the previous
  question.
- **Hours.** "Quantas horas…" adds up the visible time on the tasks found, and "quem mais
  trabalhou…" lists people by hours; there a period means the days the time was logged.
- **Paging and buttons.** A list answer pages with **Ver mais** (`offset`/`nextOffset`, up to 200
  tasks), and the latest answer offers one-click follow-ups (**Só as entregues**, **Só as
  abertas**, **Mais recentes**, **Quantas horas?**) that keep its topic.
- **Exact numbers.** Counts and hours are exact: PostgreSQL counts every visible task that names
  the topic or passes the filters. The ranked search only picks which tasks the page shows; tasks
  found only by meaning are counted apart ("E mais 2 parecidas"), never in the exact numbers.
  `apps/api/src/routes/ask.load.regression.test.ts` keeps answers under 1.5 s on about 60,000
  synthetic tasks.
- **Comments.** Comments written by people (never by integration bots) are indexed with the title
  and description, so a comment can answer a question; the card then says whose comment it quotes.
- **Close matches.** Tasks the meaning search finds very close (cosine distance ≤ 0.15) count as
  matches even without the question's words and are marked **Parecida**.
- **Excerpts.** Excerpts are prose sentences around the question's words; pasted JSON, XML paths
  and code are left out unless the question asks about code. Passages come from the search index,
  so an unindexed task can have an empty excerpt until indexing catches up.
- **Imported tasks** use their original Runrun.it dates; missing dates and authors stay
  explicitly unknown.

The button can be dragged to any window edge with the mouse, a finger or the arrow keys; its
place is kept per person in `localStorage` (`rr.assistant.place.<userId>`). The conversation stays
while you change screens until **Limpar conversa**; Esc closes the panel. Each found task is one
line (number, title, when it was delivered or since when it is open, board); its details are one
click away, on the task.

## How answers are picked

Without a model writing anything:

- **Word forms.** Question words match whole words, a hyphenated acronym joined (`NFS-e` =
  `nfse`), long words by their start, and other forms by the Portuguese stem PostgreSQL's text
  search uses ("notas canceladas" finds "Cancelar nota"; "iss" never matches inside "issue").
- **Synonyms.** `apps/api/src/search/synonyms.ts` lists groups of words people use for the same
  thing (erro / bug / falha…); extend it with your own vocabulary.
- **Order.** Relevance answers put tasks naming the topic in their title first, then in the
  description, then only in a comment, with extra weight for every word and for the exact phrase.
- **Quotes.** Up to three sentences quoted word for word, preferring a reason for "por que…", a
  date for "quando…" and steps for "como…". With pgvector, the local model also lifts the sentence
  closest in meaning to the question, by at most as much as one more question word.
- **Task numbers.** A number anywhere in the question (`#1234` or `1234`) selects that task
  directly; inaccessible numbers never fall back to other results or disclose a hidden count.

## The shared search signal

`TaskSearchSignal` in `apps/api/src/search/` is the one ordered search interface behind the global
search picker, the MCP `search_tasks` tool and history answers. With pgvector installed, the
default implementation combines indexed text and local meaning search through reciprocal rank
fusion; without it, it uses indexed text alone. Task numbers and exact phrases keep priority.
History questions keep a bounded Portuguese query expansion.

Hybrid ranking considers up to 200 tasks from bounded text/nearest-neighbour candidate windows;
it is not an exhaustive export. Heavily restricted accounts can get fewer meaning hits if
inaccessible passages fill the candidate window. Visibility is checked before pagination;
permissions, results and excerpts are never cached. A small bounded cache holds query vectors
only.

## Local meaning search

### Enabling it

Install `vector` on the PostgreSQL server (17 or newer) before migrating, then run
`pnpm search:reindex` after importing historical tasks (for an external server, set
`DATABASE_URL` as for the API). In a container, run
`docker compose exec api node --import tsx src/search/reindex-cli.ts` from `/app/apps/api`.

The command reports progress and resumes its checkpoint and unfinished jobs.
`pnpm search:reindex --restart` restarts the scan and rebuilds the projection, including repair of
missing passages. Bulk inference uses 64 tasks per batch by default; `--batch-size=1` through
`--batch-size=256` selects another bounded size. The live worker uses smaller batches and runs the
model on a thread of its own, so inference never holds up the outbox, webhooks or database
connections. Each call to the model takes passages while their count × the longest passage stays
within 1,024 words (four full passages, or up to sixteen short comments), which bounds the memory
the model keeps: about 630 MB at peak instead of 1 GB for sixteen full passages.

If `vector` is installed after the schema exists, run `SELECT rr_enable_task_vectors()` as the
table owner before reindexing. It creates the real vector column and HNSW index. Existing report
views and spreadsheet grants are unchanged. Server preparation is in
[deployment.md](deployment.md#enabling-local-meaning-search).

### The model

Embeddings run on the server CPU through Transformers.js, using the pinned q8
`Xenova/multilingual-e5-small` model (MIT, 384 dimensions), with E5's query/passage prefixes.
Model files download from Hugging Face once; task and question text never go to an inference API.
`RR_MODELS_DIR` selects the cache (`pnpm dev` uses the repository's `.data/models`; Compose shares
the `rr-models` volume between `questions`, `api` and `worker`). The cache is about **129 MiB**.
`RR_MODELS_OFFLINE=true` forbids further downloads once cached. No model is loaded in the browser.
The runtime's unused Sharp image import is replaced by the fail-closed MIT adapter in
`vendor/text-only-sharp`; image pipelines are intentionally unsupported.

### The index

The outbox queues task ids and revisions; a separate index loop cleans title, description and
people's comments into overlapping 220-word passages (40 words of overlap) and publishes batches
atomically. The model embeds each passage's prose without pasted code; the stored passage keeps
it for quoting. A concurrent edit makes an obsolete batch discard its work. Deleting a task
removes its passages at once, even while workers are offline. The index is a rebuildable
projection: its bookkeeping writes no task-history events.

A task asked for in the last two hours (created, edited, commented) is indexed first, newest
first, at any hour. Older requests are the backlog: an import, a model change. The worker
indexes them only when `RR_SEARCH_BACKLOG_HOURS` allows, as a window such as `00:10-07:00` in
the company's time zone, every day; on a small server that keeps the model from competing with
people at work. The default is `always`; docker compose uses `00:10-07:00`. The
worker logs `search backlog waiting` and `search backlog running` when it changes.

Searching embeds only the question, reads stored vectors and passages, groups the best passage
per task and checks visibility before pagination. If the model cannot load, text search keeps
working and the worker retries failed jobs. Before the first indexing catches up, excerpts can be
empty and search falls back to indexed text.

The index version includes the model revision, its precision and the passage format. When a
release changes it, the worker reindexes every task by itself; reading comments makes that first
pass longer on large histories. Deploy API and worker from the same revision, and stop old workers
before replacing a model version.

Without pgvector (for example the PostgreSQL binaries `pnpm dev` downloads), passages are indexed
without downloading a model and text search keeps working.

## Tests and benchmarks

Default tests use deterministic fake embeddings and never download weights. Opt in to the real
model with `RR_TEST_REAL_MODEL=true pnpm test apps/api/src/search/embedding.real-model.test.ts`
(PowerShell: set `$env:RR_TEST_REAL_MODEL='true'` first). `pnpm exec tsx scripts/embedding-quality.ts`
compares E5 and multilingual MiniLM on synthetic Portuguese questions. `scripts/vector-benchmark.ts`
measures a real-model reindex of 60,000 synthetic tasks on the isolated PGlite vector harness; it
does not connect to any development database. Production hardware and native PostgreSQL vector
performance still need verification on the deployment host.
