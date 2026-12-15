// Evaluate the declared grant, including AND/OR choices; never relabel upstream source licenses.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const APPROVED = new Set([
  'MIT',
  'MIT-0',
  'MIT/X11',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'ISC',
  'CC0-1.0',
  'PostgreSQL',
]);
/**
 * Packages allowed under a licence that is not approved in general, by name. The SIL Open Font
 * License covers the IBM Plex font files the web app serves itself (owner approved it for these
 * fonts, 2026-12-15); it asks that its text travel with them (apps/web/public/licenses).
 */
const APPROVED_BY_NAME = new Map([
  ['@fontsource/ibm-plex-sans', 'OFL-1.1'],
  ['@fontsource/ibm-plex-sans-condensed', 'OFL-1.1'],
]);
/** Whether the package may be installed: an approved licence, or its own named exception. */
export function permitsPackage(name: string, license: string): boolean {
  return permitsLicense(license) || APPROVED_BY_NAME.get(name) === license;
}
export function permitsLicense(expression: string): boolean {
  const tokens = expression.match(/\(|\)|\b(?:AND|OR)\b|[^\s()]+/g) ?? [];
  let position = 0;
  let valid = true;
  function term(): boolean {
    const token = tokens[position++];
    if (token === '(') {
      const result = alternatives();
      if (tokens[position++] !== ')') valid = false;
      return result;
    }
    if (!token || ['AND', 'OR', ')'].includes(token)) valid = false;
    return APPROVED.has(token ?? '');
  }
  function combined(): boolean {
    let result = term();
    while (tokens[position] === 'AND') {
      position++;
      const next = term();
      result = result && next;
    }
    return result;
  }
  function alternatives(): boolean {
    let result = combined();
    while (tokens[position] === 'OR') {
      position++;
      const next = combined();
      result = result || next;
    }
    return result;
  }
  const allowed = alternatives();
  return valid && position === tokens.length && allowed;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 5_000_000) throw Error('License inventory exceeds limit');
  }
  const inventory = JSON.parse(input) as Record<string, { name: string; versions: string[] }[]>;
  let refused = 0;
  for (const [license, packages] of Object.entries(inventory)) {
    for (const pkg of packages) {
      if (permitsPackage(pkg.name, license)) continue;
      console.error(`${pkg.name}@${pkg.versions.join(',')}: ${license}`);
      refused++;
    }
  }
  if (refused) process.exitCode = 1;
  else console.log('All installed package grants match the approved license families.');
}
