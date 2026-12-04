// `pnpm sim:scale`: the large-scale performance simulation on its own throwaway PostgreSQL.
// Sizes and knobs are RR_SCALE_* variables (README, Scripts); the code is in
// apps/api/src/test/scale/scale-simulation-run.ts.
//
// RR_SCALE_CPUS=4 runs it on the first four logical CPUs only, as on a smaller server: the
// simulation starts again pinned to them, and the PostgreSQL it starts inherits the pinning.
import { spawnSync } from 'node:child_process';
import { runScaleSimulation } from '../apps/api/src/test/scale/scale-simulation-run.js';

const PINNED = 'RR_SCALE_PINNED';

/** This same script again, on the first `cpus` logical CPUs; its exit code. */
function runPinned(cpus: number): number {
  const command = [process.execPath, ...process.execArgv, ...process.argv.slice(1)];
  const environment = { ...process.env, [PINNED]: 'true' };
  const options = { stdio: 'inherit', env: environment } as const;
  if (process.platform === 'win32') {
    // `start /affinity` takes a hexadecimal mask of the CPUs; children inherit it.
    const mask = ((1 << cpus) - 1).toString(16);
    const quoted = command.map((part) => `"${part}"`).join(' ');
    const started = spawnSync(
      'cmd.exe',
      ['/d', '/s', '/c', `"start "" /b /wait /affinity ${mask} ${quoted}"`],
      { ...options, windowsVerbatimArguments: true },
    );
    return started.status ?? 1;
  }
  const started = spawnSync('taskset', ['-c', `0-${cpus - 1}`, ...command], options);
  return started.status ?? 1;
}

const cpus = Number(process.env.RR_SCALE_CPUS ?? 0);
if (cpus > 0 && process.env[PINNED] !== 'true') process.exit(runPinned(cpus));
await runScaleSimulation(process.env);
