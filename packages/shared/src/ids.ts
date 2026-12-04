import { monotonicFactory } from 'ulid';

const nextUlid = monotonicFactory();

/** New primary key: a 26-char Crockford base32 ULID, strictly increasing within this process. */
export function newId(): string {
  return nextUlid();
}
