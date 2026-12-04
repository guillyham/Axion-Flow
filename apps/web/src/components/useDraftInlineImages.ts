// Own the local image files and preview URLs of a new-task description.
import { newId } from '@rr/shared';
import { useEffect, useRef, useState } from 'react';
import type { DraftInlineImage } from '../richText/draftInlineImages.js';
import type { InlineImageSource } from '../richText/InlineImageNode.js';

export function useDraftInlineImages() {
  const [images, setImages] = useState<DraftInlineImage[]>([]);
  const current = useRef(images);
  current.current = images;
  const clear = () => {
    current.current.forEach((image) => URL.revokeObjectURL(image.preview));
    current.current = [];
    setImages([]);
  };
  useEffect(() => () => current.current.forEach((image) => URL.revokeObjectURL(image.preview)), []);
  return {
    images,
    clear,
    add: async (file: File): Promise<InlineImageSource> => {
      const image = { id: newId(), file, preview: URL.createObjectURL(file) };
      setImages((existing) => [...existing, image]);
      return { draftId: image.id, src: image.preview, alt: file.name };
    },
  };
}
