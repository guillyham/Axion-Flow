// The check a pasted age public key gets when Configurações › Backup saves it (backups design,
// "Encryption key"). On its own, apart from encrypt.ts's streams, so the settings command can use
// it: it is pure CPU, with no file, network or clock.
import { Encrypter } from 'age-encryption';

/**
 * Whether age can encrypt to `publicKey`: its bech32 checksum and its X25519 key are checked, not
 * only its letters (AGE_PUBLIC_KEY_PATTERN), so a mistyped pasted key is refused when saved
 * rather than failing every backup.
 */
export function canEncryptTo(publicKey: string): boolean {
  try {
    new Encrypter().addRecipient(publicKey);
    return true;
  } catch {
    return false;
  }
}
