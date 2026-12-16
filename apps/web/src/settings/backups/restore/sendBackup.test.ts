// The backup goes up in pieces, and a connection that drops costs one piece, not the file.
import { RESTORE_PIECE_BYTES, type RestoreStateResponse } from '@rr/shared';
import { afterEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '../../../api.js';
import { sendBackup } from './sendBackup.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const SIZE = RESTORE_PIECE_BYTES * 2 + 10;
const file = new File([new Uint8Array(SIZE)], 'backup.tar');
const begun = { id: '01RESTORE', receivedBytes: 0 } as RestoreStateResponse;
const noWait = () => Promise.resolve();
const lostConnection = () => new ApiError(0, 'network', 'sem conexão');

function send(signal = new AbortController().signal) {
  const onSent = vi.fn();
  return { onSent, sent: sendBackup({ file, state: begun, onSent, signal, wait: noWait }) };
}

test('sends every piece from where the one before ended', async () => {
  const piece = vi
    .spyOn(api, 'sendRestorePiece')
    .mockImplementation(async (_id, offset, bytes) => ({
      ...begun,
      receivedBytes: offset + bytes.size,
    }));

  const { sent, onSent } = send();
  await sent;

  expect(piece.mock.calls.map(([, offset, bytes]) => [offset, bytes.size])).toEqual([
    [0, RESTORE_PIECE_BYTES],
    [RESTORE_PIECE_BYTES, RESTORE_PIECE_BYTES],
    [RESTORE_PIECE_BYTES * 2, 10],
  ]);
  expect(onSent).toHaveBeenLastCalledWith(SIZE);
});

test('tries a piece again after the connection drops, and goes on from where the server is', async () => {
  const offsets: number[] = [];
  vi.spyOn(api, 'sendRestorePiece').mockImplementation(async (_id, offset, bytes) => {
    offsets.push(offset);
    // The piece arrived, its answer did not.
    if (offsets.length === 1) throw lostConnection();
    if (offsets.length === 2)
      throw new ApiError(409, 'restore_piece_misplaced', 'fora do lugar', {
        receivedBytes: RESTORE_PIECE_BYTES,
      });
    return { ...begun, receivedBytes: offset + bytes.size };
  });

  await send().sent;

  expect(offsets).toEqual([0, 0, RESTORE_PIECE_BYTES, RESTORE_PIECE_BYTES * 2]);
});

test('gives up after many tries, and at once when the server refuses', async () => {
  const piece = vi.spyOn(api, 'sendRestorePiece').mockRejectedValue(lostConnection());
  await expect(send().sent).rejects.toThrow('sem conexão');
  expect(piece.mock.calls.length).toBeGreaterThan(5);

  piece.mockReset().mockRejectedValue(new ApiError(404, 'not_found', 'não existe'));
  await expect(send().sent).rejects.toThrow('não existe');
  expect(piece).toHaveBeenCalledOnce();
});

test('stops when the page is left', async () => {
  const leaving = new AbortController();
  const piece = vi.spyOn(api, 'sendRestorePiece').mockImplementation(async () => {
    leaving.abort();
    throw lostConnection();
  });

  await expect(send(leaving.signal).sent).rejects.toThrow();
  expect(piece).toHaveBeenCalledOnce();
});
