// Connects the imported reviews open in a board's Backlog to their delivered main task's Tarefas
// encadeadas (link-imported-chains.ts). A dry run unless `--apply` is given: it lists each review,
// its main task and the steps after it, then the reviews a person has to look at, and writes
// nothing. `--include-made-here` looks at the reviews people made in the app by hand too;
// `--review <number>` looks at that one only, in whatever open stage it is.
//
//   pnpm db:link-imported-chains --board <name or id> [--include-made-here] [--apply]
//                                                                 (the `pnpm dev` database, reads .env)
//   pnpm --filter @rr/api db:link-imported-chains --board <name or id> [--include-made-here] [--apply]
//                                                                 (DATABASE_URL from the environment)
//
// Safe to run again: a review already linked is left alone.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { NOT_LINKED_REASONS } from './imported-chain-match.js';
import { findBoard, linkImportedChains, type LinkReport } from './link-imported-chains.js';

function stepsAfter(steps: LinkReport['links'][number]['stepsAfter']): string {
  if (steps.length === 0) return 'nothing (the review is the last step)';
  return steps
    .map(({ typeName, existingTaskNumber }) =>
      existingTaskNumber === null
        ? `${typeName} (new step)`
        : `${typeName} (existing task #${existingTaskNumber})`,
    )
    .join(', ');
}

function print(report: LinkReport, apply: boolean): void {
  console.log(`${apply ? 'Linked' : 'Would link'} ${report.links.length}:`);
  for (const link of report.links) {
    const { reviewNumber, mainNumber } = link;
    console.log(`  #${reviewNumber} -> main #${mainNumber}, then: ${stepsAfter(link.stepsAfter)}`);
  }
  console.log(`Needs a person ${report.needsPerson.length}:`);
  for (const { number, reason } of report.needsPerson) {
    console.log(`  #${number}: ${reason} (${NOT_LINKED_REASONS[reason]})`);
  }
  console.log(`Already in a chain: ${report.alreadyLinked}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      board: { type: 'string' },
      apply: { type: 'boolean', default: false },
      'include-made-here': { type: 'boolean', default: false },
      review: { type: 'string' },
    },
  });
  if (!values.board) throw new Error('Say which board: --board <name or id>');
  if (values.review !== undefined && !/^[1-9][0-9]{0,8}$/.test(values.review)) {
    throw new Error('Give the review by its number: --review 60755');
  }
  const reviewNumber = values.review === undefined ? undefined : Number(values.review);
  const apply = values.apply === true;
  const includesMadeHere = values['include-made-here'] === true;
  const db = createDb(loadConfig().databaseUrl);
  try {
    const board = await findBoard(db, values.board);
    const mode = apply ? 'Linking' : 'Dry run (add --apply to write):';
    const which =
      reviewNumber === undefined
        ? `${includesMadeHere ? '' : 'imported '}reviews open in the Backlog`
        : `review #${reviewNumber}`;
    console.log(`${mode} ${which} of ${board.name} (${board.id})`);
    print(await linkImportedChains(db, board, { apply, includesMadeHere, reviewNumber }), apply);
  } finally {
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(
      `db:link-imported-chains failed: ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  });
}
