// Scans a public copy (the folder `pnpm export:public` fills) for what must never be published:
// secrets, credentials in connection strings, local paths, tunnel hosts, real phone numbers,
// private files, and the private company terms in private/public-export-leak-terms.txt. That
// list is itself never exported, so a public clone runs only the generic rules.
// See docs/public-export.md. Findings name the file, line and rule, never the matched text.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const PRIVATE_TERMS_FILE = 'private/public-export-leak-terms.txt';

export type Leak = { file: string; line: number; rule: string };

type TextRule = { rule: string; pattern: RegExp; allowed?: (match: RegExpExecArray) => boolean };

// Placeholder passwords the documentation and tests use in connection strings.
const PLACEHOLDER_PASSWORDS = new Set([
  'password',
  'change-me',
  'rr',
  'pw',
  'senha',
  'dbpassword',
  'encoded-password',
  'app-password',
  'migrator-password',
  'administrator-password',
]);
// Fictional phone numbers the tests use; any other Brazilian-looking number is a finding.
const FICTIONAL_PHONES = new Set(['(11) 98765-4321']);

function isPlaceholderPassword(match: RegExpExecArray): boolean {
  const password = match[1] ?? '';
  return PLACEHOLDER_PASSWORDS.has(password) || password.startsWith('${');
}

const TEXT_RULES: TextRule[] = [
  { rule: 'private key', pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g },
  {
    rule: 'GitHub token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g,
  },
  { rule: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { rule: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { rule: 'model provider key', pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}/g },
  { rule: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { rule: 'Hugging Face token', pattern: /\bhf_[A-Za-z0-9]{30,}/g },
  { rule: 'npm token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { rule: 'GitLab token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  {
    rule: 'password in a connection string',
    pattern: /\b[a-z][a-z0-9+]*:\/\/[^\s:/@'"`]+:([^\s@/'"`]+)@/g,
    allowed: isPlaceholderPassword,
  },
  {
    rule: 'tunnel host',
    pattern: /\bfwt\.app\.br\b|\bngrok(?:-free)?\.(?:io|app)\b|\btrycloudflare\.com\b/gi,
  },
  { rule: 'local user folder', pattern: /\b[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}[A-Za-z]/g },
  { rule: 'local user folder', pattern: /(?:^|[\s'"`(])\/(?:Users|home)\/[a-z][\w.-]*\//g },
  {
    rule: 'phone number',
    pattern: /\(\d{2}\) ?9?\d{4}-\d{4}/g,
    allowed: (match) => FICTIONAL_PHONES.has(match[0]),
  },
];

/** Files that are private by name wherever they sit (the export already drops them). */
function privateFileRule(file: string): string | undefined {
  const name = basename(file);
  if (name === '.env' || (name.startsWith('.env.') && name !== '.env.example')) return 'env file';
  const top = file.split('/')[0];
  if (top === '.data' || top === '.claude' || top === 'private') return 'private folder';
  return undefined;
}

/** Folds case and accents, keeping one character per character so line breaks stay put. */
function folded(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export type PrivateTerms = {
  terms: { term: string; listLine: number }[];
  /** Known leaks another branch is fixing, accepted explicitly until it merges. */
  allowed: { file: string; term: string }[];
};

/** Reads the private term list's format (see the file's header). */
export function parsePrivateTerms(text: string): PrivateTerms {
  const result: PrivateTerms = { terms: [], allowed: [] };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    if (line.startsWith('allow\t')) {
      const [, file, term] = line.split('\t');
      if (file && term) result.allowed.push({ file, term: folded(term) });
      return;
    }
    result.terms.push({ term: folded(line), listLine: index + 1 });
  });
  return result;
}

function termPattern(terms: PrivateTerms['terms']): RegExp | undefined {
  if (terms.length === 0) return undefined;
  const alternatives = terms
    .map(({ term }) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+'))
    .sort((a, b) => b.length - a.length);
  // Whole words only: a term never matches inside a longer word or identifier.
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let position = text.indexOf('\n'); position !== -1 && position < index;) {
    line++;
    position = text.indexOf('\n', position + 1);
  }
  return line;
}

function textRuleLeaks(file: string, text: string): Leak[] {
  const leaks: Leak[] = [];
  for (const { rule, pattern, allowed } of TEXT_RULES) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (!allowed?.(match)) leaks.push({ file, line: lineOf(text, match.index), rule });
    }
  }
  return leaks;
}

function termLeaks(file: string, text: string, terms: PrivateTerms, pattern: RegExp): Leak[] {
  const leaks: Leak[] = [];
  const foldedText = folded(text);
  pattern.lastIndex = 0;
  for (let match = pattern.exec(foldedText); match; match = pattern.exec(foldedText)) {
    const found = match[0].replace(/\s+/g, ' ');
    const isAllowed = terms.allowed.some((entry) => entry.file === file && entry.term === found);
    if (isAllowed) continue;
    const listLine = terms.terms.find(({ term }) => term === found)?.listLine;
    leaks.push({
      file,
      line: lineOf(foldedText, match.index),
      rule: `private term (list line ${listLine})`,
    });
  }
  return leaks;
}

/**
 * Every leak in the given files of a public copy. Binary files (images) are not read: review
 * them by eye before publishing.
 */
export async function findLeaks(
  folder: string,
  files: readonly string[],
  privateTerms: PrivateTerms = { terms: [], allowed: [] },
): Promise<Leak[]> {
  const pattern = termPattern(privateTerms.terms);
  const leaks: Leak[] = [];
  for (const file of files) {
    const fileRule = privateFileRule(file);
    if (fileRule) leaks.push({ file, line: 0, rule: fileRule });
    const text = await readFile(join(folder, file), 'utf8');
    if (text.includes('\0')) continue;
    const fileLeaks = textRuleLeaks(file, text);
    if (pattern) fileLeaks.push(...termLeaks(file, text, privateTerms, pattern));
    leaks.push(...fileLeaks.sort((a, b) => a.line - b.line));
  }
  return leaks;
}

/** The private term list of a source checkout, or none in a public clone (it is never exported). */
export async function readPrivateTerms(sourceRoot: string): Promise<PrivateTerms | undefined> {
  try {
    return parsePrivateTerms(await readFile(join(sourceRoot, PRIVATE_TERMS_FILE), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
