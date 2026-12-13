// Copies a backup to an S3-compatible bucket (backups design, "Destinations"): AWS S3 or any
// service that speaks its API (MinIO, Wasabi, Backblaze B2, a NAS's own S3), through
// @aws-sdk/client-s3 and @aws-sdk/lib-storage's `Upload`, which sends a large file in parts. The
// object appears under its name only once every part arrived, so a cut copy never looks whole.
//
// The endpoint's host is resolved and pinned by the destination rule (destination-address.ts) and
// the SDK's connections go to that address only (as webhook-transport.ts does), while the request
// keeps the host's name for the Host header, TLS's SNI and the certificate check. Path-style
// addressing (`<endpoint>/<bucket>/<key>`), since an S3-compatible service often has no
// per-bucket host names. Nothing is read from the AWS environment or files: the settings say it all.
//
// An upload never replaces an object (ruling R21): the PUT, or the multipart upload's completion,
// carries `If-None-Match: *`, so a restored test copy, which names its backups as production does,
// cannot overwrite production's copy of the same minute. S3 then answers 412: an object of the
// same size is this backup, copied before while the answer was lost (as the SFTP copy reads a
// file of the same size); another is refused (`write_refused`). A service that ignores the header
// takes the upload as before; one that refuses it (501) fails with `conditional_write_unsupported`,
// already at Testar conexão, whose test file is sent with the same header.
import { createReadStream } from 'node:fs';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { LookupFunction } from 'node:net';
import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { PinnedAddress } from '../net/public-address.js';
import { isAbortError } from './backup-error.js';
import { resolveDestinationHost } from './destination-address.js';
import {
  BackupDestinationError,
  backupFileSizeOf,
  CONNECTION_TEST_CONTENT,
  connectionTestFileName,
  refuseUnsafeFileName,
  unreachableCodeOf,
  withinDeadline,
  type DestinationNetwork,
} from './destination-common.js';
import type {
  BackupDestinationClient,
  DestinationTestResult,
  S3DestinationSettings,
} from './destinations.js';

const MiB = 1024 * 1024;
/** Parts of 8 MiB keep memory low (two in flight) and are well above S3's 5 MiB minimum. */
const MIN_PART_SIZE = 8 * MiB;
/** S3 allows 10 000 parts; staying under 9 000 leaves room for a file that grew a little. */
const MAX_PART_COUNT = 9_000;
/** Parts sent at once: S3 buffers each in memory, so this times the part size is the memory used. */
const PARTS_IN_FLIGHT = 2;

const CONNECT_TIMEOUT_MS = 15_000;
/** How long removing the parts of a stopped upload may take, after the operation itself ended. */
const ABANDON_TIMEOUT_MS = 10_000;
/** A connection with no traffic this long is dead, even while the operation's deadline runs. */
const IDLE_TIMEOUT_MS = 120_000;

/** `<prefix>/<fileName>`, with one slash between the parts; no prefix: the bucket's top. */
export function s3ObjectKey(prefix: string | null, fileName: string): string {
  const folders = (prefix ?? '').split('/').filter((part) => part !== '');
  return [...folders, fileName].join('/');
}

/** The part size for a file of `sizeBytes`: 8 MiB, or whole MiB enough to stay under 9 000 parts. */
export function s3PartSizeFor(sizeBytes: number): number {
  const needed = Math.ceil(sizeBytes / MAX_PART_COUNT / MiB) * MiB;
  return Math.max(MIN_PART_SIZE, needed);
}

type S3Connection = { client: S3Client; close(): void };

/** An S3 client whose every connection goes to `pinned`, whatever DNS says later. */
function connectionTo(
  settings: S3DestinationSettings,
  secretAccessKey: string,
  pinned: PinnedAddress,
): S3Connection {
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: pinned.address, family: pinned.family }]);
    else callback(null, pinned.address, pinned.family);
  };
  const httpAgent = new HttpAgent({ keepAlive: true, lookup });
  const httpsAgent = new HttpsAgent({ keepAlive: true, lookup });
  const client = new S3Client({
    endpoint: settings.s3Endpoint,
    region: settings.s3Region,
    forcePathStyle: true,
    credentials: { accessKeyId: settings.s3AccessKeyId, secretAccessKey },
    // Checksums only where S3 requires them: many S3-compatible services refuse the newer ones.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    useFipsEndpoint: false,
    useDualstackEndpoint: false,
    maxAttempts: 3,
    requestHandler: {
      httpAgent,
      httpsAgent,
      connectionTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: IDLE_TIMEOUT_MS,
    },
  });
  return {
    client,
    close() {
      client.destroy();
      httpAgent.destroy();
      httpsAgent.destroy();
    },
  };
}

