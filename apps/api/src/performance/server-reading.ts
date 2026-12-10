// How the API process and its machine are doing right now, for the lag log. Every number is one
// the system already keeps, so a reading costs two tiny file reads and nothing on the database.
import { readFile } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Db } from '@rr/db';

export type ServerReading = {
  /** The longest the API could not react since the last reading, busy with one piece of work. */
  eventLoopMs: number;
  /** Queries waiting for a free database connection, and connections in use. */
  poolWaiting: number;
  poolBusy: number;
  /** How long the container's CPU limit held it back since the last reading; null outside Docker. */
  cpuHeldBackMs: number | null;
  /** Share of the last 10 s, in %, in which something on the machine waited for a CPU. */
  hostCpuPressure: number | null;
  memoryMb: number;
};

const LOOP_RESOLUTION_MS = 50;

/** `throttled_usec` of a cgroup v2 `cpu.stat`, in milliseconds. */
export function heldBackMsOf(cpuStat: string): number | null {
  const microseconds = /^throttled_usec (\d+)$/m.exec(cpuStat)?.[1];
  return microseconds === undefined ? null : Math.round(Number(microseconds) / 1000);
}

/** The `some avg10` of `/proc/pressure/cpu`. */
export function pressureOf(pressure: string): number | null {
  const average = /^some avg10=([\d.]+)/m.exec(pressure)?.[1];
  return average === undefined ? null : Number(average);
}

async function readOrNull(path: string, parse: (text: string) => number | null) {
  try {
    return parse(await readFile(path, 'utf8'));
  } catch {
    return null; // Not Linux, or a container that may not see it.
  }
}

export type ServerReader = { read(): Promise<ServerReading>; stop(): void };

/** Starts measuring; each `read` covers the time since the one before. */
export function createServerReader(pool: Db['$client']): ServerReader {
  const loopDelay = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
  loopDelay.enable();
  let heldBackBefore: number | null = null;

  return {
    async read() {
      const heldBackTotal = await readOrNull('/sys/fs/cgroup/cpu.stat', heldBackMsOf);
      const hostCpuPressure = await readOrNull('/proc/pressure/cpu', pressureOf);
      const cpuHeldBackMs =
        heldBackTotal === null ? null : heldBackTotal - (heldBackBefore ?? heldBackTotal);
      heldBackBefore = heldBackTotal;
      const eventLoopMs = Math.max(0, Math.round(loopDelay.max / 1e6) - LOOP_RESOLUTION_MS);
      loopDelay.reset();
      return {
        eventLoopMs,
        poolWaiting: pool.waitingCount,
        poolBusy: pool.totalCount - pool.idleCount,
        cpuHeldBackMs,
        hostCpuPressure,
        memoryMb: Math.round(process.memoryUsage.rss() / 1024 / 1024),
      };
    },
    stop: () => loopDelay.disable(),
  };
}
