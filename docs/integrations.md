# Integrations: API, bots and webhooks

Everything the web app does goes through the same native REST API, `/api/v1`. This page covers
the API reference, personal API credentials, bot accounts and outgoing webhooks. The read-only
MCP tools for AI coding assistants are in [mcp.md](mcp.md).

## API reference

Open **Empresa › Wiki da API** (`/empresa/api`) for the integration guide and the live endpoint
reference. Each operation has a copyable cURL call, sample request/response bodies and readable
field tables. **Exportar coleção** downloads all endpoints grouped by resource as Postman v2.1
JSON, with `http://[sua url]/api/v1` as the base URL and empty credential variables to configure
after import. Swagger and the OpenAPI JSON are available from the wiki.

## Personal API credentials

API calls authenticate with an `App-Key` / `User-Token` header pair.
**Meu perfil › API › Gerar novas credenciais** replaces a person's pair immediately: the
previous pair stops working, and integrations must use the new one. Regeneration needs a browser
session, is independent of saving profile fields, and is recorded without secrets in the audit
log. Credentials are stored encrypted with `RR_SECRETS_KEY`.

## API tokens

API tokens go in an `Authorization: Bearer <token>` header (the live feed also takes
`?token=`). A personal token acts as the person who owns it, with their permissions and
visibility; a service token, which only the Administrador profile creates, acts for the company.

Each token does only what its scopes allow:

| Scope       | Allows                                                     |
| ----------- | ---------------------------------------------------------- |
| `read:all`  | reading: `GET` and `HEAD` requests, and the live feed      |
| `write:all` | creating, changing and deleting: `POST`, `PUT`, `PATCH`, `DELETE` |

A token needs both scopes to read and to write. A request its scopes do not allow is refused with
403 and the code `token_scope_missing`; `details.scope` names the missing scope. A personal token
created without `scopes` gets both; every token needs at least one.

Tokens are created, listed and revoked (`/api/v1/api-tokens`) only from a browser session. No
token, whatever its scopes, and no `App-Key` / `User-Token` pair can manage tokens or create bots;
those requests are refused with 403 and the code `session_required`. So a leaked token cannot make
itself a successor that keeps working after it is revoked.

## Bot accounts

Open **Configurações › Integrações** to create a named bot. It defaults to the fixed
**Somente leitura** profile; choosing a different profile requires permission to bind profiles,
and only an administrator may choose Administrador.

- **All bots are read-only**, even with an administrator profile: they never use mutating HTTP
  methods.
- They have no browser or password login, and are kept out of people lists, assignment choices
  and sprint capacity. A bot cannot replace the last human administrator.
- Grant board membership through **Acesso aos quadros** (the existing board-management
  permissions still apply). An administrator profile can read all company boards, so select it
  deliberately.
- A bot's reads use the same visibility rules as a person with its profile.

Creation shows the bot's `App-Key` / `User-Token` pair once. Store it securely; lists never
return it. Deactivating a bot revokes its API access immediately. The separate
`integrations.api_tokens` and `integrations.webhooks` permissions gate administration; webhook
operators may list bot identities to choose an owner but cannot manage bot credentials.

## Webhooks

A webhook has a URL, an owning bot and selected event types (task, board, project, client,
comment or attachment events). Its signing secret is shown once and stored encrypted. Configure
`RR_SECRETS_KEY` on both the API and the worker. The outbox enqueues durable deliveries; the
worker sends them separately, so a slow receiver cannot block notifications or file cleanup.

### The body

Each JSON body contains `eventId`, `type`, `occurredAt`, `companyId`, `entityType`, `entityId`,
`actor` and `entity`. The entity is the current public API representation for the owning bot,
checked again before every attempt; the permanent event's raw payload is never forwarded. For a
deleted task or child record, a currently visible parent can authorize a minimal
`entity: null, deleted: true` notice; otherwise it is skipped. Related API objects may include
ids of linked entities exactly as the API already does; consumers fetch those through the API.

### Verifying and retries

Every attempt carries three headers:

- `X-AxionFlow-Timestamp`: when the attempt was sent, in whole seconds since 1970 (UTC).
- `X-AxionFlow-Delivery`: the delivery's id, the same on every retry of it.
- `X-AxionFlow-Signature: sha256=<hex>`: HMAC-SHA256 with the signing secret over the timestamp,
  a full stop and the **exact received UTF-8 body bytes**: `<timestamp>.<body>`.

A receiver should:

1. Compute the HMAC over `X-AxionFlow-Timestamp`, `.` and the raw body, before parsing it, and
   compare it with the signature in constant time.
2. Refuse the request when the timestamp is more than five minutes away from its own clock, so a
   copy of an old request cannot be sent again later. Keep the receiver's clock in sync (NTP).
3. Treat `eventId` (inside the signed body) as a deduplication key: delivery is at least once, not
   exactly once, and a retry inside the five minutes is still valid.

For example, in Node.js:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function isGenuine(secret, headers, rawBody, nowSeconds = Date.now() / 1000) {
  const timestamp = headers['x-axionflow-timestamp'];
  if (!/^\d+$/.test(timestamp ?? '') || Math.abs(nowSeconds - Number(timestamp)) > 300) {
    return false;
  }
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  const given = Buffer.from(headers['x-axionflow-signature'] ?? '');
  return given.length === expected.length && timingSafeEqual(given, Buffer.from(expected));
}
```

The signing secret is shown once, when the webhook is created. Changing the webhook's URL makes a
new secret, shown once in that answer: give it to the new receiver, since the old one no longer
works. Renaming or pausing keeps the secret.

Only 2xx responses succeed. There are six attempts, at about 0, 1, 6, 36, 156 and 1,416 minutes,
each with a total 10-second deadline (DNS, connection and the receiver's answer). The worker
sends up to four deliveries at once, each to a different webhook, and a webhook never has two
attempts in flight: a slow or silent receiver holds its own deliveries, not the other webhooks'.
**Entregas** shows statuses, lifetime attempts and sanitized last errors. **Reenviar** starts a
new six-attempt cycle without clearing its history. Visibility lost while queued prevents sending.

### Destination safety

Only HTTPS is accepted, except explicit localhost HTTP in `NODE_ENV=development`. On every
attempt the worker resolves DNS, rejects the entire answer if any address is private, loopback,
link-local or otherwise non-public, and pins the connection to a validated address while keeping
the original hostname for TLS. Redirects are never followed. Local receivers additionally require
`RR_WEBHOOKS_ALLOW_PRIVATE=true` **on the worker**; leave it false in production. No receiver
response body or raw network error is saved. Destination URLs may hold credentials in their query
string: only webhook operators can read them, and reports and history omit them.
