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
    if (permitsLicense(license)) continue;
    for (const pkg of packages) {
      console.error(`${pkg.name}@${pkg.versions.join(',')}: ${license}`);
      refused++;
    }
  }
  if (refused) process.exitCode = 1;
  else console.log('All installed package grants match the approved license families.');
}
