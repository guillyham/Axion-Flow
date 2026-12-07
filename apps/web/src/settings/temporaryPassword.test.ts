// "Gerar senha" in Configurações › Usuários › Acesso.
import { PASSWORD_MIN_LENGTH } from '@rr/shared';
import { expect, test } from 'vitest';
import { generateTemporaryPassword, TEMPORARY_PASSWORD_LENGTH } from './temporaryPassword.js';

test('a generated temporary password is long enough for the server and easy to read out', () => {
  const password = generateTemporaryPassword();
  expect(password).toHaveLength(TEMPORARY_PASSWORD_LENGTH);
  expect(password.length).toBeGreaterThanOrEqual(PASSWORD_MIN_LENGTH);
  expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]+$/);
});

test('every generated temporary password is different', () => {
  const passwords = new Set(Array.from({ length: 50 }, generateTemporaryPassword));
  expect(passwords.size).toBe(50);
});
