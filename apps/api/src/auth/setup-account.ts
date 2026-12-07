// What the installer's `admin` / `admin` may call (owner, 2026-12-07: "access to the user CRUD
// menu and that is all"). Its switches are the people ones (SETUP_ACCOUNT_PERMISSIONS), but it
// sees like an Administrador, so reads are closed here too: only signing in and out, the people
// routes Configurações › Usuários uses, and the lists its forms choose from. Anything else is a
// 403 with `reason: 'setup_account'`, and the live feed refuses it (realtime/ws.ts).
import { AppError } from '@rr/shared';

/** `METHOD route` as Fastify registers it, under /api/v1. */
const ALLOWED = new Set([
  'GET /api/v1/health',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/logout',
  'GET /api/v1/auth/me',
  // Configurações › Usuários: the list, a person, the new-person form and Excluir.
  'GET /api/v1/users',
  'POST /api/v1/users',
  'GET /api/v1/users/:id',
  'PATCH /api/v1/users/:id',
  'DELETE /api/v1/users/:id',
  'GET /api/v1/users/:id/photo',
  'GET /api/v1/users/:id/work-schedule',
  'PUT /api/v1/users/:id/work-schedule',
  'GET /api/v1/users/:id/time-off',
  'POST /api/v1/users/:id/time-off',
  'PATCH /api/v1/users/:id/time-off/:timeOffId',
  'DELETE /api/v1/users/:id/time-off/:timeOffId',
  // What the person form chooses from, read only.
  'GET /api/v1/teams',
  'GET /api/v1/permission-profiles',
  'GET /api/v1/holidays',
  'GET /api/v1/me/profile',
]);

/** Whether the setup account may call `method` on the registered route `url`. */
export function setupAccountMayCall(method: string, url: string | undefined): boolean {
  return url !== undefined && ALLOWED.has(`${method} ${url}`);
}

/** The 403 for every other route. */
export function setupAccountOnly(): AppError {
  return new AppError(
    'forbidden',
    403,
    { reason: 'setup_account' },
    'The installation account only manages people',
  );
}
