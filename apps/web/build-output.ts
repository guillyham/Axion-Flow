// How the production build lays out its files (vite.config.ts), for a quick first visit on a cold
// browser (owner, 2026-12-14: the app was one 2.9 MB file, downloaded and compiled before anything
// showed). The screens and big parts load on first use (src/components/lazyPart.ts); this file
// puts the shared libraries in a long-cached file of their own and writes a gzipped copy of every
// text file, which nginx sends as it is (nginx.conf, `gzip_static`). src/first-load.load.
// regression.test.ts keeps the first download within its budget.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, constants } from 'node:zlib';
import type { Plugin } from 'vite';

/**
 * The libraries every screen runs on. They change only when a dependency is updated, so after a
 * deploy of the app's own code browsers keep them from their cache (build files are cached for a
 * year, nginx.conf). Only what the first screen needs anyway belongs here: a library that one part
 * uses (the editor, the charts) stays in that part's file, or every visit would download it.
 */
const VENDOR_PACKAGES = new Set([
  'react',
  'react-dom',
  'scheduler',
  'use-sync-external-store',
  '@tanstack/react-query',
  '@tanstack/query-core',
  '@tanstack/react-router',
  '@tanstack/router-core',
  '@tanstack/history',
  '@tanstack/store',
  '@tanstack/react-store',
  'i18next',
  'react-i18next',
  'zod',
  'ulid',
]);

/** The package a module under node_modules belongs to (`@scope/name` or `name`), else null. */
export function packageOf(moduleId: string): string | null {
  const path = moduleId.replaceAll('\\', '/');
  const start = path.lastIndexOf('/node_modules/');
  if (start === -1) return null;
  const [first, second] = path.slice(start + '/node_modules/'.length).split('/');
  if (first === undefined) return null;
  return first.startsWith('@') ? `${first}/${second}` : first;
}

/** Rollup's `manualChunks`: the shared libraries go in `vendor`, the rest where Rollup puts it. */
export function vendorChunk(moduleId: string): string | undefined {
  const name = packageOf(moduleId);
  return name !== null && VENDOR_PACKAGES.has(name) ? 'vendor' : undefined;
}

/** The build's files that compress well; images and fonts are compressed already. */
const COMPRESSIBLE = /\.(js|css|svg|json)$/;

/**
 * Writes `<file>.gz` beside each text file of the build, at gzip's best level: nginx sends it to
 * browsers that accept gzip (all of them) instead of the file itself, with no work per request.
 * Brotli would be about a fifth smaller still, but neither the nginx image nor Caddy's standard
 * build can send it without an extra module.
 * After the files are written, not before: Vite changes the scripts up to the last moment (the
 * list of files each one preloads), and a copy taken earlier would differ from the file.
 */
export function gzipBuildFiles(): Plugin {
  return {
    name: 'rr-gzip-build-files',
    apply: 'build',
    async writeBundle(options, bundle) {
      const outDir = options.dir!;
      for (const file of Object.values(bundle)) {
        if (!COMPRESSIBLE.test(file.fileName)) continue;
        const content = file.type === 'chunk' ? file.code : file.source;
        const gzipped = gzipSync(content, { level: constants.Z_BEST_COMPRESSION });
        await writeFile(join(outDir, `${file.fileName}.gz`), gzipped);
      }
    },
  };
}
