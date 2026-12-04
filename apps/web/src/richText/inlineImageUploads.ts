// Upload placeholders anchor asynchronous results to their original document position.
import { newId } from '@rr/shared';
import type { Editor } from '@tiptap/react';
import { InlineImage, type InlineImageSource } from './InlineImageNode.js';
import { isTooLarge } from '../task/fileSize.js';

export async function uploadInlineImage(
  editor: Editor,
  file: File,
  upload: (file: File) => Promise<InlineImageSource>,
): Promise<void> {
  if (isTooLarge(file.size, file.name, file.type)) throw new Error('file_too_large');
  const uploadId = newId();
  const preview = URL.createObjectURL(file);
  editor.commands.insertContent({
    type: InlineImage.name,
    attrs: { uploadId, src: preview, alt: file.name },
  });
  const replace = (source: InlineImageSource | null) => {
    if (editor.isDestroyed) return;
    let found: { from: number; size: number } | null = null;
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === InlineImage.name && node.attrs.uploadId === uploadId)
        found = { from: position, size: node.nodeSize };
    });
    if (!found) return; // A removed placeholder must never resurrect at the new cursor.
    const { from, size } = found as { from: number; size: number };
    const transaction = source
      ? editor.state.tr.setNodeMarkup(from, undefined, { ...source, uploadId: null })
      : editor.state.tr.delete(from, from + size);
    editor.view.dispatch(transaction);
  };
  try {
    replace(await upload(file));
  } catch (error) {
    replace(null);
    throw error;
  } finally {
    URL.revokeObjectURL(preview);
  }
}
