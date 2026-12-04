// node run-hidden.mjs <module or file> [args...]
//
// Runs a Node command line tool without opening console windows on Windows. A program without a
// console (the Claude desktop app) makes Windows open a window for each console process started
// below it unless every spawn asks to hide it, and Playwright's own spawns do not. So the tool is
// started with a hidden console, which all of its processes then share. In a terminal there is a
// console to share already, and the tool runs on it directly (colours, Ctrl+C).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [target, ...args] = process.argv.slice(2);
const script = existsSync(target)
  ? resolve(target)
  : createRequire(resolve('package.json')).resolve(target);

// Windows gives the child a hidden console only when it inherits none of the standard streams.
const terminal = process.stdout.isTTY === true;
const child = spawn(process.execPath, [script, ...args], {
  stdio: terminal ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
child.stdout?.pipe(process.stdout);
child.stderr?.pipe(process.stderr);
// Ctrl+C reaches the child too; wait for it to clean up.
process.on('SIGINT', () => {});
child.on('close', (code) => (process.exitCode = code ?? 1));
