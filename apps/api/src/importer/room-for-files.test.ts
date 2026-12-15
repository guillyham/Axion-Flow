// What stops a file import before it fills the server: the company's storage budget and a floor
// of free space on the files folder's disk.
import { NoRoomForFilesError, RESERVED_FREE_BYTES, roomForFiles } from './room-for-files.js';

const MB = 1024 * 1024;

/** The guard on a company with 10 MB of files. */
const guard = (options: { maxBytes?: number; freeBytes?: number }) =>
  roomForFiles({
    maxBytes: options.maxBytes ?? 0,
    usedBytes: async () => 10 * MB,
    freeBytes: async () => options.freeBytes ?? Number.MAX_SAFE_INTEGER,
  });

test('a file that fits the budget and the disk passes', async () => {
  await expect(guard({ maxBytes: 12 * MB })(2 * MB)).resolves.toBeUndefined();
});

test('a file over what is left of the company’s budget is refused', async () => {
  const refused = guard({ maxBytes: 12 * MB })(2 * MB + 1);

  await expect(refused).rejects.toBeInstanceOf(NoRoomForFilesError);
  await expect(refused).rejects.toThrow('RR_UPLOADS_COMPANY_MAX_MB');
});

test('a budget of 0 means no budget', async () => {
  await expect(guard({ maxBytes: 0 })(100 * MB)).resolves.toBeUndefined();
});

// A backup holds a copy of every file and only starts with twice its size free.
test('a file that would leave less than the reserve and twice the files free is refused', async () => {
  // The 10 MB there are and the new 5, twice, plus the new 5 themselves.
  const freeBytes = RESERVED_FREE_BYTES + 35 * MB;
  await expect(guard({ freeBytes })(5 * MB)).resolves.toBeUndefined();

  await expect(guard({ freeBytes: freeBytes - 1 })(5 * MB)).rejects.toBeInstanceOf(
    NoRoomForFilesError,
  );
});
