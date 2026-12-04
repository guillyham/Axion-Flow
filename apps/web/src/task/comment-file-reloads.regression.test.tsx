// @vitest-environment happy-dom
// Regression: writing a comment or deleting a file reloaded every part of the task on screen (its
// time, Planejamento, people, chain, …), which no comment or file changes, and the write's live
// echo then asked for the comments again. Now the write reloads only the comments or files it
// changed, and its echo skips them (live/ownWrites.ts); the echo still brings the comment count
// and Registro.
import type { AttachmentResponse, CommentResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { api, type Me } from '../api.js';
import { OWN_WRITE_ECHO_MS, ownWrites } from '../live/ownWrites.js';
import type { LiveEvent } from '../live/socket.js';
import { keys } from '../queries.js';
import { Attachments } from './Attachments.js';
import { CommentForm } from './CommentForm.js';
import { useCommentEditing, type CommentEditing } from './CommentTools.js';
import { useUploads, type Uploads } from './useUploads.js';

const ME = 'user-ana';
let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
// Each test writes at its own moment, long after the last one's writes stopped expecting echoes
// (`ownWrites` is the app's one shared memory of writes).
let testMoment = Date.parse('2026-12-03T12:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  testMoment += 2 * OWN_WRITE_ECHO_MS;
  vi.setSystemTime(testMoment);
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function show(queryClient: QueryClient, element: ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(<QueryClientProvider client={queryClient}>{element}</QueryClientProvider>),
  );
}

/** A query on screen whose `queryFn` counts how often it is asked for. */
async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => ({}));
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await act(async () => {});
  queryFn.mockClear();
  return queryFn;
}

/** The parts of task `number`'s screen no comment or file changes. */
async function partsNoCommentChanges(queryClient: QueryClient, number: number) {
  return {
    summary: await onScreen(queryClient, keys.task(number)),
    time: await onScreen(queryClient, keys.taskTime(number)),
    followers: await onScreen(queryClient, keys.taskFollowers(number)),
    planning: await onScreen(queryClient, keys.taskPlanning(number)),
  };
}

function expectNotAskedFor(requests: Record<string, ReturnType<typeof vi.fn>>) {
  for (const [part, request] of Object.entries(requests)) {
    expect(request, part).not.toHaveBeenCalled();
  }
}

function echoOf(type: string, taskNumber: number): LiveEvent {
  return {
    id: 'e1',
    type,
    entityType: type.split('.')[0]!,
    entityId: 'x',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: ME },
    subject: { taskNumber, boardIds: ['board-1'] },
  };
}

describe('sending a comment', () => {
  async function sendCommentWithScreenshot(queryClient: QueryClient) {
    vi.spyOn(api, 'uploadAttachment').mockResolvedValue({
      id: 'image',
      fileName: 'image.png',
      sizeBytes: 3,
    } as AttachmentResponse);
    vi.spyOn(api, 'createComment').mockResolvedValue({} as never);
    await show(
      queryClient,
      <CommentForm task={{ number: 7, chain: { main: null } } as TaskResponse} people={[]} />,
    );
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    const screenshot = new File(['png'], 'image.png', { type: 'image/png' });
    Object.defineProperty(paste, 'clipboardData', { value: { items: [], files: [screenshot] } });
    await act(async () => container!.querySelector('textarea')!.dispatchEvent(paste));
    const sendButton = container!.querySelector<HTMLButtonElement>('[type="submit"]')!;
    await act(async () => {
      await vi.waitFor(() => expect(sendButton.disabled).toBe(false));
    });
    await act(async () => sendButton.click());
  }

  it('reloads the task’s comments and files, and no other part of the task', async () => {
    const queryClient = new QueryClient();
    const comments = await onScreen(queryClient, keys.taskComments(7));
    const files = await onScreen(queryClient, keys.taskAttachments(7));
    const others = await partsNoCommentChanges(queryClient, 7);

    await sendCommentWithScreenshot(queryClient);
    files.mockClear(); // the upload itself reloaded the files once
    await act(async () => {});

    expect(comments).toHaveBeenCalledTimes(1);
    expectNotAskedFor(others);
  });

  it('its live echo does not ask for the comments again', async () => {
    await sendCommentWithScreenshot(new QueryClient());

    expect(ownWrites.appliedFor(echoOf('comment.created', 7), ME)).toContainEqual({
      queryKey: keys.taskComments(7),
    });
  });
});

