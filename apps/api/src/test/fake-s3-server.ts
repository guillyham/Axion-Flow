// For tests only: an S3-compatible HTTP server inside the test process, so no test ever reaches
// a real storage service. It listens on a free port of 127.0.0.1, takes path-style requests
// (`/<bucket>/<key>`) and answers the few the backup copy sends: PutObject, CreateMultipartUpload,
// UploadPart, CompleteMultipartUpload, AbortMultipartUpload, HeadObject and DeleteObject. As S3,
// PutObject and CompleteMultipartUpload with `If-None-Match: *` answer 412 PreconditionFailed when
// the key exists, and change nothing (`ignoresIfNoneMatch`: a service that does not know it;
// `rejectsIfNoneMatch`: one that answers 501 to the header).
//
// It does not check signatures, only that the request is signed with the access key id it was
// given (InvalidAccessKeyId otherwise, as S3 answers), and that the bucket exists (NoSuchBucket).
// `isReadOnly` answers AccessDenied to every write; `canDelete` and `canRead` false only to
// deletes and reads, as for a key that may only write; `beforeUploadPart` lets a test act in the
// middle of an upload.
// `requests` records each request, for the tests to check.
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeS3Request = {
  method: string;
  bucket: string;
  key: string;
  /** The query's parameter names, e.g. `['uploads']` or `['partNumber', 'uploadId']`. */
  query: string[];
  host: string;
  /** The `If-None-Match` header, when sent. */
  ifNoneMatch?: string;
};

export type FakeS3Server = {
  port: number;
  /** `http://127.0.0.1:<port>`, for the destination's endpoint. */
  endpoint: string;
  /** A bucket's finished objects, by key. */
  objectsIn(bucket: string): Map<string, Buffer>;
  /** Multipart uploads started and neither completed nor aborted. */
  openUploadCount(): number;
  requests: FakeS3Request[];
  close(): Promise<void>;
};

export type FakeS3ServerOptions = {
  buckets: string[];
  accessKeyId: string;
  isReadOnly?: boolean;
  canDelete?: boolean;
  /** Runs when an UploadPart arrives, before its body is read: a test can stop or stall there. */
  beforeUploadPart?: (partNumber: number) => Promise<void>;
  /** False: HeadObject answers 403, as for a key that may only write. */
  canRead?: boolean;
  /** Replaces objects whatever `If-None-Match` says, as a service that ignores it. */
  ignoresIfNoneMatch?: boolean;
  /** Answers 501 NotImplemented to any request with `If-None-Match`, as a service without it. */
  rejectsIfNoneMatch?: boolean;
};

type MultipartUpload = { bucket: string; key: string; parts: Map<number, Buffer> };

