// For tests only: an SFTP server inside the test process, built on ssh2's own Server, so no test
// ever reaches a real host. It listens on a free port of 127.0.0.1, takes one login (a password, a
// public key or both), keeps its files in the folder it is given (the login's home and its "/"),
// and answers the few requests the backup copy uses: OPEN, WRITE, CLOSE, FSETSTAT, STAT, LSTAT,
// FSTAT, REALPATH, RENAME and REMOVE. Its host key is made fresh for each server.
//
// `dropAfterBytes` cuts the connection once that many bytes were written, as a network cut would;
// `isReadOnly` refuses every write; `beforeRename` lets a test change the folder just before a
// rename. `seen` records what clients did, for the tests to check.
import { createHash } from 'node:crypto';
import { open, rename, stat, unlink, type FileHandle } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join, posix } from 'node:path';
import ssh2, { type Connection, type ParsedKey, type SFTPWrapper } from 'ssh2';

const { Server, utils } = ssh2;
const STATUS = utils.sftp.STATUS_CODE;

export type FakeSftpServer = {
  port: number;
  /** The server's key fingerprint, `SHA256:…` as `ssh-keygen -l` prints it. */
  hostKeySha256: string;
  seen: {
    /** Every login attempt that reached the server, by method ('none' included). */
    authentications: string[];
    /** The paths opened for writing, as the client sent them. */
    openedForWriting: string[];
    removed: string[];
  };
  close(): Promise<void>;
};

export type FakeSftpServerOptions = {
  root: string;
  username: string;
  password?: string;
  /** The login's public key, in OpenSSH form (`ssh-ed25519 AAAA…`). */
  publicKey?: string;
  dropAfterBytes?: number;
  isReadOnly?: boolean;
  /** Runs before a RENAME is carried out, with both paths inside `root`. */
  beforeRename?: (fromPath: string, toPath: string) => Promise<void>;
};

/** A key pair for a test login or a test server, in OpenSSH form. */
export function generateTestKeyPair(): { privateKey: string; publicKey: string } {
  const pair = utils.generateKeyPairSync('ed25519');
  return { privateKey: pair.private, publicKey: pair.public };
}

function parsedKey(text: string): ParsedKey {
  const parsed = utils.parseKey(text);
  if (parsed instanceof Error) throw parsed;
  return Array.isArray(parsed) ? parsed[0]! : parsed;
}

