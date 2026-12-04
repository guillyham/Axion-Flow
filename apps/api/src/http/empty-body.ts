// A request that carries no content type is read as having no body, however it travels.
//
// The web app sends Play, Pause and the other bodyless POSTs with neither a body nor a content
// type. Some proxies (the fwt tunnel used for the team trial, 2026-12-03) forward those as
// `transfer-encoding: chunked` with zero bytes, and Fastify then looks for a parser for "no
// content type", finds none and answers 415 before the route runs. This catch-all parser takes
// those requests: zero bytes is no body, and anything else is still refused with the same 415,
// so a real body keeps needing a content type the API reads (JSON, or multipart for uploads).
import { errorCodes, type FastifyInstance } from 'fastify';

export function acceptEmptyBodyWithoutContentType(app: FastifyInstance): void {
  // '*' is Fastify's fallback: it runs only when no other parser matches the content type.
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    if ((body as Buffer).length === 0) {
      done(null, undefined);
      return;
    }
    done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE(), undefined);
  });
}
