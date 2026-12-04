// New-task images stay local until their task exists; only referenced drafts are uploaded.
import type { AttachmentResponse } from '@rr/shared';

export type DraftInlineImage = { id: string; file: File; preview: string };

export function replaceDraftImages(
  html: string,
  uploaded: ReadonlyMap<string, AttachmentResponse>,
): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const image of document.querySelectorAll('img[data-draft-image]')) {
    const file = uploaded.get(image.getAttribute('data-draft-image') ?? '');
    if (!file) {
      image.remove();
      continue;
    }
    image.removeAttribute('data-draft-image');
    image.setAttribute('data-attachment-id', file.id);
    image.setAttribute('src', file.url);
    image.setAttribute('alt', file.fileName);
  }
  return document.body.innerHTML;
}
