// The username people log in with (decided 2026-11-28: there is no email login). It is unique
// across all companies, because the login form asks for the username alone. The same rule is
// used by the API, the seed script, the Runrun.it importer and the web app.
import { z } from 'zod';
import { cleanText } from './text.js';

export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = 64;

/** Letters a–z, digits, `.`, `-` and `_`; nothing else, so a username is easy to type and read. */
const USERNAME_PATTERN = /^[a-z0-9._-]+$/;

/** A username as people type it: cleaned (text.ts) and lower-cased before it is checked. */
export const usernameInput = z
  .string()
  .overwrite(cleanText)
  .toLowerCase()
  .pipe(
    z
      .string()
      .min(USERNAME_MIN_LENGTH)
      .max(USERNAME_MAX_LENGTH)
      .regex(USERNAME_PATTERN, 'Use only letters, digits, ".", "-" and "_"'),
  );

/** Used when a text has nothing that can become a username. */
const FALLBACK_USERNAME = 'usuario';

/**
 * A valid username made from any text (a Runrun.it user id, a name, an email's local part):
 * accents dropped, lower-cased, every other character a dash, no dashes or dots at the ends.
 * It may already be taken; `withSuffix` makes another one.
 */
export function usernameFrom(text: string): string {
  const withoutAccents = text.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const slug = withoutAccents
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, USERNAME_MAX_LENGTH);
  if (slug.length < USERNAME_MIN_LENGTH) return FALLBACK_USERNAME;
  return slug;
}

/** Short words between names that make poor usernames (`João da Silva` → `joao.silva`). */
const NAME_PARTICLES = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

/** A name's words, without accents, lower-cased, keeping only letters and digits. */
function nameParts(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ''))
    .filter((word) => word.length >= USERNAME_MIN_LENGTH && !NAME_PARTICLES.has(word));
}

/**
 * The usernames to try for a person, best first (decided 2026-11-28 for imported people): the
 * first name (`Aércio Silva` → `aercio`), then the first and the next name (`aercio.silva`).
 * Empty when no part of the name is long enough; whoever calls it falls back to something else.
 * When all are taken, the caller numbers the last one (`withSuffix`).
 */
export function usernamesFromName(name: string): string[] {
  const [first, second] = nameParts(name);
  if (first === undefined) return [];
  const firstOnly = first.slice(0, USERNAME_MAX_LENGTH);
  if (second === undefined) return [firstOnly];
  // Each half cut so both fit the limit together with the dot.
  const half = Math.floor((USERNAME_MAX_LENGTH - 1) / 2);
  return [firstOnly, `${first.slice(0, half)}.${second.slice(0, half)}`];
}

/** `joao` → `joao-2`, cutting the base so the result still fits `USERNAME_MAX_LENGTH`. */
export function withSuffix(base: string, number: number): string {
  const suffix = `-${number}`;
  return `${base.slice(0, USERNAME_MAX_LENGTH - suffix.length)}${suffix}`;
}
