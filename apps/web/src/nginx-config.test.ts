// The production nginx (`apps/web/nginx.conf`) must let a 25 MB attachment through to the API,
// and only on the upload route. Regression: it once capped every /api request at 10 MB, so
// uploads between 10 and 25 MB failed in production only.
import { readFileSync } from 'node:fs';
import { MAX_ATTACHMENT_BYTES } from '@rr/shared';

const conf = readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8');

/** The body of the `location <match> { … }` block (no nested blocks in this file). */
function locationBlock(match: string): string {
  const start = conf.indexOf(`location ${match} {`);
  expect(start, `location ${match}`).toBeGreaterThanOrEqual(0);
  return conf.slice(start, conf.indexOf('}', start));
}

/** `client_max_body_size` of a block, in bytes (nginx's k/m suffixes). */
function maxBody(block: string): number {
  const found = /client_max_body_size\s+(\d+)([kKmM]?);/.exec(block);
  expect(found, 'client_max_body_size').not.toBeNull();
  const unit = { '': 1, k: 1024, m: 1024 * 1024 }[found![2]!.toLowerCase() as '' | 'k' | 'm'];
  return Number(found![1]) * unit;
}

const UPLOAD_LOCATION = '~ ^/api/v1/tasks/[0-9]+/attachments$';

test('the upload route takes a 25 MB file plus multipart framing', () => {
  const upload = locationBlock(UPLOAD_LOCATION);
  expect(maxBody(upload)).toBeGreaterThanOrEqual(MAX_ATTACHMENT_BYTES + 64 * 1024);
  expect(upload).toContain('proxy_pass http://api:3000;');
  expect(new RegExp(UPLOAD_LOCATION.slice(2)).test('/api/v1/tasks/123/attachments')).toBe(true);
});

test('the rest of the API keeps a small body limit', () => {
  expect(maxBody(locationBlock('/api/'))).toBeLessThan(MAX_ATTACHMENT_BYTES);
});
