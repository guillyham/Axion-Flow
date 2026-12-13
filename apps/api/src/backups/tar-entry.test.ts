// Adding one entry to a tar being made (tar-entry.ts). A failure on either side, the stream read
// into the entry or the tar itself, must reject the entry and close the stream, and never surface
// as an error nobody listens to: in the worker that would stop the process.
import { Readable } from 'node:stream';
import * as tar from 'tar-stream';
import { expect, test, vi } from 'vitest';
import { settled, uncaughtErrors } from '../test/backup-files.js';
import { addTarEntry } from './tar-entry.js';

const header = { name: '01JEXAMPLEFILEAAAAAAAAAAAA', size: 5_000, mtime: new Date(0), mode: 0o644 };

/**
 * A pack whose output is read and thrown away. Its own errors are listened to, as those of the
 * backup's packs are (by the outer tar's pipeline, and by filesArchive): only the entry is tested.
 */
function drainedPack(): tar.Pack {
  const pack = tar.pack();
  pack.on('error', () => undefined);
  pack.resume();
  return pack;
}

test('a stream that fails halfway rejects the entry, without an uncaught error', async () => {
  const uncaught = uncaughtErrors();
  const pack = drainedPack();
  const source = new Readable({
    read() {
      this.push(Buffer.alloc(1_000, 1));
      this.destroy(Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }));
    },
  });

  await expect(addTarEntry(pack, header, () => source)).rejects.toMatchObject({ code: 'EIO' });
  await settled();
  expect(uncaught).toEqual([]);
});

test('a file that shrank after its size was read rejects the entry, without an uncaught error', async () => {
  const uncaught = uncaughtErrors();
  const pack = drainedPack();

  const adding = addTarEntry(pack, header, () => Readable.from([Buffer.alloc(1_000, 1)]));

  await expect(adding).rejects.toThrow(/size mismatch/i);
  await settled();
  expect(uncaught).toEqual([]);
});

test('a tar given up on while the entry streams closes the stream, without an uncaught error', async () => {
  const uncaught = uncaughtErrors();
  const pack = drainedPack();
  const source = new Readable({
    read() {
      setTimeout(() => this.push(Buffer.alloc(100, 1)), 5);
    },
  });

  const adding = addTarEntry(pack, header, () => source);
  await new Promise((done) => source.once('data', done));
  pack.destroy(new Error('the backup file could not be written'));

  await expect(adding).rejects.toThrow('the backup file could not be written');
  await settled();
  expect(source.destroyed).toBe(true);
  expect(uncaught).toEqual([]);
});

test('a tar already given up on never opens the stream', async () => {
  const pack = drainedPack();
  pack.destroy();
  const open = vi.fn(() => Readable.from([Buffer.alloc(5_000)]));

  await expect(addTarEntry(pack, header, open)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});
