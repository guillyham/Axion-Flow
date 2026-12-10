// A profile's reaches as the API takes them: each switch only at a reach it offers (`REACHES`).
import { createPermissionProfileBody, updatePermissionProfileBody } from './permission-profile.js';

const accepts = (reaches: Record<string, string>) => [
  createPermissionProfileBody.safeParse({ name: 'Financeiro', reaches }).success,
  updatePermissionProfileBody.safeParse({ reaches }).success,
];

test.each([
  ['tasks.delete', 'team'],
  ['boards.edit_stages', 'administered'],
  ['people.edit', 'all'],
])('%s at %s, a reach it offers, is accepted', (key, reach) => {
  expect(accepts({ [key]: reach })).toEqual([true, true]);
});

test.each([
  ['boards.create', 'all', 'a switch without reaches'],
  ['tasks.delete', 'administered', 'a reach of the board switches'],
  ['people.edit', 'own', 'narrower than it offers'],
  ['tasks.delete', 'everyone', 'no reach at all'],
])('%s at %s is refused: %s', (key, reach) => {
  expect(accepts({ [key]: reach })).toEqual([false, false]);
});
