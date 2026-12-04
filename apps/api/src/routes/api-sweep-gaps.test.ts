// Routes the API sweep found with no test of their own (docs/reports/2026-12-03-api-test-sweep.md):
// their success, their conflicts and who may call them. The sweep's permission matrix covers
// the remaining callers.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildWorld, multipart, ONE_PIXEL_PNG, type World } from '../test/api-sweep/world.js';

let w: World;
beforeAll(async () => {
  w = await buildWorld();
}, 120_000);
afterAll(async () => w.t.close());

describe('GET /users/:id/photo', () => {
  test("sends the person's photo once there is one, and 404 before", async () => {
    const person = await w.make.person();
    expect((await w.call('member', 'GET', `/users/${person.id}/photo`)).status).toBe(404);

    const upload = await w.call('member', 'PUT', '/me/photo', {
      raw: await multipart('file', { name: 'eu.png', type: 'image/png', data: ONE_PIXEL_PNG }),
    });
    expect(upload.status).toBe(200);

    const photo = await w.app.inject({
      url: `/api/v1/users/${w.users.member.id}/photo`,
      headers: w.credentials.admin,
    });
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toContain('image/png');
  });

  test('a guest, who sees only itself, gets 404 for anyone else', async () => {
    const res = await w.call('guest', 'GET', `/users/${w.users.member.id}/photo`);
    expect(res.status).toBe(404);
  });
});

describe('GET /mcp/identity and DELETE /mcp', () => {
  test('a bot with profile credentials is recognised as one', async () => {
    const res = await w.call('bot', 'GET', '/mcp/identity');
    expect(res).toEqual({ status: 200, body: { isBot: true } });
  });

  test('people, even admins, and callers with no login never reach the MCP transport', async () => {
    expect((await w.call('admin', 'GET', '/mcp/identity')).status).toBe(404);
    expect((await w.call('admin', 'DELETE', '/mcp')).status).toBe(404);
    expect((await w.app.inject({ method: 'DELETE', url: '/api/v1/mcp' })).statusCode).toBe(401);
  });

  test('a bot ending a session that was never opened is answered without error', async () => {
    expect((await w.call('bot', 'DELETE', '/mcp')).status).toBe(200);
  });
});

describe('PATCH /users/:id/time-off/:timeOffId', () => {
  test('changes the period and its note', async () => {
    const person = await w.make.person();
    const timeOffId = await w.make.timeOff(person.id);
    const res = await w.call('admin', 'PATCH', `/users/${person.id}/time-off/${timeOffId}`, {
      payload: { endsOn: '2027-01-08', note: 'Férias' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      startsOn: '2027-01-04',
      endsOn: '2027-01-08',
      note: 'Férias',
    });
  });

  test('refuses a period that ends before it starts: 400', async () => {
    const person = await w.make.person();
    const timeOffId = await w.make.timeOff(person.id);
    const res = await w.call('admin', 'PATCH', `/users/${person.id}/time-off/${timeOffId}`, {
      payload: { startsOn: '2027-01-10', endsOn: '2027-01-02' },
    });
    expect(res.status).toBe(400);
  });

  test('404 for time off that belongs to someone else, even with a real id', async () => {
    const owner = await w.make.person();
    const other = await w.make.person();
    const timeOffId = await w.make.timeOff(owner.id);
    const res = await w.call('admin', 'PATCH', `/users/${other.id}/time-off/${timeOffId}`, {
      payload: { note: 'Trocado' },
    });
    expect(res.status).toBe(404);
  });
});

describe('the description lock (/tasks/:number/description-edit)', () => {
  test('one editor at a time: taken, seen by others, kept alive, released', async () => {
    const number = await w.make.task();
    const lease = randomUUID();

    const taken = await w.call('member', 'POST', `/tasks/${number}/description-edit`, {
      payload: { leaseId: lease },
    });
    expect(taken.status).toBe(200);
    expect(taken.body.editor.userId).toBe(w.users.member.id);

    const seen = await w.call('admin', 'GET', `/tasks/${number}/description-edit`);
    expect(seen.body.editor.userId).toBe(w.users.member.id);

    const second = await w.call('admin', 'POST', `/tasks/${number}/description-edit`, {
      payload: { leaseId: randomUUID() },
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('task_editing');

    const kept = await w.call('member', 'POST', `/tasks/${number}/description-edit/heartbeat`, {
      payload: { leaseId: lease },
    });
    expect(kept.status).toBe(200);

    const released = await w.call('member', 'POST', `/tasks/${number}/description-edit/release`, {
      payload: { leaseId: lease },
    });
    expect(released.status).toBe(204);
    const after = await w.call('admin', 'GET', `/tasks/${number}/description-edit`);
    expect(after.body.editor).toBeNull();
  });

  test('a heartbeat for a lease the caller does not hold: 409 task_edit_expired', async () => {
    const number = await w.make.task();
    const res = await w.call('member', 'POST', `/tasks/${number}/description-edit/heartbeat`, {
      payload: { leaseId: randomUUID() },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('task_edit_expired');
  });

  test('a delivered task cannot be locked for editing: 409 task_finished', async () => {
    const number = await w.make.deliveredTask();
    const res = await w.call('admin', 'POST', `/tasks/${number}/description-edit`, {
      payload: { leaseId: randomUUID() },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('task_finished');
  });
});

describe('POST /integrations/webhooks/:id/deliveries/:deliveryId/retry', () => {
  test('queues a failed delivery again; retrying a queued one is a 409', async () => {
    const { webhookId, deliveryId } = await w.make.failedDelivery();
    const path = `/integrations/webhooks/${webhookId}/deliveries/${deliveryId}/retry`;

    expect((await w.call('admin', 'POST', path, { payload: {} })).status).toBe(204);
    const deliveries = await w.call(
      'admin',
      'GET',
      `/integrations/webhooks/${webhookId}/deliveries`,
    );
    expect(deliveries.body.items[0]).toMatchObject({ id: deliveryId, status: 'queued' });

    const again = await w.call('admin', 'POST', path, { payload: {} });
    expect(again.status).toBe(409);
  });

  test('404 for a delivery of another webhook', async () => {
    const { deliveryId } = await w.make.failedDelivery();
    const otherWebhookId = await w.make.webhook();
    const res = await w.call(
      'admin',
      'POST',
      `/integrations/webhooks/${otherWebhookId}/deliveries/${deliveryId}/retry`,
      {
        payload: {},
      },
    );
    expect(res.status).toBe(404);
  });
});

describe('GET /reports/options', () => {
  test("lists what the company's reports can be filtered by, in its time zone", async () => {
    const res = await w.call('admin', 'GET', '/reports/options');
    expect(res.status).toBe(200);
    expect(res.body.timezone).toBe('America/Sao_Paulo');
    expect(res.body.boards).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: w.board.id })]),
    );
    expect(res.body.clients).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: w.clientId })]),
    );
  });

  test('needs the company reports permission: 403 for a member without it', async () => {
    const res = await w.call('member', 'GET', '/reports/options');
    expect(res.status).toBe(403);
  });
});
