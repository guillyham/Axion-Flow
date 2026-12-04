// @vitest-environment happy-dom
// A screenshot pasted into a new comment goes through the existing upload pipeline.
import type { AttachmentResponse, TaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { api } from '../api.js';
import { CommentForm } from './CommentForm.js';

test('pasting an image uploads it and enables sending without typing a caption', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const screenshot = new File(['png'], 'image.png', { type: 'image/png' });
  const upload = vi
    .spyOn(api, 'uploadAttachment')
    .mockResolvedValue({ id: 'image', fileName: 'image.png', sizeBytes: 3 } as AttachmentResponse);
  const create = vi.spyOn(api, 'createComment').mockResolvedValue({} as never);
  const client = new QueryClient();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <CommentForm task={{ number: 7, chain: { main: null } } as TaskResponse} people={[]} />
        </QueryClientProvider>,
      ),
    );
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { items: [], files: [screenshot] } });
    await act(async () => container.querySelector('textarea')!.dispatchEvent(event));
    expect(upload).toHaveBeenCalledWith(7, screenshot);
    await act(async () => {
      await vi.waitFor(() =>
        expect(container.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(false),
      );
    });
    await act(async () => container.querySelector<HTMLButtonElement>('[type="submit"]')!.click());
    expect(create).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ body: '', attachmentIds: ['image'] }),
    );
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
    vi.restoreAllMocks();
  }
});
