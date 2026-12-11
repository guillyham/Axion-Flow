// Tells a long answer that nobody is waiting for it any more.
import type { FastifyReply } from 'fastify';

/** Aborts when the connection closes before the answer was sent: the page or panel was closed. */
export function askerLeft(reply: FastifyReply): AbortSignal {
  const left = new AbortController();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) left.abort();
  });
  return left.signal;
}
