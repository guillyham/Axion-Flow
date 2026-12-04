// Screenshots are uploaded once, and ordinary pasted text is never intercepted.
import { expect, test, vi } from 'vitest';
import { pasteClipboardImages } from './clipboardImages.js';

test('prefers clipboard image items instead of uploading the same files twice', () => {
  const screenshot = { name: 'image.png', type: 'image/png' } as File;
  const add = vi.fn();
  const preventDefault = vi.fn();
  const event = {
    defaultPrevented: false,
    preventDefault,
    clipboardData: { items: [{ kind: 'file', getAsFile: () => screenshot }], files: [screenshot] },
  };
  expect(pasteClipboardImages(event, add)).toBe(true);
  expect(add).toHaveBeenCalledExactlyOnceWith([screenshot]);
  expect(preventDefault).toHaveBeenCalledOnce();
});

test('text, non-images and already handled events keep their normal behavior', () => {
  const add = vi.fn();
  const preventDefault = vi.fn();
  const event = {
    defaultPrevented: false,
    preventDefault,
    clipboardData: { items: [], files: [{ type: 'application/pdf' } as File] },
  };
  expect(pasteClipboardImages(event, add)).toBe(false);
  expect(pasteClipboardImages({ ...event, defaultPrevented: true }, add)).toBe(false);
  expect(add).not.toHaveBeenCalled();
  expect(preventDefault).not.toHaveBeenCalled();
});
