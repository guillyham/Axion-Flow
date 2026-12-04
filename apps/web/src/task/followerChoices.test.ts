import { describe, expect, test } from 'vitest';
import { followerChoices } from './followerChoices.js';

const person = (id: string, name: string) => ({ id, name });

/** The company's active people, as `GET /people/followable` lists them. */
const people = [person('m', 'Márcio Membro'), person('a', 'Ana Admin'), person('c', 'Célia Costa')];

describe('the people the Seguidores checklist offers', () => {
  test('every active person of the company, by name, each ticked when following', () => {
    const choices = followerChoices(people, [{ userId: 'c', name: 'Célia Costa' }], '');
    expect(choices).toEqual([
      { id: 'a', name: 'Ana Admin', isFollowing: false },
      { id: 'c', name: 'Célia Costa', isFollowing: true },
      { id: 'm', name: 'Márcio Membro', isFollowing: false },
    ]);
  });

  test('the search ignores accents and capitals and matches anywhere in the name', () => {
    const names = (search: string) =>
      followerChoices(people, [], search).map((choice) => choice.name);
    expect(names('MARCIO')).toEqual(['Márcio Membro']);
    expect(names(' costa ')).toEqual(['Célia Costa']);
    expect(names('ninguém')).toEqual([]);
  });

  test('a follower who is no longer listed (deactivated) still shows, ticked, to be taken off', () => {
    const choices = followerChoices(people, [{ userId: 'x', name: 'Xavier Antigo' }], '');
    expect(choices.at(-1)).toEqual({ id: 'x', name: 'Xavier Antigo', isFollowing: true });
  });
});
