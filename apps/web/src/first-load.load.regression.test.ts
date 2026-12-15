// Regression: a first visit on a cold browser downloaded and compiled the whole app, one 2.9 MB
// file (845 KB gzipped), before it showed anything (owner, 2026-12-14). The screens and the big
// parts few people open on a visit now load on first use (components/lazyPart.ts), and the shared
// libraries sit in a long-cached file of their own (build-output.ts). This builds the app as
// production does and keeps what opening a board downloads within a budget, so a static import in
// the wrong place cannot quietly bring the editor, the charts or the settings back into it.
// A load test (`pnpm test:load`): the build takes a while, so `pnpm test` leaves it out.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { build, type Rollup } from 'vite';

/**
 * Gzipped sizes, as nginx sends them, with room for the app to grow a little. Measured when the
 * split landed (2026-12-14): entry 170 KB, vendor 157 KB, a board's whole first visit 374 KB.
 * Raise them only for something every screen needs; anything else belongs in a file of its own.
 */
const BUDGET_KB = { entry: 190, vendor: 170, boardFirstVisit: 410 };

/** What only some people open on a visit: in its own file, never in a board's first download. */
const LOADED_ON_FIRST_USE: [string, RegExp][] = [
  ['the text editor', /\/node_modules\/(@tiptap|prosemirror-)/],
  ['the sprint charts', /\/node_modules\/(recharts|d3-)/],
  ['the backups encryption', /\/node_modules\/(age-encryption|@noble)\//],
  ['the task screen', /\/src\/task\/TaskScreen\.tsx$/],
  ['the company settings tabs', /\/src\/settings\/(UsersTab|TypesTab|backups\/BackupsTab)\.tsx$/],
  ['the board automations', /\/src\/automations\/AutomationsPanel\.tsx$/],
  ['the report screens', /\/src\/reports\/(ReportsScreen|custom\/\w+Screen)\.tsx$/],
];

const webRoot = fileURLToPath(new URL('..', import.meta.url));

type Output = (Rollup.OutputChunk | Rollup.OutputAsset)[];

// Written to disk like `pnpm build`: the gzipped copies are written with the files (build-output.ts).
const dist = useTempDir('web-build', { per: 'file' });
let output: Output;

beforeAll(async () => {
  // Vitest runs with NODE_ENV=test, which would make Vite build React's development version.
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const result = await build({
      root: webRoot,
      configFile: `${webRoot}vite.config.ts`,
      logLevel: 'silent',
      build: { outDir: dist.path, emptyOutDir: true },
    });
    output = (Array.isArray(result) ? result[0]! : (result as Rollup.RollupOutput)).output;
  } finally {
    process.env.NODE_ENV = nodeEnv;
  }
}, 180_000);

const chunks = () => output.filter((file): file is Rollup.OutputChunk => file.type === 'chunk');
const slashes = (path: string) => path.replaceAll('\\', '/');

function chunkFor(source: string): Rollup.OutputChunk {
  const found = chunks().find((chunk) => slashes(chunk.facadeModuleId ?? '').endsWith(source));
  expect(found, `the build file of ${source}`).toBeDefined();
  return found!;
}

/** A chunk and every chunk it imports statically: what loading it downloads. */
function withStaticImports(start: Rollup.OutputChunk, into = new Set<Rollup.OutputChunk>()) {
  if (into.has(start)) return into;
  into.add(start);
  for (const name of start.imports) {
    withStaticImports(
      chunks().find((chunk) => chunk.fileName === name)!,
      into,
    );
  }
  return into;
}

/** The gzipped copy the build wrote beside a file (build-output.ts), as nginx sends it. */
function gzippedCopy(fileName: string): Buffer {
  const path = join(dist.path, `${fileName}.gz`);
  expect(existsSync(path), `${fileName}.gz`).toBe(true);
  return readFileSync(path);
}

function gzippedKb(files: Iterable<Rollup.OutputChunk>): number {
  let bytes = 0;
  for (const file of files) bytes += gzippedCopy(file.fileName).length;
  return Math.round(bytes / 1024);
}

const entry = () => chunks().find((chunk) => chunk.isEntry)!;
const vendor = () => chunks().find((chunk) => chunk.name === 'vendor')!;

/** Opening a board on a cold browser: the app's entry, the board screen, and what they import. */
function boardFirstVisit(): Set<Rollup.OutputChunk> {
  const visit = withStaticImports(entry());
  return withStaticImports(chunkFor('src/routes/board.tsx'), visit);
}

test('the entry file stays within its budget', () => {
  expect(gzippedKb([entry()])).toBeLessThanOrEqual(BUDGET_KB.entry);
});

test('the shared libraries are a file of their own, with no app code, within its budget', () => {
  const modules = Object.keys(vendor().modules).map(slashes);
  expect(modules.some((id) => id.includes('/node_modules/react-dom/'))).toBe(true);
  expect(modules.filter((id) => id.includes('/apps/web/src/'))).toEqual([]);
  expect(entry().imports).toContain(vendor().fileName);
  expect(gzippedKb([vendor()])).toBeLessThanOrEqual(BUDGET_KB.vendor);
});

test("a board's first visit downloads only the board, within its budget", () => {
  const visit = boardFirstVisit();
  expect(gzippedKb(visit)).toBeLessThanOrEqual(BUDGET_KB.boardFirstVisit);
  const modules = [...visit].flatMap((chunk) => Object.keys(chunk.modules)).map(slashes);
  for (const [part, pattern] of LOADED_ON_FIRST_USE) {
    expect(
      modules.filter((id) => pattern.test(id)),
      `${part} in a board's first visit`,
    ).toEqual([]);
  }
});

test('every script and style sheet has a gzipped copy with the same content', () => {
  const textFiles = output.filter((file) => /\.(js|css)$/.test(file.fileName));
  expect(textFiles.length).toBeGreaterThan(10);
  for (const file of textFiles) {
    const written = readFileSync(join(dist.path, file.fileName));
    expect(gunzipSync(gzippedCopy(file.fileName)).equals(written), file.fileName).toBe(true);
  }
});

test('the fonts are files of the build, none written into a style sheet', () => {
  // The Content-Security-Policy allows fonts only as the app's own files (nginx.conf, font-src
  // 'self'), and only a production build writes small files into the style sheets.
  const styleSheets = output.filter((file) => file.fileName.endsWith('.css'));
  const text = styleSheets
    .map((file) => readFileSync(join(dist.path, file.fileName), 'utf8'))
    .join('');

  expect(text).toMatch(/url\(\/assets\/ibm-plex-sans-latin-400-normal-[\w-]+\.woff2\)/);
  expect(text).not.toContain('url(data:font');
});
