import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, downloadName } from './api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api', () => {
  it('refuses a 10 GB PNG before making any upload request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const file = new File(['small fixture'], 'large.png', { type: 'image/png' });
    Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 * 1024 });
    await expect(api.uploadAttachment(12, file)).rejects.toMatchObject({
      code: 'file_too_large',
      status: 413,
      details: { maxBytes: 10 * 1024 * 1024 },
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('turns a 422 blocked answer into ApiError with the code and the rule message', async () => {
    const message = 'Tarefa sem projeto não pode sair do Backlog';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(422, {
          error: { code: 'blocked', message, details: { ruleId: 'regra-1', message } },
        }),
      ),
    );

    const error = await api.moveTask(12, { stageId: '01JSTAGE00000000000000000' }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('blocked');
    expect(error.status).toBe(422);
    expect(error.message).toBe(message);
    expect(error.details).toEqual({ ruleId: 'regra-1', message });
  });

  it('sends the session cookie and JSON to /api/v1', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse(201, { id: 't1' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await api.createTask({
      boardId: 'b1',
      stageId: 's1',
      projectId: 'p1',
      title: 'Revisão – ação 🚀',
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/tasks');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({
      boardId: 'b1',
      stageId: 's1',
      projectId: 'p1',
      title: 'Revisão – ação 🚀',
    });
  });

  it('answers undefined for a 204', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await expect(api.logout()).resolves.toBeUndefined();
  });

  it('gives an ApiError with code "internal" when the body is not an error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })),
    );
    const error = await api.me().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.code).toBe('internal');
  });

  it('gives an ApiError with status 0 when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const error = await api.me().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.code).toBe('network');
  });

  // Regression: a follower's refused save showed "Não foi possível salvar: Following a task lets
  // you read it and comment, nothing more" (#64191). The server's English never reaches the screen.
  it('turns the server message into pt-BR, keeping the English for error reports', async () => {
    const english = 'Following a task lets you read it and comment, nothing more';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(403, {
          error: { code: 'forbidden', message: english, details: { reason: 'follower_only' } },
        }),
      ),
    );

    const error = await api.updateTask(64191, { title: 'Outro' }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe(
      'Quem segue a tarefa pode lê-la e comentar. Para editar, peça a quem a criou.',
    );
    expect(error.serverMessage).toBe(english);
  });

  it('says a network failure in pt-BR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const error = await api.me().catch((e) => e);
    expect(error.message).toBe('Sem conexão com o servidor. Confira a internet e tente de novo.');
  });
});

describe('downloadName', () => {
  it('saves a download under its exact UTF-8 name, accents included', () => {
    const disposition =
      'attachment; filename="Anexos - Vers_o - 2026-12-10.zip"; ' +
      "filename*=UTF-8''Anexos%20-%20Vers%C3%A3o%20-%202026-12-10.zip";

    expect(downloadName(disposition)).toBe('Anexos - Versão - 2026-12-10.zip');
  });

  it('falls back to the ASCII name, and to nothing without a header', () => {
    expect(downloadName('attachment; filename="tarefas.xlsx"')).toBe('tarefas.xlsx');
    expect(downloadName(null)).toBeNull();
  });
});
