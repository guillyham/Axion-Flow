# Exporting a public copy

The public project is a **new, separate repository**:
[guillyham/Axion-Flow](https://github.com/guillyham/Axion-Flow). Publish a fresh first commit,
without this repository's history. Do not push a current branch or change this repository's visibility.

From a reviewed, committed checkout with dependencies installed:

```sh
pnpm export:public /path/to/empty/Axion-Flow
```

The target must not exist, be empty, or contain only a `.git` directory from the empty public
repository. The export preserves that directory, copies tracked files only and never commits or
pushes. It refuses occupied targets, source/target overlap, tracked symlinks and submodules.
It never reads the dev database or includes untracked files.

Always omitted:

- `.data/`, `.env` and `.env.*` except `.env.example`;
- `.claude/`, `docs/handoff/`, `docs/tasks/`, `docs/reports/`, `private/`;
- the existing Runrun.it reference screenshots in `docs/design/2026-11-28-runrunit-new-task.png`
  and `docs/design/2026-11-29-runrunit-equipes.png`, and the draft logo contact sheet
  `docs/design/2026-11-29-axion-flow-logo/directions.jpg`;
- the Runrun.it similarity audit `docs/design/2026-12-04-runrunit-similarity-audit.md` and its
  folder `docs/design/2026-12-04-runrunit-similarity-audit/` (Runrun.it crops beside ours);
- Git history and untracked content, including installed dependencies, caches and credentials.

The importer fixtures now use generic task-type names and fictional people/content. No known
company-data fixture is approved for export. If one is found during owner review, replace it
with a synthetic contract fixture or add its path to the export exclusion list before publishing.
The heuristic current/history audit and its limitations are recorded privately in step 1's report.

## Leak check

After copying, `pnpm export:public` scans the copy (`scripts/public-leak-check.ts`) and exits
with an error if it finds a possible leak; the copy stays for review. It looks for secret-shaped
values (private keys and common token formats), passwords in connection strings other than the
documented placeholders, tunnel hosts (the fwt tunnel, ngrok, trycloudflare), local user folders such as
`C:\Users\…` or `/home/…/`, phone numbers other than the fictional test one, `.env` files and
private folders, and every term in `private/public-export-leak-terms.txt`: the company, the
team's real names and Runrun.it ids, client names, internal table names and the real task titles
that were once in fixtures. Terms match without case or accents, as whole words. Findings name
the file, line and rule, never the matched text.

`private/` is never exported, so the term list stays private; a public clone runs only the
generic rules. `scripts/public-leak-check.test.ts` exports this repository into a temporary folder
and fails on any finding, so a leak cannot come back unnoticed. When a new kind of company data
turns up, add its term to the list in the same branch that removes it. A leak another branch is
already fixing can be accepted for a while with an explicit `allow` line in that list (file, term
and reason); remove the line once the fix merges. Images are not read: look at every exported
picture before publishing.

Write test data from scratch. Never copy a real task's title, description or comment, a person's
name, phone or email, or a real response from the Runrun.it cache in `.data/runrunit/` into a
fixture, a test or a design mock.

AI working notes are an owner choice: `CLAUDE.md`, `AGENTS.md`, `.agents/`, `.codex/` and
`docs/superpowers/` are kept by default. Add `--drop-ai-notes` to omit them. Internal handoffs,
task prompts and audit reports are never exported, regardless of that choice.

## Links and formatting

The copy needs no hand edits. A Markdown line that links to a file the copy leaves out (an AI
note, a private folder) is dropped, and the export prints each one; so in our docs such a link
sits on a line of its own, a sentence or a table row, and the text around it still reads without
it (`scripts/public-doc-links.ts`). Files that lost a line are reformatted, and the export fails
when any copied file would fail the `prettier --check .` that the public CI runs
(`scripts/public-format.ts`).

Before publication, review the exported files and licenses, confirm the copyright holder and
the Axion Flow name/trademark, enable GitHub private vulnerability reporting, and make the
first commit yourself. The script is a copy boundary, not proof that every file is publishable.
