// The production nginx (`apps/web/nginx.conf`), read as text: nginx itself does not run in the tests.
// - Uploads: a 25 MB attachment must get through to the API, and only on the upload route.
//   Regression: it once capped every /api request at 10 MB, so uploads between 10 and 25 MB failed
//   in production only.
// - Security headers on every response (a location with its own `add_header` drops the server's,
//   so each such location must repeat them), no version in error pages, login throttling, and no
//   live-socket token in the access log.
import { readFileSync } from 'node:fs';
import { MAX_ATTACHMENT_BYTES } from '@rr/shared';

// Normalized to LF: a Windows checkout has CRLF line endings.
const conf = readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** The file without comments, so a commented-out directive never counts. */
const directives = conf.replace(/#.*$/gm, '');

/** The body of the `location <match> { … }` block (no nested blocks in this file). */
function locationBlock(match: string): string {
  const start = directives.indexOf(`location ${match} {`);
  expect(start, `location ${match}`).toBeGreaterThanOrEqual(0);
  return directives.slice(start, directives.indexOf('}', start));
}

/** Every `location … { … }` block, with its match. */
function allLocations(): { match: string; body: string }[] {
  return [...directives.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((found) => ({
    match: found[1]!,
    body: found[2]!,
  }));
}

/** The server block's own directives: the block without its locations. */
function serverLevel(): string {
  const start = directives.indexOf('server {');
  expect(start, 'server block').toBeGreaterThanOrEqual(0);
  return directives.slice(start).replace(/location\s+[^{]+\{[^}]*\}/g, '');
}

/** The http-level directives: everything outside the server block. */
function httpLevel(): string {
  return directives.slice(0, directives.indexOf('server {'));
}

/** `client_max_body_size` of a block, in bytes (nginx's k/m suffixes). */
function maxBody(block: string): number {
  const found = /client_max_body_size\s+(\d+)([kKmM]?);/.exec(block);
  expect(found, 'client_max_body_size').not.toBeNull();
  const unit = { '': 1, k: 1024, m: 1024 * 1024 }[found![2]!.toLowerCase() as '' | 'k' | 'm'];
  return Number(found![1]) * unit;
}

/** The `map <source> <name> { … }` block that defines variable `name`. */
function mapBlock(name: string): string {
  const found = new RegExp(`map\\s+\\S+\\s+\\${name}\\s*\\{([^}]*)\\}`).exec(directives);
  expect(found, `map defining ${name}`).not.toBeNull();
  return found![1]!;
}

/** The app's Content-Security-Policy, as the map gives it to responses that carry none. */
function contentSecurityPolicy(): Map<string, string[]> {
  const block = mapBlock('$content_security_policy');
  const value = /''\s+"([^"]+)";/.exec(block);
  expect(value, 'the policy for responses without their own').not.toBeNull();
  const policy = new Map<string, string[]>();
  for (const directive of value![1]!.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name) policy.set(name, sources);
  }
  return policy;
}

const UPLOAD_LOCATION = '~ ^/api/v1/tasks/[0-9]+/attachments$';
const LOGIN_LOCATION = '= /api/v1/auth/login';

/** Each header the app sends on every response, and its value. */
const SECURITY_HEADERS: [string, RegExp][] = [
  ['Content-Security-Policy', /^\$content_security_policy$/],
  ['X-Content-Type-Options', /^nosniff$/],
  ['Referrer-Policy', /^same-origin$/],
  ['Permissions-Policy', /camera=\(\).*microphone=\(\).*geolocation=\(\)/],
  ['X-Frame-Options', /^DENY$/],
];

function expectSecurityHeaders(block: string, where: string) {
  for (const [name, value] of SECURITY_HEADERS) {
    const found = new RegExp(`add_header\\s+${name}\\s+("[^"]*"|\\S+)\\s+always;`).exec(block);
    expect(found, `${where}: add_header ${name} … always`).not.toBeNull();
    expect(found![1]!.replace(/^"|"$/g, ''), `${where}: ${name}`).toMatch(value);
  }
}

describe('uploads', () => {
  test('the upload route takes a 25 MB file plus multipart framing', () => {
    const upload = locationBlock(UPLOAD_LOCATION);
    expect(maxBody(upload)).toBeGreaterThanOrEqual(MAX_ATTACHMENT_BYTES + 64 * 1024);
    expect(upload).toContain('proxy_pass http://api:3000;');
    expect(new RegExp(UPLOAD_LOCATION.slice(2)).test('/api/v1/tasks/123/attachments')).toBe(true);
  });

  test('the rest of the API keeps a small body limit', () => {
    expect(maxBody(locationBlock('/api/'))).toBeLessThan(MAX_ATTACHMENT_BYTES);
  });

  test('downloads never spill into temporary files, which live in a small in-memory /tmp', () => {
    expect(serverLevel()).toMatch(/proxy_max_temp_file_size\s+0;/);
    for (const location of allLocations())
      expect(location.body, location.match).not.toContain('proxy_max_temp_file_size');
  });
});

