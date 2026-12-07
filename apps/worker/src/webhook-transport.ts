// Resolve once per attempt, refuse non-public destinations, and connect only to that pinned answer.
import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import {
  resolvePublicHost,
  systemLookup,
  type HostLookup,
} from '@rr/api/src/net/public-address.js';
import { webhookUrlAllowed } from '@rr/shared';

export type WebhookNetworkOptions = {
  nodeEnv: string;
  allowPrivate: boolean;
  lookup?: HostLookup;
  signal?: AbortSignal;
};

export async function withinWebhookDeadline<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('Webhook attempt timed out or stopped'));
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export async function resolveWebhookTarget(value: string, options: WebhookNetworkOptions) {
  if (!webhookUrlAllowed(value, options.nodeEnv)) throw new Error('Webhook URL is not permitted');
  const url = new URL(value);
  const lookup = options.lookup ?? systemLookup;
  const pinned = await resolvePublicHost(url.hostname, {
    allowPrivate: options.allowPrivate,
    lookup: (hostname) => withinWebhookDeadline(lookup(hostname), options.signal),
  });
  return { url, ...pinned };
}

export async function sendWebhook(
  options: WebhookNetworkOptions & {
    url: string;
    body: string;
    secret: string;
    timeoutMs?: number;
  },
): Promise<{ statusCode: number }> {
  const deadline = AbortSignal.timeout(Math.max(1, Math.min(options.timeoutMs ?? 10_000, 10_000)));
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const target = await resolveWebhookTarget(options.url, { ...options, signal });
  signal.throwIfAborted();
  const signature = `sha256=${createHmac('sha256', options.secret).update(options.body).digest('hex')}`;
  return new Promise((resolve, reject) => {
    const request = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
    const outgoing = request(
      target.url,
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(options.body),
          'X-AxionFlow-Signature': signature,
          'User-Agent': 'AxionFlow-Webhooks/1',
        },
        // Preserve the hostname for Host/TLS verification; never let HTTP resolve it again.
        lookup: (_hostname, lookupOptions, callback) => {
          if (lookupOptions.all)
            callback(null, [{ address: target.address, family: target.family }]);
          else callback(null, target.address, target.family);
        },
      },
      (response) => {
        const statusCode = response.statusCode ?? 0;
        response.destroy(); // No response bodies, redirects or unbounded buffering.
        resolve({ statusCode });
      },
    );
    outgoing.on('error', () => reject(new Error('Webhook connection failed or timed out')));
    outgoing.end(options.body);
  });
}