describe('uploading a file', () => {
  let uploads: Uploads | undefined;
  function FilePicker() {
    uploads = useUploads(7, { keepSent: false });
    return null;
  }

  it('has an echo that does not ask for the files again', async () => {
    vi.spyOn(api, 'uploadAttachment').mockResolvedValue({ id: 'f1' } as AttachmentResponse);
    await show(new QueryClient(), <FilePicker />);

    await act(async () => uploads!.add([new File(['pdf'], 'plano.pdf')]));

    expect(ownWrites.appliedFor(echoOf('attachment.created', 7), ME)).toContainEqual({
      queryKey: keys.taskAttachments(7),
    });
  });
});

describe('editing and deleting a comment', () => {
  let editing: CommentEditing | undefined;
  function CommentRow({ comment }: { comment: CommentResponse }) {
    editing = useCommentEditing(comment, 7);
    return null;
  }

  it('an edit reloads the task’s comments only', async () => {
    vi.spyOn(api, 'updateComment').mockResolvedValue({} as never);
    const queryClient = new QueryClient();
    const comments = await onScreen(queryClient, keys.taskComments(7));
    const files = await onScreen(queryClient, keys.taskAttachments(7));
    const others = await partsNoCommentChanges(queryClient, 7);
    await show(queryClient, <CommentRow comment={{ id: 'c1', body: 'Oi' } as CommentResponse} />);

    act(() => editing!.setMode('editing'));
    act(() => editing!.setDraft('Olá'));
    await act(async () => editing!.save());

    expect(comments).toHaveBeenCalledTimes(1);
    expectNotAskedFor({ files, ...others });
    expect(ownWrites.appliedFor(echoOf('comment.updated', 7), ME)).toContainEqual({
      queryKey: keys.taskComments(7),
    });
  });

  it('deleting a copied comment on both tasks reloads both tasks’ comments and files only', async () => {
    vi.spyOn(api, 'deleteComment').mockResolvedValue(undefined as never);
    const queryClient = new QueryClient();
    const copyComments = await onScreen(queryClient, keys.taskComments(3));
    const copyFiles = await onScreen(queryClient, keys.taskAttachments(3));
    const copyOthers = await partsNoCommentChanges(queryClient, 3);
    const others = await partsNoCommentChanges(queryClient, 7);
    const copied = {
      id: 'c1',
      body: 'Oi',
      copy: { fromTaskNumber: 7, toTaskNumber: 3 },
    } as unknown as CommentResponse;
    await show(queryClient, <CommentRow comment={copied} />);

    await act(async () => editing!.remove('both'));

    expect(copyComments).toHaveBeenCalledTimes(1);
    expect(copyFiles).toHaveBeenCalledTimes(1);
    expectNotAskedFor({ ...copyOthers, ...others });
  });
});

describe('deleting a file', () => {
  it('reloads the task’s files and comments only', async () => {
    const file = {
      id: 'f1',
      fileName: 'plano.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
      commentId: null,
      url: '/files/f1',
      createdAt: '2026-12-03T12:00:00.000Z',
      uploadedBy: { id: ME, name: 'Ana' },
    } as unknown as AttachmentResponse;
    const filesRequests = vi.spyOn(api, 'attachments').mockResolvedValue([file]);
    vi.spyOn(api, 'deleteAttachment').mockResolvedValue(undefined as never);
    const queryClient = new QueryClient();
    const comments = await onScreen(queryClient, keys.taskComments(7));
    const others = await partsNoCommentChanges(queryClient, 7);
    const me = { id: ME, profile: { isAdministrator: false } } as unknown as Me;
    await show(
      queryClient,
      <Attachments
        task={{ number: 7, canEdit: true } as TaskResponse}
        me={me}
        onShowComments={() => {}}
      />,
    );
    const button = (label: string) =>
      [...container!.querySelectorAll('button')].find(
        (candidate) =>
          candidate.getAttribute('aria-label') === label || candidate.textContent === label,
      );
    await act(async () => {
      await vi.waitFor(() => expect(button('Apagar plano.pdf')).toBeDefined());
    });
    filesRequests.mockClear();

    act(() => button('Apagar plano.pdf')!.click());
    await act(async () => button('Apagar')!.click());

    expect(filesRequests).toHaveBeenCalledTimes(1);
    expect(comments).toHaveBeenCalledTimes(1);
    expectNotAskedFor(others);
    expect(ownWrites.appliedFor(echoOf('attachment.deleted', 7), ME)).toContainEqual({
      queryKey: keys.taskAttachments(7),
    });
  });
});
