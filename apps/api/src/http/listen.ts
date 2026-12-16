// Listens until the process is told to stop: SIGTERM or SIGINT closes the app (open WebSockets
// included) and then what it used; a second signal, or 15 s without finishing, exits at once.
import type { FastifyInstance } from 'fastify';

const SHUTDOWN_GRACE_MS = 15_000;

export async function listenUntilStopped(
  app: FastifyInstance,
  options: {
    port: number;
    /** Runs once the app is closed: database pools and the like. */
    onClosed: () => Promise<unknown>;
  },
): Promise<{ stop: (reason: string, exitCode: number) => void }> {
  let stopping = false;
  const stop = (name: string, exitCode = 0) => {
    if (stopping) {
      app.log.warn({ signal: name }, 'second stop signal; exiting now');
      process.exit(1);
    }
    stopping = true;
    app.log.info({ signal: name }, 'stopping');
    setTimeout(() => {
      app.log.error({ graceMs: SHUTDOWN_GRACE_MS }, 'did not stop in time; exiting now');
      process.exit(exitCode || 1);
    }, SHUTDOWN_GRACE_MS).unref();
    void app
      .close()
      .then(options.onClosed)
      .then(() => process.exit(exitCode));
  };
  process.on('SIGTERM', (name) => stop(name));
  process.on('SIGINT', (name) => stop(name));

  await app.listen({ port: options.port, host: process.env.HOST || '0.0.0.0' });
  return { stop };
}
