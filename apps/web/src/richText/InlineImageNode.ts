// Persist only an attachment reference. Draft/upload images exist locally until their upload finishes.
import { Node, ReactNodeViewRenderer } from '@tiptap/react';
import { InlineImageView } from './InlineImageView.js';

export type InlineImageSource = {
  attachmentId?: string | null;
  draftId?: string | null;
  src: string;
  alt: string;
};
export const InlineImage = Node.create<{ taskNumber: () => number | null }>({
  name: 'attachmentImage',
  group: 'block',
  atom: true,
  draggable: true,
  addOptions() {
    return { taskNumber: () => null };
  },
  addAttributes() {
    return {
      attachmentId: { default: null, rendered: false },
      draftId: { default: null, rendered: false },
      uploadId: { default: null, rendered: false },
      src: { default: '', rendered: false },
      alt: { default: '', rendered: false },
      width: {
        default: null,
        rendered: false,
        parseHTML: (element: HTMLElement) => Number(element.getAttribute('width')) || null,
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'img[data-attachment-id]',
        getAttrs: (element) => {
          const attachmentId = element.getAttribute('data-attachment-id') ?? '';
          return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(attachmentId)
            ? {
                attachmentId,
                src: `/api/v1/attachments/${attachmentId}/download`,
                alt: element.getAttribute('alt') ?? '',
              }
            : false;
        },
      },
      {
        tag: 'img[data-draft-image]',
        getAttrs: (element) => {
          const src = element.getAttribute('src') ?? '';
          return src.startsWith('blob:')
            ? {
                draftId: element.getAttribute('data-draft-image'),
                src,
                alt: element.getAttribute('alt') ?? '',
              }
            : false;
        },
      },
    ];
  },
  renderHTML({ node }) {
    const { attachmentId, draftId, src, alt } = node.attrs;
    if (attachmentId)
      return [
        'img',
        {
          'data-attachment-id': attachmentId,
          src: `/api/v1/attachments/${attachmentId}/download`,
          alt,
          ...(node.attrs.width ? { width: node.attrs.width } : {}),
        },
      ];
    return [
      'img',
      {
        'data-draft-image': draftId ?? node.attrs.uploadId,
        ...(node.attrs.uploadId ? { 'data-image-upload': node.attrs.uploadId } : {}),
        src,
        alt,
        ...(node.attrs.width ? { width: node.attrs.width } : {}),
      },
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineImageView);
  },
});
