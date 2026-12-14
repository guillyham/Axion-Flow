// Fills the empty descriptions of tasks board rules created on another board before the fix of
// 2026-12-10, from their source tasks, and of chain steps created before the fix of 2026-12-14, from
// their main tasks (fill-rule-created-descriptions.ts). A dry run unless
// `--apply` is given: it lists the task numbers it would fill, and writes nothing.
//
//   pnpm db:fill-rule-descriptions [--apply]                    (the `pnpm dev` database, reads .env)
//   pnpm --filter @rr/api db:fill-rule-descriptions [--company <id>] [--since <YYYY-MM-DD>] [--apply]
//                                                               (DATABASE_URL from the environment)
//
// `--since` is the first creation day looked at, midnight in São Paulo; by default the day the
// first board rule shipped. Safe to run again: a filled task is no longer found.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { companies, createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import {
  FIRST_AFFECTED_DAY,
  fillRuleCreatedDescriptions,
  type FillReport,
} from './fill-rule-created-descriptions.js';

function sinceOf(day: string | undefined): Date {
  if (day === undefined) return FIRST_AFFECTED_DAY;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`--since must be YYYY-MM-DD, not ${day}`);
  return new Date(`${day}T00:00:00-03:00`);
}

function numbers(list: number[]): string {
  return list.length === 0 ? 'none' : list.map((number) => `#${number}`).join(', ');
}

function print(report: FillReport, apply: boolean): void {
  if (!apply) {
    console.log(`  would fill ${report.found.length}: ${numbers(report.found)}`);
    return;
  }
  console.log(`  filled ${report.filled.length}: ${numbers(report.filled)}`);
  for (const skipped of report.skipped) {
    console.log(`  left as it is: #${skipped.number} (${skipped.reason})`);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      company: { type: 'string' },
      since: { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  const since = sinceOf(values.since);
  const apply = values.apply === true;
  const db = createDb(loadConfig().databaseUrl);
  try {
    const all = await db.select({ id: companies.id, name: companies.name }).from(companies);
    const chosen = values.company ? all.filter((company) => company.id === values.company) : all;
    if (chosen.length === 0) throw new Error(`No company ${values.company ?? ''}`);
    const mode = apply ? 'Filling' : 'Dry run (add --apply to write):';
    for (const company of chosen) {
      console.log(
        `${mode} tasks created by board rules or as chain steps since ${since.toISOString()} in ${company.id}`,
      );
      print(await fillRuleCreatedDescriptions(db, company.id, { since, apply }), apply);
    }
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(
      `db:fill-rule-descriptions failed: ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  });
}
