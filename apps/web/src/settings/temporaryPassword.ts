// The temporary password "Gerar senha" suggests in Configurações › Usuários › Acesso: random, from
// the browser's cryptographic source, without characters people mix up when they read it out
// (0 and O, 1, l and I), so the administrator can pass it on by phone.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** How many characters: about 93 bits, far beyond guessing in the time before it is changed. */
export const TEMPORARY_PASSWORD_LENGTH = 16;

export function generateTemporaryPassword(): string {
  // 256 is not a multiple of the alphabet's size: values past the last whole round are drawn again,
  // so every character is equally likely.
  const limit = 256 - (256 % ALPHABET.length);
  const characters: string[] = [];
  while (characters.length < TEMPORARY_PASSWORD_LENGTH) {
    for (const value of crypto.getRandomValues(new Uint8Array(TEMPORARY_PASSWORD_LENGTH))) {
      if (value >= limit || characters.length === TEMPORARY_PASSWORD_LENGTH) continue;
      characters.push(ALPHABET[value % ALPHABET.length]!);
    }
  }
  return characters.join('');
}
