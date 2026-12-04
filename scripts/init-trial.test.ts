// Trial credentials are fresh, stay on loopback and cannot overwrite existing configuration.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { initTrial } from './init-trial.js';
const temp = useTempDir('trial-config');
test('writes generated credentials once and binds the HTTP trial to localhost', async () => {
  await initTrial(temp.path);
  const text = await readFile(join(temp.path, '.env'), 'utf8');
  expect(/^POSTGRES_PASSWORD=[a-f0-9]{48}$/m.test(text)).toBe(true);
  expect(/^RR_SECRETS_KEY=[a-f0-9]{64}$/m.test(text)).toBe(true);
  expect(/^RR_TRIAL_ADMIN_PASSWORD=[a-f0-9]{48}$/m.test(text)).toBe(true);
  expect(text.includes('RR_TRIAL_BOOTSTRAP=true')).toBe(true);
  expect(text.includes('WEB_BIND_ADDRESS=127.0.0.1')).toBe(true);
  await expect(initTrial(temp.path)).rejects.toMatchObject({ code: 'EEXIST' });
});
