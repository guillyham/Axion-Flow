// Every error leaves the API as `{ error: { code, message, details? } }`.
import { AppError, appErrorCodes } from '@rr/shared';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

/** The body of every error response. `internal` is the code of a 500 (a bug on our side). */
export const errorResponse = z.object({
  error: z.object({
    code: z.enum([...appErrorCodes, 'internal']),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ErrorBody = z.infer<typeof errorResponse>;

export function errorBody(code: ErrorBody['error']['code'], message: string, details?: unknown) {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** Bad input, as the command bus reports it: `AppError('validation', 400, { issues })`. */
export function validationError(error: z.ZodError, message = 'Invalid input'): AppError {
  return new AppError(
    'validation',
    400,
    {
      issues: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    },
    message,
  );
}

/**
 * Checks a request part against the route's Zod schema; bad input → the same `validation` error
 * the command bus gives. The app's validator compiler.
 */
export function zodValidatorCompiler({ schema }: { schema: unknown }) {
  const zod = schema as z.ZodType;
  return (data: unknown) => {
    const parsed = zod.safeParse(data);
    return parsed.success ? { value: parsed.data } : { error: validationError(parsed.error) };
  };
}

/**
 * - `AppError` → its status, code, message and details.
 * - A request Fastify itself refuses (broken JSON, wrong content type, body too large) → its 4xx
 *   status with code `validation`.
 * - Anything else is a bug: logged in full, handed to `onServerError` (the error registry), and
 *   answered with 500 and a fixed message.
 * - An unknown route → 404 `not_found`.
 */
export function registerErrorHandling(
  app: FastifyInstance,
  onServerError?: (error: unknown, request: FastifyRequest, statusCode: number) => Promise<void>,
): void {
  app.setErrorHandler(async (error: FastifyError | AppError | Error, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.status).send(errorBody(error.code, error.message, error.details));
    }
    const status = (error as FastifyError).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send(errorBody('validation', error.message));
    }
    request.log.error({ err: error }, 'Unhandled error');
    await onServerError?.(error, request, 500);
    return reply.code(500).send(errorBody('internal', 'Internal server error'));
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send(errorBody('not_found', 'Not found'));
  });
}
