// What the restore program does for its routes (routes/restore.ts); apps/worker/src/restore does it.
import type {
  CheckRestoreBody,
  RestoreStateResponse,
  StartRestoreBody,
  StartRestoreUploadBody,
} from '@rr/shared';
import type { RestoringPerson } from './restore-state.js';

export type RestoreActions = {
  /** Where the restore is; null when none was begun. */
  current(): RestoreStateResponse | null;
  /** Makes room for a file, in place of one sent before that was not restored. */
  beginUpload(body: StartRestoreUploadBody): Promise<RestoreStateResponse>;
  /** The next piece; anywhere but right after what arrived → 409 `restore_piece_misplaced`. */
  receivePiece(id: string, offset: number, piece: Buffer): Promise<RestoreStateResponse>;
  /** Starts checking the whole file; `current` tells how it goes. */
  check(id: string, body: CheckRestoreBody): Promise<RestoreStateResponse>;
  /** Closes the app and starts; gives the token its browser follows it with. */
  start(id: string, person: RestoringPerson, body: StartRestoreBody): Promise<{ token: string }>;
  /** Throws the file away; not while it restores. */
  discard(id: string): Promise<void>;
  holdsToken(token: string): boolean;
  isClosed(): boolean;
};