/** `SHA256:` and the unpadded base64 of the SHA-256 of the key's wire form. */
export function fingerprintOfPublicKey(publicKey: string): string {
  const digest = createHash('sha256').update(parsedKey(publicKey).getPublicSSH()).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

/** The client's path inside `root`: "/" and the login's home are both `root`. */
function pathInRoot(root: string, clientPath: string): string {
  return join(root, posix.normalize(`/${clientPath}`));
}

function statusOf(error: unknown): number {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return STATUS.NO_SUCH_FILE;
  if (code === 'EACCES' || code === 'EPERM') return STATUS.PERMISSION_DENIED;
  return STATUS.FAILURE;
}

function attributesOf(info: { mode: number; size: number; uid: number; gid: number }) {
  return { mode: info.mode, size: info.size, uid: info.uid, gid: info.gid, atime: 0, mtime: 0 };
}

type ServeState = {
  options: FakeSftpServerOptions;
  seen: FakeSftpServer['seen'];
  connection: Connection;
  bytesWritten: { total: number };
};

function serveSftp(sftp: SFTPWrapper, state: ServeState): void {
  const { root } = state.options;
  const handles = new Map<number, FileHandle>();
  let nextHandle = 1;

  const handleOf = (buffer: Buffer) => handles.get(buffer.readUInt32BE(0));
  const answer = (requestId: number, work: Promise<unknown>) => {
    work.then(
      () => sftp.status(requestId, STATUS.OK),
      (error: unknown) => sftp.status(requestId, statusOf(error)),
    );
  };

  sftp.on('OPEN', (requestId, filename, flags) => {
    const writing = (flags & utils.sftp.OPEN_MODE.WRITE) !== 0;
    if (writing) state.seen.openedForWriting.push(filename);
    if (writing && state.options.isReadOnly) {
      sftp.status(requestId, STATUS.PERMISSION_DENIED);
      return;
    }
    const mode = utils.sftp.flagsToString(flags) ?? 'r';
    open(pathInRoot(root, filename), mode, 0o600).then(
      (file) => {
        const id = nextHandle++;
        handles.set(id, file);
        const handle = Buffer.alloc(4);
        handle.writeUInt32BE(id, 0);
        sftp.handle(requestId, handle);
      },
      (error: unknown) => sftp.status(requestId, statusOf(error)),
    );
  });

  sftp.on('WRITE', (requestId, handle, offset, data) => {
    const file = handleOf(handle);
    if (!file) return sftp.status(requestId, STATUS.FAILURE);
    state.bytesWritten.total += data.length;
    const { dropAfterBytes } = state.options;
    if (dropAfterBytes !== undefined && state.bytesWritten.total > dropAfterBytes) {
      state.connection.end();
      return;
    }
    answer(requestId, file.write(data, 0, data.length, offset));
  });

  sftp.on('CLOSE', (requestId, handle) => {
    const id = handle.readUInt32BE(0);
    const file = handles.get(id);
    handles.delete(id);
    if (!file) return sftp.status(requestId, STATUS.FAILURE);
    answer(requestId, file.close());
  });

  sftp.on('FSETSTAT', (requestId) => sftp.status(requestId, STATUS.OK));

  const answerStat = (requestId: number, path: string) => {
    stat(pathInRoot(root, path)).then(
      (info) => sftp.attrs(requestId, attributesOf(info)),
      (error: unknown) => sftp.status(requestId, statusOf(error)),
    );
  };
  sftp.on('STAT', answerStat);
  sftp.on('LSTAT', answerStat);
  sftp.on('FSTAT', (requestId, handle) => {
    const file = handleOf(handle);
    if (!file) return sftp.status(requestId, STATUS.FAILURE);
    file.stat().then(
      (info) => sftp.attrs(requestId, attributesOf(info)),
      (error: unknown) => sftp.status(requestId, statusOf(error)),
    );
  });

  sftp.on('REALPATH', (requestId, path) => {
    const filename = posix.normalize(`/${path}`);
    sftp.name(requestId, [
      { filename, longname: filename, attrs: attributesOf({ mode: 0, size: 0, uid: 0, gid: 0 }) },
    ]);
  });

  // SFTP version 3's RENAME never replaces a file that exists, as OpenSSH's server does.
  sftp.on('RENAME', (requestId, oldPath, newPath) => {
    const source = pathInRoot(root, oldPath);
    const target = pathInRoot(root, newPath);
    const before = state.options.beforeRename?.(source, target) ?? Promise.resolve();
    const work = before
      .then(() => stat(target))
      .then(
        () => Promise.reject(Object.assign(new Error('exists'), { code: 'EEXIST' })),
        () => rename(source, target),
      );
    answer(requestId, work);
  });

  sftp.on('REMOVE', (requestId, path) => {
    state.seen.removed.push(path);
    if (state.options.isReadOnly) return sftp.status(requestId, STATUS.PERMISSION_DENIED);
    answer(requestId, unlink(pathInRoot(root, path)));
  });

  sftp.on('close', () => {
    for (const file of handles.values()) void file.close().catch(() => undefined);
    handles.clear();
  });
}

function acceptsPublicKey(
  allowed: ParsedKey | null,
  context: {
    key: { algo: string; data: Buffer };
    signature?: Buffer;
    blob?: Buffer;
    hashAlgo?: string;
  },
): boolean {
  if (allowed === null) return false;
  if (context.key.algo !== allowed.type) return false;
  if (!context.key.data.equals(allowed.getPublicSSH())) return false;
  // Without a signature the client only asks whether this key would do; with one, it must prove
  // it holds the private key.
  if (!context.signature || !context.blob) return true;
  return allowed.verify(context.blob, context.signature, context.hashAlgo) === true;
}

export async function startFakeSftpServer(options: FakeSftpServerOptions): Promise<FakeSftpServer> {
  const hostKey = generateTestKeyPair();
  const allowedKey = options.publicKey === undefined ? null : parsedKey(options.publicKey);
  const seen: FakeSftpServer['seen'] = { authentications: [], openedForWriting: [], removed: [] };
  const bytesWritten = { total: 0 };
  const connections = new Set<Connection>();

  const server = new Server({ hostKeys: [hostKey.privateKey] }, (connection) => {
    connections.add(connection);
    connection.on('close', () => connections.delete(connection));
    connection.on('error', () => undefined);
    connection.on('authentication', (context) => {
      seen.authentications.push(context.method);
      if (context.username !== options.username) return context.reject();
      if (context.method === 'password' && options.password !== undefined) {
        return context.password === options.password ? context.accept() : context.reject();
      }
      if (context.method === 'publickey' && acceptsPublicKey(allowedKey, context)) {
        return context.accept();
      }
      context.reject(['password', 'publickey']);
    });
    connection.on('ready', () => {
      connection.on('session', (acceptSession) => {
        const session = acceptSession();
        session.on('sftp', (acceptSftp) => {
          serveSftp(acceptSftp(), { options, seen, connection, bytesWritten });
        });
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    hostKeySha256: fingerprintOfPublicKey(hostKey.publicKey),
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        for (const connection of connections) connection.end();
        server.close(() => resolve());
      }),
  };
}
