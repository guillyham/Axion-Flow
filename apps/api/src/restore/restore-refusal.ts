// Why a backup file is not accepted, as one of the codes the screen explains. The message is for
// the log: it never holds a key or anything out of the backup.
import type { RestoreRefusalCode } from '@rr/shared';

export class RestoreRefusal extends Error {
  readonly code: RestoreRefusalCode;

  constructor(code: RestoreRefusalCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RestoreRefusal';
    this.code = code;
  }
}
