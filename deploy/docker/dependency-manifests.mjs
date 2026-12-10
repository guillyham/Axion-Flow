// Writes each workspace package.json without its "scripts", for the images' dependency install.
//
// Docker reuses a build step only while its inputs are unchanged. The install step reads every
// package.json, and those also hold the scripts, so adding one script line used to reinstall every
// dependency in all three images: about 3 GB of build cache and a long, heavy build on the server
// for a change that installs nothing new (owner, 2026-12-10). Without the scripts, a manifest
// changes only when what pnpm installs from it changes. Runtime keeps what Node reads ("type",
// "exports"); no image runs a package script.
//
// Plain JavaScript, because it runs in the image's first stage, before tsx is installed.
// Usage: node dependency-manifests.mjs <output folder> <package.json>...
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The manifest's text without "scripts", formatted the same way every time. */
export function withoutScripts(manifestText) {
  const manifest = JSON.parse(manifestText);
  delete manifest.scripts;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function writeDependencyManifests(outputFolder, manifestPaths) {
  for (const manifestPath of manifestPaths) {
    const target = join(outputFolder, manifestPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, withoutScripts(readFileSync(manifestPath, 'utf8')));
  }
}

const isRunDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (isRunDirectly) {
  const [outputFolder, ...manifestPaths] = process.argv.slice(2);
  if (!outputFolder || manifestPaths.length === 0) {
    throw new Error('usage: node dependency-manifests.mjs <output folder> <package.json>...');
  }
  writeDependencyManifests(outputFolder, manifestPaths);
}
