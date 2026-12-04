// Saves a benchmark's measurements under docs/reports, but only when asked with
// RR_WRITE_REPORTS=true. Those reports are committed evidence; an ordinary test run must leave
// the working tree clean, so by default the measurements are only logged by the test itself.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function writeBenchmarkReport(target: string | URL, measurements: unknown) {
  if (process.env.RR_WRITE_REPORTS !== 'true') return;
  const path = target instanceof URL ? fileURLToPath(target) : target;
  await writeFile(path, JSON.stringify(measurements, null, 2) + '\n');
}