describe('security headers', () => {
  test('the server block sends them on every response, errors included', () => {
    expectSecurityHeaders(serverLevel(), 'server');
  });

  test('every location with its own add_header repeats them', () => {
    const withOwnHeaders = allLocations().filter((location) =>
      location.body.includes('add_header'),
    );
    expect(withOwnHeaders.length).toBeGreaterThan(0);
    for (const location of withOwnHeaders) expectSecurityHeaders(location.body, location.match);
  });

  test('the policy is left out where the API sends a stricter one of its own (downloads)', () => {
    const block = mapBlock('$content_security_policy');
    expect(directives).toMatch(
      /map\s+\$upstream_http_content_security_policy\s+\$content_security_policy/,
    );
    expect(block).toMatch(/default\s+'';/);
  });

  test('the policy allows only the app itself, its live socket and the font hosts', () => {
    const policy = contentSecurityPolicy();
    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('script-src')).toEqual(["'self'"]);
    expect(policy.get('connect-src')).toEqual(["'self'", 'wss://$host']);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'self'"]);
    expect(policy.get('form-action')).toEqual(["'self'"]);
    expect(policy.get('font-src')).toEqual(["'self'", 'https://fonts.gstatic.com']);
    expect(policy.get('style-src')).toEqual([
      "'self'",
      "'unsafe-inline'",
      'https://fonts.googleapis.com',
    ]);
    const hosts = [...policy.values()].flat().filter((source) => source.includes('://'));
    expect(hosts.sort()).toEqual([
      'https://fonts.googleapis.com',
      'https://fonts.gstatic.com',
      'wss://$host',
    ]);
  });

  test('nginx does not name its version', () => {
    expect(httpLevel()).toMatch(/^\s*server_tokens\s+off;/m);
  });
});

describe('index.html under the policy', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  test('has no inline script: script-src allows only files from the app itself', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((found) => found[1]!);
    expect(scripts.length).toBeGreaterThan(0);
    for (const attributes of scripts) expect(attributes).toMatch(/\ssrc="\/[^"]*"/);
  });

  test('loads styles and fonts only from the app and the two font hosts', () => {
    const external = [...html.matchAll(/(?:href|src)="(https?:\/\/[^/"]+)/g)].map(
      (found) => found[1],
    );
    for (const origin of external) {
      expect(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']).toContain(origin);
    }
  });
});

describe('login throttling', () => {
  test('POST /api/v1/auth/login is limited per client address and in total', () => {
    const login = locationBlock(LOGIN_LOCATION);
    expect(login).toContain('proxy_pass http://api:3000;');
    const zones = [...login.matchAll(/limit_req\s+zone=(\w+)/g)].map((found) => found[1]!);
    expect(zones.length).toBe(2);
    const zoneKeys = zones.map((zone) => {
      const found = new RegExp(`limit_req_zone\\s+(\\$\\w+)\\s+zone=${zone}:`).exec(httpLevel());
      expect(found, `limit_req_zone for ${zone}`).not.toBeNull();
      return found![1]!;
    });
    // Each key is empty (not counted) for anything but POST.
    const perAddress = mapBlock(zoneKeys[0]!);
    expect(directives).toMatch(new RegExp(`map\\s+\\$request_method\\s+\\${zoneKeys[0]}`));
    expect(perAddress).toMatch(/POST\s+\$binary_remote_addr;/);
    expect(perAddress).toMatch(/default\s+'';/);
    const total = mapBlock(zoneKeys[1]!);
    expect(directives).toMatch(new RegExp(`map\\s+\\$request_method\\s+\\${zoneKeys[1]}`));
    expect(total).toMatch(/POST\s+\S+;/);
    expect(total).toMatch(/default\s+'';/);
    expect(httpLevel()).toMatch(/limit_req_status\s+429;/);
  });

  test('the client address comes from the proxy in front, which nginx trusts only from private networks', () => {
    const http = httpLevel();
    expect(http).toMatch(/real_ip_header\s+X-Forwarded-For;/);
    const trusted = [...http.matchAll(/set_real_ip_from\s+(\S+);/g)].map((found) => found[1]);
    expect(trusted).toContain('127.0.0.1');
    expect(trusted).toContain('172.16.0.0/12');
    expect(trusted).not.toContain('0.0.0.0/0');
  });
});

describe('access log', () => {
  test('the live socket is logged without its query string, where an API token may travel', () => {
    const live = locationBlock('= /api/v1/live');
    const found = /access_log\s+\S+\s+(\w+);/.exec(live);
    expect(found, 'access_log with a format').not.toBeNull();
    const format = new RegExp(`log_format\\s+${found![1]}\\s+([^;]+);`).exec(httpLevel());
    expect(format, `log_format ${found![1]}`).not.toBeNull();
    for (const leaky of [
      '$request ',
      '$request"',
      '$request_uri',
      '$args',
      '$query_string',
      '$arg_',
    ]) {
      expect(format![1]).not.toContain(leaky);
    }
    expect(format![1]).toContain('$uri');
  });
});

// The app comes in many build files, one per screen and big part (src/components/lazyPart.ts),
// and a first visit on a cold browser downloads several of them.
describe('build files', () => {
  // Regression: `expires 1y` sent a Cache-Control header of its own beside the add_header one, so
  // production answered with two (`max-age=31536000` and `public, immutable`).
  test('every one of them is cached for a year and never asked for again, in one header', () => {
    const assets = locationBlock('/assets/');
    expect(assets.match(/add_header\s+Cache-Control\s/g)).toHaveLength(1);
    expect(assets).toMatch(/add_header\s+Cache-Control\s+"public, max-age=31536000, immutable";/);
    expect(assets).not.toMatch(/\bexpires\s/);
  });

  test('they go out gzipped, from the copies the build writes beside them', () => {
    const assets = locationBlock('/assets/');
    expect(assets).toMatch(/gzip_static\s+on;/);
    expect(assets).toMatch(/gzip_vary\s+on;/);
  });
});
