// Where the importer tests keep the files an import brings in: a folder of the test's own, with
// room for anything.
import { FileStore } from '../files/store.js';
import { newFileTally, type ImportFiles } from './imported-files.js';

export function importFilesIn(dir: string, changes: Partial<ImportFiles> = {}): ImportFiles {
  return {
    store: new FileStore(dir),
    assertRoomFor: async () => {},
    isDryRun: false,
    tally: newFileTally(),
    ...changes,
  };
}
