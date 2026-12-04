import {
  usernameFrom,
  usernameInput,
  usernamesFromName,
  USERNAME_MAX_LENGTH,
  withSuffix,
} from './username.js';

test('a username is trimmed and lower-cased', () => {
  expect(usernameInput.parse('  Ana.Silva ')).toBe('ana.silva');
});

test('a username takes letters, digits, dots, dashes and underscores only', () => {
  expect(usernameInput.parse('joao_silva-2.x')).toBe('joao_silva-2.x');
  for (const bad of [
    'ana silva',
    'ana@acme.com',
    'joão',
    '',
    'a',
    'x'.repeat(USERNAME_MAX_LENGTH + 1),
  ]) {
    expect(usernameInput.safeParse(bad).success, bad).toBe(false);
  }
});

test('usernameFrom turns any text into a valid username', () => {
  expect(usernameFrom('joao-silva')).toBe('joao-silva');
  expect(usernameFrom('João da Silva')).toBe('joao-da-silva');
  expect(usernameFrom('  --Ana@@Acme!! ')).toBe('ana-acme');
  expect(usernameFrom('x'.repeat(300))).toHaveLength(USERNAME_MAX_LENGTH);
  for (const text of ['João da Silva', 'Ana@Acme', 'x'.repeat(300)]) {
    expect(usernameInput.safeParse(usernameFrom(text)).success).toBe(true);
  }
});

test('usernameFrom falls back to "usuario" when nothing usable is left', () => {
  expect(usernameFrom('!!!')).toBe('usuario');
  expect(usernameFrom('a')).toBe('usuario');
});

test('withSuffix adds a number and still fits the length limit', () => {
  expect(withSuffix('joao', 2)).toBe('joao-2');
  const long = withSuffix('x'.repeat(USERNAME_MAX_LENGTH), 12);
  expect(long).toHaveLength(USERNAME_MAX_LENGTH);
  expect(long.endsWith('-12')).toBe(true);
});

test('usernamesFromName gives the first name, then the first and the next name', () => {
  expect(usernamesFromName('Aércio Silva')).toEqual(['aercio', 'aercio.silva']);
  expect(usernamesFromName('  JOÃO   Pedro  Souza ')).toEqual(['joao', 'joao.pedro']);
});

test('usernamesFromName skips the little words between names', () => {
  expect(usernamesFromName('João da Silva')).toEqual(['joao', 'joao.silva']);
  expect(usernamesFromName('Maria dos Santos e Souza')).toEqual(['maria', 'maria.santos']);
});

test('usernamesFromName drops what is not a letter or digit inside a name', () => {
  expect(usernamesFromName("Ana D'Ávila-Lopes")).toEqual(['ana', 'ana.davilalopes']);
});

test('usernamesFromName has only the first name when there is no other', () => {
  expect(usernamesFromName('Cher')).toEqual(['cher']);
});

test('usernamesFromName gives nothing when no part of the name is 2 characters long', () => {
  expect(usernamesFromName('G T')).toEqual([]);
  expect(usernamesFromName('  ')).toEqual([]);
});

test('every name made by usernamesFromName is a valid username', () => {
  for (const name of ['Aércio Silva', 'X'.repeat(80) + ' ' + 'Y'.repeat(80)]) {
    for (const username of usernamesFromName(name)) {
      expect(usernameInput.safeParse(username).success, username).toBe(true);
    }
  }
});