/** An S3 error name is letters and digits; anything else is not shown. */
function safeErrorName(name: unknown): string | null {
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9.]{0,63}$/.test(name) ? name : null;
}

/** What went wrong, as a code the tab shows. An abort is left as it is for the deadline. */
function s3Failure(error: unknown, action: string): unknown {
  if (error instanceof BackupDestinationError || isAbortError(error)) return error;
  const name = (error as { name?: unknown } | null)?.name;
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata
    ?.httpStatusCode;
  const options = { cause: error };

  if (name === 'TimeoutError') {
    return new BackupDestinationError(
      'timeout',
      `The S3 service took too long to ${action}`,
      options,
    );
  }
  if (name === 'NoSuchBucket') {
    return new BackupDestinationError('bucket_not_found', 'The S3 bucket does not exist', options);
  }
  if (name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') {
    return new BackupDestinationError(
      'authentication_failed',
      'The S3 service refused the access key or secret access key',
      options,
    );
  }
  if (name === 'AccessDenied') {
    return new BackupDestinationError(
      'write_refused',
      `The S3 access key may not ${action} in this bucket`,
      options,
    );
  }
  if (status === 403) {
    return new BackupDestinationError(
      'authentication_failed',
      'The S3 service refused the credentials (HTTP 403)',
      options,
    );
  }
  const unreachable = unreachableCodeOf(error);
  if (unreachable !== null) {
    return new BackupDestinationError(
      'not_reachable',
      `The S3 service cannot be reached (${unreachable})`,
      options,
    );
  }
  if (name === 'NotImplemented' || status === 501) {
    return new BackupDestinationError(
      'conditional_write_unsupported',
      'The S3 service does not support If-None-Match, which keeps it from replacing a file',
      options,
    );
  }
  if (status !== undefined && status >= 500) {
    return new BackupDestinationError(
      'not_reachable',
      `The S3 service answered with an error (HTTP ${status})`,
      options,
    );
  }
  const shownName = safeErrorName(name);
  const detail = [shownName, status === undefined ? null : `HTTP ${status}`].filter(Boolean);
  return new BackupDestinationError(
    'unexpected',
    `The S3 service could not ${action}${detail.length > 0 ? ` (${detail.join(', ')})` : ''}`,
    options,
  );
}

/**
 * Removes a stopped multipart upload's parts. lib-storage's `done()` rejects at once on an abort
 * while its own removal still runs in the background, where closing the client would cut it off;
 * so this one waits for its answer, under a deadline of its own, and a failure changes nothing
 * (the bucket's lifecycle rule removes what is left).
 */
async function abandonMultipartUpload(
  connection: S3Connection,
  target: { Bucket: string; Key: string },
  uploadId: string | undefined,
): Promise<void> {
  if (uploadId === undefined) return;
  await connection.client
    .send(new AbortMultipartUploadCommand({ ...target, UploadId: uploadId }), {
      abortSignal: AbortSignal.timeout(ABANDON_TIMEOUT_MS),
    })
    .catch(() => undefined);
}

async function uploadFile(
  connection: S3Connection,
  settings: S3DestinationSettings,
  source: { filePath: string; fileName: string },
  signal: AbortSignal,
): Promise<void> {
  const sizeBytes = await backupFileSizeOf(source.filePath);
  // A stop while the file was read has no upload to abort yet: nothing may start after it.
  signal.throwIfAborted();
  const target = {
    Bucket: settings.s3Bucket,
    Key: s3ObjectKey(settings.s3Prefix, source.fileName),
  };
  const body = createReadStream(source.filePath);
  const upload = new Upload({
    client: connection.client,
    // Sent on the PUT and on CompleteMultipartUpload (lib-storage passes the params to both).
    params: { ...target, Body: body, ContentType: 'application/x-tar', IfNoneMatch: '*' },
    partSize: s3PartSizeFor(sizeBytes),
    queueSize: PARTS_IN_FLIGHT,
    // A failed upload's parts are removed, so they are not stored (and paid for) forever.
    leavePartsOnError: false,
  });
  const stop = () => void upload.abort().catch(() => undefined);
  signal.addEventListener('abort', stop, { once: true });
  try {
    await upload.done();
  } catch (error) {
    await abandonMultipartUpload(connection, target, upload.uploadId);
    if (!isPreconditionFailed(error)) throw s3Failure(error, 'store the backup');
    await refuseUnlessSameSize(connection, target, sizeBytes, signal);
  } finally {
    signal.removeEventListener('abort', stop);
    body.destroy();
  }
}

