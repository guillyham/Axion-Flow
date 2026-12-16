// What a backup file holds and how its temporary files are named, shared by the code that writes one
// (backup-file.ts) and the code that only reads about one (backup-progress.ts). Apart from the
// writer, so reading needs none of its encryption.

/** How every temporary name ends: a part, or the whole file, still being written. */
export const PARTIAL = '.partial';

/** What the caller knows about the backup; writeBackupFile adds the key and the parts. */
export type BackupManifestDetails = {
  /** The release or commit the worker's image was built from (RR_APP_VERSION). */
  appVersion: string;
  /**
   * The newest migration the database had applied (`0023_backups`): restore with a version whose
   * migrations include it. Null when the database is left out or it cannot be read.
   */
  lastMigration: string | null;
  /** The PostgreSQL server's release ("17.12"). */
  postgresServerVersion: string | null;
  /** The release of the pg_dump that made the dump; null when the database is left out. */
  pgDumpVersion: string | null;
  /** ISO 8601. */
  createdAt: string;
};

export type BackupPartName = 'database.dump.age' | 'files.tar.gz.age';

/** `manifest.json`: what a person restoring a backup needs to know before decrypting it. */
export type BackupManifest = BackupManifestDetails & {
  format: 'axion-flow-backup';
  formatVersion: 1;
  /** The age public key the parts are encrypted to: its private key opens them. */
  publicKey: string;
  includes: { database: boolean; files: boolean };
  /** Size and SHA-256 of each encrypted part, as stored in the tar. */
  parts: { name: BackupPartName; sizeBytes: number; sha256: string }[];
};