function xmlError(response: ServerResponse, status: number, code: string): void {
  response.writeHead(status, { 'Content-Type': 'application/xml' });
  response.end(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code>` +
      `<Message>${code}</Message><RequestId>fake</RequestId></Error>`,
  );
}

function xmlAnswer(response: ServerResponse, body: string): void {
  response.writeHead(200, { 'Content-Type': 'application/xml' });
  response.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks);
  return request.headers['content-encoding']?.includes('aws-chunked') ? unchunked(raw) : raw;
}

/** The payload of an `aws-chunked` body: `<hex size>;…\r\n<bytes>\r\n` until a size of 0. */
function unchunked(raw: Buffer): Buffer {
  const parts: Buffer[] = [];
  let position = 0;
  for (;;) {
    const lineEnd = raw.indexOf('\r\n', position);
    const size = Number.parseInt(raw.subarray(position, lineEnd).toString('latin1'), 16);
    if (!(size > 0)) break;
    parts.push(raw.subarray(lineEnd + 2, lineEnd + 2 + size));
    position = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

function etagOf(data: Buffer): string {
  return `"${createHash('md5').update(data).digest('hex')}"`;
}

/** The access key id of a SigV4 `Authorization` header (`…Credential=<id>/<date>/…`). */
function accessKeyIdOf(request: IncomingMessage): string | null {
  const header = request.headers.authorization ?? '';
  return /Credential=([^/]+)\//.exec(header)?.[1] ?? null;
}

function partNumbersOf(xml: string): number[] {
  return [...xml.matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((match) => Number(match[1]));
}

export async function startFakeS3Server(options: FakeS3ServerOptions): Promise<FakeS3Server> {
  const buckets = new Map(options.buckets.map((name) => [name, new Map<string, Buffer>()]));
  const uploads = new Map<string, MultipartUpload>();
  const requests: FakeS3Request[] = [];

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://fake-s3');
    const [, bucketName = '', ...keyParts] = url.pathname.split('/');
    const key = keyParts.map((part) => decodeURIComponent(part)).join('/');
    const method = request.method ?? 'GET';
    const ifNoneMatch = request.headers['if-none-match'];
    requests.push({
      method,
      bucket: bucketName,
      key,
      query: [...url.searchParams.keys()],
      host: request.headers.host ?? '',
      ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }),
    });
    /** `If-None-Match: *` on a key that exists, which S3 refuses to replace. */
    const keepsExisting = () =>
      ifNoneMatch === '*' && !options.ignoresIfNoneMatch && buckets.get(bucketName)?.has(key);
    if (method === 'PUT' && url.searchParams.has('partNumber')) {
      await options.beforeUploadPart?.(Number(url.searchParams.get('partNumber')));
    }
    const body = await bodyOf(request);

    if (accessKeyIdOf(request) !== options.accessKeyId) {
      return xmlError(response, 403, 'InvalidAccessKeyId');
    }
    const bucket = buckets.get(bucketName);
    if (!bucket) return xmlError(response, 404, 'NoSuchBucket');
    if (options.rejectsIfNoneMatch && ifNoneMatch !== undefined) {
      return xmlError(response, 501, 'NotImplemented');
    }
    if (options.isReadOnly && method !== 'GET' && method !== 'HEAD') {
      return xmlError(response, 403, 'AccessDenied');
    }

    const uploadId = url.searchParams.get('uploadId');
    if (method === 'POST' && url.searchParams.has('uploads')) {
      const id = randomUUID();
      uploads.set(id, { bucket: bucketName, key, parts: new Map() });
      return xmlAnswer(
        response,
        `<InitiateMultipartUploadResult><Bucket>${bucketName}</Bucket><Key>${key}</Key>` +
          `<UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    if (uploadId !== null) {
      const upload = uploads.get(uploadId);
      if (!upload) return xmlError(response, 404, 'NoSuchUpload');
      if (method === 'PUT') {
        upload.parts.set(Number(url.searchParams.get('partNumber')), body);
        response.writeHead(200, { ETag: etagOf(body) });
        return void response.end();
      }
      if (method === 'POST') {
        if (keepsExisting()) return xmlError(response, 412, 'PreconditionFailed');
        const data = Buffer.concat(
          partNumbersOf(body.toString('utf8')).map((n) => upload.parts.get(n)!),
        );
        bucket.set(key, data);
        uploads.delete(uploadId);
        return xmlAnswer(
          response,
          `<CompleteMultipartUploadResult><Bucket>${bucketName}</Bucket><Key>${key}</Key>` +
            `<ETag>${etagOf(data)}</ETag></CompleteMultipartUploadResult>`,
        );
      }
      if (method === 'DELETE') {
        uploads.delete(uploadId);
        response.writeHead(204);
        return void response.end();
      }
    }
    if (method === 'PUT') {
      if (keepsExisting()) return xmlError(response, 412, 'PreconditionFailed');
      bucket.set(key, body);
      response.writeHead(200, { ETag: etagOf(body) });
      return void response.end();
    }
    if (method === 'HEAD') {
      if (options.canRead === false) {
        response.writeHead(403);
        return void response.end();
      }
      const object = bucket.get(key);
      response.writeHead(object ? 200 : 404, object ? { 'Content-Length': object.length } : {});
      return void response.end();
    }
    if (method === 'DELETE') {
      if (options.canDelete === false) return xmlError(response, 403, 'AccessDenied');
      bucket.delete(key);
      response.writeHead(204);
      return void response.end();
    }
    xmlError(response, 501, 'NotImplemented');
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => xmlError(response, 500, 'InternalError'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    endpoint: `http://127.0.0.1:${port}`,
    objectsIn: (bucket) => buckets.get(bucket) ?? new Map(),
    openUploadCount: () => uploads.size,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