/** S3's answer to `If-None-Match: *` when the key exists. */
function isPreconditionFailed(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata
    ?.httpStatusCode;
  return name === 'PreconditionFailed' || status === 412;
}

function isForbidden(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata
    ?.httpStatusCode;
  return name === 'AccessDenied' || name === 'Forbidden' || status === 403;
}

/**
 * An object of that name is in the bucket: the same size is this backup, copied before (done);
 * another is never replaced (`write_refused`).
 */
async function refuseUnlessSameSize(
  connection: S3Connection,
  target: { Bucket: string; Key: string },
  sizeBytes: number,
  signal: AbortSignal,
): Promise<void> {
  let found: number | undefined;
  try {
    const head = await connection.client.send(new HeadObjectCommand(target), {
      abortSignal: signal,
    });
    found = head.ContentLength;
  } catch (error) {
    // A key that may only write (as the docs suggest) cannot read it: still never replaced.
    if (!isForbidden(error)) throw s3Failure(error, 'read the file of that name in the bucket');
  }
  if (found === sizeBytes) return;
  throw new BackupDestinationError(
    'write_refused',
    'Another file of that name is in the bucket already, and it is never replaced',
  );
}

async function writeAndRemoveTestObject(
  connection: S3Connection,
  settings: S3DestinationSettings,
  signal: AbortSignal,
): Promise<DestinationTestResult> {
  const key = s3ObjectKey(settings.s3Prefix, connectionTestFileName());
  try {
    await connection.client.send(
      new PutObjectCommand({
        Bucket: settings.s3Bucket,
        Key: key,
        Body: CONNECTION_TEST_CONTENT,
        ContentType: 'text/plain',
        // As every backup's upload sends it, so a service that refuses it fails here.
        IfNoneMatch: '*',
      }),
      { abortSignal: signal },
    );
  } catch (error) {
    throw s3Failure(error, 'write a test file');
  }
  try {
    await connection.client.send(new DeleteObjectCommand({ Bucket: settings.s3Bucket, Key: key }), {
      abortSignal: signal,
    });
    return {};
  } catch (error) {
    // The docs suggest a key that may only write to the bucket. Such a key cannot remove the test
    // file, but it is exactly what backups need, so the test still passes and says the file
    // stayed; the bucket's lifecycle rule expires it with the old backups.
    if ((error as { name?: unknown }).name === 'AccessDenied') return { testFileLeft: true };
    throw s3Failure(error, 'remove the test file');
  }
}

/** The endpoint's host name; a saved endpoint is a checked URL, a typed one may not be. */
function endpointHostOf(settings: S3DestinationSettings): string {
  try {
    return new URL(settings.s3Endpoint).hostname;
  } catch {
    // Not kept as the cause: the URL parser's error repeats the endpoint, login and all.
    throw new BackupDestinationError('unexpected', 'The S3 endpoint is not a valid address');
  }
}

export function s3DestinationClient(
  settings: S3DestinationSettings,
  secretAccessKey: string | null,
  network: DestinationNetwork,
): BackupDestinationClient {
  /** Resolves and pins the endpoint's host, then runs `work` on a client connected there. */
  async function withConnection<T>(
    signal: AbortSignal,
    work: (connection: S3Connection) => Promise<T>,
  ): Promise<T> {
    if (secretAccessKey === null) {
      throw new BackupDestinationError(
        'authentication_failed',
        'No secret access key is saved for this S3 destination',
      );
    }
    const pinned = await resolveDestinationHost(endpointHostOf(settings), network);
    signal.throwIfAborted();
    const connection = connectionTo(settings, secretAccessKey, pinned);
    try {
      return await work(connection);
    } finally {
      connection.close();
    }
  }

  return {
    async upload(filePath, fileName, signal) {
      refuseUnsafeFileName(fileName);
      await withinDeadline(signal, network.deadlines.uploadMs, (operationSignal) =>
        withConnection(operationSignal, (connection) =>
          uploadFile(connection, settings, { filePath, fileName }, operationSignal),
        ),
      );
    },
    test(signal) {
      return withinDeadline(signal, network.deadlines.testMs, (operationSignal) =>
        withConnection(operationSignal, (connection) =>
          writeAndRemoveTestObject(connection, settings, operationSignal),
        ),
      );
    },
  };
}
