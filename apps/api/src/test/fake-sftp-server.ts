// For tests only: an SFTP server inside the test process, built on ssh2's own Server, so no test
// ever reaches a real host. It listens on a free port of 127.0.0.1, takes one login (a password, a
// public key or both), keeps its files in the folder it is given (the login's home and its "/"),
// and answers the few requests the backup copy uses: OPEN, WRITE, CLOSE, FSETSTAT, STAT, LSTAT,
// FSTAT, REALPATH, RENAME and REMOVE. Its host key is made fresh for each server.
//
// Like OpenSSH's sftp-server, it offers the posix-rename@openssh.com extension, which replaces a
// file that exists, while its plain RENAME refuses one. So a client that uses the extension is
// caught replacing a file, as it would be against a real server.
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
    /** The paths opened for writing with EXCL, which never replaces a file that exists. */
    openedExclusively: string[];
    removed: string[];
    /** The targets of every posix-rename@openssh.com request. */
    posixRenamed: string[];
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
  /** Runs before a RENAME (or posix-rename) is carried out, with both paths inside `root`. */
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

const POSIX_RENAME = 'posix-rename@openssh.com';
/** SSH_FXP_VERSION, the server's answer to INIT (ssh2 does not export its packet types). */
const VERSION_PACKET_TYPE = 2;

/** An SFTP VERSION 3 packet offering `extensions`, as the server sends it: length first. */
function versionPacket(extensions: Record<string, string>): Buffer {
  const fields: Buffer[] = [Buffer.from([VERSION_PACKET_TYPE]), uint32(3)];
  for (const [name, data] of Object.entries(extensions)) {
    fields.push(sftpString(name), sftpString(data));
  }
  const body = Buffer.concat(fields);
  return Buffer.concat([uint32(body.length), body]);
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
}

function sftpString(text: string): Buffer {
  const bytes = Buffer.from(text, 'utf8');
  return Buffer.concat([uint32(bytes.length), bytes]);
}

/** The strings of an EXTENDED request's data, in order. */
function sftpStringsOf(data: Buffer | undefined): string[] {
  const strings: string[] = [];
  let offset = 0;
  while (data !== undefined && offset + 4 <= data.length) {
    const length = data.readUInt32BE(offset);
    strings.push(data.toString('utf8', offset + 4, offset + 4 + length));
    offset += 4 + length;
  }
  return strings;
}

type SftpChannelInternals = {
  _protocol: { channelData(channelId: number, data: Buffer): void };
  outgoing: { id: number; window: number };
};

/**
 * ssh2's server answers the client's INIT with a bare VERSION 3, which offers no extension, and
 * has no option to offer one. This swaps that one packet, on its way out, for one offering
 * posix-rename as OpenSSH's sftp-server does. Call it right after accepting the SFTP channel.
 */
function offerPosixRename(sftp: SFTPWrapper): void {
  const channel = sftp as unknown as SftpChannelInternals;
  const protocol = channel._protocol;
  const bareVersion = versionPacket({});
  const offeringVersion = versionPacket({ [POSIX_RENAME]: '1' });
  const sendChannelData = protocol.channelData;
  protocol.channelData = function (channelId, data) {
    if (channelId === channel.outgoing.id && data.equals(bareVersion)) {
      protocol.channelData = sendChannelData;
      // ssh2 counted the bare packet against the window; count the longer one instead.
      channel.outgoing.window -= offeringVersion.length - bareVersion.length;
      return sendChannelData.call(this, channelId, offeringVersion);
    }
    return sendChannelData.call(this, channelId, data);
  };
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
    if (writing && (flags & utils.sftp.OPEN_MODE.EXCL) !== 0) {
      state.seen.openedExclusively.push(filename);
    }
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

  const beforeRename = (source: string, target: string) =>
    state.options.beforeRename?.(source, target) ?? Promise.resolve();

  // SFTP version 3's RENAME never replaces a file that exists, as OpenSSH's server does.
  sftp.on('RENAME', (requestId, oldPath, newPath) => {
    const source = pathInRoot(root, oldPath);
    const target = pathInRoot(root, newPath);
    const work = beforeRename(source, target)
      .then(() => stat(target))
      .then(
        () => Promise.reject(Object.assign(new Error('exists'), { code: 'EEXIST' })),
        () => rename(source, target),
      );
    answer(requestId, work);
  });

  // posix-rename is rename(2): it replaces a file that exists, in one step.
  sftp.on('EXTENDED', (requestId, extensionName, data) => {
    if (extensionName !== POSIX_RENAME) return sftp.status(requestId, STATUS.OP_UNSUPPORTED);
    const [oldPath = '', newPath = ''] = sftpStringsOf(data);
    state.seen.posixRenamed.push(newPath);
    const source = pathInRoot(root, oldPath);
    const target = pathInRoot(root, newPath);
    answer(
      requestId,
      beforeRename(source, target).then(() => rename(source, target)),
    );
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
  const seen: FakeSftpServer['seen'] = {
    authentications: [],
    openedForWriting: [],
    openedExclusively: [],
    removed: [],
    posixRenamed: [],
  };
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
          const sftp = acceptSftp();
          offerPosixRename(sftp);
          serveSftp(sftp, { options, seen, connection, bytesWritten });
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
